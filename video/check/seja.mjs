// Conferência do visual do "Seja um membro" (3.14): o componente real do vídeo, num Chrome sem janela. Calculado aqui,
// por conta própria, a partir do song.json: as frases só do membro escolhido (★ VOICEPARTS e a moldura) e as entradas dela
// (a parte só dele que vem depois de 2 s ou mais sem ele: "SUA VEZ!" nos 2 s antes). Na escalação, o lugar dele é dela.
// Uso: node check/seja.mjs <song.json> <membro>   (depois de `npm run build:check`)
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import puppeteer from "puppeteer-core";

const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const bundle = readFileSync("out/visual-page.js", "utf-8"), fontes = readFileSync("out/visual-page.css", "utf-8");
const FPS = 30, PASSO = 0.25, SUA_VEZ_S = 2, JUNTA_S = 0.3;
const [file, MEMBRO] = process.argv.slice(2);
const song = JSON.parse(readFileSync(file, "utf-8")), L = song.lines, off = song.lyrics_offset ?? 0;
for (const m of song.members) {
  const f = join(dirname(file), m.photo ?? "");
  if (m.photo && existsSync(f)) m.photo = `data:image/png;base64,${readFileSync(f).toString("base64")}`;
}
const fim = (l) => l.sungEnd ?? l.end;
const quemPalavra = (l) => l.text.split(/\s+/).filter(Boolean).map((_, k) => l.wordSingers?.[k] ?? l.singers ?? []);
const adlib = (text) => { let d = false; const m = text.split(/\s+/).filter(Boolean).map((w) => { const a = w.startsWith("(") || d; d = a && !/\)[,.!?]*$/.test(w); return a; }); return m.every(Boolean) ? m.map(() => false) : m; };
// as partes só dele e as entradas
const partes = [];
for (const l of L) {
  const q = quemPalavra(l), so = q.map((x) => x.length === 1 && x[0] === MEMBRO);
  if (!so.some(Boolean)) continue;
  if (so.every(Boolean) && !(l.words ?? []).some(Boolean)) { partes.push([l.start, fim(l)]); continue; }
  (l.words ?? []).forEach((w, k) => { if (so[k] && w) partes.push([w[0], w[w.length - 1]]); });
}
partes.sort((a, b) => a[0] - b[0]);
const juntas = [];
for (const [a, b] of partes) { const u = juntas.at(-1); if (u && a - u[1] < JUNTA_S) u[1] = Math.max(u[1], b); else juntas.push([a, b]); }
const entradas = juntas.filter((x, k) => k === 0 || x[0] - juntas[k - 1][1] >= SUA_VEZ_S).map((x) => x[0]);
// as frases só dele: quem canta a parte principal (sem o ad-lib) é só ele
const sodele = L.map((l) => {
  const q = quemPalavra(l), ad = adlib(l.text), quem = new Set(q.filter((_, k) => !ad[k]).flat());
  return quem.size === 1 && quem.has(MEMBRO);
});

const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
await page.setViewport({ width: 1080, height: 1920 });
await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)};window.__SEJA=${JSON.stringify(MEMBRO)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
await page.waitForFunction(() => window.__measure, { timeout: 30000 });
const ver = async (t) => { await page.evaluate((f) => window.__measure(f), Math.round((t + off) * FPS));
  return page.evaluate((id) => ({ quem: document.querySelector('[data-check="quem"]')?.textContent ?? "", moldura: !!document.querySelector('[data-check="moldura"]'),
    suavez: !!document.querySelector('[data-check="suavez"]'), lugar: document.querySelector(`[data-membro="${id}"]`)?.textContent ?? "",
    foto: !!document.querySelector(`[data-membro="${id}"] img`) }), MEMBRO); };

// as frases: ★ VOICEPARTS e a moldura só nas dele
let certas = 0, n = 0;
const ruins = [];
for (let i = 0; i < L.length; i++) {
  const l = L[i];
  if (!l.singers) continue;
  const t = Math.max(l.start + 0.3, Math.min(l.start + 0.6, fim(l) - 0.05));
  const v = await ver(t);
  n++;
  const ok = sodele[i] ? v.quem.includes("VOICEPARTS") && v.moldura : !v.moldura && !(v.quem.includes("VOICEPARTS") && !l.singers.includes(MEMBRO));
  certas += ok;
  if (!ok) ruins.push(`frase ${i} (${sodele[i] ? "dele" : "não"}): "${v.quem}" moldura ${v.moldura}`);
}
check(sodele.filter(Boolean).length > 0, `${song.title}: ${sodele.filter(Boolean).length} frases só de ${MEMBRO}, ${entradas.length} entradas`);
check(certas === n, `${song.title}: "★ VOICEPARTS" e a moldura só nas frases dele: ${certas} de ${n}${ruins.length ? ` (${ruins.slice(0, 3).join("; ")})` : ""}`);

// "SUA VEZ!" nos 2 s antes de cada entrada, e só neles
let dentro = 0, visto = 0, fora = 0, total = 0;
const foraEm = [];
for (let t = 0; t < song.duration; t += PASSO) {
  const esperado = entradas.some((e) => t >= e - SUA_VEZ_S + 0.05 && t < e - 0.05), borda = entradas.some((e) => Math.abs(t - (e - SUA_VEZ_S)) < 0.05 || Math.abs(t - e) < 0.05);
  if (borda) continue;
  const v = await ver(t);
  total++;
  if (esperado) { dentro++; visto += v.suavez; } else if (v.suavez) { fora++; foraEm.push(t.toFixed(2)); }
}
check(visto === dentro && dentro > 0, `${song.title}: "SUA VEZ!" aparece nos 2 s antes das ${entradas.length} entradas (${visto} de ${dentro} instantes)`);
check(fora === 0, `${song.title}: e nunca fora deles (${fora} de ${total}${foraEm.length ? `: ${foraEm.slice(0, 3).join(", ")} s` : ""})`);

// na escalação, o lugar dele é dela: o nome e sem foto
const v = await ver(juntas[0][0] + 0.1);
check(v.lugar.includes("VOICEPARTS") && !v.foto, `na escalação, o lugar de ${MEMBRO} mostra "${v.lugar.trim()}", sem foto`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
