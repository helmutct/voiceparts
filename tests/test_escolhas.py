"""19/11/2026: as fotos do vídeo escolhidas por ela antes do vídeo: o recorte quadrado, trazer as escolhas (membros, ME e
YOU, capa) logo antes do vídeo, voltar à padrão, e a pré-análise (o nome da pasta igual ao do pipeline)."""
import io
import json

import pytest
from PIL import Image

from app import config, escolhas, fotos, grupo, palco, pre_analise, preparador

# as de verdade (o test_preparador as troca por nada em todos os testes dele)
ESCOLHAS_DO_DUETO, PRE_ANALISES = preparador.escolhas_do_dueto, preparador.pre_analises


def _png(cor=(200, 100, 50), tamanho=(800, 600)) -> bytes:
    b = io.BytesIO(); Image.new("RGB", tamanho, cor).save(b, "PNG"); return b.getvalue()


@pytest.fixture
def dados(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DATA", tmp_path / "data")
    monkeypatch.setattr(grupo, "folder", lambda: tmp_path / "data" / "groups")
    monkeypatch.setattr(fotos, "face_box", lambda img: None)   # (sem o detector de rosto: imagens lisas)
    return tmp_path


def test_recorte_quadrado_sem_circulo_e_sem_transparencia():
    out, rosto = fotos.recorte(Image.new("RGBA", (600, 900), (200, 180, 160, 0)))
    assert out.size == (fotos.SIZE, fotos.SIZE) == (720, 720) and out.mode == "RGB" and not rosto
    assert out.getpixel((0, 0)) == (255, 255, 255)   # o transparente fica branco (o fundo do vídeo)


def test_recorte_poe_o_rosto_em_um_terco_do_lado_e_acima_do_meio(monkeypatch):
    # rosto de 200 px com o centro em (500, 400) numa foto de 1000×1400
    monkeypatch.setattr(fotos, "face_box", lambda img: (500, 400, 200))
    img = Image.new("RGB", (1000, 1400), (0, 0, 0))
    img.paste((255, 0, 0), (499, 399, 501, 401))   # um ponto no centro do rosto
    out, rosto = fotos.recorte(img)
    assert rosto
    x, y = max(((x, y) for x in range(720) for y in range(720)), key=lambda q: out.getpixel(q)[0])
    assert abs(x - 360) <= 3 and abs(y / 720 - fotos.ROSTO_Y) < 0.01, (x, y)


def test_foto_redonda_de_antes_vira_o_quadrado_dentro_do_circulo():
    circ = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    from PIL import ImageDraw
    ImageDraw.Draw(circ).ellipse((0, 0, 511, 511), fill=(10, 200, 30, 255))
    out = fotos.do_circulo(circ)
    assert out.size == (720, 720) and out.mode == "RGB"
    assert out.getpixel((0, 0)) == out.getpixel((719, 719)) == (10, 200, 30)   # sem canto transparente
    # uma foto que já é quadrada fica como está
    assert fotos.do_circulo(Image.new("RGB", (720, 720), (1, 2, 3))).getpixel((0, 0)) == (1, 2, 3)


def test_arquivo_de_origem_do_perfil():
    assert fotos.arquivo_da_fonte("Gaeul (singer) (Wikipédia), File:Gaeul_of_Ive_(1).png") == "File:Gaeul_of_Ive_(1).png"
    assert fotos.arquivo_da_fonte("File:20220804 STAYC Sieun.png (Wikimedia Commons)") == "File:20220804 STAYC Sieun.png"
    assert fotos.arquivo_da_fonte("escolhida no app") is None and fotos.arquivo_da_fonte(None) is None


def _perfil(dados, membros):
    p = {"group": "Grupo", "members": [{"id": i, "name": i, "aliases": [], "color": "#ff0000"} for i in membros]}
    pasta = grupo.folder() / "grupo"; pasta.mkdir(parents=True)
    for m in p["members"]:
        (pasta / f"{m['id']}.png").write_bytes(_png((10, 10, 10)))
        m["photo"], m["photo_fonte"] = f"grupo/{m['id']}.png", "X (Wikipédia), File:X.png"
    grupo.save(p)
    return pasta


def _nuvem(monkeypatch, perfil_nuvem, arquivos, posts, valeu=True):
    """a nuvem dos testes: a lista dos grupos, os arquivos e as rotas do PC"""
    class R:
        def __init__(self, j=None, content=b""): self._j, self.content, self.status_code = j, content, 200
        def json(self): return self._j
        def raise_for_status(self): pass
    monkeypatch.setattr(preparador.requests, "get", lambda url, **kw: R({"grupos": [{"slug": "grupo", "editado": perfil_nuvem["editado"]}]}))
    monkeypatch.setattr(preparador, "_get_file", lambda path: R(perfil_nuvem) if path == "grupos/grupo.json" else R(content=arquivos[path]))
    sent = []
    monkeypatch.setattr(preparador, "_put", lambda path, data: sent.append(path))
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {"ok": True, "valeu": valeu})
    return sent


def test_trocar_a_foto_guarda_a_do_app_e_voltar_a_padrao_volta_ela(dados, monkeypatch):
    pasta = _perfil(dados, ["ana"])
    do_app = (pasta / "ana.png").read_bytes()
    nuvem = {"group": "Grupo", "editado": "1", "members": [{"id": "ana", "name": "ana", "color": "#00ff00", "photo": "grupo/ana.png",
                                                            "photo_padrao": "grupo/ana-padrao.png", "foto_nova": "grupos/grupo/ana-nova-1.jpeg"}]}
    posts = []
    sent = _nuvem(monkeypatch, nuvem, {"grupos/grupo/ana-nova-1.jpeg": _png((250, 250, 0))}, posts)
    assert preparador.bring_groups() == ["grupo"]
    m = grupo.load("Grupo")["members"][0]
    assert m["photo_padrao"] == "grupo/ana-padrao.png" and m["photo_padrao_fonte"] == "X (Wikipédia), File:X.png"
    assert (pasta / "ana-padrao.png").read_bytes() == do_app
    assert Image.open(pasta / "ana.png").getpixel((5, 5)) == (250, 250, 0) and m["photo_fonte"] == "escolhida no app"
    # o recorte foi à parte, e a nuvem disse que valeu
    assert sent == ["grupos/grupo/ana-recorte.png"]
    assert posts[0][1]["recorte"] == "grupos/grupo/ana-recorte.png" and posts[0][1]["foto_nova"] == "grupos/grupo/ana-nova-1.jpeg"
    # ela voltou à padrão
    nuvem.update(editado="2"); nuvem["members"][0] = {"id": "ana", "name": "ana", "color": "#00ff00", "photo": "grupo/ana.png", "voltou_padrao": "2"}
    preparador.bring_groups()
    m = grupo.load("Grupo")["members"][0]
    assert (pasta / "ana.png").read_bytes() == do_app and not (pasta / "ana-padrao.png").exists()
    assert "photo_padrao" not in m and m["photo_fonte"] == "X (Wikipédia), File:X.png"


def test_foto_trocada_de_novo_enquanto_recortava_nao_vale(dados, monkeypatch):
    pasta = _perfil(dados, ["ana"])
    do_app = (pasta / "ana.png").read_bytes()
    nuvem = {"group": "Grupo", "editado": "1", "members": [{"id": "ana", "name": "ana", "color": "#00ff00", "photo": "grupo/ana.png",
                                                            "photo_padrao": "grupo/ana-padrao.png", "foto_nova": "grupos/grupo/ana-nova-1.jpeg"}]}
    _nuvem(monkeypatch, nuvem, {"grupos/grupo/ana-nova-1.jpeg": _png((250, 250, 0))}, [], valeu=False)
    preparador.bring_groups()
    m = grupo.load("Grupo")["members"][0]
    assert (pasta / "ana.png").read_bytes() == do_app and "photo_padrao" not in m


def _app_get(monkeypatch, respostas, arquivos):
    monkeypatch.setattr(escolhas, "_app_get", lambda path: respostas.get(path))
    monkeypatch.setattr(escolhas, "_baixar", lambda chave: arquivos[chave])


def test_me_e_you_vem_recortados_para_data_dueto_e_saem_quando_ela_volta(dados, monkeypatch):
    _app_get(monkeypatch, {"/api/dueto/fotos": {"me": {"chave": "dueto/me.jpg", "quando": "1"}, "you": None}}, {"dueto/me.jpg": _png((0, 0, 250), (900, 1200))})
    assert escolhas.do_dueto() == {"me": "nova"}
    me = config.DATA / "dueto" / "me.jpg"
    assert Image.open(me).size == (720, 720)
    assert escolhas.do_dueto() == {"me": "a mesma"}   # a mesma não é baixada de novo
    _app_get(monkeypatch, {"/api/dueto/fotos": {"me": None, "you": None}}, {})
    assert escolhas.do_dueto() == {"me": "voltou à padrão"} and not me.exists()
    # a nuvem de antes, sem a rota: nada muda aqui
    _app_get(monkeypatch, {}, {})
    assert escolhas.do_dueto() == {}


def test_capa_escolhida_vira_a_capa_do_video_e_volta_a_do_album(dados, monkeypatch, tmp_path):
    folder, pub = config.SONGS / "banda-musica", tmp_path / "pub"
    folder.mkdir(parents=True)
    Image.new("RGB", (1280, 720), (0, 120, 0)).save(folder / "capa.jpg")
    _app_get(monkeypatch, {"/api/musicas/banda-musica/capa": {"nova": {"chave": "musicas/banda-musica/capa-nova.png", "quando": "1"}}},
             {"musicas/banda-musica/capa-nova.png": _png((200, 0, 200), (1000, 800))})
    assert escolhas.da_capa("banda-musica") == "nova"
    assert escolhas.capa_do_video(folder, pub)
    assert Image.open(pub / "capa.jpg").size == (720, 720)
    r, g, b = Image.open(pub / "capa.jpg").getpixel((360, 360))
    assert r > 150 and g < 60 and b > 150
    assert palco.paleta(pub / "capa.jpg")[0] != palco.paleta(pub / "capa-padrao.jpg")[0]   # a paleta sai dela
    assert not escolhas.capa_do_video(folder, pub)   # igual: nada a refazer
    # ela voltou à padrão
    _app_get(monkeypatch, {"/api/musicas/banda-musica/capa": {"nova": None}}, {})
    assert escolhas.da_capa("banda-musica") == "voltou à padrão"
    assert escolhas.capa_do_video(folder, pub)
    assert Image.open(pub / "capa.jpg").getpixel((360, 360))[1] > 100   # a verde do álbum


def test_escolhas_no_pipeline_so_pelo_preparador(monkeypatch, capsys):
    monkeypatch.setenv("VP_ESCOLHAS", "0")
    assert escolhas.antes_do_video("x") == {}
    monkeypatch.setenv("VP_ESCOLHAS", "1")
    monkeypatch.setattr(preparador, "bring_groups", lambda: ["grupo"])
    monkeypatch.setattr(escolhas, "da_capa", lambda slug: (_ for _ in ()).throw(OSError("sem rede")))
    out = escolhas.antes_do_video("x")
    assert out["grupos"] == ["grupo"] and "sem rede" in out["capa_erro"]   # o que falhou não para a música
    assert escolhas.LIDAS in capsys.readouterr().out


def test_a_linha_das_escolhas_lidas_avisa_a_nuvem(monkeypatch):
    posts = []
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {})
    preparador._linha_do_pipeline({"id": 5}, f"{escolhas.LIDAS}\n")
    assert posts == [("/api/pc/pedido/5/fotos", {"lidas": True})]


def test_dueto_traz_as_fotos_antes_do_render_e_avisa(monkeypatch):
    feito, posts = [], []
    monkeypatch.setattr(preparador, "bring_groups", lambda: feito.append("grupos"))
    monkeypatch.setattr(escolhas, "do_dueto", lambda: feito.append("dueto") or {"me": "nova"})
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append(path) or {})
    ESCOLHAS_DO_DUETO({"id": 3})
    assert feito == ["grupos", "dueto"] and posts == ["/api/pc/pedido/3/fotos"]


@pytest.mark.parametrize("artista, titulo", [("LE SSERAFIM & Nile Rodgers", "UNFORGIVEN (feat. Nile Rodgers)"), ("PSY", "챔피언"),
                                             ("Marília Mendonça", "Supera"), ("(G)I-DLE", "Queencard")])
def test_pre_analise_da_o_mesmo_nome_de_pasta_do_pipeline(artista, titulo):
    from app import pipeline
    from app.identity import clean_title
    a = pipeline.primary_artist(artista)
    assert pre_analise.primary_artist(artista) == a
    assert pre_analise.folder_name(a, clean_title(titulo)) == pipeline.folder_name(a, clean_title(titulo))


def test_pre_analise_grupo_conhecido_grupo_novo_e_sem_membros(dados, monkeypatch):
    _perfil(dados, ["ana"])
    monkeypatch.setattr(pre_analise.official, "itunes_track", lambda i: {"artist": {1: "Grupo", 2: "Novo", 3: "Banda"}[i], "title": "Música"})
    monkeypatch.setattr(pre_analise.fotos, "fetch", lambda g: {})
    enviados = []
    monkeypatch.setattr(preparador, "send_group", lambda g: enviados.append(g))
    monkeypatch.setattr(pre_analise.ccl, "find_post", lambda a, t: {"Novo": 7}.get(a))
    monkeypatch.setattr(pre_analise.membros, "import_post", lambda pid: {"legenda": {"Bia": "#112233", "Cris": "#445566"}})
    assert pre_analise.analisar({"itunes_id": 1}) == {"modo": "grupo", "grupo": "grupo", "slug": "grupo-musica"}
    assert pre_analise.analisar({"itunes_id": 2}) == {"modo": "grupo", "grupo": "novo", "slug": "novo-musica"}
    assert [m["id"] for m in grupo.load("Novo")["members"]] == ["bia", "cris"]
    assert pre_analise.analisar({"itunes_id": 3}) == {"modo": "capa", "slug": "banda-musica"}
    assert enviados == ["Grupo", "Novo"]


def test_pre_analise_roda_a_parte_e_tenta_de_novo_o_que_falhou(monkeypatch):
    stop = preparador.threading.Event()
    pedidos = [{"id": 1, "artista": "A", "titulo": "T", "itunes_id": 1}, {"id": 2, "artista": "B", "titulo": "U", "itunes_id": 2}]

    class R:
        status_code = 200
        def json(self): return {"pedidos": pedidos}
    monkeypatch.setattr(preparador.requests, "get", lambda url, **kw: R())
    from app import net

    def analisar(p):
        if p["id"] == 2:
            raise net.Unavailable("colorcodedlyrics indisponível")
        return {"modo": "capa", "slug": "a-t"}
    monkeypatch.setattr(pre_analise, "analisar", analisar)
    posts = []
    monkeypatch.setattr(preparador, "_post", lambda path, body=None: posts.append((path, body)) or {})
    monkeypatch.setattr(stop, "wait", lambda s: stop.set())
    preparador.PRE_TENTAR.clear()
    PRE_ANALISES(stop)
    assert posts == [("/api/pc/pedido/1/fotos", {"modo": "capa", "slug": "a-t"})]
    assert preparador.PRE_TENTAR[2] > preparador.time.time()
