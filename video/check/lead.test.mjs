// 12/11/2026: depois de uma pausa (e na primeira frase), a cor vem junto com a voz; no canto contínuo, 0,18 s antes.
// Uso: npx esbuild src/timing.ts --format=esm --outfile=out/timing.mjs && node --test check/lead.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { leadDe, wordProgress } from "../out/timing.mjs";

const frase = (start, end, extra = {}) => ({ start, end, text: "um dois tres", words: [[start, start + 0.4], [start + 0.4, start + 0.8], [start + 0.8, end]], ...extra });
const linhas = [frase(10, 11.2), frase(11.25, 12.5), frase(14, 15.2), frase(17, 18.2, { duvidosa: true })];
const cor = (i, dt) => wordProgress(linhas[i], linhas[i].start + dt, leadDe(linhas, i))[0];

test("depois de uma pausa, a cor não chega 0,1 s antes da voz", () => {
  assert.equal(cor(2, -0.1), 0);
  assert.ok(cor(2, 0) > 0, "e começa com a voz");
});
test("a primeira frase também", () => {
  assert.equal(cor(0, -0.1), 0);
  assert.ok(cor(0, 0) > 0);
});
test("no canto contínuo, a cor continua 0,18 s antes (o olho lê antes de cantar)", () => {
  assert.ok(cor(1, -0.1) > 0);
  assert.equal(cor(1, -0.2), 0);
});
test("a frase duvidosa depois de uma pausa não acende inteira antes da voz", () => {
  assert.equal(cor(3, -0.1), 0);
  assert.equal(cor(3, 0), 1);
});
