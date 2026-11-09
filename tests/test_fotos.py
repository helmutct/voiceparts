"""3.4: fotos dos membros: achar a página e o arquivo certos, e o recorte redondo."""
from PIL import Image

from app import fotos


def test_titulo_da_pagina_e_o_membro():
    assert fotos._is_name("Karina (South Korean singer)", "Karina")
    assert fotos._is_name("Kim Chaewon", "Chaewon") and fotos._is_name("Sakura Miyawaki", "Sakura")
    assert not fotos._is_name("Le Sserafim", "Chaewon")
    assert not fotos._is_name("Jennie (singer)", "J")              # nome curto só vale igual
    assert not fotos._is_name("Celebration (Le Sserafim song)", "Celebration of the band")


def test_commons_so_foto_do_membro_sozinho(monkeypatch):
    titles = ["File:STAYC group 2022.jpg", "File:20220804 STAYC Sieun.png", "File:Stayc's Sieun signature.png",
              "File:STAYC Sieun and Seeun.jpg", "File:LL-Q34002 (sun)-Raizan1-Sieun.wav", "File:SIEUN (STAYC) 220430.jpg"]
    calls = []

    def query(api=fotos.API, **params):
        calls.append(params)
        if params.get("list") == "search":
            return {"query": {"search": [{"title": t} for t in titles]}}
        return {"query": {"pages": {str(i): {"title": t, "imageinfo": [{"thumburl": f"u/{t}"}]} for i, t in enumerate(params["titles"].split("|"))}}}
    monkeypatch.setattr(fotos, "_query", query)
    got = fotos.commons("Sieun", "STAYC", ["Sumin", "Isa", "Seeun", "Yoon", "J"])
    assert [g["fonte"] for g in got] == ["File:20220804 STAYC Sieun.png (Wikimedia Commons)", "File:SIEUN (STAYC) 220430.jpg (Wikimedia Commons)"]


def test_recorte_redondo_sem_rosto_usa_o_centro_de_cima():
    img = Image.new("RGB", (600, 900), (200, 180, 160))
    out, rosto = fotos.round_crop(img)
    assert out.size == (fotos.SIZE, fotos.SIZE) and out.mode == "RGBA" and not rosto
    assert out.getpixel((0, 0))[3] == 0 and out.getpixel((fotos.SIZE // 2, fotos.SIZE // 2))[3] == 255   # círculo
