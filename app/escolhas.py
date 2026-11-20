"""As escolhas dela para as fotos do vídeo (19/11/2026), lidas pelo PC logo antes do vídeo: escolher nunca atrasa nada.

- As fotos dos membros (valem para todas as músicas do grupo): a tela do grupo e a das fotos trocam na nuvem, e o
  `preparador.bring_groups` traz (recorta no rosto; "Voltar à padrão" volta a foto do app).
- You & Me: a foto do ME e a do YOU (valem em todos os You & Me) vão para data/dueto/me.jpg e data/dueto/you.jpg,
  recortadas no rosto (app/dueto.py usa essas); quando ela volta à padrão, o arquivo daqui sai.
- A capa de uma música sem membros (só dessa música) vai para data/songs/<música>/capa-nova.jpg, e a capa quadrada do
  vídeo (video/public/musicas/<música>/capa.jpg) sai dela; quando ela volta à padrão, a capa quadrada volta à do álbum.

No pipeline, só quando o preparador pede (VP_ESCOLHAS=1): uma música refeita à mão ou na regressão não vai à nuvem.
"""
import hashlib
import json
import os
import time
from io import BytesIO
from pathlib import Path

import requests

from . import config, palco

# o pipeline imprime esta linha quando leu as escolhas: o preparador avisa a nuvem (uma troca depois disso vale no
# próximo vídeo, e a tela das fotos diz isso)
LIDAS = "ESCOLHAS lidas"


def ligadas() -> bool:
    return os.environ.get("VP_ESCOLHAS") == "1"


def _app_get(path: str):
    """uma rota do app (com a chave do app, como o celular); None se a nuvem não tem a rota ou a música (404)"""
    from .preparador import BASE

    r = requests.get(f"{BASE}{path}", timeout=60, cookies={"aos": os.environ["APP_ACCESS_KEY"]},
                     headers={"User-Agent": config.USER_AGENT, "Cache-Control": "no-cache"})
    if r.status_code == 404:
        return None
    r.raise_for_status()
    return r.json()


def _baixar(chave: str) -> bytes:
    from .preparador import _get_file
    return _get_file(chave).content


def _marca(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def do_dueto() -> dict:
    """a foto do ME e a do YOU que ela escolheu, recortadas no rosto, em data/dueto/; as que ela voltou à padrão saem"""
    from PIL import Image

    from . import fotos

    estado = _app_get("/api/dueto/fotos")
    if estado is None:   # (a nuvem de antes, sem as fotos do You & Me: nada muda aqui)
        return {}
    pasta = config.DATA / "dueto"
    marca = pasta / "fotos.json"
    antes, out = _marca(marca), {}
    for lado in ("me", "you"):
        e, f = estado.get(lado), pasta / f"{lado}.jpg"
        if e:
            if antes.get(lado) == e["quando"] and f.exists():
                out[lado] = "a mesma"; continue
            foto, _ = fotos.recorte(Image.open(BytesIO(_baixar(e["chave"]))))
            pasta.mkdir(parents=True, exist_ok=True)
            foto.save(f, quality=92)
            antes[lado] = e["quando"]; out[lado] = "nova"
        else:
            if f.exists():
                f.unlink(); out[lado] = "voltou à padrão"
            antes.pop(lado, None)
    if pasta.exists():
        marca.write_text(json.dumps(antes), encoding="utf-8")
    return out


def da_capa(slug: str) -> str | None:
    """a capa que ela escolheu para esta música, em data/songs/<música>/capa-nova.jpg (ou fora, se ela voltou à padrão)"""
    from PIL import Image, ImageOps

    estado = _app_get(f"/api/musicas/{slug}/capa")
    if estado is None:
        return None
    pasta = config.SONGS / slug
    f, marca = pasta / "capa-nova.jpg", pasta / "capa-nova.json"
    nova = estado.get("nova")
    if not nova:
        if f.exists():
            f.unlink(); marca.unlink(missing_ok=True)
            return "voltou à padrão"
        return None
    if _marca(marca).get("quando") == nova["quando"] and f.exists():
        return "a mesma"
    img = ImageOps.exif_transpose(Image.open(BytesIO(_baixar(nova["chave"])))).convert("RGB")
    pasta.mkdir(parents=True, exist_ok=True)
    img.save(f, quality=92)
    marca.write_text(json.dumps({"quando": nova["quando"]}), encoding="utf-8")
    return "nova"


def capa_do_video(folder: Path, pub: Path) -> bool:
    """a capa quadrada do vídeo (pub/capa.jpg): a que ela escolheu, ou a do álbum. A do álbum também fica à parte
    (capa-padrao.jpg, para a tela das fotos mostrar a padrão). Devolve se a capa do vídeo mudou (a paleta sai dela)"""
    original, nova = folder / "capa.jpg", folder / "capa-nova.jpg"
    marca = pub / "capa-escolhida.json"
    if original.exists() and not (pub / "capa-padrao.jpg").exists():
        pub.mkdir(parents=True, exist_ok=True)
        palco.capa_quadrada(original, pub / "capa-padrao.jpg")
    if nova.exists():
        h = hashlib.sha1(nova.read_bytes()).hexdigest()
        if _marca(marca).get("sha1") == h and (pub / "capa.jpg").exists():
            return False
        pub.mkdir(parents=True, exist_ok=True)
        palco.capa_quadrada(nova, pub / "capa.jpg")
        marca.write_text(json.dumps({"sha1": h}), encoding="utf-8")
        return True
    if marca.exists():   # ela voltou à padrão: a capa do álbum de novo
        marca.unlink()
        if original.exists():
            palco.capa_quadrada(original, pub / "capa.jpg")
        else:
            (pub / "capa.jpg").unlink(missing_ok=True)
        return True
    return False


# 20/11/2026: ela escolhe tudo no começo (a tela Montar o vídeo), enquanto a música já é preparada; o vídeo espera o
# "Pronto ✨" dela até este tanto, e depois sai com o que estiver escolhido (sair da tela já vale como Pronto)
ESPERA_PRONTO_S = 5 * 60
CONFERE_S = 5


def esperar_o_pronto(espera_s: float = ESPERA_PRONTO_S) -> float | None:
    """o pedido de música nova (VP_PEDIDO, que o preparador passa): espera ela tocar em Pronto; quantos segundos esperou
    (None: não é pedido dela, ou a nuvem não respondeu)"""
    pid = os.environ.get("VP_PEDIDO")
    if not pid:
        return None
    from .preparador import BASE, _headers
    t0 = time.monotonic()
    while True:
        try:
            r = requests.get(f"{BASE}/api/pc/pedido/{pid}/fotos", headers=_headers(), timeout=30)
            if r.status_code != 200 or ((r.json().get("fotos") or {}).get("confirmado")):
                return round(time.monotonic() - t0, 1)
        except (requests.RequestException, ValueError):
            return None
        if time.monotonic() - t0 >= espera_s:
            return round(time.monotonic() - t0, 1)
        time.sleep(CONFERE_S)


def antes_do_video(slug: str) -> dict:
    """no pipeline, perto do vídeo: o Pronto dela, as fotos dos membros (todos os grupos mudados) e a capa desta música.
    Nunca para a música: o que não deu fica no relatório, e o vídeo sai com o que já estava aqui"""
    if not ligadas():
        return {}
    out = {"esperou_o_pronto_s": esperar_o_pronto()}
    try:
        from .preparador import bring_groups
        out["grupos"] = bring_groups()
    except Exception as e:
        out["grupos_erro"] = f"{type(e).__name__}: {e}"[:200]
    try:
        out["capa"] = da_capa(slug)
    except Exception as e:
        out["capa_erro"] = f"{type(e).__name__}: {e}"[:200]
    print(LIDAS, flush=True)
    return out
