// Conferência do dance break (5.5): o componente real do vídeo, num Chrome sem janela, a cada 0,25 s da música
// inteira. O "DANCE BREAK" aparece só nas pausas marcadas pelo pipeline (da saída da frase anterior até a entrada da
// próxima), nunca junto com a letra; numa música sem pausa marcada, nunca aparece.
// Uso: node check/dance.mjs <song.json> [<song.json> ...]   (depois de `npm run build:check`)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const bundle = readFileSync("out/visual-page.js", "utf-8"), fontes = readFileSync("out/visual-page.css", "utf-8");
const FPS = 30, PASSO = 0.25, HIDE_AFTER = 1.0, SHOW_BEFORE = 0.9, LEAD = 0.18;
const fim = (l) => l.sungEnd ?? l.end;
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
for (const file of process.argv.slice(2)) {
  const song = JSON.parse(readFileSync(file, "utf-8")), L = song.lines, off = song.lyrics_offset ?? 0;
  // os vãos esperados, calculados aqui por conta própria a partir das marcas do pipeline
  const vaos = L.flatMap((l, i) => (l.dance_break && L[i + 1] ? [[fim(l) + HIDE_AFTER, Math.min(Math.max(fim(l), L[i + 1].start - SHOW_BEFORE), L[i + 1].start - LEAD)]] : []));
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920 });
  await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__measure, { timeout: 30000 });
  let fora = 0, junto = 0, dentro = 0, visto = 0, total = 0;
  for (let t = 0; t < song.duration; t += PASSO) {
    const m = await page.evaluate((f) => window.__measure(f), Math.round((t + off) * FPS));
    const esperado = vaos.some(([a, b]) => t >= a + 0.05 && t < b - 0.05), borda = vaos.some(([a, b]) => Math.abs(t - a) < 0.05 || Math.abs(t - b) < 0.05);
    total++;
    if (borda) continue;
    if (esperado) { dentro++; if (m.dance) visto++; }
    else if (m.dance) fora++;
    if (m.dance && m.rom) junto++;
  }
  const nome = `${song.title}:`;
  check(fora === 0, `${nome} o aviso não aparece fora das pausas marcadas (${fora} de ${total} instantes)`);
  check(junto === 0, `${nome} nunca junto com a letra`);
  check(visto === dentro, `${nome} ${vaos.length} dance break(s) ${vaos.map(([a, b]) => `${a.toFixed(1)}–${b.toFixed(1)} s`).join(", ") || ""}: aparece em ${visto} de ${dentro} instantes dentro deles`);
  await page.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
