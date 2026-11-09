// Conferência da escalação (3.7): o componente real do vídeo, num Chrome sem janela. Em cada troca de quem canta
// (calculada aqui, por conta própria, a partir do song.json), a luz já começa a mudar 1 quadro depois e termina em
// TROCA_S + 1 quadro: quem entra fica aceso por inteiro, quem sai apaga. Entre as trocas, aceso só quem canta.
// Uso: node check/escalacao.mjs <song.json> [<song.json> ...]   (depois de `npm run build:check`)
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import puppeteer from "puppeteer-core";

const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const bundle = readFileSync("out/visual-page.js", "utf-8"), fontes = readFileSync("out/visual-page.css", "utf-8");
const FPS = 30, TROCA_S = 0.18, Q = 1 / FPS;
const fim = (l) => l.sungEnd ?? l.end;
// quem canta em t, pela regra da 3.7: a palavra que começou por último na frase em canto
function quem(L, t) {
  let i = -1;
  for (let k = 0; k < L.length && L[k].start <= t; k++) i = k;
  const l = L[i];
  if (!l || t > fim(l)) return [];
  let w = -1;
  (l.words ?? []).forEach((x, k) => { if (x && x[0] <= t) w = k; });
  return (w >= 0 && l.wordSingers?.[w]) || l.singers || [];
}
// 3.8: ad-lib (entre parênteses no meio da frase) acende pela metade
function adlib(L, t) {
  let i = -1;
  for (let k = 0; k < L.length && L[k].start <= t; k++) i = k;
  const l = L[i];
  if (!l || t > fim(l)) return false;
  let w = -1;
  (l.words ?? []).forEach((x, k) => { if (x && x[0] <= t) w = k; });
  if (w < 0) return false;
  const ws = l.text.split(/\s+/).filter(Boolean);
  let dentro = false;
  const m = ws.map((x) => { const a = x.startsWith("(") || dentro; dentro = a && !/\)[,.!?]*$/.test(x); return a; });
  return !m.every(Boolean) && m[w];
}
const nivel = (L, t) => (adlib(L, t) ? 0.5 : 1);
const acesos = (L, ids, t) => { const q = quem(L, t); return new Set(q.includes("all") ? ids : q.filter((x) => ids.includes(x))); };
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
for (const file of process.argv.slice(2)) {
  const song = JSON.parse(readFileSync(file, "utf-8")), L = song.lines, off = song.lyrics_offset ?? 0;
  const ids = song.members.map((m) => m.id);
  for (const m of song.members) {   // as fotos embutidas: a página do teste não lê arquivos
    const f = join(dirname(file), m.photo ?? "");
    if (m.photo && existsSync(f)) m.photo = `data:image/png;base64,${readFileSync(f).toString("base64")}`;
  }
  // os instantes em que o conjunto de quem canta muda, numa varredura de 10 ms; um trecho mais curto que um quadro
  // (o vão de 10 ms entre duas frases seguidas) não é troca: no vídeo, nem chega a aparecer
  const trechos = [];
  for (let t = 0; t < song.duration; t += 0.01) {
    const s = [...acesos(L, ids, t)].sort().join(",") + (adlib(L, t) ? "½" : "");
    if (!trechos.length || trechos.at(-1).s !== s) trechos.push({ t, s });
  }
  const firmes = trechos.filter((x, k) => (trechos[k + 1]?.t ?? song.duration) - x.t >= Q);
  const trocas = firmes.filter((x, k) => k === 0 || firmes[k - 1].s !== x.s).map((x) => x.t);
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920 });
  await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__measure, { timeout: 30000 });
  const luz = async (t) => { await page.evaluate((f) => window.__measure(f), Math.round((t + off) * FPS));
    return page.$$eval("[data-membro]", (els) => Object.fromEntries(els.map((e) => [e.dataset.membro, Number(e.dataset.luz)]))); };
  let comeca = 0, termina = 0, n = 0;
  const ruins = [];
  // trocas a menos de TROCA_S + 2 quadros da próxima não têm tempo de terminar: conferidas só no começo
  for (let k = 1; k < trocas.length; k++) {
    const c = trocas[k], novo = acesos(L, ids, c + 0.005), velho = acesos(L, ids, c - 0.005);
    const entra = [...novo].filter((x) => !velho.has(x)), sai = [...velho].filter((x) => !novo.has(x));
    const mudaNivel = nivel(L, c + 0.005) !== nivel(L, c - 0.005);
    if (!entra.length && !sai.length && !mudaNivel) continue;
    n++;
    // o quadro do render que vem logo depois da troca (+1 quadro de folga)
    const q1 = (Math.ceil((c + off) * FPS) + 1) / FPS - off;
    const a = await luz(q1);
    const ok1 = entra.every((x) => a[x] > 0) && sai.every((x) => a[x] < 1);
    comeca += ok1;
    const longe = (trocas[k + 1] ?? Infinity) - c > TROCA_S + 3 * Q;
    if (longe) {
      const b = await luz(c + TROCA_S + 2 * Q);
      const nv = nivel(L, c + 0.005);
      const ok2 = ids.every((x) => (novo.has(x) ? Math.abs(b[x] - nv) < 0.01 : b[x] === 0));
      termina += ok2;
      if (!ok2) ruins.push(`${c.toFixed(2)} s fim`);
    } else termina++;
    if (!ok1) ruins.push(`${c.toFixed(2)} s começo (${JSON.stringify(a)})`);
  }
  const nome = `${song.title}:`;
  check(n > 10, `${nome} ${n} trocas de quem canta`);
  check(comeca === n, `${nome} a luz começa a mudar até 1 quadro depois da troca em ${comeca} de ${n}${ruins.length ? ` (${ruins.slice(0, 3).join("; ")})` : ""}`);
  check(termina === n, `${nome} a troca termina em ${TROCA_S} s (+2 quadros): ${termina} de ${n}`);
  await page.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
