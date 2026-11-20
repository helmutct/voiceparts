"""O trabalho que precisa de placa de vídeo, na nuvem (20/11/2026): separar a voz, ouvir com o Whisper, alinhar a letra.

A fila da nuvem roda em CPU, que está sempre disponível; só essas três partes (cerca de 1 min por música) pedem uma placa,
de uma lista de tipos (`na_placa`, no app do Modal). O Modal não tem limite para quanto uma chamada espera uma placa livre:
se nenhuma começar em ESPERA_PLACA_S, a chamada é cancelada e o mesmo trabalho roda em CPU (`sem_placa`), mais devagar,
mas sem depender de placa. A música nunca fica esperando horas.

No PC (e dentro das próprias funções do Modal), tudo roda aqui mesmo, na placa ou, sem ela, na CPU.
"""
import os
import tempfile
import time
from pathlib import Path

APP = "voiceparts-on-stage"
# medido em 20/11/2026: com a lista de placas, um contêiner com placa começa em 2 a 7 s; 60 s é ~10× isso
ESPERA_PLACA_S = 60


def remoto() -> bool:
    """na fila da nuvem (fora das funções com placa): o trabalho pesado vai para outra função"""
    return bool(os.environ.get("VP_NUVEM")) and not os.environ.get("VP_NA_PLACA")


def dispositivo() -> tuple[str, "object"]:
    """("cuda", float16) com placa; ("cpu", float32) sem ela"""
    import torch
    return ("cuda", torch.float16) if torch.cuda.is_available() else ("cpu", torch.float32)


def lote() -> int:
    """quantos trechos a placa processa juntos (20/11/2026): 1 numa placa pequena (a do PC, 6 GB, estourava a memória com
    mais); 8 nas da nuvem, de 16 GB ou mais. O resultado é o mesmo, só sai antes"""
    import torch
    if not torch.cuda.is_available():
        return 1
    return 8 if torch.cuda.get_device_properties(0).total_memory >= 15 * 2**30 else 1


def executar(nome: str, *args):
    """o trabalho `nome` numa placa da nuvem; sem placa em ESPERA_PLACA_S, na CPU da nuvem"""
    import modal

    na = modal.Function.from_name(APP, "na_placa")
    estado = modal.Dict.from_name("aos-estado")
    chamada = na.spawn(nome, *args)
    marca, t0 = f"placa:{chamada.object_id}", time.time()
    while True:
        try:
            r = chamada.get(timeout=5)
            if (comecou := estado.get(marca)) is not None:
                # a espera pela placa, separada do trabalho (medir a espera é o que diz se a lista de placas basta)
                print(f"placa {comecou['placa']} para {nome}: começou {comecou['t'] - t0:.0f} s depois do pedido", flush=True)
                estado.pop(marca, None)
            return r
        except Exception as e:
            if "timeout" not in type(e).__name__.lower():
                raise
            if estado.get(marca) is None and time.time() - t0 > ESPERA_PLACA_S:
                chamada.cancel()
                print(f"sem placa livre em {ESPERA_PLACA_S} s: {nome} na CPU", flush=True)
                return modal.Function.from_name(APP, "sem_placa").remote(nome, *args)


# os caches da música que a chamada única preenche (os mesmos que o pipeline lê)
CACHES = ("vocals.flac", "instrumental.flac", "separacao.json", "whisper.json", "alinhador.npz")


def preparar_voz(folder: Path, lang: str | None) -> bool:
    """20/11/2026, na nuvem: tudo o que precisa de placa numa chamada só (antes eram quatro, cada uma subindo uma placa,
    carregando um modelo e mandando 37 MB de WAV): manda o m4a (~4 MB) e grava os caches que faltam. True se chamou"""
    import json
    import numpy as np
    if all((folder / c).exists() for c in CACHES):
        return False
    r = executar("voz", (folder / "audio.m4a").read_bytes(), lang)
    (folder / "vocals.flac").write_bytes(r["vocals"]); (folder / "instrumental.flac").write_bytes(r["instrumental"])
    (folder / "separacao.json").write_text(json.dumps({"vazamento_db": r["vazamento_db"]}), encoding="utf-8")
    (folder / "whisper.json").write_text(json.dumps(r["ouvidas"], ensure_ascii=False), encoding="utf-8")
    from .align import guardar_logp
    guardar_logp(folder, np.asarray(r["logp"]), r.get("vocab"))
    return True


def _voz(dados: bytes, lang: str | None) -> dict:
    import subprocess
    import numpy as np
    from .align import load_voice, logp_local
    from .audit import ouvir_local
    from .separate import separar_arquivo
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        (d / "audio.m4a").write_bytes(dados)
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(d / "audio.m4a"), "-ar", "44100", "-ac", "2",
                        "-c:a", "pcm_s16le", str(d / "audio.wav")], check=True)
        tempos, t0 = {}, time.time()

        def marca(nome):
            nonlocal t0
            tempos[nome] = round(time.time() - t0, 1); t0 = time.time()
        voz, resto = separar_arquivo(d / "audio.wav", d / "sep"); marca("separar")
        # o vazamento: o trecho de voz mais forte do instrumental passa de novo pelo separador
        from .separation_check import vazamento_no_trecho
        vazou = vazamento_no_trecho(resto, voz, lambda f: separar_arquivo(f, f.parent / "de-novo")[0]); marca("vazamento")
        voice = load_voice(voz)
        ouvidas = ouvir_local(voice, lang); marca("Whisper")
        logp = logp_local(voice); marca("alinhador")
        from transformers import AutoTokenizer
        from . import config
        vocab = AutoTokenizer.from_pretrained(config.ALIGN_MODEL).get_vocab()   # (guardado com o alinhador: o ajuste não carrega)
        print(f"voz por partes: {tempos}", flush=True)
        return {"vocals": voz.read_bytes(), "instrumental": resto.read_bytes(),
                "vazamento_db": vazou, "ouvidas": ouvidas, "logp": logp, "vocab": vocab}


def local(nome: str, *args):
    """o trabalho aqui mesmo (quem roda: o PC, ou as funções na_placa/sem_placa do Modal)"""
    if nome == "voz":
        return _voz(*args)
    if nome == "separar":
        dados, sufixo = args
        from .separate import separar_arquivo
        with tempfile.TemporaryDirectory() as d:
            entrada = Path(d) / f"entrada{sufixo}"
            entrada.write_bytes(dados)
            voz, resto = separar_arquivo(entrada, Path(d) / "saida")
            return {"vocals": voz.read_bytes(), "instrumental": resto.read_bytes()}
    if nome == "ouvir":
        from .audit import ouvir_local
        return ouvir_local(*args)
    if nome == "logp":
        from .align import logp_local
        return logp_local(*args)
    raise ValueError(f"trabalho desconhecido: {nome}")
