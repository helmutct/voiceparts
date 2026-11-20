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
