// Conferência do atraso da letra (2.8): no Chrome sem janela, em tamanho de iPhone, no app no ar. Pelo "⋯" do
// player, "A letra está adiantada" duas vezes (+0,5 s): na prévia, num instante logo depois do começo de uma frase,
// ela ainda não aparece (antes aparecia); salva uma vez, ~1 s depois de parar; fechando e abrindo de novo, continua.
// Uso: node check/atraso.mjs <url> <slug> <índice da frase>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, K] = process.argv.slice(2);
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
const abrirAjustes = async () => {
  await page.goto(`${BASE}/video?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#mais");
  await page.evaluate(() => document.getElementById("v").play());   // (tocando, o tour da primeira vez sai da frente)
  await page.tap("#v"); await page.tap("#mais"); await wait(400);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#ir-ajustes")]);
  await page.waitForFunction(() => window.ajustes?.song && window.ajustes.player?.(), { timeout: 30000 });
};
await abrirAjustes();
check(page.url().includes(`/ajustes?musica=${SLUG}`), "\"⋯ Mais\" → \"Ajustes da música\" abre os Ajustes");
const { l, off0 } = await page.evaluate((k) => ({ l: window.ajustes.song.lines[k], off0: window.ajustes.song.lyrics_offset ?? 0 }), +K);
// a prévia em vários instantes ao redor da frase (o componente mostra a frase um pouco antes de ela começar)
// em quadros inteiros: +0,5 s são exatamente 15 quadros
const Ts = [-1.2, -0.8, -0.4, 0, 0.4, 0.8, 1.2].map((d) => Math.round((l.start + off0 + d) * 30));
const textos = (fs) => page.evaluate(async (fs) => { const out = [];
  for (const f of fs) { window.ajustes.player().seekTo(f); await new Promise((x) => setTimeout(x, 500));
    // sem o relógio do player ("0:22 / 2:40"), que anda junto
    out.push(document.getElementById("previa").innerText.replace(/\d+:\d\d \/ \d+:\d\d/, "").replace(/\s+/g, " ")); }
  return out; }, fs);
const antes = await textos(Ts);
let puts = 0;
page.on("request", (r) => { if (r.method() === "PUT" && r.url().includes("/song")) puts++; });
await page.tap('[data-mover="0.25"]'); await page.tap('[data-mover="0.25"]');
check((await page.$eval("#atraso", (x) => x.textContent)) === `+${(off0 + 0.5).toFixed(2).replace(".", ",")} s`, `o ajuste aparece: ${await page.$eval("#atraso", (x) => x.textContent)}`);
const mesmos = await textos(Ts.map((f) => f + 15)), agora = await textos(Ts);
check(mesmos.every((x, k) => x === antes[k]), "com +0,5 s, a prévia mostra 0,5 s depois exatamente o que mostrava antes");
mesmos.forEach((x, k) => { if (x !== antes[k]) console.log(`   quadro ${Ts[k]}: antes "${antes[k].slice(-80)}" | depois "${x.slice(-80)}"`); });
check(agora.some((x, k) => x !== antes[k]), "e nos mesmos instantes ela mudou");
await wait(1800);
check(puts === 1, `salvo uma vez, ~1 s depois de parar (${puts})`);
const nuvem = await page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/song.json`, { cache: "no-store" })).json(), SLUG);
check(Math.abs((nuvem.lyrics_offset ?? 0) - (off0 + 0.5)) < 0.001, `no song.json da nuvem: lyrics_offset ${nuvem.lyrics_offset}`);

await abrirAjustes();
check((await page.$eval("#atraso", (x) => x.textContent)) === `+${(off0 + 0.5).toFixed(2).replace(".", ",")} s`, "fechando e abrindo de novo, o ajuste continua");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
