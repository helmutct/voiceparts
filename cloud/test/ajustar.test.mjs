// 2.26: as contas do "Ajustar uma frase". Uso: node --test test/*.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { aplicar, atrasoDaCalibracao, comecos, copiar, iguais, palavrasNaTela } from "../public/ajustar.js";

const voz = [10.0, 10.5, 11.2, 11.6];            // quando o cantor começa cada palavra
const bipes = [1.0, 1.6, 2.2, 2.8];

test("toques atrasados 0,2 s caem no tempo da voz, com o atraso da calibração", () => {
  const a = atrasoDaCalibracao(bipes.map((b, k) => b + 0.2 + [0.02, -0.01, 0.0, 0.03][k]), bipes);
  assert.ok(Math.abs(a - 0.2) < 0.03, `atraso ${a}`);
  comecos(voz.map((t) => t + 0.2), a).forEach((c, k) => assert.ok(Math.abs(c - voz[k]) < 0.03, `palavra ${k}: ${c}`));
});

test("calibração que não bateu com os bipes pede de novo", () => {
  assert.equal(atrasoDaCalibracao([1.0], bipes), null);
  assert.equal(atrasoDaCalibracao([0.3, 0.4, 0.5, 0.6], bipes), null);
});

test("toque fora de ordem não inverte as palavras", () => {
  assert.deepEqual(comecos([5.0, 4.9, 6.0], 0), [5.0, 5.06, 6.0]);
});

const linha = (start, end, text, extra = {}) => ({ start, end, text, rom: text, hasHangul: false, words: text.split(" ").map(() => null), ...extra });
const musica = () => ({ artist: "G", title: "M", duration: 60, lines: [linha(5, 8, "a b"), linha(9.8, 12, "um dois tres quatro"), linha(13, 15, "x"), linha(20, 22.5, "um dois tres quatro")] });

test("a frase ganha as palavras, marcada por_ela, e o resto não muda", () => {
  const s = aplicar(musica(), 1, voz);
  assert.deepEqual(s.lines[1].words.map((w) => w[0]), voz);
  assert.equal(s.lines[1].start, 10.0); assert.equal(s.lines[1].por_ela, true);
  assert.deepEqual(s.lines[0], musica().lines[0]); assert.deepEqual(s.lines[2], musica().lines[2]);
  s.lines[1].words.forEach((w, k) => assert.ok(w[1] > w[0], `palavra ${k}`));
});

test("o refrão igual recebe o mesmo ritmo, no lugar dele", () => {
  let s = aplicar(musica(), 1, voz);
  assert.deepEqual(iguais(s, 1), [3]);
  s = copiar(s, 1, [3]);
  assert.deepEqual(s.lines[3].words.map((w) => +(w[0] - 20).toFixed(3)), [0, 0.5, 1.2, 1.6]);
  assert.equal(s.lines[3].por_ela, true);
});

test("as palavras na tela: a romanização de cada uma", () => {
  assert.deepEqual(palavrasNaTela({ text: "내 심장이", rom: "nae simjangi", romWords: ["nae", "simjangi"] }), ["nae", "simjangi"]);
  assert.deepEqual(palavrasNaTela({ text: "내 심장이", rom: "nae sim jangi" }), ["내", "심장이"]);
});
