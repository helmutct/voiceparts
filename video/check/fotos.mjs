// Conferência das fotos do vídeo (19/11/2026), como uma pessoa: num Chrome sem janela em tamanho de celular, com toques e
// o mouse mexendo o tempo todo (uma mão de verdade não para), contra um Worker local (o createTestHarness do wrangler,
// com o R2 e o D1 locais, novos a cada vez): nada muda no app no ar. Confere:
// 1. um pedido de música de um grupo conhecido mostra "📸 Escolher as fotos" no Início, e a tela abre com a prévia e
//    uma linha por membro;
// 2. nos Ajustes de uma música do grupo, "🔄 Refazer o vídeo" abre a tela das fotos antes; trocar a foto de um membro
//    (um arquivo do celular) muda a foto na prévia na hora; "Voltar à padrão" volta a do app (na prévia e na nuvem);
//    "Refazer o vídeo" pede o vídeo novo;
// 3. no You & Me, "Fazer o vídeo" passa pelas fotos do ME e do YOU; trocar a do ME muda a prévia, e "Fazer o vídeo" pede.
// Uso (da pasta video): node check/fotos.mjs [<grupo> <música do grupo>]   (padrão: IVE ive-kitsch; FOTOS=<pasta> guarda as telas)
//      NUVEM=<pasta do cloud> usa outra versão do Worker (a de antes, para provar que a conferência falha nela)
import { createRequire } from "node:module";
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import puppeteer from "puppeteer-core";

const [GRUPO = "IVE", SLUG = "ive-kitsch"] = process.argv.slice(2);
const NUVEM = resolve(process.env.NUVEM || "../cloud");
const CHAVE = "chave-da-conferencia", SEGREDO = "segredo-da-conferencia";
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const g = GRUPO.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// ---------- o Worker local, com o grupo e a música deste PC ----------
const { createTestHarness } = await import(pathToFileURL(createRequire(resolve("../cloud/package.json")).resolve("wrangler")).href);
const nuvem = createTestHarness({ root: NUVEM, workers: [{ configPath: "./wrangler.jsonc", secrets: { APP_ACCESS_KEY: CHAVE, APP_UPLOAD_SECRET: SEGREDO } }] });
const { url } = await nuvem.listen();
const BASE = url.origin;
const env = await nuvem.getWorker().getEnv();
for (const f of readdirSync(join(NUVEM, "migrations")).sort()) {
  for (const s of readFileSync(join(NUVEM, "migrations", f), "utf-8").replace(/--.*$/gm, "").split(";").map((x) => x.trim()).filter(Boolean)) await env.DB.prepare(s).run();
}
const perfil = JSON.parse(readFileSync(`../data/groups/${g}.json`, "utf-8"));
await env.FILES.put(`grupos/${g}.json`, JSON.stringify(perfil));
for (const m of perfil.members) if (m.photo) await env.FILES.put(`grupos/${m.photo}`, readFileSync(`../data/groups/${m.photo}`), { httpMetadata: { contentType: "image/png" } });
const pub = `public/musicas/${SLUG}`;
for (const f of readdirSync(pub).filter((x) => /^(song\.json|membro-.*\.png|capa\.jpg)$/.test(x))) {
  await env.FILES.put(`musicas/${SLUG}/${f}`, readFileSync(join(pub, f)), { httpMetadata: { contentType: f.endsWith(".json") ? "application/json" : f.endsWith(".png") ? "image/png" : "image/jpeg" } });
}
const song = JSON.parse(readFileSync(join(pub, "song.json"), "utf-8"));
await env.DB.prepare("insert into musicas (slug, titulo, artista, situacao, atualizada) values (?, ?, ?, 'pronta', ?)").bind(SLUG, song.title, song.artist, new Date().toISOString()).run();
await env.DB.prepare("insert into pc (id, ultimo_sinal) values (1, ?)").bind(new Date().toISOString()).run();
// o pedido de uma música nova do grupo (pelo app, como ela pede)
const pedido = await (await nuvem.fetch("/api/pedidos", { method: "POST", headers: { Cookie: `aos=${CHAVE}`, "Content-Type": "application/json" },
  body: JSON.stringify({ itunes_id: 999001, titulo: "Uma Nova", artista: perfil.group }) })).json();
// a foto que ela escolhe no celular
mkdirSync("../data/tmp", { recursive: true });
const FOTO = resolve("../data/tmp/foto-da-conferencia.png");
writeFileSync(FOTO, readFileSync(`../data/groups/${perfil.members.at(-1).photo}`));

// ---------- o celular ----------
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: CHAVE, domain: url.hostname, path: "/" });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
await page.evaluateOnNewDocument(() => { try { for (const k of ["tourFotos", "tourDueto", "tourAjustes", "tourInicio", "apresentou", "avisoPerguntado"]) localStorage.setItem(k, "visto"); } catch {} });
// a mão que não para: o mouse mexe um pouco o tempo todo, entre um toque e outro
let mexendo = true;
(async () => { while (mexendo) { try { await page.mouse.move(40 + Math.random() * 300, 100 + Math.random() * 600, { steps: 3 }); } catch {} await wait(120 + Math.random() * 200); } })();
const tocar = async (sel) => { for (let k = 0; k < 6; k++) { try { await page.tap(sel); return true; } catch { await wait(500); } } return false; };
const ir = async (caminho) => { await page.goto(`${BASE}${caminho}`, { waitUntil: "domcontentloaded" }); };
// as fotos que a prévia está mostrando (as imagens do vídeo dentro do quadro da prévia)
const fotosDaPrevia = () => page.$$eval("#previa img", (is) => is.map((i) => i.getAttribute("src") || "")).catch(() => []);
const ate = async (cond, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return true; await wait(300); } return false; };
const foto = async (nome) => { if (process.env.FOTOS) { mkdirSync(process.env.FOTOS, { recursive: true }); await page.screenshot({ path: join(process.env.FOTOS, `${nome}.png`), fullPage: true }); } };
const escolher = async (chave) => {
  const input = await page.$(`input[data-arquivo="${chave}"]`);
  if (!input) return false;
  await input.uploadFile(FOTO);
  return true;
};

try {
  // 1. o pedido da música nova: "📸 Escolher as fotos" no Início
  await ir("/");
  const link = await ate(() => page.$(`[data-fotos-pedido="${pedido.id}"]`).then(Boolean));
  check(link, "o pedido de uma música do grupo mostra \"📸 Escolher as fotos\" no Início");
  if (link) {
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), tocar(`[data-fotos-pedido="${pedido.id}"]`)]);
    const linhas = await ate(async () => (await page.$$("[data-foto^='m:']")).length === perfil.members.length);
    check(linhas, `a tela das fotos abre com uma linha por membro (${(await page.$$("[data-foto^='m:']")).length} de ${perfil.members.length})`);
    check(await ate(async () => (await fotosDaPrevia()).some((s) => s.includes(`/files/grupos/${g}/`))), "a prévia (com a letra de exemplo) mostra as fotos do grupo");
  }

  // 2. Ajustes → Refazer o vídeo → as fotos antes; trocar, ver na prévia, voltar à padrão
  await ir(`/ajustes?musica=${SLUG}`);
  await page.waitForSelector("#refazer", { timeout: 20000 });
  await page.$eval("#refazer", (b) => b.scrollIntoView({ block: "center" })); await wait(400);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {}), tocar("#refazer")]);
  check(new URL(page.url()).pathname.startsWith("/fotos"), `"🔄 Refazer o vídeo" abre as fotos do vídeo antes (${new URL(page.url()).pathname})`);
  const membro = song.members?.[0]?.id ?? perfil.members[0].id;
  const temLinha = await ate(() => page.$(`[data-foto="m:${membro}"]`).then(Boolean));
  if (temLinha) {
    await ate(async () => (await fotosDaPrevia()).some((s) => s.includes(`/files/grupos/${g}/`) || s.includes("membro-")));
    const antes = await fotosDaPrevia();
    await page.$eval(`[data-foto="m:${membro}"]`, (e) => e.scrollIntoView({ block: "center" })); await wait(300);
    await escolher(`m:${membro}`);
    const viu = await ate(async () => (await fotosDaPrevia()).some((s) => s.startsWith("data:image/")));
    await wait(1500); await foto("grupo-trocada");
    check(viu, `trocar a foto de ${membro}: a prévia mostra a foto nova na hora (antes: ${antes.length} fotos)`);
    const salvo = await ate(async () => !!JSON.parse(await (await env.FILES.get(`grupos/${g}.json`)).text()).members.find((m) => m.id === membro).foto_nova);
    check(salvo, "a foto nova foi para a nuvem (o computador recorta antes do vídeo)");
    check(await ate(() => page.$(`[data-voltar="m:${membro}"]`).then(Boolean)), "aparece \"↩️ Voltar à padrão\"");
    await tocar(`[data-voltar="m:${membro}"]`);
    check(await ate(async () => !(await fotosDaPrevia()).some((s) => s.startsWith("data:image/"))), "\"Voltar à padrão\": a prévia volta a foto do app");
    const p2 = JSON.parse(await (await env.FILES.get(`grupos/${g}.json`)).text()).members.find((m) => m.id === membro);
    check(!p2.foto_nova && !!p2.voltou_padrao && !(await page.$(`[data-voltar="m:${membro}"]`)), "na nuvem também voltou (o computador volta a dele), e o \"Voltar à padrão\" some");
    await tocar("#continuar");
    const refez = await ate(async () => !!(await env.DB.prepare("select id from pedidos where slug = ? and tipo = 'ajuste'").bind(SLUG).first()));
    check(refez, "\"🔄 Refazer o vídeo\" pede o vídeo novo");
  } else check(false, "a tela das fotos mostra os membros da música");

  // 3. You & Me: Fazer o vídeo → as fotos do ME e do YOU
  await ir(`/dueto?musica=${SLUG}`);
  await page.waitForSelector("#fazer:not([disabled])", { timeout: 20000 }).catch(() => {});
  await wait(800);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {}), tocar("#fazer")]);
  const meYou = await ate(async () => (await page.$$eval("[data-foto] .nome", (n) => n.map((x) => x.textContent))).join("|").includes("ME · Minji"));
  const nomes = await page.$$eval("[data-foto] .nome", (n) => n.map((x) => x.firstChild?.textContent)).catch(() => []);
  check(meYou && nomes.includes("YOU · Y/N"), `You & Me: "Fazer o vídeo" passa pelas fotos do ME e do YOU (${nomes.join(", ")})`);
  if (meYou) {
    await ate(async () => (await fotosDaPrevia()).length > 0);
    await escolher("me");
    const viuMe = await ate(async () => (await fotosDaPrevia()).some((s) => s.startsWith("data:image/")));
    await wait(1500); await foto("dueto-me");
    check(viuMe, "trocar a foto do ME muda a prévia na hora");
    check(await ate(async () => !!(await env.FILES.head("dueto/me.jpg"))), "a foto do ME foi para a nuvem (vale em todos os You & Me)");
    check(await ate(() => page.$('[data-voltar="me"]').then(Boolean)), "o ME ganha \"↩️ Voltar à padrão\"");
    await tocar("#continuar");
    check(await ate(async () => !!(await env.DB.prepare("select id from pedidos where slug = ? and tipo like 'dueto:%'").bind(SLUG).first())), "\"Fazer o vídeo 💞\" pede o You & Me");
  }
} finally {
  mexendo = false;
  await browser.close();
  await nuvem.close();
}
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
