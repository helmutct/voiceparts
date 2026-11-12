// Conferência do "Colar a letra" (4.6): no Chrome sem janela, em tamanho de iPhone, no app no ar. Nos Ajustes da
// música, cola a letra (uma frase por linha) e confere: a nuvem guardou o texto e criou o pedido para o PC; uma letra
// curta demais é recusada. (O tempo certo é conferido depois, no PC, contra os tempos de verdade.)
// Uso: node check/colar.mjs <url> <slug> <arquivo com a letra>
import { readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, ARQ] = process.argv.slice(2);
const LETRA = readFileSync(ARQ, "utf-8").replace(/\r/g, "");   // a nuvem guarda sem o \r do Windows
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.ajustes?.song, { timeout: 30000 });
const colar = async (texto) => {
  if (await page.$eval("#colar-caixa", (c) => c.hidden)) await page.tap("#colar");
  await page.$eval("#colar-texto", (t, v) => { t.value = v; t.dispatchEvent(new Event("input")); }, texto);
  await page.tap("#colar-ok");
  await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 15000 }).catch(() => {});
  const t = await page.$eval("#toast", (x) => x.innerText); await page.evaluate(() => (document.getElementById("toast").hidden = true)); return t;
};
check((await colar("uma linha só")).includes("uma frase por linha"), "letra curta demais é recusada, com uma frase dela");
check(/^Fica pronta (em uns \d+ minutos|quando o computador ligar 💻)/.test(await colar(LETRA)), "a letra colada foi aceita, e diz quando fica pronta (pelo computador ligado ou não)");
const pedido = await page.evaluate(() => window.ajustes.colado?.pedido);
const nuvem = await page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/letra_colada.txt`, { cache: "no-store" })).text(), SLUG);
check(nuvem.trim() === LETRA.trim(), `a nuvem guardou o texto (${nuvem.split("\n").filter(Boolean).length} frases)`);
const fila = await page.evaluate(async () => (await (await fetch("/api/musicas", { cache: "no-store" })).json()).pedidos);
check(fila.some((p) => p.id === pedido && p.tipo === "colar"), `pedido ${pedido} "colar" na fila para o PC`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
