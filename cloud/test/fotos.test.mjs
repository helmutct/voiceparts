// 19/11/2026: as fotos do vídeo, escolhidas antes do vídeo sair: a foto de um membro (com a do app guardada para o
// "Voltar à padrão"), a do ME e a do YOU do You & Me, a capa de uma música sem membros, e a pré-análise do PC (os pedidos
// sem fotos ainda, e o que ele achou). O Worker de verdade (wrangler.jsonc), num workerd local (o createTestHarness do
// wrangler), com o R2 e o D1 locais e novos, e as migrações aplicadas. Uso: node --test test/*.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { createTestHarness } from "wrangler";

const CHAVE = "chave-do-teste", SEGREDO = "segredo-do-teste";
let mf, R2, DB;

before(async () => {
  mf = createTestHarness({ root: process.cwd(), workers: [{ configPath: "./wrangler.jsonc", secrets: { APP_ACCESS_KEY: CHAVE, APP_UPLOAD_SECRET: SEGREDO } }] });
  await mf.listen();
  ({ FILES: R2, DB } = await mf.getWorker().getEnv());
  // as migrações, uma instrução de cada vez (sem os comentários)
  for (const f of readdirSync("migrations").sort()) {
    const sql = readFileSync(`migrations/${f}`, "utf-8").replace(/--.*$/gm, "");
    for (const s of sql.split(";").map((x) => x.trim()).filter(Boolean)) await DB.prepare(s).run();
  }
});
after(() => mf?.close());

const app = (path, init = {}) => mf.fetch(path, { ...init, headers: { Cookie: `aos=${CHAVE}`, ...init.headers } });
const pc = (path, init = {}) => mf.fetch(path, { ...init, headers: { Authorization: `Bearer ${SEGREDO}`, ...init.headers } });
const json = async (r) => ({ status: r.status, ...(await r.json()) });
const foto = (bytes = "foto", tipo = "image/jpeg") => ({ method: "POST", headers: { "Content-Type": tipo }, body: new TextEncoder().encode(bytes) });
const texto = async (chave) => (await R2.get(chave))?.text();
const perfil = (membros) => ({ group: "Grupo Teste", members: membros.map(([id, photo]) => ({ id, name: id.toUpperCase(), color: "#ff0000", ...(photo ? { photo } : {}) })) });

async function grupoNaNuvem(slug, membros) {
  await R2.put(`grupos/${slug}.json`, JSON.stringify(perfil(membros)));
  for (const [, photo] of membros) if (photo) await R2.put(`grupos/${photo}`, `do app: ${photo}`);
}

test("trocar a foto de um membro guarda a do app, e \"Voltar à padrão\" volta para ela na hora", async () => {
  await grupoNaNuvem("grupo-a", [["ana", "grupo-a/ana.png"], ["bia", null]]);
  let p = await json(await app("/api/grupos/grupo-a/membros/ana/foto", foto("minha foto")));
  let ana = p.members.find((m) => m.id === "ana");
  assert.equal(ana.photo_padrao, "grupo-a/ana-padrao.png");
  assert.equal(await texto("grupos/grupo-a/ana-padrao.png"), "do app: grupo-a/ana.png");
  assert.match(ana.foto_nova, /^grupos\/grupo-a\/ana-nova-\d+\.jpeg$/);
  // uma segunda troca não perde a do app
  p = await json(await app("/api/grupos/grupo-a/membros/ana/foto", foto("outra foto")));
  ana = p.members.find((m) => m.id === "ana");
  assert.equal(ana.photo_padrao, "grupo-a/ana-padrao.png");
  assert.equal(await texto(ana.foto_nova), "outra foto");
  // o PC recortou e mandou (o recorte num arquivo à parte): a foto do membro é a dela
  await R2.put("grupos/grupo-a/ana-recorte.png", "recortada");
  const pronta = await json(await pc("/api/pc/grupos/grupo-a/membros/ana/foto-pronta", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ foto_nova: ana.foto_nova, recorte: "grupos/grupo-a/ana-recorte.png" }) }));
  assert.equal(pronta.valeu, true);
  p = await (await app("/api/grupos/grupo-a")).json();
  assert.equal(p.members.find((m) => m.id === "ana").foto_nova, undefined);
  assert.equal(await texto("grupos/grupo-a/ana.png"), "recortada");
  assert.equal(await R2.head("grupos/grupo-a/ana-recorte.png"), null);
  // voltar à padrão: a foto do app volta para o lugar, e o PC fica sabendo (voltou_padrao)
  p = await json(await app("/api/grupos/grupo-a/membros/ana/foto", { method: "DELETE" }));
  ana = p.members.find((m) => m.id === "ana");
  assert.equal(await texto("grupos/grupo-a/ana.png"), "do app: grupo-a/ana.png");
  assert.equal(ana.photo, "grupo-a/ana.png");
  assert.ok(ana.voltou_padrao && ana.photo_padrao === undefined && ana.foto_nova === undefined);
  // trocar de novo apaga o "voltou" (o PC não pode voltar uma troca nova)
  p = await json(await app("/api/grupos/grupo-a/membros/ana/foto", foto("terceira")));
  assert.equal(p.members.find((m) => m.id === "ana").voltou_padrao, undefined);
});

test("um membro sem foto do app: trocar e voltar à padrão volta a não ter foto (a inicial)", async () => {
  await grupoNaNuvem("grupo-b", [["bia", null]]);
  let p = await json(await app("/api/grupos/grupo-b/membros/bia/foto", foto("minha")));
  assert.equal(p.members[0].photo_padrao, "");
  p = await json(await app("/api/grupos/grupo-b/membros/bia/foto", { method: "DELETE" }));
  assert.equal(p.members[0].photo, undefined);
  assert.equal(p.members[0].foto_nova, undefined);
  assert.equal((await R2.list({ prefix: "grupos/grupo-b/" })).objects.length, 0);
});

test("voltar à padrão enquanto o PC recortava: o recorte não vale, e a foto do app fica", async () => {
  await grupoNaNuvem("grupo-c", [["cris", "grupo-c/cris.png"]]);
  const p = await json(await app("/api/grupos/grupo-c/membros/cris/foto", foto("dela")));
  const nova = p.members[0].foto_nova;
  await app("/api/grupos/grupo-c/membros/cris/foto", { method: "DELETE" });
  await R2.put("grupos/grupo-c/cris-recorte.png", "recorte velho");
  const r = await json(await pc("/api/pc/grupos/grupo-c/membros/cris/foto-pronta", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ foto_nova: nova, recorte: "grupos/grupo-c/cris-recorte.png" }) }));
  assert.equal(r.valeu, false);
  assert.equal(await texto("grupos/grupo-c/cris.png"), "do app: grupo-c/cris.png");
  assert.equal(await R2.head("grupos/grupo-c/cris-recorte.png"), null);
});

test("a foto do membro: só foto, e não grande demais", async () => {
  await grupoNaNuvem("grupo-d", [["duda", null]]);
  assert.equal((await app("/api/grupos/grupo-d/membros/duda/foto", foto("x", "text/plain"))).status, 400);
  const grande = await app("/api/grupos/grupo-d/membros/duda/foto", { method: "POST", headers: { "Content-Type": "image/png" }, body: new Uint8Array(15 * 1024 * 1024 + 1) });
  assert.equal(grande.status, 413);
  assert.equal((await app("/api/grupos/grupo-d/membros/ninguem/foto", { method: "DELETE" })).status, 404);
});

test("You & Me: a foto do ME e a do YOU valem em todos, e voltam à do membro", async () => {
  let s = await json(await app("/api/dueto/fotos"));
  assert.equal(s.me, null); assert.equal(s.you, null);
  s = await json(await app("/api/dueto/foto/me", foto("minha selfie", "image/png")));
  assert.equal(s.status, 200);
  assert.match(s.me.url, /^\/files\/dueto\/me\.jpg\?v=/);
  assert.equal(s.me.chave, "dueto/me.jpg");
  assert.equal(s.you, null);
  assert.equal(await texto("dueto/me.jpg"), "minha selfie");
  assert.equal((await R2.head("dueto/me.jpg")).httpMetadata.contentType, "image/png");
  // o arquivo é servido para o celular e para o PC
  assert.equal(await (await app("/files/dueto/me.jpg")).text(), "minha selfie");
  s = await json(await app("/api/dueto/foto/me", { method: "DELETE" }));
  assert.equal(s.me, null);
  assert.equal(await R2.head("dueto/me.jpg"), null);
  assert.equal((await app("/api/dueto/foto/me", foto("", "image/jpeg"))).status, 400);
  assert.equal((await app("/api/dueto/foto/me", foto("x", "application/pdf"))).status, 400);
  assert.equal((await app("/api/dueto/foto/me", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array(15 * 1024 * 1024 + 1) })).status, 413);
  assert.equal((await app("/api/dueto/foto/nos", foto("x"))).status, 404);
  // sem o link secreto, nada
  assert.equal((await mf.fetch("/api/dueto/foto/you", foto("x"))).status, 404);
});

test("a capa de uma música sem membros: só desta música, e volta à do app", async () => {
  assert.equal((await app("/api/musicas/sem-ela/capa", foto("x"))).status, 404);
  await DB.prepare("insert into musicas (slug, titulo, artista, situacao, atualizada) values ('banda-musica', 'Música', 'Banda', 'pronta', '2026-11-19')").run();
  await R2.put("musicas/banda-musica/capa.jpg", "capa do app");
  let s = await json(await app("/api/musicas/banda-musica/capa"));
  assert.equal(s.nova, null); assert.equal(s.padrao, "/files/musicas/banda-musica/capa.jpg");
  s = await json(await app("/api/musicas/banda-musica/capa", foto("minha capa", "image/webp")));
  assert.equal(s.nova.chave, "musicas/banda-musica/capa-nova.webp");
  // outra, em outro formato: a de antes sai
  s = await json(await app("/api/musicas/banda-musica/capa", foto("outra capa", "image/jpeg")));
  assert.equal(s.nova.chave, "musicas/banda-musica/capa-nova.jpeg");
  assert.deepEqual((await R2.list({ prefix: "musicas/banda-musica/capa-nova." })).objects.map((o) => o.key), ["musicas/banda-musica/capa-nova.jpeg"]);
  // a capa do app que o PC guardou à parte vale como padrão (a capa.jpg pode ser a dela, depois do vídeo)
  await R2.put("musicas/banda-musica/capa-padrao.jpg", "capa do app, quadrada");
  s = await json(await app("/api/musicas/banda-musica/capa", { method: "DELETE" }));
  assert.equal(s.nova, null); assert.equal(s.padrao, "/files/musicas/banda-musica/capa-padrao.jpg");
  assert.equal((await app("/api/musicas/banda-musica/capa", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array(15 * 1024 * 1024 + 1) })).status, 413);
});

test("pré-análise: grupo conhecido tem fotos na hora; música nova espera o PC, que diz o que achou e quando leu", async () => {
  await grupoNaNuvem("ive", [["gaeul", "ive/gaeul.png"]]);
  const pedir = (titulo, artista, itunes_id) => app("/api/pedidos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ titulo, artista, itunes_id }) }).then((r) => r.json());
  const conhecido = await pedir("Kitsch", "IVE", 101), novo = await pedir("Nova", "Banda Nova & Alguém", 102);
  let lista = (await (await app("/api/musicas")).json()).pedidos;
  assert.deepEqual(JSON.parse(lista.find((p) => p.id === conhecido.id).fotos), { modo: "grupo", grupo: "ive" });
  assert.equal(lista.find((p) => p.id === novo.id).fotos, null);
  // o PC vê só o que ainda não tem fotos
  assert.equal((await pc("/api/pc/pre-analise")).status, 200);
  let fila = (await (await pc("/api/pc/pre-analise")).json()).pedidos.map((p) => p.id);
  assert.ok(fila.includes(novo.id) && !fila.includes(conhecido.id), JSON.stringify({ fila, novo, conhecido }));
  assert.equal((await app("/api/pc/pre-analise")).status, 404);   // só o PC
  // achou: uma banda sem membros, a capa desta música; depois, a capa dá para trocar antes da música existir
  let r = await json(await pc(`/api/pc/pedido/${novo.id}/fotos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ modo: "capa", slug: "banda-nova-nova" }) }));
  assert.deepEqual(r.fotos, { modo: "capa", slug: "banda-nova-nova" });
  fila = (await (await pc("/api/pc/pre-analise")).json()).pedidos.map((p) => p.id);
  assert.ok(!fila.includes(novo.id));
  assert.equal((await app("/api/musicas/banda-nova-nova/capa", foto("capa dela"))).status, 200);
  // perto do vídeo, o PC leu as escolhas: uma troca depois disso vale no próximo vídeo
  r = await json(await pc(`/api/pc/pedido/${novo.id}/fotos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lidas: true }) }));
  assert.equal(r.fotos.modo, "capa"); assert.ok(r.fotos.lidas);
  lista = (await (await app("/api/musicas")).json()).pedidos;
  assert.ok(JSON.parse(lista.find((p) => p.id === novo.id).fotos).lidas);
  assert.equal((await pc(`/api/pc/pedido/${novo.id}/fotos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ modo: "outro" }) })).status, 400);
  assert.equal((await pc(`/api/pc/pedido/${novo.id}/fotos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: "../x" }) })).status, 400);
  assert.equal((await pc("/api/pc/pedido/99999/fotos", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 404);
});
