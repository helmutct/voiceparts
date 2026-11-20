// 5.2: cada tema se lê. Uso: npx esbuild src/temas.ts --bundle --format=esm --loader:.css=empty --outfile=out/temas.mjs
//   && npx esbuild src/cores.ts --format=esm --outfile=out/cores.mjs && node --test check/temas.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { TEMAS, tema } from "../out/temas.mjs";

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

for (const [id, T] of Object.entries(TEMAS)) {
  test(`${T.nome}: a parte cantada se distingue da que falta`, () => {
    const [a, b] = [rgb(T.texto), rgb(T.cheio)];
    const d = Math.hypot(...a.map((x, i) => x - b[i]));
    assert.ok(d >= 100, `${id}: ${T.texto} e ${T.cheio} parecidas demais (${d.toFixed(0)})`);
  });
}

test("três temas, cada um com fonte e cor próprias; desconhecido vira o Clássico", () => {
  const t = Object.values(TEMAS);
  assert.equal(t.length, 3);
  assert.equal(new Set(t.map((x) => x.rom.familia)).size, 3);
  assert.equal(new Set(t.map((x) => x.cheio)).size, 3);
  assert.equal(tema("xyz"), TEMAS.classico);
  assert.equal(tema(undefined), TEMAS.classico);
});

test("o Clássico é o visual de antes da 5.2", () => {
  const c = TEMAS.classico;
  assert.deepEqual([c.rom.familia, c.rom.peso, c.hangul, c.texto, c.cheio, c.base], ["Nunito", "900", "Jua", "#ffffff", "#ff5fa8", "#120c1c"]);
});
