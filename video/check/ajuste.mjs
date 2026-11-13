// Conferência da prévia e do ajuste gravado na nuvem (2.20): no Chrome sem janela, em tamanho de iPhone, no app no ar,
// com o preparador parado. Muda a primeira palavra de uma frase (marcada por_ela), confere que a prévia mostra na hora,
// salva, e confere: o song.json da nuvem tem o ajuste, e a faixa "Preparando" mostra o pedido do ajuste esperando o PC.
// Uso: node check/ajuste.mjs <url> <slug> <índice da frase> <palavra nova>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, I, PALAVRA] = process.argv.slice(2);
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
await page.goto(`${BASE}/previa?musica=${SLUG}`, { waitUntil: "networkidle2" });
await page.evaluate(() => window.previaPronta);
await page.evaluate((i) => { const s = window.previa.song; window.previa.player().seekTo(Math.round((s.lines[i].start + 0.3) * window.previa.FPS)); }, +I);
await wait(1500);
const tela = () => page.evaluate(() => document.getElementById("tela").innerText);
const antes = await tela();
check(!antes.includes(PALAVRA), "antes do ajuste, a frase como estava");
const t0 = Date.now();
await page.evaluate((i, w) => {
  const s = structuredClone(window.previa.song), l = s.lines[i];
  l.rom = l.rom.replace(/^\S+/, w); if (l.romWords) l.romWords[0] = w; l.por_ela = true;
  window.previa.atualizar(s);
}, +I, PALAVRA);
await page.waitForFunction((w) => document.getElementById("tela").innerText.includes(w), { timeout: 3000 }, PALAVRA).catch(() => {});
check((await tela()).includes(PALAVRA), `a prévia mostra o ajuste na hora (${Date.now() - t0} ms)`);
await page.screenshot({ path: "../data/tmp/ajuste-previa.png" });

const r = await page.evaluate(() => window.previa.salvar()).catch((e) => ({ erro: e.message }));
check(r.ok && r.pedido, `salvo na nuvem; pedido ${r.pedido ?? r.erro} para o PC refazer o vídeo`);
const nuvem = await page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/song.json`, { cache: "no-store" })).json(), SLUG);
check(nuvem.ajustada_em && nuvem.lines[+I].rom.startsWith(PALAVRA) && nuvem.lines[+I].por_ela, `o song.json da nuvem tem o ajuste (${nuvem.ajustada_em})`);
// um song.json estragado não entra
const ruim = await page.evaluate(async (s) => { const x = structuredClone(window.previa.song); x.lines[0].end = x.lines[0].start - 1;
  const q = await fetch(`/api/musicas/${s}/song`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(x) }); return [q.status, (await q.json()).erro]; }, SLUG);
check(ruim[0] === 400, `um ajuste fora do formato é recusado (${ruim.join(": ")})`);

await page.goto(BASE, { waitUntil: "networkidle2" });
const faixa = await page.$eval(`[data-pedido="${r.pedido}"]`, (b) => b.innerText).catch(() => "");
check(/(Seu ajuste: (já vai começar ✨|fica pronto em ~\d+ min)|Esperando a vez|Fica pronta quando o computador ligar 💻)/.test(faixa), `na faixa: ${faixa.replace(/\s+/g, " ")}`);
check(await page.$(`.cover[data-slug="${SLUG}"]`) !== null, "o vídeo anterior continua na lista enquanto o PC refaz");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
