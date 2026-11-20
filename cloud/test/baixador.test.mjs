// 20/11/2026: o baixador de qualquer computador. A chave nasce na /papai (aparece uma vez), só abre as rotas de baixar
// músicas novas, só aceita os três arquivos e só para um pedido que espera o áudio; desligada, não abre mais nada. O
// programa (baixador.py) é público: não tem segredo. Uso: node --test test/*.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { createTestHarness } from "wrangler";

const CHAVE = "chave-do-teste", SEGREDO = "segredo-do-teste";
let mf, env;
const app = (path, init = {}) => mf.fetch(path, { ...init, headers: { Cookie: `aos=${CHAVE}`, ...init.headers } });
const dev = (chave, path, init = {}) => mf.fetch(path, { ...init, headers: { Authorization: `Bearer ${chave}`, ...init.headers } });

before(async () => {
  mf = createTestHarness({ root: process.cwd(), workers: [{ configPath: "./wrangler.jsonc", secrets: { APP_ACCESS_KEY: CHAVE, APP_UPLOAD_SECRET: SEGREDO, ACOUSTID_API_KEY: "acoustid-teste" } }] });
  await mf.listen();
  env = await mf.getWorker().getEnv();
  for (const f of readdirSync("migrations").sort()) {
    const sql = readFileSync(`migrations/${f}`, "utf-8").replace(/--.*$/gm, "");
    for (const s of sql.split(";").map((x) => x.trim()).filter(Boolean)) await env.DB.prepare(s).run();
  }
});
after(() => mf?.close());

const novaChave = async (nome = "notebook") => (await (await app("/api/baixadores", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nome }) })).json());
const pedido = async (estado = "baixar no pc") => (await env.DB.prepare("insert into pedidos (itunes_id, titulo, artista, estado, criado, atualizado) values (5, 'Música', 'Grupo', ?, ?, ?) returning id")
  .bind(estado, new Date().toISOString(), new Date().toISOString()).first()).id;

test("a chave nasce na /papai, aparece uma vez e só fica guardada como hash", async () => {
  const r = await novaChave();
  assert.match(r.chave, /^[0-9a-f]{48}$/);
  const guardada = await env.DB.prepare("select chave_hash from baixadores where id = ?").bind(r.id).first();
  assert.notEqual(guardada.chave_hash, r.chave);
  const lista = await (await app("/api/baixadores")).json();
  assert.ok(lista.baixadores.some((b) => b.id === r.id && b.nome === "notebook" && b.ligado === false));
  assert.ok(!JSON.stringify(lista).includes(r.chave), "a lista não mostra a chave");
});

test("com a chave: a configuração, as músicas que esperam, mandar os três arquivos e o pronto (que devolve à fila)", async () => {
  const { chave } = await novaChave();
  await env.FILES.put("baixador/codigo.zip", "zip");
  const cfg = await (await dev(chave, "/api/baixador/config")).json();
  assert.equal(cfg.acoustid, "acoustid-teste");
  assert.ok(cfg.codigo);
  const id = await pedido();
  const lista = await (await dev(chave, "/api/baixador/pedidos")).json();
  assert.ok(lista.pedidos.some((p) => p.id === id));
  for (const nome of ["audio.m4a", "escolha.json", "capa.jpg"]) {
    assert.equal((await dev(chave, `/api/baixador/pedido/${id}/${nome}`, { method: "PUT", body: `dados de ${nome}` })).status, 200);
  }
  assert.equal(await (await env.FILES.get(`pedidos/${id}/audio/audio.m4a`)).text(), "dados de audio.m4a");
  const r = await dev(chave, `/api/baixador/pedido/${id}/pronto`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: "grupo-musica" }) });
  assert.equal(r.status, 200);
  const p = await env.DB.prepare("select estado, slug from pedidos where id = ?").bind(id).first();
  assert.deepEqual({ ...p }, { estado: "esperando", slug: "grupo-musica" });
  const lig = await (await app("/api/musicas")).json();
  assert.equal(lig.pc.computador, true, "o baixador que deu sinal conta como computador ligado");
});

test("a chave não manda outros arquivos, nem para pedido que não espera o áudio, nem abre as rotas do PC ou do app", async () => {
  const { chave } = await novaChave();
  const id = await pedido();
  assert.equal((await dev(chave, `/api/baixador/pedido/${id}/video-karaoke.mp4`, { method: "PUT", body: "x" })).status, 404);
  const pronta = await pedido("pronta");
  assert.equal((await dev(chave, `/api/baixador/pedido/${pronta}/audio.m4a`, { method: "PUT", body: "x" })).status, 404);
  assert.equal((await dev(chave, "/api/pc/proximo", { method: "POST" })).status, 404);
  assert.equal((await dev(chave, "/api/musicas")).status, 404);
  assert.equal((await dev("chave-que-nao-existe-de-jeito-nenhum", "/api/baixador/pedidos")).status, 404);
});

test("dois computadores: só o primeiro pega a música; a que foi pega some da lista dos outros", async () => {
  const a = (await novaChave("a")).chave, b = (await novaChave("b")).chave;
  const id = await pedido();
  const pegar = (k) => dev(k, `/api/baixador/pedido/${id}/pegar`, { method: "POST" }).then((r) => r.json());
  assert.equal((await pegar(a)).ok, true);
  assert.equal((await pegar(b)).ok, false);
  const lista = await (await dev(b, "/api/baixador/pedidos")).json();
  assert.ok(!lista.pedidos.some((p) => p.id === id));
  // quem pegou e sumiu há mais de 10 min solta a música
  await env.DB.prepare("update pedidos set atualizado = ? where id = ?").bind(new Date(Date.now() - 11 * 60 * 1000).toISOString(), id).run();
  assert.equal((await pegar(b)).ok, true);
});

test("não achou a gravação oficial: o pedido vira \"não dá\" (sem a oficial)", async () => {
  const { chave } = await novaChave();
  const id = await pedido();
  await dev(chave, `/api/baixador/pedido/${id}/nao-da`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo: "nenhum áudio oficial confirmado" }) });
  const p = await env.DB.prepare("select estado, codigo from pedidos where id = ?").bind(id).first();
  assert.deepEqual({ ...p }, { estado: "não dá", codigo: "sem_oficial" });
});

test("desligado na /papai, a chave não abre mais nada", async () => {
  const { id, chave } = await novaChave("velho");
  assert.equal((await dev(chave, "/api/baixador/pedidos")).status, 200);
  assert.equal((await app(`/api/baixadores/${id}`, { method: "DELETE" })).status, 200);
  assert.equal((await dev(chave, "/api/baixador/pedidos")).status, 404);
  const lista = await (await app("/api/baixadores")).json();
  assert.ok(!lista.baixadores.some((b) => b.id === id));
});

test("o programa do baixador é público (sem cookie), o resto do app não", async () => {
  const r = await mf.fetch("/baixador.py");
  assert.equal(r.status, 200);
  assert.match(await r.text(), /\/\/\/ script/);
  assert.equal((await mf.fetch("/papai")).status, 404);
});
