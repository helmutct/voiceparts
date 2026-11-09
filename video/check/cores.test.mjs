// 3.5: cores legíveis. Uso: npx esbuild src/cores.ts --format=esm --outfile=out/cores.mjs && node --test check/cores.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTRASTE_MIN, FUNDO_LETRA, contraste, legivel } from "../out/cores.mjs";

test("azul-marinho fica legível, no mesmo tom", () => {
  const navy = "#000080";
  assert.ok(contraste(navy, FUNDO_LETRA) < 2, "o azul-marinho original não se lê");
  const c = legivel(navy);
  assert.ok(contraste(c, FUNDO_LETRA) >= CONTRASTE_MIN, `${c}: ${contraste(c, FUNDO_LETRA).toFixed(2)}:1`);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  assert.ok(b > r && b > g, `${c} continua azul`);
});

test("cor que já se lê não muda", () => {
  for (const cor of ["#ffcf5c", "#5fe0a8", "#ff8fab", "#ffffff"]) assert.equal(legivel(cor), cor);
});

test("as cores dos membros de verdade ficam todas legíveis", () => {
  // aespa (0.18), Stray Kids e NewJeans: algumas escuras
  for (const cor of ["#0075db", "#ffab81", "#f75eb5", "#43b809", "#a64d79", "#3ece2b", "#5067f3", "#bb71ff", "#e1fa44", "#fa231c", "#047d98", "#f771e5", "#3a2a6a",
    // LE SSERAFIM, NewJeans e STAYC (3.2, 09/11/2026)
    "#d16ea3", "#d4f6ff", "#008c62", "#014ea6", "#e60014", "#5d83f5", "#eb5ea4", "#f7f55e", "#7cde68", "#975aed", "#de0000", "#ca85ff", "#70acff", "#00ff51", "#ff00bb", "#8800ff"]) {
    assert.ok(contraste(legivel(cor), FUNDO_LETRA) >= CONTRASTE_MIN, `${cor} → ${legivel(cor)}`);
  }
});
