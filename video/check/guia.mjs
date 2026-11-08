// Conferência da voz guia (2.9): no Chrome sem janela, em tamanho de iPhone, ligar e desligar a voz guia no meio da
// música troca de vídeo e continua do mesmo ponto (diferença menor que 0,1 s), tocando como estava.
// Uso: node check/guia.mjs <url> <slug>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG] = process.argv.slice(2);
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
await page.evaluate(() => { try { localStorage.removeItem("vozGuia"); } catch {} });
await page.tap("#bigplay");
await page.$eval("#seek", (s) => { s.value = 400; s.dispatchEvent(new Event("input")); s.dispatchEvent(new Event("change")); });
await wait(2500);

for (const liga of [true, false]) {
  await page.tap("#v"); // os botões voltam
  // o salto: o tempo no instante do toque e o tempo do vídeo novo quando ele termina de pular
  const r = await page.evaluate(() => new Promise((res) => {
    const v = document.getElementById("v"), antes = v.currentTime, t0 = performance.now();
    v.addEventListener("seeked", () => res({ antes, depois: v.currentTime, src: v.currentSrc, ms: performance.now() - t0 }), { once: true });
    document.getElementById("guia").click();
  }));
  check(r.src.includes(liga ? "video-comvoz" : "video-karaoke"), `${liga ? "liga" : "desliga"}: trocou para ${r.src.split("/").pop()} em ${Math.round(r.ms)} ms`);
  check(Math.abs(r.depois - r.antes) < 0.1, `${liga ? "liga" : "desliga"}: continuou do mesmo ponto (${r.antes.toFixed(3)} s → ${r.depois.toFixed(3)} s)`);
  await wait(1500);
  const t = await page.$eval("#v", (v) => ({ paused: v.paused, t: v.currentTime }));
  check(!t.paused && t.t > r.depois + 0.5, `${liga ? "liga" : "desliga"}: continua tocando (${t.t.toFixed(1)} s)`);
  check((await page.$eval("#guia", (b) => b.getAttribute("aria-pressed"))) === String(liga), `${liga ? "liga" : "desliga"}: o botão mostra ${liga ? "ligada" : "desligada"}`);
}
// a escolha fica guardada: abrindo outra vez, vem como ela deixou
await page.tap("#v"); await page.$eval("#guia", (b) => b.click());
await page.goto(`${BASE}/video?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
check((await page.$eval("#v", (v) => v.currentSrc || v.src)).includes("video-comvoz"), "abrindo de novo, a voz guia continua ligada");
await page.evaluate(() => { try { localStorage.removeItem("vozGuia"); } catch {} });

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
