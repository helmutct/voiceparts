"""Fotos dos membros (3.4): a foto de cada membro vem da página dele na Wikipédia em inglês (pela API do MediaWiki; as
fotos são do Wikimedia Commons, com licença livre, e o arquivo de origem fica no perfil), recortada redonda e centrada
no rosto, e vai para o perfil do grupo. O Kpop Wiki, previsto antes, recusa o download das imagens a robôs (403), e
isso não se contorna. Membro que já tem foto não é buscado de novo (a foto trocada por ela, na 3.10, fica). Um pedido
por vez, com pausa, como pede a etiqueta do MediaWiki.

uso: uv run python -m app.fotos "<grupo>"
"""
import io
import re
import sys
import time

import requests
from PIL import Image, ImageDraw, ImageOps

from . import config, grupo, net

API = "https://en.wikipedia.org/w/api.php"
COMMONS = "https://commons.wikimedia.org/w/api.php"
THUMB = 1200   # a miniatura do servidor basta para um recorte de 512 px
SIZE = 512
PAUSA_S = 1.0


def _query(api: str = API, **params) -> dict:
    time.sleep(PAUSA_S)
    return net.get_json("wikipedia", api, {"action": "query", "format": "json", **params})[0]


def _base(title: str) -> str:
    """o nome da página sem o "(…)": "Karina (South Korean singer)" → Karina"""
    return grupo.key(re.sub(r"\s*\([^)]*\)\s*$", "", title))


def _is_name(title: str, name: str) -> bool:
    """o título da página é o membro: o nome igual ("Karina (South Korean singer)"), ou o nome artístico dentro do
    nome civil ("Kim Chae-won" para Chaewon, "Miyawaki Sakura" para Sakura), em nomes de 4 letras ou mais"""
    b, n = _base(title), grupo.key(name)
    return b == n or (len(n) >= 4 and n in b and len(re.sub(r"\s*\([^)]*\)\s*$", "", title).split()) <= 3)


def wikipedia(name: str, group: str) -> list[dict]:
    """a página do membro na Wikipédia, se o título é o nome dele e a introdução fala do grupo"""
    pages = _query(generator="search", gsrsearch=f"{name} {group}", gsrlimit=6, prop="pageimages|extracts", piprop="thumbnail|name",
                   pithumbsize=THUMB, exintro=1, explaintext=1, exlimit=6).get("query", {}).get("pages", {})
    return [{"url": p["thumbnail"]["source"], "fonte": f"{p['title']} (Wikipédia), File:{p.get('pageimage', '')}"}
            for p in sorted(pages.values(), key=lambda p: p["index"])
            if "thumbnail" in p and _is_name(p["title"], name) and grupo.key(group) in grupo.key(p.get("extract", ""))]


def commons(name: str, group: str, others: list[str]) -> list[dict]:
    """reserva (membro sem página): fotos do Wikimedia Commons com o nome do membro e o do grupo no nome do arquivo, e
    nenhum outro membro (foto do grupo não serve)"""
    hits = _query(COMMONS, list="search", srsearch=f"{group} {name}", srnamespace=6, srlimit=10).get("query", {}).get("search", [])
    want, g = grupo.key(name), grupo.key(group)
    titles = []
    for h in hits:
        t = h["title"]; w = {grupo.key(x) for x in re.findall(r"[^\W_]+", t[5:].rsplit(".", 1)[0])}
        if (re.search(r"\.(jpe?g|png)$", t, re.I) and want in w and (g in w or g in grupo.key(t))
                and not w & {grupo.key(o) for o in others} and "signature" not in t.lower()):
            titles.append(t)
    if not titles:
        return []
    pages = _query(COMMONS, titles="|".join(titles[:3]), prop="imageinfo", iiprop="url", iiurlwidth=THUMB).get("query", {}).get("pages", {})
    by = {p["title"]: p["imageinfo"][0].get("thumburl") or p["imageinfo"][0]["url"] for p in pages.values() if p.get("imageinfo")}
    return [{"url": by[t], "fonte": f"{t} (Wikimedia Commons)"} for t in titles[:3] if t in by]


def face_box(img: Image.Image) -> tuple[int, int, int] | None:
    """centro e tamanho do rosto (o detector clássico do OpenCV), ou None. Entre vários achados, vale o que tem olhos
    na metade de cima (estampa e botão de roupa às vezes passam por rosto) e, no empate, o mais alto da foto"""
    import cv2
    import numpy as np

    small = img.convert("L"); scale = 800 / max(small.size)
    small = small.resize((round(small.width * scale), round(small.height * scale)))
    det = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    faces = det.detectMultiScale(np.array(small), scaleFactor=1.05, minNeighbors=6, minSize=(30, 30))
    if not len(faces):
        return None
    eyes = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_eye.xml")
    arr = np.array(small)
    has_eyes = lambda f: len(eyes.detectMultiScale(arr[f[1]:f[1] + f[3] // 2, f[0]:f[0] + f[2]], 1.1, 4, minSize=(f[2] // 10, f[2] // 10))) > 0
    x, y, w, h = min(faces, key=lambda f: (not has_eyes(f), f[1]))
    return round((x + w / 2) / scale), round((y + h / 2) / scale), round(max(w, h) / scale)


def round_crop(img: Image.Image) -> tuple[Image.Image, bool]:
    """recorte quadrado com o rosto no centro (o rosto ocupa ~45% do lado), em círculo com fundo transparente; sem
    rosto achado, o terço de cima no centro (fotos oficiais são retratos). Devolve (imagem, achou o rosto)"""
    img = ImageOps.exif_transpose(img).convert("RGB")
    f = face_box(img)
    if f:
        cx, cy, s = f
        side = min(round(s / 0.45), img.width, img.height)
    else:
        side = min(img.width, img.height); cx, cy = img.width // 2, side // 2
    left = min(max(cx - side // 2, 0), img.width - side)
    top = min(max(cy - side // 2, 0), img.height - side)
    sq = img.crop((left, top, left + side, top + side)).resize((SIZE, SIZE), Image.LANCZOS)
    mask = Image.new("L", (SIZE * 4, SIZE * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, SIZE * 4 - 1, SIZE * 4 - 1), fill=255)
    out = sq.convert("RGBA"); out.putalpha(mask.resize((SIZE, SIZE), Image.LANCZOS))
    return out, bool(f)


def fetch(group: str) -> dict:
    """busca a foto dos membros sem foto e grava no perfil. Devolve o que aconteceu com cada um"""
    profile = grupo.load(group)
    if not profile:
        raise ValueError(f"o grupo {group!r} não tem perfil")
    pasta = grupo.folder() / grupo.slug(group)
    out = {}
    for m in profile["members"]:
        if m.get("photo") and (grupo.folder() / m["photo"]).exists():
            out[m["id"]] = "já tinha"; continue
        others = [o["name"] for o in profile["members"] if o is not m]
        done = None
        for c in wikipedia(m["name"], profile["group"]) or commons(m["name"], profile["group"], others):
            time.sleep(PAUSA_S)
            r = requests.get(c["url"], headers={"User-Agent": config.USER_AGENT}, timeout=60)
            r.raise_for_status()
            foto, rosto = round_crop(Image.open(io.BytesIO(r.content)))
            if rosto:   # foto sem rosto achado (de costas, de longe, um autógrafo) não serve
                done = (foto, c["fonte"]); break
        if not done:
            out[m["id"]] = "sem foto com rosto na Wikipédia nem no Commons"; continue
        pasta.mkdir(parents=True, exist_ok=True)
        done[0].save(pasta / f"{m['id']}.png")
        m["photo"] = f"{grupo.slug(group)}/{m['id']}.png"
        m["photo_fonte"] = done[1]
        out[m["id"]] = f"ok ({done[1]})"
    grupo.save(profile)
    return out


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    for k, v in fetch(sys.argv[1]).items():
        print(f"{k}: {v}")


if __name__ == "__main__":
    main()
