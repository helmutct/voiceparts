"""O preparador (2.2): o PC pega os pedidos que ela fez na nuvem, prepara a música e envia o que o celular
precisa. Os arquivos grandes de trabalho (áudio original, voz separada) ficam só no PC.

uso: uv run python -m app.preparador                  (fica esperando pedidos)
     uv run python -m app.preparador --uma-vez        (um pedido, se houver, e sai)
     uv run python -m app.preparador --enviar <pasta> (envia uma música já pronta no PC para a biblioteca)
"""
import json
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

import requests

from . import baixador, config, grupo, history, limpeza, lrclib_diario, motivo, net, tema, ytdlp
from . import escolhas
from .holdout import python_exe, run_isolated
from .song import load as load_song

# The deployment this talks to. Override with VP_BASE; there is no default
# pointing at anyone's account in this repository.
BASE = os.environ.get("VP_BASE", "http://127.0.0.1:8787")
# o que o celular precisa para cantar; a voz guia é o vídeo com voz
FILES = ("song.json", "video-karaoke.mp4", "video-comvoz.mp4")
# o que mais vai para a nuvem, se existir: o som original, para a prévia dos ajustes (2.20) e o "Ajustar uma frase"
# (2.26), que toca a frase com a voz do cantor
EXTRA = {"original.m4a": lambda folder: config.VIDEO / "public" / "musicas" / folder.name / "original.m4a",
         # 18/11/2026: a capa quadrada, o palco das músicas sem membros na prévia dos ajustes
         "capa.jpg": lambda folder: config.VIDEO / "public" / "musicas" / folder.name / "capa.jpg",
         # 19/11/2026: a capa do álbum à parte (a capa.jpg pode ser a que ela escolheu): o "Voltar à padrão" das fotos
         "capa-padrao.jpg": lambda folder: config.VIDEO / "public" / "musicas" / folder.name / "capa-padrao.jpg"}
# o plano grátis aceita até 100 MB por envio; acima disso, upload em partes (ainda não feito)
MAX_BYTES = 95 * 1024 * 1024
SIGNAL_S = 30
IDLE_S = 30
CAN_SING = ("pronta", "quase pronta")
# o que o app mostra enquanto prepara: a etapa que vem depois da que acabou, e quanto do tempo já passou
# (as frações saem de uma música nova com vídeo, medida etapa por etapa em 09/11/2026: baixar 0,5 min, letra 0,6,
# separar a voz 2,1, sincronia 2,1, tela 1,8, os dois vídeos ~7: ~14 min; as de 07/11 eram de músicas já baixadas)
STAGES = {"início": ("Baixando a música…", 0.0), "áudio": ("Procurando a letra…", 0.03), "letra": ("Tirando a voz da música…", 0.08),
          "separação": ("Acertando o tempo da letra…", 0.23), "sincronia": ("Conferindo a letra na tela…", 0.38),
          "tela": ("Fazendo o vídeo…", 0.5), "vídeo": ("Quase lá…", 0.97)}
# 1.54: ~13 músicas novas seguidas em ~1 hora fizeram o YouTube pedir "não sou um robô"; com 5 min entre as que
# pedem algo a ele, são 12 por hora. Música já preparada não pede nada e não espera
YOUTUBE_GAP_S = 5 * 60
# num bloqueio, a fila inteira espera, em vez de gastar tentativas em cada música
BLOCK_WAIT_S = 30 * 60
WAIT = {"ate": 0.0}
# 2.13: a LRCLIB fora do ar não atrasa a fila; a atualização do dia tenta de novo uma hora depois
LRCLIB_RETRY_S = 60 * 60
DAILY = {"proxima": 0.0}
# 2.21: serviço fora do ar ("tentar depois"); o pedido volta para a fila com espera crescente (em minutos), e
# depois da última, ~5 h tentando, vira erro: "Essa está difícil 😢 — já avisei o papai" e aparece no /ama-erro
RETRY_MIN = (2, 5, 15, 30, 60, 60, 60, 60)


def na_nuvem() -> bool:
    """20/11/2026: este processo é a fila da nuvem (o contêiner do Modal liga VP_NUVEM), e não o PC"""
    return bool(os.environ.get("VP_NUVEM"))


def _headers(**extra) -> dict:
    # a nuvem se identifica: o Worker separa o sinal dela do sinal do PC, e com o preparo na nuvem só ela pega pedidos
    quem = {"X-Preparo": "nuvem"} if na_nuvem() else {}
    return {"Authorization": f"Bearer {os.environ['APP_UPLOAD_SECRET']}", "User-Agent": config.USER_AGENT, **quem, **extra}


def _post(path: str, body: dict | None = None) -> dict:
    r = requests.post(f"{BASE}{path}", json=body or {}, headers=_headers(), timeout=60)
    r.raise_for_status()
    return r.json()


def _put(path: str, file) -> None:
    r = requests.put(f"{BASE}/api/upload/{path}", data=file, timeout=600, headers=_headers(**{"Content-Type": _type(path)}))
    r.raise_for_status()


def _size_online(path: str) -> int:
    # sem compressão: a Cloudflare comprime o JSON na entrega e aí não diz o tamanho original
    r = requests.head(f"{BASE}/files/{path}", timeout=60, cookies={"aos": os.environ["APP_ACCESS_KEY"]},
                      headers={"User-Agent": config.USER_AGENT, "Accept-Encoding": "identity"})
    r.raise_for_status()
    return int(r.headers.get("Content-Length", 0))


TYPES = {".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".m4a": "audio/mp4"}


def _type(path: str) -> str:
    return TYPES.get(Path(path).suffix.lower(), "video/mp4")


def _get_file(path: str) -> requests.Response:
    """um arquivo da nuvem (/files/…), com a chave do app"""
    r = requests.get(f"{BASE}/files/{path}", timeout=120, cookies={"aos": os.environ["APP_ACCESS_KEY"]}, headers={"User-Agent": config.USER_AGENT})
    r.raise_for_status()
    return r


def send_group(group: str) -> bool:
    """3.10: o perfil do grupo e as fotos vão para a nuvem, para a tela do grupo, se ela ainda não tem. Depois disso, a
    nuvem é a dona do que a tela muda (cor, foto, bias), e o PC traz (`bring_groups`). True se enviou"""
    profile = grupo.load(group)
    if not profile:
        return False
    slug = grupo.slug(group)
    if tem_na_nuvem(f"grupos/{slug}.json"):
        return False
    for m in profile["members"]:
        for foto in (m.get("photo"), m.get("photo_padrao")):   # (e a do app, se ela trocou: o "Voltar à padrão")
            if foto and (grupo.folder() / foto).exists():
                with open(grupo.folder() / foto, "rb") as fh:
                    _put(f"grupos/{foto}", fh)
    _put(f"grupos/{slug}.json", json.dumps(profile, ensure_ascii=False).encode("utf-8"))
    return True


def tem_na_nuvem(path: str) -> bool:
    r = requests.head(f"{BASE}/files/{path}", timeout=60, cookies={"aos": os.environ["APP_ACCESS_KEY"]}, headers={"User-Agent": config.USER_AGENT})
    return r.status_code == 200


def _guardar_padrao(m: dict, pasta: Path) -> None:
    """19/11/2026: a primeira troca guarda a foto do app (<id>-padrao.png), para o "Voltar à padrão" """
    if "photo_padrao" in m:
        return
    atual = grupo.folder() / m["photo"] if m.get("photo") else None
    if atual and atual.exists():
        padrao = pasta / f"{m['id']}-padrao.png"
        padrao.write_bytes(atual.read_bytes())
        m["photo_padrao"], m["photo_padrao_fonte"] = f"{pasta.name}/{padrao.name}", m.get("photo_fonte")
    else:
        m["photo_padrao"] = ""


def _voltar_padrao(m: dict, pasta: Path) -> None:
    """ela voltou à padrão: a foto do app volta a ser a do membro (ou nenhuma, se o app não tinha)"""
    padrao = m.pop("photo_padrao")
    fonte = m.pop("photo_padrao_fonte", None)
    foto = pasta / f"{m['id']}.png"
    if padrao and (grupo.folder() / padrao).exists():
        os.replace(grupo.folder() / padrao, foto)
        m["photo"] = f"{pasta.name}/{foto.name}"
        if fonte:
            m["photo_fonte"] = fonte
        else:
            m.pop("photo_fonte", None)
    else:
        foto.unlink(missing_ok=True)
        m.pop("photo", None); m.pop("photo_fonte", None)


def bring_groups() -> list[str]:
    """3.10: o que mudou na tela do grupo (cor, bias, foto nova) vem para o perfil do PC e vale no próximo vídeo. A foto
    nova é recortada aqui (no rosto, fotos.recorte), volta para a nuvem e vira a foto do membro. 19/11/2026: a do app
    fica guardada (photo_padrao) e volta quando ela toca em "Voltar à padrão" (voltou_padrao na nuvem)"""
    from io import BytesIO

    from PIL import Image

    from . import fotos

    r = requests.get(f"{BASE}/api/pc/grupos", headers=_headers(), timeout=60)
    r.raise_for_status()
    changed = []
    for g in r.json().get("grupos") or []:
        cloud = _get_file(f"grupos/{g['slug']}.json").json()
        local = grupo.load(cloud["group"])
        if not local or local.get("editado") == g["editado"]:
            continue
        by_id = {m["id"]: m for m in cloud["members"]}
        pasta = grupo.folder() / g["slug"]
        for m in local["members"]:
            c = by_id.get(m["id"])
            if not c:
                continue
            m["color"] = c["color"]
            if c.get("foto_nova"):
                foto, _ = fotos.recorte(Image.open(BytesIO(_get_file(c["foto_nova"]).content)))
                pasta.mkdir(parents=True, exist_ok=True)
                buf = BytesIO(); foto.save(buf, "PNG", optimize=True)
                # o recorte vai à parte: só vira a foto se ela não trocou de novo (nem voltou à padrão) enquanto isso
                recorte, photo = f"grupos/{g['slug']}/{m['id']}-recorte.png", f"{g['slug']}/{m['id']}.png"
                _put(recorte, buf.getvalue())
                r = _post(f"/api/pc/grupos/{g['slug']}/membros/{m['id']}/foto-pronta", {"foto_nova": c["foto_nova"], "recorte": recorte, "photo": photo})
                if "valeu" not in r:   # (a nuvem de antes não sabe do recorte à parte: a foto vai no lugar dela)
                    _put(f"grupos/{photo}", buf.getvalue())
                if r.get("valeu", True):
                    _guardar_padrao(m, pasta)
                    fotos.salvar(foto, pasta / f"{m['id']}.png")
                    m["photo"], m["photo_fonte"] = photo, "escolhida no app"
            elif c.get("voltou_padrao") and "photo_padrao" in m:
                _voltar_padrao(m, pasta)
        if cloud.get("bias"):
            local["bias"] = cloud["bias"]
        else:
            local.pop("bias", None)
        local["editado"] = g["editado"]
        grupo.save(local)
        changed.append(g["slug"])
        print(f"grupo {cloud['group']}: a mudança da tela do grupo vale no próximo vídeo", flush=True)
    return changed


def files_to_send(folder) -> list:
    """os arquivos que vão para a nuvem; falta algum, ou passa do limite de um envio: erro claro, antes de enviar"""
    out = []
    for name in FILES:
        f = folder / name
        if not f.exists():
            raise FileNotFoundError(f"{folder.name}: falta {name}")
        if f.stat().st_size > MAX_BYTES:
            raise ValueError(f"{folder.name}/{name}: {f.stat().st_size / 2**20:.0f} MB, acima do limite de um envio")
        out.append(f)
    return out


class Superseded(Exception):
    """a nuvem mudou o song.json enquanto o PC refazia a música: a versão nova tem o próprio pedido, e esta não vai"""


def _cloud_adjusted(slug: str):
    """o `ajustada_em` do song.json da nuvem; `False` se a música ainda não está lá"""
    try:
        return _get_song(slug).get("ajustada_em")
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 404:
            return False
        raise


def send(folder) -> dict:
    """envia a música pronta e a põe na biblioteca; confere o tamanho de cada arquivo no ar"""
    rep = json.loads((folder / "relatorio.json").read_text(encoding="utf-8"))
    if rep.get("situacao") not in CAN_SING:
        raise ValueError(f"{folder.name}: {rep.get('situacao')}, não dá para cantar")
    song = load_song(folder / "song.json")   # o formato conferido antes de ir para a nuvem (1.1)
    # a nuvem é a dona do song.json (2.20): se ela mudou depois que o PC começou (um ajuste ou um "Desfazer" no meio),
    # o resultado do PC já está velho e não sobrescreve nada (08/11/2026: um refazer atrasado desfez um "Desfazer")
    cloud = _cloud_adjusted(folder.name)
    if cloud is not False and cloud != song.get("ajustada_em"):
        raise Superseded(f"{folder.name}: a nuvem tem outra versão ({cloud or 'sem ajuste'}); o PC fez {song.get('ajustada_em') or 'sem ajuste'}")
    # 20/11/2026: os arquivos vão ao mesmo tempo (eram um depois do outro); o tamanho de cada um conferido no ar
    from concurrent.futures import ThreadPoolExecutor

    def enviar(f: Path, path: str, conferir: bool) -> None:
        with open(f, "rb") as fh:
            _put(path, fh)
        if conferir and _size_online(path) != f.stat().st_size:
            raise IOError(f"{path}: o tamanho no ar não confere")
    envios = [(f, f"musicas/{folder.name}/{f.name}", True) for f in files_to_send(folder)]
    envios += [(where(folder), f"musicas/{folder.name}/{name}", False) for name, where in EXTRA.items() if where(folder).exists()]
    envios += [(f, f"musicas/{folder.name}/{f.name}", False) for f in sorted((config.VIDEO / "public" / "musicas" / folder.name).glob("membro-*.png"))]
    t0 = time.time()
    with ThreadPoolExecutor(6) as ex:
        for r in [ex.submit(enviar, *e) for e in envios]:
            r.result()
    print(f"enviado para a nuvem: {len(envios)} arquivo(s), {sum(e[0].stat().st_size for e in envios) / 2**20:.0f} MB em {time.time() - t0:.1f} s", flush=True)
    # 3.10: o perfil do grupo, para a tela do grupo (só na primeira vez); as fotos da escalação (3.7) já foram acima
    send_group(song["artist"])
    m = rep["musica"]
    _post("/api/pc/musica", {"slug": folder.name, "titulo": m["title"], "artista": m["artist"],
                             "itunes_id": m.get("itunes_id"), "situacao": rep["situacao"]})
    return rep


def outcome(rep: dict) -> tuple[str, str | None]:
    """o estado do pedido e o motivo, a partir do relatório do pipeline"""
    situacao = rep.get("situacao") or "erro"
    motivo = rep.get("indisponivel") or rep.get("parou_em") or (rep.get("erro") or {}).get("detalhe")
    return situacao, (str(motivo)[:500] if motivo else None)


def _keep_signaling(stop: threading.Event) -> None:
    # enquanto a música é preparada (minutos), a nuvem continua sabendo que o PC está ligado
    while not stop.wait(SIGNAL_S):
        try:
            _post("/api/pc/sinal")
        except requests.RequestException:
            pass


def _awake(on: bool) -> None:
    """o PC não dorme enquanto prepara; sem pedidos, ele dorme normalmente (só no Windows)"""
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001 if on else 0x80000000)


def _stage(p: dict, step: str) -> None:
    text, done = STAGES.get(step, (None, None))
    if text:
        try:
            # com a música, quando o pedido já tem (o You & Me): sem ela, a nuvem antiga apagava o slug do pedido
            _post(f"/api/pc/pedido/{p['id']}", {"estado": "preparando", "etapa": text, "progresso": done, "slug": p.get("slug")})
        except requests.RequestException:
            pass   # a etapa é só informação; a música continua


def blocked(motivo: str | None) -> bool:
    return bool(motivo) and "robô" in motivo


def _get_song(slug: str) -> dict:
    r = requests.get(f"{BASE}/files/musicas/{slug}/song.json", timeout=60, cookies={"aos": os.environ["APP_ACCESS_KEY"]},
                     headers={"User-Agent": config.USER_AGENT, "Cache-Control": "no-cache"})
    r.raise_for_status()
    return r.json()


def fetch_adjustments(slug: str) -> bool:
    """a nuvem é a dona do song.json (2.20): a versão dela, ajustada no celular, fica em ajustes.json na pasta da
    música, e o pipeline a põe por cima toda vez que refaz a música"""
    song = _get_song(slug)
    from .ajustes import FILE
    if not song.get("ajustada_em"):
        # a versão da nuvem não tem ajuste (um "Desfazer" voltou ao começo): os ajustes guardados no PC saem também
        (config.SONGS / slug / FILE).unlink(missing_ok=True)
        return False
    (config.SONGS / slug / FILE).write_text(json.dumps(song, ensure_ascii=False, indent=1), encoding="utf-8")
    return True


def fetch_pasted(p: dict):
    """4.6: a letra colada no app: da música (nos Ajustes) ou do pedido que não deu ("quer colar?")"""
    # primeiro a do pedido: um pedido que não deu certo já tem o nome da música, mas a letra colada nele fica no pedido
    # (12/11/2026: o PC procurava só na música, não achava, e o pedido voltava para a fila para sempre)
    paths = [f"pedidos/{p['id']}/letra_colada.txt"] + ([f"musicas/{p['slug']}/letra_colada.txt"] if p.get("slug") else [])
    for i, path in enumerate(paths):
        r = requests.get(f"{BASE}/files/{path}", timeout=60, cookies={"aos": os.environ["APP_ACCESS_KEY"]},
                         headers={"User-Agent": config.USER_AGENT, "Cache-Control": "no-cache"})
        try:
            r.raise_for_status()
            break
        except requests.HTTPError:
            if i == len(paths) - 1:
                raise
    out = config.DATA / "tmp" / f"letra-colada-{p['id']}.txt"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(r.text, encoding="utf-8")
    return out


def make_duet(p: dict) -> tuple[str, str | None]:
    """You & Me: o vídeo do dueto (só o render: o áudio é o instrumental inteiro), num processo à parte; o vídeo vai para
    a nuvem ao lado dos outros"""
    slug = p["slug"]
    # dueto:<voiceparts>:<you>[:<os outros do lado dela, separados por vírgula>] (sem o 4º pedaço: a divisão equilibrada)
    partes_tipo = p["tipo"].split(":")
    voiceparts, you = partes_tipo[1], partes_tipo[2]
    com = ["--com-voiceparts", partes_tipo[3]] if len(partes_tipo) > 3 else []
    folder = config.SONGS / slug
    if not (folder / "song.json").exists() or not (config.VIDEO / "public" / "musicas" / slug / "instrumental.m4a").exists():
        return "erro", "a música não está pronta neste computador"
    _stage(p, "vídeo")
    escolhas_do_dueto(p)
    exe, flags = python_exe()
    r = subprocess.run([exe, "-m", "app.dueto", str(folder), voiceparts, you, *com, "--video"], capture_output=True, text=True, encoding="utf-8",
                       errors="replace", creationflags=flags, cwd=config.ROOT)
    video = folder / f"video-dueto-{voiceparts}_{you}.mp4"
    if r.returncode or not video.exists():
        return "erro", (r.stderr.strip().splitlines() or ["o vídeo do dueto não saiu"])[-1][:300]
    # a divisão primeiro (o celular a mostra ao lado do vídeo), e o vídeo
    if video.with_suffix(".json").exists():
        with open(video.with_suffix(".json"), "rb") as fh:
            _put(f"musicas/{slug}/{video.with_suffix('.json').name}", fh)
    with open(video, "rb") as fh:
        _put(f"musicas/{slug}/{video.name}", fh)
    if _size_online(f"musicas/{slug}/{video.name}") != video.stat().st_size:
        return "erro", "o vídeo do dueto não chegou inteiro"
    # 19/11/2026: a voz guia do You & Me (o mesmo vídeo com o áudio guia; app/dueto.py), antes de avisar que ficou pronto
    guia = folder / f"video-comvoz-dueto-{voiceparts}_{you}.mp4"
    if guia.exists():
        with open(guia, "rb") as fh:
            _put(f"musicas/{slug}/{guia.name}", fh)
    return "pronta", None


def _fotos_lidas(p: dict) -> None:
    """19/11/2026: a nuvem fica sabendo que as escolhas dela já foram lidas para este vídeo (a tela das fotos diz que
    uma troca agora vale no próximo vídeo)"""
    try:
        _post(f"/api/pc/pedido/{p['id']}/fotos", {"lidas": True})
    except requests.RequestException:
        pass   # é só informação


def _linha_do_pipeline(p: dict, line: str) -> None:
    if line.startswith("ETAPA "):
        _stage(p, line[6:].strip())
    elif line.startswith(escolhas.LIDAS):
        _fotos_lidas(p)


def escolhas_do_dueto(p: dict) -> dict:
    """You & Me, logo antes do render: as fotos dos membros, e a do ME e a do YOU que ela escolheu. Nunca para o vídeo"""
    out = {}
    for nome, f in (("grupos", bring_groups), ("dueto", escolhas.do_dueto)):
        try:
            out[nome] = f()
        except Exception as e:
            print(f"escolhas ({nome}) não vieram: {type(e).__name__}: {e}", flush=True)
    _fotos_lidas(p)
    return out


# ---------- 19/11/2026: a pré-análise, à parte da música ----------
# As fotos do vídeo dá para escolher em ~1 min, sem esperar a música (8–66 min medidos; o vídeo é a última parte): uma
# linha à parte, num fio só dela, também para os pedidos que esperam a vez. Um pedido que não deu (site fora do ar)
# tenta de novo depois de PRE_DE_NOVO_S
PRE_S = 20
PRE_DE_NOVO_S = 10 * 60
PRE_TENTAR = {}


def pre_analises_uma_vez(stop: threading.Event | None = None) -> int:
    """uma passada pelos pedidos sem as fotos ainda (no PC, a cada PRE_S; na nuvem, uma vez a cada acordar). Quantos achou"""
    from . import pre_analise
    feitos = 0
    pedidos = requests.get(f"{BASE}/api/pc/pre-analise", headers=_headers(), timeout=60)
    pedidos = pedidos.json().get("pedidos", []) if pedidos.status_code == 200 else []
    for p in pedidos:
        if time.time() < PRE_TENTAR.get(p["id"], 0) or (stop and stop.is_set()):
            continue
        t = time.time()
        try:
            achou = pre_analise.analisar(p)
        except Exception as e:   # (iTunes ou o site de letras fora do ar: de novo daqui a pouco)
            PRE_TENTAR[p["id"]] = time.time() + PRE_DE_NOVO_S
            print(f"pré-análise {p['id']} ({p['artista']} — {p['titulo']}): {type(e).__name__}: {e}"[:300], flush=True)
            continue
        _post(f"/api/pc/pedido/{p['id']}/fotos", achou)
        print(f"pré-análise {p['id']} ({p['artista']} — {p['titulo']}): {achou} em {time.time() - t:.0f} s", flush=True)
        feitos += 1
    return feitos


def pre_analises(stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            pre_analises_uma_vez(stop)
        except requests.RequestException as e:
            print(f"pré-análise: nuvem fora de alcance ({type(e).__name__})", flush=True)
        stop.wait(PRE_S)


def prepare(p: dict) -> tuple[str, str | None]:
    # 19/11/2026: o pipeline lê as escolhas dela (fotos, capa) perto do vídeo só quando é um pedido dela
    os.environ["VP_ESCOLHAS"] = "1"
    if str(p.get("tipo") or "").startswith("dueto:") and p.get("slug"):
        # o sinal continua durante o render (antes, no "Ser um membro", o PC aparecia desligado depois de 2 min)
        stop = threading.Event()
        threading.Thread(target=_keep_signaling, args=(stop,), daemon=True).start()
        _awake(True)
        try:
            estado, motivo = make_duet(p)
        finally:
            stop.set()
            _awake(False)
        if estado == "erro":
            _avisar_papai(p, motivo)
        _post_until_sent(f"/api/pc/pedido/{p['id']}", {"estado": estado, "slug": p["slug"], "motivo": motivo})
        return estado, motivo
    if na_nuvem() and not trazer_audio(p):
        _post_until_sent(f"/api/pc/pedido/{p['id']}", {"estado": "baixar no pc", "slug": p.get("slug")})
        return "baixar no pc", None
    stop = threading.Event()
    threading.Thread(target=_keep_signaling, args=(stop,), daemon=True).start()
    _awake(True)
    _stage(p, "início")
    if p.get("tipo") in ("ajuste", "refazer") and p.get("slug"):
        # um ajuste dela, ou uma música limpa que ela quis cantar (8.1): a versão da nuvem vai para a pasta, e a música
        # é refeita com ela (o resto vem do cache; o áudio que a limpeza apagou volta do original)
        try:
            fetch_adjustments(p["slug"])
        except requests.RequestException as e:
            stop.set(); _awake(False)
            _post_until_sent(f"/api/pc/pedido/{p['id']}", {"estado": "esperando", "motivo": f"ajuste: {e}", "tentar_em_s": 120})
            return "esperando", str(e)
    # 4.6: a letra que ela colou no app vai para o pipeline (que a guarda na pasta da música)
    extra = {}
    if p.get("tipo") == "colar":
        try:
            extra = {"extra": ["--letra-colada", str(fetch_pasted(p))]}
        except requests.RequestException as e:
            stop.set(); _awake(False)
            _post_until_sent(f"/api/pc/pedido/{p['id']}", {"estado": "esperando", "motivo": f"letra colada: {e}", "tentar_em_s": 120})
            return "esperando", str(e)
    # 20/11/2026: um pedido de música nova: o vídeo só sai com o "Fazer o vídeo" dela (escolhas.confirmar_ou_parar)
    if p.get("tipo") in ("musica", "colar", None):
        os.environ["VP_PEDIDO"] = str(p["id"])
    else:
        os.environ.pop("VP_PEDIDO", None)
    try:
        rep = run_isolated(f"{p['artista']} {p['titulo']}", p["itunes_id"], video=True,
                           on_line=lambda line: _linha_do_pipeline(p, line), **extra)
    finally:
        stop.set()
        _awake(False)
    estado, motivo = outcome(rep)
    slug = rep.get("slug")
    if (rep.get("pedidos") or {}).get("YouTube"):
        WAIT["ate"] = time.time() + YOUTUBE_GAP_S
    if estado == "tentar depois" and blocked(motivo):
        # bloqueio do YouTube: o pedido volta para a fila, e a fila inteira espera (1.54)
        WAIT["ate"] = time.time() + BLOCK_WAIT_S
        _post_until_sent(f"/api/pc/pedido/{p['id']}", {"estado": "esperando", "motivo": motivo})
        return "esperando", motivo
    if estado == "tentar depois":
        n = p.get("tentativas") or 0
        if n < len(RETRY_MIN):
            _post_until_sent(f"/api/pc/pedido/{p['id']}", {"estado": "esperando", "motivo": motivo, "tentar_em_s": RETRY_MIN[n] * 60})
            return "esperando", motivo
        estado, motivo = "erro", f"desisti depois de {n + 1} tentativas: {motivo}"
        _remember(p, rep, "desistiu", motivo)
    elif estado == "erro" and rep.get("registro"):
        # o pipeline caiu sem gravar o histórico: grava aqui, para aparecer no /ama-erro (o erro inteiro está no registro)
        _remember(p, rep, "pipeline caiu", f"{motivo} ({rep['registro']})")
    if estado in CAN_SING:
        try:
            send(config.SONGS / slug)
        except Superseded as e:
            # o pedido da versão nova refaz a música; este termina sem enviar
            estado, motivo = "pronta", f"superado: {e}"
        except (OSError, ValueError, requests.RequestException) as e:
            estado, motivo = "erro", f"envio: {e}"
            _remember(p, rep, "envio", motivo)
    body = {"estado": estado, "slug": slug, "motivo": motivo}
    if estado == "erro":
        _avisar_papai(p, motivo)
    if estado == "não dá":
        # 2.23: o motivo em linguagem dela (o app mostra a frase e a saída)
        body["codigo"] = motivo_code(rep)
    _post_until_sent(f"/api/pc/pedido/{p['id']}", body)
    return estado, motivo


motivo_code = motivo.code


# o aviso ao papai de verdade (09/11/2026: o app dizia "já avisei o papai" e ninguém avisava): a bandeja liga aqui o
# aviso do ícone perto do relógio; sem bandeja (linha de comando), só o registro
AVISO_PAPAI = None


def _avisar_papai(p: dict, motivo: str | None) -> None:
    texto = f"{p.get('artista')} — {p.get('titulo')}: não deu ({(motivo or 'sem motivo')[:120]}). Veja a /papai."
    print(f"AVISO AO PAPAI: {texto}", flush=True)
    if AVISO_PAPAI:
        try:
            AVISO_PAPAI(texto)
        except Exception as e:   # o aviso nunca derruba a fila
            print(f"aviso ao papai não saiu: {e}", flush=True)


def _remember(p: dict, rep: dict, kind: str, detail: str) -> None:
    """uma falha que o pipeline não gravou vai para o histórico, e o /ama-erro mostra (2.21)"""
    history.record({**rep, "pedido": rep.get("pedido") or f"{p['artista']} {p['titulo']}", "situacao": "erro",
                    "erro": {"tipo": kind, "detalhe": detail}})


def _post_until_sent(path: str, body: dict) -> dict:
    """o resultado de uma música não se perde: sem internet, tenta de novo até a rede voltar (2.21)"""
    while True:
        try:
            return _post(path, body)
        except requests.RequestException as e:
            print(f"sem rede para avisar a nuvem ({type(e).__name__}); tento de novo em {IDLE_S} s", flush=True)
            time.sleep(IDLE_S)


def trazer_audio(p: dict) -> bool:
    """20/11/2026, na nuvem: o áudio que o PC baixou (pedidos/<id>/audio/) vai para a pasta da música. True se a pasta
    tem o áudio e a escolha (o pipeline reaproveita); False se a música precisa que o PC baixe"""
    if not p.get("slug"):
        return False
    # a pasta pela mesma regra do pipeline (outra música de mesmo nome já na nuvem: <slug>-<id do iTunes>)
    from . import official
    from .identity import pasta_da_musica
    meta = official.itunes_track(int(p["itunes_id"])) if p.get("itunes_id") else None
    slug = pasta_da_musica(config.SONGS, meta) if meta else p["slug"]
    pasta = config.SONGS / slug
    for nome in baixador.ARQUIVOS:
        try:
            r = _get_file(f"pedidos/{p['id']}/audio/{nome}")
        except requests.HTTPError:
            continue
        pasta.mkdir(parents=True, exist_ok=True)
        (pasta / nome).write_bytes(r.content)
    return (pasta / "audio.m4a").exists() and (pasta / "escolha.json").exists()


class NuvemDoPC(baixador.Nuvem):
    """as rotas do PC (o segredo de envio) para o baixador"""

    def pedidos(self):
        r = requests.get(f"{BASE}/api/pc/baixar", headers=_headers(), timeout=60)
        r.raise_for_status()
        return r.json().get("pedidos") or []

    def pegar(self, pid):
        return bool(_post(f"/api/pc/pedido/{pid}/pegar").get("ok"))

    def nao_da(self, pid, motivo):
        _post_until_sent(f"/api/pc/pedido/{pid}", {"estado": "não dá", "motivo": motivo, "codigo": "sem_oficial"})

    def enviar(self, pid, nome, arquivo):
        with open(arquivo, "rb") as f:
            _put(f"pedidos/{pid}/audio/{nome}", f)

    def pronto(self, pid, slug):
        _post(f"/api/pc/pedido/{pid}/audio", {"slug": slug})


def baixar_pendentes() -> int:
    """20/11/2026 (PREPARO=nuvem): o PC só baixa o áudio das músicas novas (o YouTube não deixa a nuvem baixar), pelo
    mesmo baixador de qualquer computador (app/baixador.py): numa pasta temporária, apagada depois do envio"""
    return baixador.atender(NuvemDoPC())


def limpar_descartados() -> int:
    """20/11/2026: as músicas que ela descartou antes do vídeo: a pasta de trabalho e a do vídeo saem deste computador (ou
    do volume da nuvem), e a nuvem fica sabendo. Só de música fora da biblioteca (o Worker só lista essas)"""
    import shutil
    r = requests.get(f"{BASE}/api/pc/descartados", headers=_headers(), timeout=60)
    feitos = 0
    for p in (r.json().get("pedidos") or []) if r.status_code == 200 else []:
        slug = str(p.get("slug") or "")
        if not slug or "/" in slug or "\\" in slug or slug.startswith("."):
            continue
        for pasta in (config.SONGS / slug, config.VIDEO / "public" / "musicas" / slug):
            shutil.rmtree(pasta, ignore_errors=True)
        _post(f"/api/pc/descartados/{p['id']}/limpo")
        print(f"descartada: {slug} apagada", flush=True)
        feitos += 1
    return feitos


def ciclo_da_nuvem() -> int:
    """20/11/2026: a fila na nuvem (o Modal chama quando o Worker acorda): o mesmo ciclo do PC, até não haver mais nada;
    depois o contêiner sai (nada fica ligado). Quantos pedidos preparou"""
    feitos = 0
    limpar_descartados()
    bring_marks()
    bring_events()
    bring_theme()
    while True:
        bring_groups()
        make_covers()
        if not once():
            return feitos
        feitos += 1


def ciclos_ate_acabar(estado) -> int:
    """20/11/2026: a fila da nuvem roda o ciclo até acabar, e confere, já marcada como parada, se um acordar chegou no
    fim (o acordar que a via "já rodando" marca "de_novo"): antes, o áudio que chegava bem quando a fila saía esperava o
    cron (de 5 a 10 min). `estado` é o Dict do Modal (aqui, qualquer dicionário)"""
    import time as _t
    feitos = 0
    while True:
        estado.pop("de_novo", None)
        feitos += ciclo_da_nuvem()
        estado.pop("fila", None)
        if not estado.get("de_novo"):
            return feitos
        estado["fila"] = _t.time()


def once() -> dict | None:
    if time.time() < WAIT["ate"]:
        _post("/api/pc/sinal")   # esperando o intervalo do YouTube: continua ligado, sem pegar pedido
        return None
    p = _post("/api/pc/proximo").get("pedido")
    if p:
        print(f"pedido {p['id']}: {p['artista']} — {p['titulo']}", flush=True)
        estado, motivo = prepare(p)
        print(f"  {estado}{f' ({motivo})' if motivo else ''}", flush=True)
    return p


def songs_that_matter() -> list[tuple[str, str]]:
    """(grupo, música) da biblioteca e da fila: as que a atualização diária da LRCLIB consulta"""
    r = requests.get(f"{BASE}/api/musicas", cookies={"aos": os.environ["APP_ACCESS_KEY"]}, headers={"User-Agent": config.USER_AGENT}, timeout=60)
    r.raise_for_status()
    d = r.json()
    return [(m["artista"], m["titulo"]) for m in d["musicas"] + d["pedidos"]]


def daily() -> None:
    """a atualização da LRCLIB, na primeira vez no dia; fora do ar, tenta de novo depois de LRCLIB_RETRY_S"""
    if time.time() < DAILY["proxima"] or not lrclib_diario.due():
        return
    try:
        print(f"LRCLIB do dia: {lrclib_diario.run(songs_that_matter())}", flush=True)
    except (requests.RequestException, OSError) as e:
        DAILY["proxima"] = time.time() + LRCLIB_RETRY_S
        print(f"LRCLIB do dia: tento de novo mais tarde ({e})", flush=True)


def bring_marks() -> int:
    """2.19: as marcas do "Tá estranho" feitas no celular entram no histórico do PC (1.47)"""
    r = requests.get(f"{BASE}/api/pc/marcas", headers=_headers(), timeout=60)
    r.raise_for_status()
    marks = r.json().get("marcas") or []
    if marks:
        _post("/api/pc/marcas/trazidas", {"ids": history.record_marks(marks)})
        print(f"marcas do Tá estranho trazidas: {len(marks)}", flush=True)
    return len(marks)


def bring_theme() -> str:
    """5.2: o tema escolhido no celular, para o próximo vídeo que o PC fizer"""
    r = requests.get(f"{BASE}/api/pc/tema", headers=_headers(), timeout=60)
    r.raise_for_status()
    theme = r.json().get("tema") or tema.DEFAULT
    if tema.save(theme):
        print(f"tema do vídeo: {theme}", flush=True)
    return theme


def make_covers() -> int:
    """7.2: as gravações do "Gravar meu cover" que chegaram: baixa, monta o cover num processo à parte (a separação
    usa a GPU, e a memória volta ao sistema no fim) e devolve o MP4 à nuvem; o que não deu volta com o motivo"""
    r = requests.get(f"{BASE}/api/pc/gravacoes", headers=_headers(), timeout=60)
    r.raise_for_status()
    done = 0
    for g in r.json().get("gravacoes") or []:
        folder = config.SONGS / g["slug"]
        # You & Me: gravada por cima de um dueto (o nome do arquivo diz qual: <hora>-microfone~dueto-<voiceparts>_<you>.webm)
        par = re.search(r"~dueto-([a-z0-9-]+_[a-z0-9-]+)\.", g["chave"])
        base = folder / (f"video-dueto-{par[1]}.mp4" if par else "video-karaoke.mp4")
        if par and not base.exists() and (folder / "song.json").exists():
            exe, flags = python_exe()   # o dueto foi limpo daqui: faz de novo
            subprocess.run([exe, "-m", "app.dueto", str(folder), *par[1].split("_", 1), "--video"], cwd=config.ROOT, capture_output=True, creationflags=flags)
        if not base.exists():
            _post(f"/api/pc/gravacoes/{g['id']}/montada", {"erro": "a música não está pronta neste computador"})
            continue
        covers = folder / "covers"; covers.mkdir(exist_ok=True)
        rec = covers / Path(g["chave"]).name
        got = requests.get(f"{BASE}/files/{g['chave']}", timeout=600, cookies={"aos": os.environ["APP_ACCESS_KEY"]}, headers={"User-Agent": config.USER_AGENT})
        got.raise_for_status()
        rec.write_bytes(got.content)
        exe, flags = python_exe()
        args = [exe, "-m", "app.cover", str(folder), str(rec), g["tipo"]] + ([str(g["inicio_s"])] if g["inicio_s"] is not None else []) \
            + (["--dueto", par[1]] if par else [])
        p = subprocess.run(args, cwd=config.ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           env={**os.environ, "PYTHONIOENCODING": "utf-8"}, creationflags=flags)
        out = covers / f"{rec.stem}-cover.mp4"
        if p.returncode or not out.exists():
            print(f"cover {g['id']} não montou: {p.stderr[-500:]}", flush=True)
            _post(f"/api/pc/gravacoes/{g['id']}/montada", {"erro": "não consegui montar"})
            continue
        key = f"gravacoes/{g['slug']}/{out.name}"
        with out.open("rb") as f:
            _put(key, f)
        _post(f"/api/pc/gravacoes/{g['id']}/montada", {"cover": key})
        result = next((line for line in reversed(p.stdout.splitlines()) if line.startswith("{")), "{}")
        print(f"cover montado: {g['slug']} {result}", flush=True)
        done += 1
    return done


def bring_events() -> int:
    """2.24: o que ela fez no celular entra no histórico do PC (1.47), ligado à música e à versão"""
    r = requests.get(f"{BASE}/api/pc/eventos", headers=_headers(), timeout=60)
    r.raise_for_status()
    events = r.json().get("eventos") or []
    if events:
        _post("/api/pc/eventos/trazidos", {"ids": history.record_events(events)})
        print(f"eventos do celular trazidos: {len(events)}", flush=True)
    return len(events)


def loop_so_baixar(stop: threading.Event) -> None:
    """20/11/2026, PREPARO=nuvem: a nuvem prepara tudo; o PC, ligado, só baixa o áudio das músicas novas"""
    print("preparo na nuvem: este computador só baixa o áudio das músicas novas", flush=True)
    print(ytdlp.daily(force=True), flush=True)
    while not stop.is_set():
        try:
            if text := ytdlp.daily():
                print(text, flush=True)
            if not baixar_pendentes():
                stop.wait(baixador.ESPERA_S)   # (20/11/2026: a música nova começa a baixar em até 5 s, e não 30)
        except requests.RequestException as e:
            print(f"nuvem fora de alcance: {e}", flush=True)
            stop.wait(IDLE_S)


def loop(stop: threading.Event) -> None:
    if config.preparo() == "nuvem":
        return loop_so_baixar(stop)
    # o PC acabou de ligar: o que ficou pela metade volta para a fila na hora (2.4)
    print(f"retomados: {_post('/api/pc/retomar').get('retomados', 0)}", flush=True)
    print(ytdlp.daily(force=True), flush=True)   # 2.14: a cada início, e depois uma vez por dia, entre músicas
    threading.Thread(target=pre_analises, args=(stop,), daemon=True).start()   # 19/11/2026: as fotos, à parte
    while not stop.is_set():
        try:
            if text := ytdlp.daily():
                print(text, flush=True)
            daily()
            limpar_descartados()
            bring_marks()
            bring_events()
            bring_theme()
            bring_groups()
            make_covers()
            # 8.1: uma vez por semana, os WAV das músicas paradas e os vídeos já salvos na galeria
            if (r := limpeza.run(BASE, _post)) is not None:
                print(f"limpeza: {r['mb_liberados']} MB do PC ({len(r['wav_apagados'])} WAV), {len(r['nuvem'])} música(s) na nuvem", flush=True)
            if not once():
                stop.wait(IDLE_S)
        except requests.RequestException as e:
            # sem internet ou nuvem fora do ar: tenta de novo depois, sem perder nada
            print(f"nuvem fora de alcance: {e}", flush=True)
            stop.wait(IDLE_S)


def main():
    args = sys.argv[1:]
    if args[:1] == ["--enviar"] and len(args) == 2:
        rep = send(config.SONGS / args[1])
        print(f"na biblioteca: {rep['musica']['title']} — {rep['musica']['artist']} ({rep['situacao']})")
    elif args == ["--uma-vez"]:
        _post("/api/pc/retomar")
        if not once():
            print("nenhum pedido na fila")
    elif not args:
        print("esperando pedidos (Ctrl+C para parar)", flush=True)
        loop(threading.Event())
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
