// Conferência das cores de quem canta na letra (3.8): o componente real do vídeo, num Chrome sem janela, no meio de
// cada frase. Calculado aqui, por conta própria, a partir do song.json: a cor de cada palavra (um membro, a cor
// legível dele; dois ou mais, o degradê deles; todos, dourado (18/11/2026: antes, o arco-íris de todas as cores), a
// etiqueta (o selo com o NOME, ou TODOS) e o ad-lib
// numa linha menor. E o contraste do membro mais escuro contra o fundo medido atrás da letra.
// Uso: node check/cores-letra.mjs <song.json> [<membro mais escuro> <fundo.jpg>]   (depois de `npm run build:check` e de
// `npx esbuild src/cores.ts --format=esm --outfile=out/cores.mjs`)
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import puppeteer from "puppeteer-core";
import { contraste, legivel } from "../out/cores.mjs";

const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const bundle = readFileSync("out/visual-page.js", "utf-8"), fontes = readFileSync("out/visual-page.css", "utf-8");
const FPS = 30;
const [file, escuro, fundoJpg] = process.argv.slice(2);
const song = JSON.parse(readFileSync(file, "utf-8")), L = song.lines, off = song.lyrics_offset ?? 0;
for (const m of song.members) {
  const f = join(dirname(file), m.photo ?? "");
  if (m.photo && existsSync(f)) m.photo = `data:image/png;base64,${readFileSync(f).toString("base64")}`;
}
const cor = Object.fromEntries(song.members.map((m) => [m.id, legivel(m.color, song.fundo_letra)]));
const OURO = "#ffd166";
const esperada = (ids) => { if (ids.includes("all")) return OURO; const c = ids.map((x) => cor[x]); return c.length === 1 ? c[0] : `linear-gradient(90deg, ${c.join(", ")})`; };
const adlib = (text) => {
  let d = false;
  const m = text.split(/\s+/).filter(Boolean).map((w) => { const a = w.startsWith("(") || d; d = a && !/\)[,.!?]*$/.test(w); return a; });
  return m.every(Boolean) ? m.map(() => false) : m;
};
const norm = (s) => s.replace(/\s+/g, "").toLowerCase();

const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
await page.setViewport({ width: 1080, height: 1920 });
const fundoImg = fundoJpg?.endsWith(".mp4") ? undefined : fundoJpg;
const bg = fundoImg ? `data:image/jpeg;base64,${readFileSync(fundoImg).toString("base64")}` : undefined;
await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)};${bg ? `window.__BG=${JSON.stringify(bg)}` : ""}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
await page.waitForFunction(() => window.__measure, { timeout: 30000 });
let palavras = 0, etiquetas = 0, ads = 0, n = 0, nAd = 0;
const ruins = [];
for (let i = 0; i < L.length; i++) {
  const l = L[i];
  const ws = (l.words ?? []).filter(Boolean);
  if (!l.singers || !ws.length) continue;
  // no meio da frase: depois da troca de frase (0,27 s) e antes do fim do canto
  const t = Math.max(l.start + 0.3, Math.min(l.start + 0.6, (l.sungEnd ?? l.end) - 0.05));
  await page.evaluate((f) => window.__measure(f), Math.round((t + off) * FPS));
  const vis = await page.evaluate(() => {
    const cores = (role) => [...document.querySelectorAll(`[data-check="${role}"] [data-cor]`)].map((e) => e.dataset.cor);
    return { rom: cores("rom"), adlib: cores("adlib"), quem: document.querySelector('[data-check="quem"]')?.textContent ?? "" };
  });
  n++;
  const texto = l.text.split(/\s+/).filter(Boolean), rom = l.rom.split(/\s+/).filter(Boolean);
  const ad = adlib(l.text), sep = ad.some(Boolean) && rom.length === texto.length;
  const porPalavra = texto.map((_, k) => esperada(l.wordSingers?.[k] ?? l.singers));
  // como conjunto: uma palavra com hífen vira vários pedaços da mesma cor
  const want = new Set(porPalavra.filter((_, k) => !sep || !ad[k])), got = new Set(vis.rom);
  const okP = [...want].every((c) => got.has(c)) && [...got].every((c) => want.has(c));
  palavras += okP;
  if (!okP) ruins.push(`frase ${i} "${l.text.slice(0, 30)}": ${[...got].join(" | ")} ≠ ${[...want].join(" | ")}`);
  if (sep) {
    nAd++;
    const wa = new Set(porPalavra.filter((_, k) => ad[k])), ga = new Set(vis.adlib);
    const okA = ga.size > 0 && [...wa].every((c) => ga.has(c)) && [...ga].every((c) => wa.has(c));
    ads += okA;
    if (!okA) ruins.push(`frase ${i}: ad-lib ${[...ga].join(" | ")} ≠ ${[...wa].join(" | ")}`);
  }
  const okE = l.singers.includes("all") ? norm(vis.quem).endsWith(norm("TODOS")) && !song.members.some((m) => norm(vis.quem).includes(norm(m.name)))   // (antes do TODOS, as mini-fotos; sem foto, a inicial)
    : l.singers.filter((x) => !sep || texto.some((_, k) => !ad[k] && (l.wordSingers?.[k] ?? l.singers).includes(x)))
      .every((x) => norm(vis.quem).includes(norm(song.members.find((m) => m.id === x).name.toUpperCase())));
  etiquetas += okE;
  if (!okE) ruins.push(`frase ${i}: etiqueta "${vis.quem}"`);
}
check(palavras === n, `${song.title}: a letra enche na cor de quem canta em ${palavras} de ${n} frases${ruins.length ? ` (${ruins.slice(0, 3).join("; ")})` : ""}`);
check(etiquetas === n, `${song.title}: a etiqueta mostra quem canta em ${etiquetas} de ${n}`);
check(ads === nAd, `${song.title}: o ad-lib vai para a linha menor, na cor de quem faz, em ${ads} de ${nAd}`);

// com o MV de fundo (fundo.mp4): a conta direta nos quadros reais (um a cada 3 s), atrás da letra, com o véu do MV do
// tema e o retrato (3.9) no pior caso: a cor do membro mais escuro, como o vídeo pinta, contra o ponto 95% mais claro
if (escuro && fundoJpg?.endsWith(".mp4")) {
  const { execFileSync } = await import("node:child_process");
  const temas = readFileSync("src/temas.ts", "utf-8"), karaoke = readFileSync("src/Karaoke.tsx", "utf-8");
  const t = temas.match(/^  classico: \{[\s\S]*?veu: \{ cor: "(\d+),(\d+),(\d+)", capa: \[[\d.]+, [\d.]+, [\d.]+\], mv: \[[\d.]+, ([\d.]+)/m);
  const veil = [+t[1], +t[2], +t[3]].map((x) => x / 255), a = +t[4];
  const ra = +karaoke.match(/RETRATO_ALFA = ([\d.]+)/)[1], rb = +karaoke.match(/RETRATO_BRILHO = ([\d.]+)/)[1];
  const W = 166, H = 72;
  const cru = execFileSync("ffmpeg", ["-loglevel", "error", "-i", fundoJpg, "-vf", `fps=1/3,scale=1080:1920,crop=830:360:70:740,scale=${W}:${H}`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { maxBuffer: 1 << 27 });
  const ch = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lumCor = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => ch(parseInt(hex.slice(i, i + 2), 16) / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const c = cor[escuro], lc = lumCor(c), rs = [];
  for (let k = 0; (k + 1) * W * H * 3 <= cru.length; k++) {
    const ls = [];
    for (let x = k * W * H * 3; x < (k + 1) * W * H * 3; x += 3) {
      const px = [0, 1, 2].map((j) => (1 - ra) * (a * veil[j] + (1 - a) * cru[x + j] / 255) + ra * rb);
      ls.push(0.2126 * ch(px[0]) + 0.7152 * ch(px[1]) + 0.0722 * ch(px[2]));
    }
    ls.sort((p, q) => p - q);
    rs.push((lc + 0.05) / (ls[Math.floor(ls.length * 0.95)] + 0.05));
  }
  rs.sort((p, q) => p - q);
  const m = song.members.find((x) => x.id === escuro), p5 = rs[Math.floor(rs.length * 0.05)];
  check(p5 >= 4.5, `${song.title}: ${m.name} (${m.color} → ${c}) contra o MV atrás da letra, com o retrato: ${p5.toFixed(2)}:1 em 95% dos ${rs.length} quadros (o pior: ${rs[0].toFixed(2)}:1)`);
} else if (escuro) {
  // num instante em que o retrato dele aparece (3.9), que clareia o fundo atrás da letra
  for (const l of L.filter((x) => x.singers?.length === 1 && x.singers[0] === escuro)) {
    await page.evaluate((f) => window.__measure(f), Math.round((l.start + 0.6 + off) * FPS));
    if (await page.$(`[data-check="retrato"][data-membro="${escuro}"]`)) { console.log(`   (medido em ${(l.start + 0.6).toFixed(1)} s, com o retrato)`); break; }
  }
  await page.evaluate(() => document.querySelectorAll("[data-check]").forEach((e) => { if (!["escalacao", "retrato"].includes(e.dataset.check)) e.style.visibility = "hidden"; }));
  const png = await page.screenshot({ clip: { x: 70, y: 740, width: 830, height: 360 }, encoding: "base64" });
  const lum = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data, ls = [];
    const ch = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    for (let k = 0; k < d.length; k += 16) ls.push(0.2126 * ch(d[k]) + 0.7152 * ch(d[k + 1]) + 0.0722 * ch(d[k + 2]));
    ls.sort((a, b) => a - b);
    return ls[Math.floor(ls.length * 0.95)];
  }, png);
  const m = song.members.find((x) => x.id === escuro), c = cor[escuro];
  const toHex = (l) => { const v = l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055; const h = Math.round(v * 255).toString(16).padStart(2, "0"); return `#${h}${h}${h}`; };
  const r = contraste(c, toHex(lum));
  check(r >= 4.5, `${song.title}: ${m.name} (${m.color} → ${c}) contra o fundo medido atrás da letra (o ponto 95% mais claro): ${r.toFixed(2)}:1`);
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
