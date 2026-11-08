// 2.5: a busca do celular (public/busca.js), com o iTunes e o YouTube simulados. Uso: node --test test/*.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { buscar, cleanVideoTitle, youtubeId } from "../public/busca.js";

const song = (trackId, trackName, artistName, artistId) => ({ kind: "song", trackId, trackName, artistName, artistId, releaseDate: "2020-02-29T08:00:00Z" });

// o fetch do iTunes e do oEmbed, respondendo pelo endereço
function fake(routes) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    const u = new URL(url), key = `${u.pathname} ${u.searchParams.get("term") ?? u.searchParams.get("id") ?? u.searchParams.get("url")} ${u.searchParams.get("entity") ?? ""}`.trim();
    const body = routes[key];
    return body === undefined ? new Response("{}", { status: 404 }) : Response.json(body);
  };
  return calls;
}

test("a faixa que a busca não traz é achada pela lista de músicas do artista", async () => {
  // 08/11/2026: "Bad Bunny Soliá" não vem na busca de músicas; outras do Bad Bunny vêm
  fake({
    "/search Bad Bunny Soliá song": { results: [song(1, "Neverita", "Bad Bunny", 77), song(2, "Soliá (Cover)", "Outro", 9)] },
    "/lookup 77 song": { results: [{ wrapperType: "artist" }, song(1, "Neverita", "Bad Bunny", 77), song(3, "Soliá", "Bad Bunny", 77)] },
  });
  const r = await buscar("Bad Bunny Soliá");
  assert.equal(r.via, "artista");
  assert.equal(r.resultados[0].itunes_id, 3);
  assert.equal(r.resultados[0].ano, 2020);
});

test("sem nenhum resultado do artista, ele é procurado tirando palavras do fim", async () => {
  fake({
    "/search Bad Bunny Soliá song": { results: [] },
    "/search bad bunny musicArtist": { results: [{ artistId: 77, artistName: "Bad Bunny" }] },
    "/lookup 77 song": { results: [song(3, "Soliá", "Bad Bunny", 77)] },
  });
  assert.equal((await buscar("Bad Bunny Soliá")).resultados[0].itunes_id, 3);
});

test("um link do YouTube vira a música certa, e o canal desempata as de mesmo nome", async () => {
  fake({
    "/oembed https://www.youtube.com/watch?v=HBqH4uJS0PU": { title: "Magnetic", author_name: "ILLIT - Topic" },
    "/search Magnetic song": { results: [song(5, "Magnetic", "The Bausa", 1), song(6, "Magnetic", "ILLIT", 2)] },
  });
  const r = await buscar("https://youtu.be/HBqH4uJS0PU");
  assert.equal(r.via, "link");
  assert.equal(r.resultados[0].artista, "ILLIT");
});

test("remix e ao vivo ficam embaixo da gravação normal", async () => {
  fake({ "/search NewJeans Cookie song": { results: [song(8, "Cookie (FRNK Remix)", "NewJeans", 3), song(7, "Cookie", "NewJeans", 3)] },
         "/lookup 3 song": { results: [song(7, "Cookie", "NewJeans", 3), song(8, "Cookie (FRNK Remix)", "NewJeans", 3)] } });
  assert.deepEqual((await buscar("NewJeans Cookie")).resultados.map((x) => x.itunes_id), [7, 8]);
});

test("título de vídeo e endereço do YouTube", () => {
  assert.equal(cleanVideoTitle("ILLIT (아일릿) 'Magnetic' Official MV"), "ILLIT Magnetic");
  assert.equal(cleanVideoTitle("Bad Bunny - Soliá (Video Oficial)"), "Bad Bunny Soliá");
  assert.equal(youtubeId("https://www.youtube.com/watch?v=HBqH4uJS0PU&t=3"), "HBqH4uJS0PU");
  assert.equal(youtubeId("https://youtube.com/shorts/HBqH4uJS0PU"), "HBqH4uJS0PU");
  assert.equal(youtubeId("NewJeans Cookie"), null);
});
