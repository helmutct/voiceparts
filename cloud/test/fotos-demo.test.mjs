// 19/11/2026: a prévia da tela das fotos: a letra de exemplo acende cada foto, e o trecho de uma música pronta é o de
// mais gente cantando. Uso: node --test test/*.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { capaGrande, demo, silencio, trecho } from "../public/fotos-demo.js";

const membros = ["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ id, name: id.toUpperCase(), color: "#ff0000" }));

test("grupo: cada membro canta uma frase (até 5) e no fim todos; a letra no tempo", () => {
  const s = demo({ titulo: "Kitsch", artista: "IVE", membros, modo: "grupo" });
  assert.deepEqual(s.lines.map((l) => l.singers), [["a"], ["b"], ["c"], ["d"], ["e"], ["all"]]);
  assert.equal(s.title, "Kitsch"); assert.equal(s.members.length, 7);
  for (const l of s.lines) { assert.ok(l.end > l.start && l.words.length === l.text.split(" ").length); assert.ok(l.end <= s.duration); }
  for (let k = 1; k < s.lines.length; k++) assert.ok(s.lines[k].start > s.lines[k - 1].end);
});

test("You & Me: ME, YOU e ME & YOU; sem membros: sem quem canta", () => {
  const s = demo({ membros, modo: "dueto", dueto: { voiceparts: "a", you: "c" } });
  assert.deepEqual(s.lines.slice(0, 3).map((l) => l.singers), [["a"], ["c"], ["a", "c"]]);
  const c = demo({ titulo: "X", artista: "Banda", modo: "capa" });
  assert.ok(c.lines.every((l) => !l.singers) && !c.members);
});

test("o trecho de uma música pronta é o de mais gente cantando, com tudo deslocado junto", () => {
  const l = (start, singers) => ({ start, end: start + 2, sungEnd: start + 1.8, text: "x y", rom: "x y", hasHangul: false, words: [[start, start + 1], null], singers });
  const song = { artist: "G", title: "T", duration: 200, lyrics_offset: 0.4, fundo: "mv", energia: Array.from({ length: 6000 }, (_, k) => k),
    lines: [l(10, ["a"]), l(13, ["a"]), l(60, ["a"]), l(63, ["b"]), l(66, ["c"]), l(69, ["all"]), l(150, ["a"])] };
  const t = trecho(song, 24);
  assert.equal(t.lines.length, 4);
  assert.equal(t.lines[0].start, 3); assert.equal(t.lines[0].sungEnd, 4.8); assert.deepEqual(t.lines[0].words, [[3, 4], null]);
  assert.equal(t.lyrics_offset, 0); assert.equal(t.fundo, undefined);
  assert.equal(t.energia[0], 57 * 30); assert.ok(t.duration >= 14 && t.duration < 20);
});

test("o silêncio é um WAV de verdade, e a capa do iTunes fica grande", () => {
  const w = Buffer.from(silencio(0.5).split(",")[1], "base64");
  assert.equal(w.toString("ascii", 0, 4), "RIFF"); assert.equal(w.length, 44 + 4000);
  assert.equal(capaGrande("https://is1-ssl.mzstatic.com/image/thumb/a/b/100x100bb.jpg"), "https://is1-ssl.mzstatic.com/image/thumb/a/b/600x600bb.jpg");
});
