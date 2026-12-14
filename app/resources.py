"""Disk and memory headroom before preparing a song.

Without headroom the render fails with misleading messages ("out of memory"
while memory looks free, "unknown error", "resource already mapped"). On Windows
it also depends on committed memory (RAM + page file).

⚠️ The 7 GB figure was measured against the separation step, which left with the
GPU stage (see app/audit.py). It is kept as a conservative floor for the render,
which is now the heaviest step; it has not been re-measured.

Nothing here is tuned by looking at songs: these are the measured sizes of the
steps.
"""
import ctypes
import ctypes.wintypes as wt
import shutil
import pathlib
import subprocess
import sys

from . import config, net

COMMIT_NEEDED_GB = 7.0  # measured against the separation (~6.5 GB); see the note above
DISK_NEEDED_GB = {"projeto": 5.0, "sistema": 1.0}  # uma música ocupa ~1 GB, com o vídeo; o C: guarda a paginação


class _Perf(ctypes.Structure):
    _fields_ = [("cb", wt.DWORD), ("CommitTotal", ctypes.c_size_t), ("CommitLimit", ctypes.c_size_t), ("CommitPeak", ctypes.c_size_t),
                ("PhysicalTotal", ctypes.c_size_t), ("PhysicalAvailable", ctypes.c_size_t), ("SystemCache", ctypes.c_size_t),
                ("KernelTotal", ctypes.c_size_t), ("KernelPaged", ctypes.c_size_t), ("KernelNonpaged", ctypes.c_size_t),
                ("PageSize", ctypes.c_size_t), ("HandleCount", wt.DWORD), ("ProcessCount", wt.DWORD), ("ThreadCount", wt.DWORD)]


def _read_vm_stat() -> str:
    try:
        return subprocess.run(["vm_stat"], capture_output=True, text=True, check=False).stdout
    except OSError:
        return ""


# Read once, at import: the free-page count is only ever a hint, and resolving
# it lazily meant an unrelated test's subprocess mock intercepted `vm_stat`.
_VM_STAT = _read_vm_stat() if sys.platform == "darwin" else ""


def _meminfo() -> dict[str, float]:
    """20/11/2026, na nuvem (Linux): a memória vem do /proc/meminfo, em GB

    macOS has no /proc, so there the free page count comes from `vm_stat`. The
    RCS desktop is Linux, but the suite has to run for whoever is developing.
    """
    proc = pathlib.Path("/proc/meminfo")
    if proc.exists():
        out = {}
        for linha in proc.read_text(encoding="utf-8").splitlines():
            nome, valor = linha.split(":", 1)
            out[nome] = int(valor.split()[0]) / 2**20
        return out
    if sys.platform == "darwin":
        txt = _VM_STAT
        size = 4096
        if "page size of" in txt:
            size = int(txt.split("page size of")[1].split("bytes")[0].strip())
        free = 0
        for linha in txt.splitlines():
            if linha.startswith(("Pages free", "Pages inactive", "Pages speculative")):
                free += int(linha.split(":")[1].strip().rstrip("."))
        return {"MemAvailable": free * size / 2**30}
    return {}


def commit_free_gb() -> float:
    if sys.platform != "win32":
        return _meminfo().get("MemAvailable", 0.0)
    p = _Perf(); p.cb = ctypes.sizeof(_Perf)
    ctypes.WinDLL("psapi").GetPerformanceInfo(ctypes.byref(p), p.cb)
    return (p.CommitLimit - p.CommitTotal) * p.PageSize / 2**30


def commit_used_gb() -> float:
    if sys.platform != "win32":
        m = _meminfo()
        return m.get("MemTotal", 0.0) - m.get("MemAvailable", 0.0)
    p = _Perf(); p.cb = ctypes.sizeof(_Perf)
    ctypes.WinDLL("psapi").GetPerformanceInfo(ctypes.byref(p), p.cb)
    return p.CommitTotal * p.PageSize / 2**30


def disk_free_gb(path) -> float:
    return shutil.disk_usage(path).free / 2**30


def problems(commit_gb: float, project_gb: float, system_gb: float) -> list[str]:
    out = []
    if commit_gb < COMMIT_NEEDED_GB:
        out.append(f"memória do Windows com {commit_gb:.1f} GB de folga (precisa de {COMMIT_NEEDED_GB:.0f}): feche programas pesados")
    if project_gb < DISK_NEEDED_GB["projeto"]:
        out.append(f"disco do projeto com {project_gb:.1f} GB livres (precisa de {DISK_NEEDED_GB['projeto']:.0f})")
    if system_gb < DISK_NEEDED_GB["sistema"]:
        out.append(f"disco C: com {system_gb:.1f} GB livres (precisa de {DISK_NEEDED_GB['sistema']:.0f})")
    return out


def check() -> None:
    """sem folga, a música fica para depois, com o motivo: nada foi decidido sobre ela"""
    system = disk_free_gb("C:\\" if sys.platform == "win32" else "/")
    # o Windows aumenta o arquivo de paginação sozinho, enquanto houver espaço no C: (medido: 19 → 21 GB)
    commit = commit_free_gb() + max(0.0, system - DISK_NEEDED_GB["sistema"])
    bad = problems(commit, disk_free_gb(config.ROOT), system)
    if bad:
        raise net.Unavailable("sem folga no computador: " + "; ".join(bad))


# o navegador do render (Remotion) que cai no meio, quase sempre por falta de memória (09/11/2026: a "Bring Me to Life"
# caiu no quadro 4316, e o mesmo render passou de novo logo depois)
RENDER_CAIU = ("browser crashed", "target closed", "session closed", "while setting up the headless browser", "enomem", "out of memory")


def out_of_memory(e: BaseException) -> bool:
    """falha de memória ou da placa, ou o render que caiu no meio: é do computador naquele momento, não da música nem um
    defeito do programa (a música volta para a fila e tenta de novo sozinha)"""
    saida = getattr(e, "stderr", None) or b""
    texto = (str(e) + (saida.decode("utf-8", "replace") if isinstance(saida, bytes) else str(saida))).lower()
    return (isinstance(e, MemoryError) or type(e).__name__ in ("AcceleratorError", "OutOfMemoryError") or "cuda error" in texto
            or any(x in texto for x in RENDER_CAIU))
