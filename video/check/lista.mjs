// Conferência das músicas dela no início (2.11): no Chrome sem janela, em tamanho de iPhone, no app no ar, com as
// músicas de teste "teste-NN" já na biblioteca (o script de prova põe e tira). Confere: a ordem segue a última vez
// tocada (e tocar uma música no player a traz para o começo); o filtro por grupo; segurar uma capa abre Salvar e
// Apagar; apagar pede confirmação ("Deixa" não apaga) e tira a música da tela e da nuvem.
// Uso: node check/lista.mjs <url> <slug de uma música de verdade, para tocar>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, REAL] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
const naTela = () => page.$$eval("#musicas .cover", (as) => as.map((a) => a.dataset.slug));
const naNuvem = () => page.evaluate(async () => (await (await fetch("/api/musicas", { cache: "no-store" })).json()).musicas);
const abrir = async () => { await page.goto(BASE, { waitUntil: "networkidle2" }); await page.waitForSelector("#musicas .cover"); };

// 1. a ordem: a última vez tocada (ou, nunca tocada, quando chegou), da mais recente para a mais antiga
await abrir();
let nuvem = await naNuvem();
const esperado = [...nuvem].sort((a, b) => (b.tocada || b.atualizada).localeCompare(a.tocada || a.atualizada)).map((m) => m.slug);
const tela = await naTela();
check(nuvem.filter((m) => m.slug.startsWith("teste-")).length === 20, `20 músicas de teste na biblioteca (${nuvem.length} ao todo)`);
check(JSON.stringify(tela) === JSON.stringify(esperado), `a ordem na tela segue a última vez tocada (${tela.slice(0, 4).join(", ")}…)`);

// tocar uma música no player a traz para o começo
await page.goto(`${BASE}/video?musica=${REAL}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
await page.tap("#bigplay");
await wait(2500);
await abrir();
check((await naTela())[0] === REAL, `tocou ${REAL} no player: ela vai para o começo (${(await naTela())[0]})`);

// 2. o filtro por grupo
await page.tap('[data-grupo="Grupo Teste B"]');
let so = await page.$$eval("#musicas .cover span", (s) => s.map((x) => x.textContent));
check(so.length === 5 && so.every((g) => g === "Grupo Teste B"), `filtro "Grupo Teste B": ${so.length} capas, todas do grupo`);
check(await page.$eval('[data-grupo="Grupo Teste B"]', (b) => b.getAttribute("aria-pressed") === "true"), "o filtro escolhido fica marcado");
await page.tap('[data-grupo="Todas"]');
check((await naTela()).length === nuvem.length, `"Todas": as ${nuvem.length} de volta`);

// 3. segurar uma capa: Salvar vídeo e Apagar
const segurar = async (slug) => {
  await page.$eval(`.cover[data-slug="${slug}"]`, (el) => el.scrollIntoView({ block: "center" }));
  const b = await (await page.$(`.cover[data-slug="${slug}"]`)).boundingBox();
  await page.touchscreen.touchStart(b.x + b.width / 2, b.y + b.height / 2); await wait(800); await page.touchscreen.touchEnd();
  await page.waitForFunction(() => !document.getElementById("folha").hidden, { timeout: 3000 }).catch(() => {});
};
await segurar("teste-00");
const folha = await page.$eval("#folha", (f) => (f.hidden ? null : f.innerText));
check(folha?.includes("📲 Salvar vídeo") && folha.includes("🗑️ Apagar"), `segurar a capa abre: ${folha?.replace(/\s+/g, " ")}`);
check(page.url().startsWith(BASE) && !page.url().includes("/video"), "segurar não abre o player");

// 4. apagar pede confirmação; "Deixa" não apaga
await page.tap('[data-acao="apagar"]');
const confirma = await page.$eval("#folha-conteudo", (f) => f.innerText);
check(confirma.includes("Apagar Teste 00?") && confirma.includes("Deixa"), `confirmação na própria tela: ${confirma.replace(/\s+/g, " ")}`);
await page.tap('[data-acao="fechar"]');
check((await naTela()).includes("teste-00") && (await naNuvem()).some((m) => m.slug === "teste-00"), '"Deixa": a música continua');

// pelo "⋯" também; agora apaga de verdade
await page.$eval('[data-mais="teste-00"]', (el) => el.scrollIntoView({ block: "center" }));
await page.tap('[data-mais="teste-00"]');
await page.tap('[data-acao="apagar"]');
await page.tap('[data-acao="apagar-sim"]');
await page.waitForFunction(() => !document.querySelector('.cover[data-slug="teste-00"]'), { timeout: 10000 }).catch(() => {});
check(!(await naTela()).includes("teste-00"), "apagada: sai da tela");
check(!(await naNuvem()).some((m) => m.slug === "teste-00"), "apagada: sai da nuvem");
check((await page.$eval("#toast", (t) => t.innerText)).includes("Teste 00 saiu das suas músicas"), "e ela fica sabendo");

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
