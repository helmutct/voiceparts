// 20/11/2026: pedir uma música escolhendo tudo no começo (a tela Montar o vídeo). O "Pronto ✨" grava as escolhas (o You &
// Me junto, ou não), o vídeo espera esse Pronto, e o You & Me escolhido sai logo depois do karaokê. Também: a música que
// espera o áudio já conta como "a caminho" na busca, e a capa dela já pode ser trocada. Uso: node --test test/*.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { createTestHarness } from "wrangler";

const CHAVE = "chave-do-teste", SEGREDO = "segredo-do-teste";
let mf, env;
const app = (path, init = {}) => mf.fetch(path, { ...init, headers: { Cookie: `aos=${CHAVE}`, ...init.headers } });
const pc = (path, init = {}) => mf.fetch(path, { ...init, headers: { Authorization: `Bearer ${SEGREDO}`, ...init.headers } });
const json = (b) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

before(async () => {
  mf = createTestHarness({ root: process.cwd(), workers: [{ configPath: "./wrangler.jsonc", secrets: { APP_ACCESS_KEY: CHAVE, APP_UPLOAD_SECRET: SEGREDO } }] });
  await mf.listen();
  env = await mf.getWorker().getEnv();
  for (const f of readdirSync("migrations").sort()) {
    const sql = readFileSync(`migrations/${f}`, "utf-8").replace(/--.*$/gm, "");
    for (const s of sql.split(";").map((x) => x.trim()).filter(Boolean)) await env.DB.prepare(s).run();
  }
  await env.FILES.put("grupos/grupo-teste.json", JSON.stringify({ group: "Grupo Teste", members: [
    { id: "ana", name: "Ana", color: "#f00" }, { id: "bia", name: "Bia", color: "#0f0" }, { id: "cris", name: "Cris", color: "#00f" }] }));
});
after(() => mf?.close());

let itunes = 1000;
const pedir = async () => (await (await app("/api/pedidos", json({ itunes_id: ++itunes, titulo: "Canção", artista: "Grupo Teste" }))).json()).id;
const fotos = async (id) => JSON.parse((await env.DB.prepare("select fotos from pedidos where id = ?").bind(id).first()).fotos);

test("o Pronto grava as escolhas: o You & Me só com membros do grupo, e o pipeline vê que ela confirmou", async () => {
  const id = await pedir();
  assert.equal((await pc(`/api/pc/pedido/${id}/fotos`).then((r) => r.json())).fotos.confirmado, undefined);
  assert.equal((await app(`/api/pedidos/${id}/escolhas`, json({ dueto: { voiceparts: "ana", you: "zzz" } }))).status, 400);
  assert.equal((await app(`/api/pedidos/${id}/escolhas`, json({ dueto: { voiceparts: "ana", you: "ana" } }))).status, 400);
  assert.equal((await app(`/api/pedidos/${id}/escolhas`, json({ dueto: { voiceparts: "ana", you: "bia" } }))).status, 200);
  const f = (await pc(`/api/pc/pedido/${id}/fotos`).then((r) => r.json())).fotos;
  assert.ok(f.confirmado);
  assert.deepEqual(f.dueto, { voiceparts: "ana", you: "bia" });
  assert.equal(f.grupo, "grupo-teste", "o grupo que o app já conhece continua lá");
  // mudou de ideia: só o karaokê
  await app(`/api/pedidos/${id}/escolhas`, json({ dueto: null }));
  assert.equal((await fotos(id)).dueto, undefined);
});

test("o karaokê pronto com You & Me escolhido cria o pedido do You & Me (uma vez só)", async () => {
  const id = await pedir();
  await app(`/api/pedidos/${id}/escolhas`, json({ dueto: { voiceparts: "ana", you: "bia" } }));
  await env.FILES.put("musicas/grupo-teste-cancao/song.json", JSON.stringify({ members: [{ id: "ana" }, { id: "bia" }, { id: "cris" }] }));
  for (let i = 0; i < 2; i++) {
    assert.equal((await pc(`/api/pc/pedido/${id}`, json({ estado: "pronta", slug: "grupo-teste-cancao" }))).status, 200);
  }
  const { results } = await env.DB.prepare("select tipo, estado, slug from pedidos where tipo like 'dueto:%' and slug = 'grupo-teste-cancao'").all();
  assert.deepEqual(results.map((x) => ({ ...x })), [{ tipo: "dueto:ana:bia", estado: "esperando", slug: "grupo-teste-cancao" }]);
});

test("sem You & Me escolhido, o karaokê pronto não cria nada", async () => {
  const id = await pedir();
  await app(`/api/pedidos/${id}/escolhas`, json({ dueto: null }));
  await env.FILES.put("musicas/grupo-teste-outra/song.json", JSON.stringify({ members: [{ id: "ana" }, { id: "bia" }] }));
  await pc(`/api/pc/pedido/${id}`, json({ estado: "pronta", slug: "grupo-teste-outra" }));
  assert.equal((await env.DB.prepare("select count(*) n from pedidos where slug = 'grupo-teste-outra' and tipo like 'dueto:%'").first()).n, 0);
});

test("a música que espera o áudio já está a caminho na busca, e a capa dela já dá para trocar", async () => {
  const r = await env.DB.prepare("insert into pedidos (itunes_id, titulo, artista, estado, fotos, criado, atualizado) values (777, 'Solo', 'Cantora', 'baixar no pc', ?, ?, ?) returning id")
    .bind(JSON.stringify({ modo: "capa", slug: "cantora-solo" }), new Date().toISOString(), new Date().toISOString()).first();
  const marcas = await (await app("/api/marcas?ids=777")).json();
  assert.equal(marcas.a_caminho["777"], r.id);
  const capa = await app("/api/musicas/cantora-solo/capa", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) });
  assert.equal(capa.status, 200);
});

// 20/11/2026: o vídeo só sai com o "Fazer o vídeo" dela; sair sem aprovar: guardar (fica esperando) ou descartar (apaga)
const estadoDe = async (id) => (await env.DB.prepare("select estado from pedidos where id = ?").bind(id).first()).estado;

test("a música preparada até o vídeo espera ela: o \"Fazer o vídeo\" a devolve à fila", async () => {
  const id = await pedir();
  await pc(`/api/pc/pedido/${id}`, json({ estado: "escolher", slug: "grupo-teste-espera" }));
  assert.equal(await estadoDe(id), "escolher");
  const lista = await (await app("/api/musicas")).json();
  assert.ok(lista.pedidos.some((p) => p.id === id && p.estado === "escolher"), "aparece para ela, esperando");
  assert.equal((await app(`/api/pedidos/${id}/escolhas`, json({ dueto: null }))).status, 200);
  assert.equal(await estadoDe(id), "esperando");
  const f = (await pc(`/api/pc/pedido/${id}/fotos`).then((r) => r.json()));
  assert.equal(f.estado, "esperando");
  assert.ok(f.fotos.confirmado);
});

test("descartar apaga o áudio e a pasta da música no R2, e o pedido some", async () => {
  const id = await pedir();
  await env.FILES.put(`pedidos/${id}/audio/audio.m4a`, "a");
  await pc(`/api/pc/pedido/${id}`, json({ estado: "escolher", slug: "grupo-teste-descartada" }));
  await env.FILES.put("musicas/grupo-teste-descartada/song.json", "{}");
  assert.equal((await app(`/api/pedidos/${id}/descartar`, { method: "POST" })).status, 200);
  assert.equal(await estadoDe(id), "descartado");
  assert.equal((await env.FILES.list({ prefix: `pedidos/${id}/` })).objects.length, 0);
  assert.equal((await env.FILES.list({ prefix: "musicas/grupo-teste-descartada/" })).objects.length, 0);
  assert.ok(!(await (await app("/api/musicas")).json()).pedidos.some((p) => p.id === id));
  // a fila apaga a pasta dela e avisa; o preparador atrasado não a traz de volta
  const { pedidos } = await (await pc("/api/pc/descartados")).json();
  assert.ok(pedidos.some((p) => p.id === id && p.slug === "grupo-teste-descartada"));
  await pc(`/api/pc/pedido/${id}`, json({ estado: "escolher", slug: "grupo-teste-descartada" }));
  assert.equal(await estadoDe(id), "descartado");
  await pc(`/api/pc/descartados/${id}/limpo`, { method: "POST" });
  assert.ok(!(await (await pc("/api/pc/descartados")).json()).pedidos.some((p) => p.id === id));
});

test("uma música pronta não se descarta", async () => {
  const id = await pedir();
  await env.FILES.put("musicas/grupo-teste-pronta/song.json", "{}");
  await pc(`/api/pc/pedido/${id}`, json({ estado: "pronta", slug: "grupo-teste-pronta" }));
  assert.equal((await app(`/api/pedidos/${id}/descartar`, { method: "POST" })).status, 404);
  assert.ok(await env.FILES.head("musicas/grupo-teste-pronta/song.json"));
});

test("You & Me de música sem grupo: as duas partes da letra", async () => {
  const r = await env.DB.prepare("insert into pedidos (itunes_id, titulo, artista, estado, fotos, criado, atualizado) values (888, 'Solo', 'Cantor', 'preparando', ?, ?, ?) returning id")
    .bind(JSON.stringify({ modo: "capa", slug: "cantor-solo" }), new Date().toISOString(), new Date().toISOString()).first();
  assert.equal((await app(`/api/pedidos/${r.id}/escolhas`, json({ dueto: { voiceparts: "parte-a", you: "parte-b" } }))).status, 200);
  await env.FILES.put("musicas/cantor-solo/song.json", JSON.stringify({ members: [] }));
  await pc(`/api/pc/pedido/${r.id}`, json({ estado: "pronta", slug: "cantor-solo" }));
  assert.equal((await env.DB.prepare("select tipo from pedidos where slug = 'cantor-solo' and tipo like 'dueto:%'").first()).tipo, "dueto:parte-a:parte-b");
});
