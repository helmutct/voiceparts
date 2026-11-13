// Conferência da limpeza (8.1), de ponta a ponta, no app no ar, com uma música de verdade da biblioteca: salvar na
// galeria pelo player; a limpeza da nuvem (com o prazo zerado só aqui) tira os vídeos e mantém o resto; o WAV do PC sai;
// a capa aparece apagadinha e o toque pede para refazer; o preparador da bandeja (o de verdade, ligado) refaz; a música
// volta a tocar e o WAV volta do original. O espaço da nuvem aparece no início.
// Uso: node check/limpeza.mjs <url> <slug>
import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import puppeteer from "puppeteer-core";

const [BASE, SLUG] = process.argv.slice(2);
const WAV = `../data/songs/${SLUG}/audio.wav`;
const py = async (code) => (await promisify(execFile)("uv", ["run", "python", "-c", code], { cwd: "..", encoding: "utf-8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } })).stdout.trim();
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
const status = (f) => page.evaluate(async (u) => (await fetch(u, { method: "HEAD", cache: "no-store" })).status, `/files/musicas/${SLUG}/${f}`);
const musica = () => page.evaluate(async (s) => { const d = await (await fetch("/api/musicas", { cache: "no-store" })).json();
  return { m: d.musicas.find((x) => x.slug === s), p: d.pedidos.find((x) => x.titulo && x.tipo === "refazer") }; }, SLUG);

// 1) salvar na galeria pelo player (no computador, o download comum)
await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
const salvou = page.waitForResponse((r) => r.url().endsWith("/api/salvou"), { timeout: 120000 });
await page.$eval("#folha-mais [data-salvar]", (b) => b.click());
check((await salvou).status() === 200, "salvar na galeria avisou a nuvem (/api/salvou)");

// 2) a limpeza da nuvem (prazo zerado só nesta conferência) e o WAV do PC
const limpas = JSON.parse(await py(`import json; from app import preparador; print(json.dumps(preparador._post('/api/pc/limpar', {'dias': 0})))`)).limpas;
check(limpas.includes(SLUG), `a nuvem limpou: ${limpas.join(", ")}`);
const st = Object.fromEntries(await Promise.all(["video-karaoke.mp4", "video-comvoz.mp4", "song.json", "original.m4a", "fundo.jpg"].map(async (f) => [f, await status(f)])));
check(st["video-karaoke.mp4"] === 404 && st["video-comvoz.mp4"] === 404 && ["song.json", "original.m4a", "fundo.jpg"].every((f) => st[f] === 200),
  `os vídeos saíram e o resto ficou (${Object.entries(st).map(([f, s]) => `${f} ${s}`).join(", ")})`);
await py(`from pathlib import Path; Path("data/songs/${SLUG}/audio.wav").unlink()`);
check(!existsSync(WAV), "o WAV do PC saiu (o original fica)");

// 3) no início: apagadinha; o toque pede para refazer; o espaço da nuvem aparece
await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(`.cover[data-slug="${SLUG}"]`, { timeout: 30000 });
check(await page.$eval(`.cover[data-slug="${SLUG}"]`, (a) => a.hasAttribute("data-limpa") && a.innerText.includes("trazer de volta")), "a capa aparece apagadinha: \"💤 toca para trazer de volta\"");
// (o espaço da nuvem fica na página do papai: em 12/11/2026 saiu do Início dela)
await page.goto(`${BASE}/papai`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !document.getElementById("espaco").hidden, { timeout: 30000 }).catch(() => {});
check(/GB da nuvem em uso/.test(await page.$eval("#espaco", (e) => e.innerText)), `o espaço aparece na /papai: "${await page.$eval("#espaco", (e) => e.innerText)}"`);
await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(`.cover[data-slug="${SLUG}"]`, { timeout: 30000 });
await page.tap(`.cover[data-slug="${SLUG}"]`);
await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 15000 }).catch(() => {});
check((await page.$eval("#toast", (t) => t.innerText)).includes("preparar de novo") && page.url().endsWith("/"), `o toque não abre o player e avisa: "${await page.$eval("#toast", (t) => t.innerText)}"`);
const pedido = (await musica()).p;
check(pedido, `pedido "refazer" na fila (${pedido?.id}, ${pedido?.estado})`);

// 4) o preparador da bandeja refaz (o de verdade, ligado); até 20 min
const t0 = Date.now();
let volta;
while (Date.now() - t0 < 20 * 60000) {
  volta = await musica();
  if (!volta.m.limpa && !volta.p) break;
  await wait(15000);
}
check(!volta.m.limpa && (await status("video-karaoke.mp4")) === 200, `o PC refez em ${((Date.now() - t0) / 60000).toFixed(1)} min e os vídeos voltaram`);
check(existsSync(WAV), "o WAV voltou do original");

// 5) a música toca de novo
await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
const ok = await page.waitForFunction(() => document.getElementById("v").readyState >= 2 && document.getElementById("v").duration > 0, { timeout: 30000 }).then(() => true, () => false);
await page.tap("#bigplay").catch(() => {});
await wait(2500);
const t = await page.evaluate(() => document.getElementById("v").currentTime);
check(ok && t > 1, `a música toca de novo (${t.toFixed(1)} s)`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
