// Conferência dos estados (2.6): no Chrome sem janela, em tamanho de iPhone, no app no ar, cada estado da tabela
// provocado de propósito (a resposta da biblioteca é trocada por uma música de teste em cada estado). Confere a frase
// de cada capinha, a etapa ao tocar, a quase pronta como pronta e o brilho da que acabou de ficar pronta.
// Uso: node check/estados.mjs <url> [--foto <arquivo.png>]
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const BASE = process.argv[2];
const fi = process.argv.indexOf("--foto"), FOTO = fi > 0 ? process.argv[fi + 1] : null;
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };

const ped = (id, titulo, estado, extra = {}) => ({ id, titulo, artista: "Grupo Teste", estado, etapa: null, progresso: null, tentativas: 0, capa: null, ...extra });
const mus = (slug, titulo, situacao) => ({ slug, titulo, artista: "Grupo Teste", situacao, atualizada: "2026-11-08", capa: null });
let resposta;
const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
await page.setRequestInterception(true);
page.on("request", (r) => (r.url().endsWith("/api/musicas") ? r.respond({ contentType: "application/json", body: JSON.stringify(resposta) }) : r.continue()));
const linha = (id) => page.$eval(`[data-pedido="${id}"] span:not(.art)`, (e) => e.innerText).catch(() => null);

// PC ligado: cada estado de pedido
resposta = { pc: { ligado: true }, musicas: [mus("t-pronta", "Pronta Teste", "pronta"), mus("t-quase", "Quase Teste", "quase pronta")], pedidos: [
  ped(1, "Na Fila", "esperando"), ped(2, "No Meio", "preparando", { etapa: "Fazendo o vídeo…", progresso: 0.4 }),
  ped(3, "De Novo", "esperando", { tentativas: 2 }), ped(4, "Servico Fora", "tentar depois"), ped(5, "Nao Deu", "não dá"), ped(6, "Dificil", "erro")] };
await page.evaluate(() => { try { localStorage.removeItem("vistas"); } catch {} });
await page.goto(BASE, { waitUntil: "networkidle0" });
// (os totais medidos em 09/11/2026: música nova ~18 min; 40% feito → ~11)
const esperado = { 1: "Já vai começar ✨", 2: "Ficando pronta… ~11 min", 3: "Ficando pronta… ~18 min", 4: "Ficando pronta… ~18 min",
  5: "Essa ainda não deu certo 😢", 6: "Essa está difícil 😢 — já avisei o papai" };
for (const [id, txt] of Object.entries(esperado)) check((await linha(id)) === txt, `PC ligado, pedido ${id}: "${await linha(id)}"`);
check(await page.$('[data-pedido="2"] .bar') !== null, "preparando: com a barrinha");
await page.tap('[data-pedido="2"]');
await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 5000 }).catch(() => {});
check((await page.$eval("#toast", (t) => t.innerText)) === "No Meio: Fazendo o vídeo… 40%", `tocando na capinha, a etapa: "${await page.$eval("#toast", (t) => t.innerText)}"`);
// 17/11/2026: o conferir saiu; a quase pronta é, para ela, uma música pronta (sem 👀)
check(await page.$eval('a[href*="t-quase"]', (a) => !a.parentElement.querySelector(".eye") && !a.closest(".cell").innerText.includes("conferir")), "quase pronta: a capa como a de uma pronta, sem 👀");
check(await page.$eval('a[href*="t-pronta"]', (a) => !a.parentElement.querySelector(".eye")), "pronta: a capa normal");
if (FOTO) await page.screenshot({ path: FOTO, fullPage: true });

// PC desligado: o que ainda não começou, o que estava no meio e o que vai tentar de novo esperam o computador
resposta = { ...resposta, pc: { ligado: false } };
await page.evaluate(() => carregar());
for (const id of [1, 2, 3, 4]) check((await linha(id)) === "Fica pronta quando o computador ligar 💻", `PC desligado, pedido ${id}: "${await linha(id)}"`);
check(await page.$('[data-pedido="2"] .bar') === null, "PC desligado: sem barrinha");

// ficou pronta: sai da faixa e entra nas músicas dela com um brilho; as outras não brilham
resposta = { pc: { ligado: true }, pedidos: resposta.pedidos.filter((p) => p.id !== 2), musicas: [mus("t-nova", "No Meio", "pronta"), ...resposta.musicas] };
await page.evaluate(() => carregar());
check(await page.$('[data-pedido="2"]') === null, "pronta: a capinha sai da faixa");
check(await page.$eval('a[href*="t-nova"]', (a) => a.classList.contains("glow")), "pronta: entra nas músicas dela com o brilho");
check(await page.$eval('a[href*="t-pronta"]', (a) => !a.classList.contains("glow")), "as que já estavam não brilham");
// abrindo o app de novo, a que ela já viu não brilha mais
await page.reload({ waitUntil: "networkidle0" });
check(await page.$eval('a[href*="t-nova"]', (a) => !a.classList.contains("glow")), "abrindo de novo: a que ela já viu não brilha");

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
