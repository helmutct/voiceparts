// 20/11/2026: o preparo na nuvem (PREPARO=nuvem). O Worker de verdade num workerd local, com um "Modal" falso (um servidor
// local que conta quantas vezes foi acordado). A música nova espera o PC baixar o áudio; o PC não pega mais pedidos; a nuvem
// pega (com o cabeçalho X-Preparo); o áudio baixado devolve o pedido à fila e acorda a nuvem; o cron acorda a nuvem parada e,
// se ela não responde, o pedido mostra o motivo. Uso: node --test test/*.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { createTestHarness } from "wrangler";

const CHAVE = "chave-do-teste", SEGREDO = "segredo-do-teste";
let modal, acordadas = [], modalResponde = 200;

async function harness(secrets) {
  const mf = createTestHarness({ root: process.cwd(), workers: [{ configPath: "./wrangler.jsonc", secrets: { APP_ACCESS_KEY: CHAVE, APP_UPLOAD_SECRET: SEGREDO, ...secrets } }] });
  await mf.listen();
  const env = await mf.getWorker().getEnv();
  for (const f of readdirSync("migrations").sort()) {
    const sql = readFileSync(`migrations/${f}`, "utf-8").replace(/--.*$/gm, "");
    for (const s of sql.split(";").map((x) => x.trim()).filter(Boolean)) await env.DB.prepare(s).run();
  }
  const app = (path, init = {}) => mf.fetch(path, { ...init, headers: { Cookie: `aos=${CHAVE}`, ...init.headers } });
  const pc = (path, init = {}) => mf.fetch(path, { ...init, headers: { Authorization: `Bearer ${SEGREDO}`, ...init.headers } });
  return { mf, env, app, pc };
}
let N, P;   // na nuvem; no PC
const pedir = (h, itunes_id) => h.app("/api/pedidos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itunes_id, titulo: `Música ${itunes_id}`, artista: "Grupo" }) }).then((r) => r.json());
const estado = (h, id) => h.env.DB.prepare("select estado, motivo, slug from pedidos where id = ?").bind(id).first();
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  modal = createServer((req, res) => { acordadas.push(req.headers.authorization); res.writeHead(modalResponde).end("{}"); });
  await new Promise((r) => modal.listen(0, "127.0.0.1", r));
  N = await harness({ PREPARO: "nuvem", MODAL_URL: `http://127.0.0.1:${modal.address().port}/acordar` });
  P = await harness({});
});
after(async () => { await N?.mf.close(); await P?.mf.close(); modal?.close(); });

test("na nuvem, a música nova espera o PC baixar o áudio, e a nuvem é acordada (para a pré-análise das fotos)", async () => {
  acordadas = [];
  const { id } = await pedir(N, 101);
  assert.equal((await estado(N, id)).estado, "baixar no pc");
  await espera(300);
  assert.ok(acordadas.length >= 1, "acordou a nuvem");
  assert.equal(acordadas[0], `Bearer ${SEGREDO}`);
  const lista = await (await N.app("/api/musicas")).json();
  assert.equal(lista.preparo, "nuvem");
  assert.equal(lista.pc.ligado, true, "quem prepara está disponível");
  assert.ok(lista.pedidos.some((p) => p.id === id && p.estado === "baixar no pc"), "o pedido aparece na lista dela");
});

test("no PC (sem PREPARO), a música nova vai direto para a fila, como sempre", async () => {
  const { id } = await pedir(P, 102);
  assert.equal((await estado(P, id)).estado, "esperando");
  const lista = await (await P.app("/api/musicas")).json();
  assert.equal(lista.preparo, "pc");
});

test("na nuvem, o PC não pega pedido; a nuvem (X-Preparo: nuvem) pega", async () => {
  await N.env.DB.prepare("insert into pedidos (itunes_id, titulo, artista, slug, tipo, estado, criado, atualizado) values (7, 'Aj', 'G', 'g-aj', 'ajuste', 'esperando', ?, ?)")
    .bind(new Date().toISOString(), new Date().toISOString()).run();
  const doPc = await (await N.pc("/api/pc/proximo", { method: "POST" })).json();
  assert.equal(doPc.pedido, null);
  const daNuvem = await (await N.pc("/api/pc/proximo", { method: "POST", headers: { "X-Preparo": "nuvem" } })).json();
  assert.equal(daNuvem.pedido?.slug, "g-aj");
  assert.ok(await N.env.DB.prepare("select 1 from pc where id = 1").first(), "o sinal do PC");
  assert.ok(await N.env.DB.prepare("select 1 from config where chave = 'nuvem_sinal'").first(), "o sinal da nuvem, separado");
});

test("o PC baixa o áudio: sem o arquivo, recusa; com ele, o pedido volta para a fila e a nuvem acorda", async () => {
  const { id } = await pedir(N, 103);
  const lista = await (await N.pc("/api/pc/baixar")).json();
  assert.ok(lista.pedidos.some((p) => p.id === id));
  const post = () => N.pc(`/api/pc/pedido/${id}/audio`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: "grupo-musica-103" }) });
  assert.equal((await post()).status, 400);
  await N.env.FILES.put(`pedidos/${id}/audio/audio.m4a`, "áudio");
  acordadas = [];
  assert.equal((await post()).status, 200);
  const e = await estado(N, id);
  assert.equal(e.estado, "esperando");
  assert.equal(e.slug, "grupo-musica-103");
  assert.ok(acordadas.length >= 1, "acordou a nuvem");
});

test("cron: a nuvem que não responde deixa o motivo no pedido parado; quando ela pega, o motivo sai", async () => {
  // um pedido esperando há 20 min, e a nuvem sem sinal há 10
  const velho = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  await N.env.DB.prepare("update pedidos set estado = 'pronta' where estado in ('esperando', 'preparando', 'baixar no pc')").run();
  await N.env.DB.prepare("update gravacoes set montada = ?").bind(velho).run().catch(() => {});
  await N.env.DB.prepare("insert into pedidos (itunes_id, titulo, artista, slug, tipo, estado, criado, atualizado, fotos) values (8, 'P', 'G', 'g-p', 'ajuste', 'esperando', ?, ?, '{}')")
    .bind(velho, velho).run();
  await N.env.DB.prepare("update config set valor = ? where chave = 'nuvem_sinal'").bind(new Date(Date.now() - 10 * 60 * 1000).toISOString()).run();
  modalResponde = 500; acordadas = [];
  const r = await N.mf.fetch("/cdn-cgi/handler/scheduled");
  assert.ok(r.ok, `cron rodou (${r.status})`);
  await espera(300);
  assert.ok(acordadas.length >= 1, "tentou acordar");
  const id = (await N.env.DB.prepare("select id from pedidos where slug = 'g-p'").first()).id;
  assert.match((await estado(N, id)).motivo ?? "", /nuvem não respondeu/);
  modalResponde = 200;
  const pego = await (await N.pc("/api/pc/proximo", { method: "POST", headers: { "X-Preparo": "nuvem" } })).json();
  assert.equal(pego.pedido?.id, id);
  assert.equal((await estado(N, id)).motivo, null);
});
