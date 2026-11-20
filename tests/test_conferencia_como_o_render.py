"""20/11/2026: a conferência dos quadros (video/check/visual.mjs) abre o Chrome com as opções do render do Remotion que
mudam o desenho da letra. Sem elas, no Linux da nuvem, a letra media ~1 px a mais: "De quem é esse jegue?" (Mamonas
Assassinas), justa na largura, quebrava só na página, e o vídeo certo era reprovado em "Vídeo (quadros)"."""
import re

from app import config

OPCOES = ("--font-render-hinting=none", "--force-color-profile=srgb")


def test_a_conferencia_desenha_como_o_render():
    src = (config.VIDEO / "check" / "visual.mjs").read_text(encoding="utf-8")
    launch = re.search(r"puppeteer\.launch\(\{[^}]*\}", src).group(0)
    for o in OPCOES:
        assert o in launch, o


def test_o_render_do_remotion_usa_essas_opcoes():
    renderer = config.VIDEO / "node_modules" / "@remotion" / "renderer" / "dist" / "esm" / "index.mjs"
    if renderer.exists():
        src = renderer.read_text(encoding="utf-8")
        for o in OPCOES:
            assert o in src, f"o Remotion não usa mais {o}: confira as opções da conferência"
