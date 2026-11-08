// Conferência do "Tá estranho" (2.19): no Chrome sem janela, em tamanho de iPhone, no app no ar. Pula para o meio de
// uma frase conhecida, toca no botão e confere: a frase dela, e a marca na nuvem com a frase certa (pelo song.json da
// nuvem) e a versão. Imprime o id da marca, para o script de prova ver se ela chega ao histórico do PC.
// Uso: node check/estranho.mjs <url> <slug> <índice da frase>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, I] = process.argv.slice(2);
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
await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
const song = await page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/song.json`, { cache: "no-store" })).json(), SLUG);
const l = song.lines[+I], meio = (l.start + l.end) / 2 + (song.lyrics_offset ?? 0);
await page.tap("#bigplay");
await page.$eval("#v", (v, t) => { v.currentTime = t; }, meio);
await wait(800);
let marcou = null;
page.on("response", async (r) => { if (r.url().endsWith("/api/marcas")) marcou = await r.json().catch(() => null); });
await page.tap("#v");
await page.tap("#estranho");
await page.waitForFunction(() => !document.getElementById("aviso").hidden, { timeout: 8000 }).catch(() => {});
check((await page.$eval("#aviso", (a) => a.innerText)).startsWith("Valeu! Vou olhar essa parte 👀"), "a frase dela: \"Valeu! Vou olhar essa parte 👀\"");
// 2.26: e o "Arrumar agora?", que abre essa frase no "Ajustar uma frase"
const arrumar = await page.$eval("#arrumar", (x) => x.getAttribute("href")).catch(() => null);
check(arrumar === `/ajustar?musica=${SLUG}&frase=${I}`, `"Arrumar agora?" leva para a frase (${arrumar})`);
// como o PC vê
const r = await fetch(`${BASE}/api/pc/marcas`, { headers: { Authorization: `Bearer ${process.env.APP_UPLOAD_SECRET}` } });
const m = (await r.json()).marcas.find((x) => x.id === marcou?.id);
check(m?.frase === +I, `a marca caiu na frase ${m?.frase} (esperada ${I}: "${l.text}")`);
check(m && m.slug === SLUG && m.texto === l.text && Math.abs(m.instante - meio) < 1.5, `na nuvem: ${m?.slug}, ${m?.instante?.toFixed(1)} s, "${m?.texto}", versão ${m?.versao}`);
await browser.close();
console.log(`MARCA ${marcou?.id}`);
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
