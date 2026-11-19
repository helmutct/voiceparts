"""Fotos dos membros (3.4): a foto de cada membro vem da página dele na Wikipédia em inglês (pela API do MediaWiki; as
fotos são do Wikimedia Commons, com licença livre, e o arquivo de origem fica no perfil), recortada no rosto, e vai para
o perfil do grupo. O Kpop Wiki, previsto antes, recusa o download das imagens a robôs (403), e isso não se contorna.
Membro que já tem foto não é buscado de novo (a foto trocada por ela, na 3.10, fica). Um pedido por vez, com pausa,
como pede a etiqueta do MediaWiki.

19/11/2026 (o vídeo branco): as fotos ficam lado a lado numa faixa no alto do vídeo, em colunas de larguras diferentes
(quem canta se alarga), com `object-fit: cover`. Por isso a foto é um quadrado de 720 px, sem círculo e sem
transparência, com o rosto ocupando ~32% do lado e um pouco acima do meio (o centro do rosto a ~42% do alto): numa
coluna estreita ou larga, o rosto continua na foto. A tela do app que quer a foto redonda arredonda com CSS.

uso: uv run python -m app.fotos "<grupo>"
     uv run python -m app.fotos --refazer-todas [--sem-enviar]   (as fotos de todos os perfis, de novo, no formato novo)
"""
import io
import json
import os
import re
import sys
import time

import requests
from PIL import Image, ImageOps

from . import config, grupo, net

API = "https://en.wikipedia.org/w/api.php"
COMMONS = "https://commons.wikimedia.org/w/api.php"
THUMB = 1200   # a miniatura do servidor basta para um recorte de 720 px
SIZE = 720
# o rosto ocupa ROSTO do lado do quadrado, com o centro a ROSTO_Y do alto
ROSTO = 0.32
ROSTO_Y = 0.42
PAUSA_S = 1.0
# a largura pedida ao Commons quando a foto é buscada de novo pelo arquivo de origem
REFAZER_LARGURA = 1000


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


def recorte(img: Image.Image) -> tuple[Image.Image, bool]:
    """o quadrado de SIZE px com o rosto em ROSTO do lado, o centro dele a ROSTO_Y do alto (sem círculo, sem
    transparência: o vídeo põe a foto em colunas de larguras diferentes). Sem rosto achado, o quadrado de cima no
    centro (fotos oficiais são retratos). Devolve (imagem RGB, achou o rosto)"""
    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA", "P", "PA"):
        # uma foto com transparência (um PNG recortado) fica sobre branco, o fundo do vídeo
        img = img.convert("RGBA"); fundo = Image.new("RGBA", img.size, (255, 255, 255, 255)); fundo.alpha_composite(img); img = fundo
    img = img.convert("RGB")
    f = face_box(img)
    if f:
        cx, cy, s = f
        side = min(round(s / ROSTO), img.width, img.height)
        left, top = cx - side // 2, round(cy - ROSTO_Y * side)
    else:
        side = min(img.width, img.height); left, top = (img.width - side) // 2, 0
    left = min(max(left, 0), img.width - side)
    top = min(max(top, 0), img.height - side)
    return img.crop((left, top, left + side, top + side)).resize((SIZE, SIZE), Image.LANCZOS), bool(f)


def do_circulo(img: Image.Image) -> Image.Image:
    """a foto redonda de antes (fundo transparente): o quadrado inscrito no círculo, em SIZE px. Uma foto que já é
    quadrada (sem os cantos transparentes) fica como está"""
    img = img.convert("RGBA")
    if img.getpixel((0, 0))[3] > 0:
        return img.convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)
    w = img.width; lado = w / 2 ** 0.5; m = (w - lado) / 2
    return img.crop((round(m), round(m), round(m + lado), round(m + lado))).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)


def salvar(foto: Image.Image, path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    foto.save(path, optimize=True)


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
            foto, rosto = recorte(Image.open(io.BytesIO(r.content)))
            if rosto:   # foto sem rosto achado (de costas, de longe, um autógrafo) não serve
                done = (foto, c["fonte"]); break
        if not done:
            out[m["id"]] = "sem foto com rosto na Wikipédia nem no Commons"; continue
        salvar(done[0], pasta / f"{m['id']}.png")
        m["photo"] = f"{grupo.slug(group)}/{m['id']}.png"
        m["photo_fonte"] = done[1]
        out[m["id"]] = f"ok ({done[1]})"
    grupo.save(profile)
    return out


# ---------- 19/11/2026: as fotos de antes (redondas, 512 px) refeitas no formato novo ----------

def arquivo_da_fonte(fonte: str | None) -> str | None:
    """o arquivo de origem guardado no perfil: "Gaeul (singer) (Wikipédia), File:Gaeul.png" → "File:Gaeul.png";
    "File:SIEUN (STAYC) 220430.jpg (Wikimedia Commons)" → "File:SIEUN (STAYC) 220430.jpg"; foto dela (sem arquivo): None"""
    m = re.search(r"File:(.+?\.(?:jpe?g|png|webp|tiff?|gif))(?=\s*(?:\(Wikimedia Commons\))?\s*$)", fonte or "", re.I)
    return f"File:{m.group(1)}" if m else None


def baixar_da_fonte(arquivo: str) -> bytes:
    """o arquivo de origem de novo, na largura REFAZER_LARGURA (pelo Commons; um arquivo que só existe na Wikipédia em
    inglês, pela API dela)"""
    for api in (COMMONS, API):
        pages = _query(api, titles=arquivo, prop="imageinfo", iiprop="url", iiurlwidth=REFAZER_LARGURA).get("query", {}).get("pages", {})
        info = next((p["imageinfo"][0] for p in pages.values() if p.get("imageinfo")), None)
        if info:
            time.sleep(PAUSA_S)
            r = requests.get(info.get("thumburl") or info["url"], headers={"User-Agent": config.USER_AGENT}, timeout=60)
            r.raise_for_status()
            return r.content
    raise FileNotFoundError(f"{arquivo} não está no Commons nem na Wikipédia")


def refazer_foto(path, fonte: str | None) -> str:
    """refaz uma foto do perfil no formato novo: pelo arquivo de origem, ou (foto escolhida por ela, ou a origem
    sumiu) pelo quadrado dentro do círculo da foto de antes. Devolve como foi ("fonte" ou "círculo")"""
    arq = arquivo_da_fonte(fonte)
    if arq:
        try:
            foto, rosto = recorte(Image.open(io.BytesIO(baixar_da_fonte(arq))))
            if rosto:
                salvar(foto, path)
                return "fonte"
        except (net.Unavailable, requests.RequestException, FileNotFoundError, OSError) as e:
            print(f"  {path.name}: {arq} não veio ({type(e).__name__}: {str(e)[:80]}); fica o quadrado da foto de antes", flush=True)
    salvar(do_circulo(Image.open(path)), path)
    return "círculo"


def refazer_todas(enviar: bool = True) -> dict:
    """todas as fotos de todos os perfis no formato novo. Com `enviar`, a cópia da nuvem também (a nuvem guarda as fotos
    em grupos/<caminho>, o mesmo do PC; só dos grupos que a nuvem já tem: os outros vão inteiros no primeiro envio)"""
    conta = {"perfis": 0, "fotos": 0, "fonte": 0, "círculo": 0, "sem foto": 0, "falhas": 0, "enviadas": 0}
    prep = None
    if enviar:
        from . import preparador as prep
    for f in sorted(grupo.folder().glob("*.json")):
        profile = json.loads(f.read_text(encoding="utf-8"))
        conta["perfis"] += 1
        na_nuvem = bool(prep) and prep.tem_na_nuvem(f"grupos/{grupo.slug(profile['group'])}.json")
        for m in profile["members"]:
            # a foto de agora e, se ela trocou, a do app (photo_padrao), guardada para o "Voltar à padrão"
            fotos = [(m.get("photo"), m.get("photo_fonte"))] + ([(m["photo_padrao"], m.get("photo_padrao_fonte"))] if m.get("photo_padrao") else [])
            for caminho, fonte in fotos:
                if not caminho or not (grupo.folder() / caminho).exists():
                    conta["sem foto"] += 1
                    continue
                try:
                    como = refazer_foto(grupo.folder() / caminho, fonte)
                except Exception as e:   # uma foto que não deu não para as outras
                    conta["falhas"] += 1
                    print(f"  {caminho}: {type(e).__name__}: {e}", flush=True)
                    continue
                conta["fotos"] += 1; conta[como] += 1
                print(f"{profile['group']} {caminho}: {como}", flush=True)
                if na_nuvem:
                    with open(grupo.folder() / caminho, "rb") as fh:
                        prep._put(f"grupos/{caminho}", fh)
                    conta["enviadas"] += 1
    return conta


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1:2] == ["--refazer-todas"]:
        enviar = "--sem-enviar" not in sys.argv and bool(os.environ.get("APP_UPLOAD_SECRET"))
        print(json.dumps(refazer_todas(enviar=enviar), ensure_ascii=False))
        return
    for k, v in fetch(sys.argv[1]).items():
        print(f"{k}: {v}")


if __name__ == "__main__":
    main()
