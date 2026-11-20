// 20/11/2026: a busca se vira sozinha. A versão em japonês (ou remix, ao vivo) da mesma música não fica na frente da
// original quando a original está na lista; e o nome do álbum não faz uma música de estúdio parecer "ao vivo" ("God's
// Menu", do álbum "GO LIVE" do Stray Kids). Uso: node --test test/*.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { preferirOriginal, risco } from "../public/busca.js";

const r = (titulo, album, artista = "LE SSERAFIM") => ({ titulo, album, artista, aviso: risco(titulo, album) });

test("o nome do álbum não faz a música de estúdio parecer ao vivo (o computador olha só a faixa)", () => {
  assert.equal(risco("God's Menu", "GO LIVE"), null);
  assert.equal(risco("Love Dive", "Live Mix"), null);
  assert.match(risco("God's Menu (Live)", "GO LIVE"), /ao vivo/);
  // o single japonês, com as faixas sem marca: o álbum ainda avisa
  assert.match(risco("ANTIFRAGILE", "UNFORGIVEN (Japanese Single)"), /japonês/);
});

test("a original vai para a frente da outra versão da mesma música", () => {
  const lista = [r("ANTIFRAGILE (Japanese Version)", "UNFORGIVEN - Single"), r("The Hydra", "ANTIFRAGILE - EP"), r("ANTIFRAGILE", "ANTIFRAGILE - EP")];
  assert.deepEqual(preferirOriginal(lista).map((x) => x.titulo), ["ANTIFRAGILE", "ANTIFRAGILE (Japanese Version)", "The Hydra"]);
});

test("sem a original na lista, a versão fica onde estava, com o aviso", () => {
  const lista = [r("FEARLESS (Japanese Version)", "FEARLESS - Single"), r("The Hydra", "ANTIFRAGILE - EP")];
  const out = preferirOriginal(lista);
  assert.equal(out[0].titulo, "FEARLESS (Japanese Version)");
  assert.ok(out[0].aviso);
});

test("de outro artista não conta como a original", () => {
  const lista = [r("Perfect Night (Remix)", "x"), r("Perfect Night", "y", "Outra Cantora")];
  assert.equal(preferirOriginal(lista)[0].titulo, "Perfect Night (Remix)");
});
