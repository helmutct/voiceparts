// Conferência do retrato grande (3.9): o componente real do vídeo, num Chrome sem janela, a cada 0,25 s da música.
// Calculados aqui, por conta própria, a partir do song.json: os trechos em que uma pessoa só canta 4 s ou mais
// seguidos (vãos de até 1 s sem ninguém não quebram; outra pessoa ou todos, sim). O retrato aparece só neles (até
// 0,5 s depois), com a pessoa certa, e nunca troca em menos de 2,5 s.
// Uso: node check/retrato.mjs <song.json> [<song.json> ...]   (depois de `npm run build:check`)
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import puppeteer from "puppeteer-core";

const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const bundle = readFileSync("out/visual-page.js", "utf-8"), fontes = readFileSync("out/visual-page.css", "utf-8");
const FPS = 30, PASSO = 0.25, MIN_S = 4, VAO_S = 1, SAI_S = 0.5, FADE_S = 0.3, TROCA_MIN_S = 2.5;
const fim = (l) => l.sungEnd ?? l.end;
function quem(L, t) {
  let i = -1;
  for (let k = 0; k < L.length && L[k].start <= t; k++) i = k;
  const l = L[i];
  if (!l || t > fim(l)) return [];
  let w = -1;
  (l.words ?? []).forEach((x, k) => { if (x && x[0] <= t) w = k; });
  return (w >= 0 && l.wordSingers?.[w]) || l.singers || [];
}
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
for (const file of process.argv.slice(2)) {
  const song = JSON.parse(readFileSync(file, "utf-8")), L = song.lines, off = song.lyrics_offset ?? 0;
  for (const m of song.members) {
    const f = join(dirname(file), m.photo ?? "");
    if (m.photo && existsSync(f)) m.photo = `data:image/png;base64,${readFileSync(f).toString("base64")}`;
  }
  const ids = song.members.filter((m) => m.photo).map((m) => m.id);
  // os trechos de uma pessoa só, numa varredura de 10 ms
  const trechos = [];
  let cur;
  for (let t = 0; t < song.duration; t += 0.01) {
    const q = quem(L, t), so = q.length === 1 && ids.includes(q[0]) ? q[0] : undefined;
    if (so && cur?.id === so && t - cur.ate <= VAO_S) cur.ate = t;
    else if (so) { if (cur) trechos.push(cur); cur = { id: so, de: t, ate: t }; }
    else if (q.length && cur) { trechos.push(cur); cur = undefined; }
  }
  if (cur) trechos.push(cur);
  const longos = trechos.filter((x) => x.ate - x.de >= MIN_S), curtos = trechos.filter((x) => x.ate - x.de < MIN_S && x.ate - x.de > 1);
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920 });
  await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__measure, { timeout: 30000 });
  let dentro = 0, certo = 0, fora = 0, total = 0;
  const vistos = [], ruins = [];
  for (let t = 0; t < song.duration; t += PASSO) {
    await page.evaluate((f) => window.__measure(f), Math.round((t + off) * FPS));
    const r = await page.evaluate(() => { const e = document.querySelector('[data-check="retrato"]'); return e ? { id: e.dataset.membro, a: Number(e.dataset.alfa) } : null; });
    total++;
    const esp = longos.find((x) => t >= x.de + 0.1 && t <= x.ate + SAI_S - 0.1);
    // nas bordas (entrada, saída e a troca entre dois retratos seguidos), o fade: não conta
    const borda = longos.some((x) => Math.abs(t - x.de) < FADE_S + 0.1 || Math.abs(t - (x.ate + SAI_S)) < FADE_S + 0.1);
    if (borda) continue;
    if (esp) {
      dentro++;
      // um retrato que chega antes de 2,5 s do anterior é pulado: aí vale o anterior
      if (r && (r.id === esp.id || vistos.at(-1)?.id === r.id)) certo++;
      else ruins.push(`${t.toFixed(2)} s: ${r?.id ?? "nada"} ≠ ${esp.id}`);
    } else if (r) { fora++; ruins.push(`${t.toFixed(2)} s: ${r.id} fora de um trecho longo`); }
    if (r && vistos.at(-1)?.id !== r.id) vistos.push({ id: r.id, t });
  }
  const trocaRapida = vistos.slice(1).filter((v, k) => v.t - vistos[k].t < TROCA_MIN_S - 0.3).length;
  const nome = `${song.title}:`;
  check(longos.length > 0, `${nome} ${longos.length} trechos de 4 s ou mais de uma pessoa só (${longos.map((x) => `${x.id} ${x.de.toFixed(1)}–${x.ate.toFixed(1)}`).join(", ")}); ${curtos.length} trechos mais curtos`);
  check(certo === dentro, `${nome} o retrato da pessoa certa aparece em ${certo} de ${dentro} instantes dentro deles${ruins.length ? ` (${ruins.slice(0, 3).join("; ")})` : ""}`);
  check(fora === 0, `${nome} nunca aparece fora deles (${fora} de ${total} instantes)`);
  check(trocaRapida === 0, `${nome} nunca troca em menos de 2,5 s`);
  await page.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
