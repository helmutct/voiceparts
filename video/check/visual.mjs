// Teste visual (1.21): abre o componente real no Chrome sem janela, passa por todas as
// frases e confere área segura, no máximo 2 linhas e caracteres que existem nas fontes.
// Uso: node check/visual.mjs <song.json> [<song.json> ...]   (depois de `npm run build:check`)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

// área segura do vertical (1.10): conteúdo entre x=70 e x=900; nada nos 450 px de baixo
const SAFE = { left: 70, right: 900, bottom: 1920 - 450 };

function chrome() {
  const base = "node_modules/.remotion/chrome-headless-shell";
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk(base).find((f) => f.endsWith("chrome-headless-shell.exe") || f.endsWith("chrome-headless-shell"));
}

const bundle = readFileSync("out/visual-page.js", "utf-8");
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
let failed = false;
for (const file of process.argv.slice(2)) {
  const song = JSON.parse(readFileSync(file, "utf-8"));
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920 });
  await page.setContent(`<html><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)}</script><script>${bundle}</script></body></html>`, { waitUntil: "networkidle0" });
  const problems = [];
  for (const [i, l] of song.lines.entries()) {
    const m = await page.evaluate((f) => window.__measure(f), Math.round((l.start + 0.3) * 30));
    for (const role of ["rom", "hangul"]) {
      const r = m[role];
      if (!r) continue;
      const rows = r.rows;
      if (rows > 2) problems.push(`frase ${i} (${role}): ${rows} linhas (altura ÷ fonte daria ${Math.round(r.height / (r.fontSize * 1.15))}) | ${l.rom.slice(0, 40)}`);
      if (r.right > SAFE.right + 1 || r.left < SAFE.left - 1) problems.push(`frase ${i} (${role}): sai da área segura na horizontal (${Math.round(r.left)}–${Math.round(r.right)})`);
      if (r.bottom > SAFE.bottom) problems.push(`frase ${i} (${role}): invade a parte de baixo (até y=${Math.round(r.bottom)})`);
    }
  }
  const text = song.lines.map((l) => l.text).join(" "), rom = song.lines.map((l) => l.rom).join(" ");
  const missing = [...(await page.evaluate((t) => window.__glyphs(t, ["Jua", "Nunito"]), text)), ...(await page.evaluate((t) => window.__glyphs(t, ["Nunito"]), rom))];
  if (missing.length) problems.push(`caracteres sem fonte: ${[...new Set(missing)].join(" ")}`);
  await page.close();
  failed ||= problems.length > 0;
  console.log(`${problems.length ? "FALHOU" : "PASSOU"} ${song.title}: ${song.lines.length} frases conferidas${problems.length ? ` | ${problems.length} problemas` : ""}`);
  problems.slice(0, 6).forEach((p) => console.log("   " + p));
}
await browser.close();
process.exit(failed ? 1 : 0);
