// Conferência das cores de quem canta na letra (3.8; 19/11/2026, o vídeo branco): o componente real do vídeo, num Chrome
// sem janela, no meio de cada frase. Calculado aqui, por conta própria, a partir do song.json: a cor de cada palavra (um
// membro, a cor dele escurecida até ler no branco; dois ou mais, o degradê deles; todos, dourado) e a etiqueta (o selo com
// o NOME, ou TODOS). E o contraste de toda cor que a letra usa contra o branco (4,5:1), inclusive o Hangul e o inglês.
// Uso: node check/cores-letra.mjs <song.json>   (depois de `npm run build:check` e de
// `npx esbuild src/cores.ts --format=esm --outfile=out/cores.mjs`)
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import puppeteer from "puppeteer-core";
import { contraste, escuro } from "../out/cores.mjs";

const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const bundle = readFileSync("out/visual-page.js", "utf-8"), fontes = readFileSync("out/visual-page.css", "utf-8");
const FPS = 30, BRANCO = "#ffffff", JUNTOS = "#8f5f00";
const [file] = process.argv.slice(2);
const song = JSON.parse(readFileSync(file, "utf-8")), L = song.lines, off = song.lyrics_offset ?? 0;
for (const m of song.members ?? []) {
  const f = join(dirname(file), m.photo ?? "");
  if (m.photo && existsSync(f)) m.photo = `data:image/png;base64,${readFileSync(f).toString("base64")}`;
}
const cor = Object.fromEntries((song.members ?? []).map((m) => [m.id, escuro(m.color)]));
const esperada = (ids) => { if (ids.includes("all")) return JUNTOS; const c = ids.map((x) => cor[x]); return c.length === 1 ? c[0] : `linear-gradient(90deg, ${c.join(", ")})`; };
const norm = (s) => s.replace(/\s+/g, "").toLowerCase();
const rgbHex = (s) => { const m = s.match(/\d+/g).map(Number); return "#" + m.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join(""); };

const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
await page.setViewport({ width: 1080, height: 1920 });
await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
await page.waitForFunction(() => window.__measure, { timeout: 30000 });
let palavras = 0, etiquetas = 0, n = 0, nLeg = 0, legiveis = 0;
const ruins = [], fracas = new Set();
for (let i = 0; i < L.length; i++) {
  const l = L[i];
  // no meio da frase: depois da troca de frase e antes do fim do canto
  const t = Math.max(l.start + 0.3, Math.min(l.start + 0.6, (l.sungEnd ?? l.end) - 0.05));
  await page.evaluate((f) => window.__measure(f), Math.round((t + off) * FPS));
  const vis = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const cores = [...document.querySelectorAll('[data-check="rom"] [data-cor]')].map((e) => e.dataset.cor);
    const tinta = (s) => (q(s) ? getComputedStyle(q(s)).color : null);
    return { rom: cores, quem: q('[data-check="quem"]')?.textContent ?? "", textos: [tinta('[data-check="rom"]'), tinta('[data-check="hangul"]'), tinta('[data-check="en"]')].filter(Boolean) };
  });
  // o contraste de toda cor da letra contra o branco: a das palavras cantadas e a do texto (a linha, o Hangul, o inglês)
  const usadas = [...vis.rom.flatMap((c) => c.match(/#[0-9a-f]{6}/gi) ?? []), ...vis.textos.map(rgbHex)];
  nLeg++;
  const ok = usadas.every((c) => contraste(c, BRANCO) >= 4.5);
  legiveis += ok;
  usadas.filter((c) => contraste(c, BRANCO) < 4.5).forEach((c) => fracas.add(`${c} (${contraste(c, BRANCO).toFixed(2)}:1)`));
  if (!l.singers || !(song.members ?? []).length) continue;
  n++;
  const texto = l.text.split(/\s+/).filter(Boolean), rom = l.rom.split(/\s+/).filter(Boolean);
  const porPalavra = rom.length === texto.length ? texto.map((_, k) => esperada(l.wordSingers?.[k] ?? l.singers)) : [esperada(l.singers)];
  // como conjunto: uma palavra com hífen vira vários pedaços da mesma cor
  const want = new Set(porPalavra), got = new Set(vis.rom);
  const okP = [...want].every((c) => got.has(c)) && [...got].every((c) => want.has(c));
  palavras += okP;
  if (!okP) ruins.push(`frase ${i} "${l.text.slice(0, 30)}": ${[...got].join(" | ")} ≠ ${[...want].join(" | ")}`);
  const okE = l.singers.includes("all") ? norm(vis.quem) === norm("TODOS")
    : l.singers.every((x) => norm(vis.quem).includes(norm(song.members.find((m) => m.id === x).name.toUpperCase())));
  etiquetas += okE;
  if (!okE) ruins.push(`frase ${i}: etiqueta "${vis.quem}"`);
}
if (n) {
  check(palavras === n, `${song.title}: a letra enche na cor de quem canta em ${palavras} de ${n} frases${ruins.length ? ` (${ruins.slice(0, 3).join("; ")})` : ""}`);
  check(etiquetas === n, `${song.title}: a etiqueta mostra quem canta em ${etiquetas} de ${n}`);
}
check(legiveis === nLeg, `${song.title}: toda cor da letra lê no branco (4,5:1) em ${legiveis} de ${nLeg} frases${fracas.size ? `: ${[...fracas].join(", ")}` : ""}`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
