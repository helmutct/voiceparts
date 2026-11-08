// Conferência do visual da 5.11: o componente real do vídeo (a página do teste visual, 1.21), num Chrome sem janela
// com a rede bloqueada. Confere nos quadros: a palavra cantada sobe; na introdução, a primeira frase aparece apagada e
// sem encher; na troca, a frase atual sai subindo e a próxima sobe para o lugar; e as fontes carregam sem internet.
// Uso: node check/visual511.mjs <song.json>   (depois de `npm run build:check`)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const song = JSON.parse(readFileSync(process.argv[2], "utf-8"));
const bundle = readFileSync("out/visual-page.js", "utf-8");
// 5.11: as fontes vêm do projeto, no CSS que o pacote gera ao lado do JS (sem ele, a medida usaria a fonte de reserva)
const fontes = readFileSync("out/visual-page.css", "utf-8");
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1080, height: 1920 });
// sem internet: qualquer pedido para fora é recusado
const fora = [];
await page.setRequestInterception(true);
page.on("request", (r) => (/^https?:/.test(r.url()) ? (fora.push(r.url()), r.abort()) : r.continue()));
await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
await page.waitForFunction(() => window.__measure, { timeout: 30000 });
const FPS = 30;
const quadro = (t) => page.evaluate(async (f) => {
  await window.__measure(f);
  const roms = [...document.querySelectorAll('[data-check="rom"]')];
  const caixa = (el) => el.parentElement.parentElement.style;   // o bloco da frase (opacidade e deslocamento)
  return roms.map((el) => ({ texto: el.textContent, opacidade: +(el.closest("[style*='top: 760px']")?.style.opacity || 1),
    cheio: [...el.querySelectorAll("span > span:last-child")].map((s) => s.style.clipPath),
    subindo: [...el.children].filter((s) => /translateY\(-/.test(s.style.transform)).map((s) => s.textContent) }));
}, Math.round(t * FPS));

const showTime = (i) => { const l = song.lines[i], prevEnd = i > 0 ? (song.lines[i - 1].sungEnd ?? song.lines[i - 1].end) : -Infinity;
  return Math.min(Math.max(prevEnd, l.start - 0.9), l.start - 0.18); };
// 1. introdução
const t0 = Math.max(0.2, showTime(0) - 1.5);
let q = await quadro(t0);
check(q.length === 1 && q[0].opacidade < 0.6 && q[0].cheio.every((c) => /inset\(0px 100%|inset\(0 100%/.test(c)),
  `introdução (${t0.toFixed(1)} s): a primeira frase apagada (opacidade ${q[0]?.opacidade}) e sem encher`);
// 2. a palavra cantada sobe
const i = song.lines.findIndex((l, k) => k > 2 && l.words?.length > 2 && l.words.every(Boolean));
const w = song.lines[i].words[1];
q = await quadro((w[0] + w[1]) / 2 + 0.18);
const atual = q.find((x) => x.opacidade >= 0.99) || q[q.length - 1];
check(atual.subindo.length >= 1, `no meio da palavra ${1 + 1} da frase ${i}, ela sobe ("${atual.subindo.join(" ")}")`);
// 3. a troca: logo depois de a frase entrar, a anterior saindo e a nova entrando
let j = song.lines.findIndex((l, k) => k > 0 && showTime(k) - (song.lines[k - 1].sungEnd ?? song.lines[k - 1].end) < 0.05 && song.lines[k].start - showTime(k) < 1);
q = await quadro(showTime(j) + 0.1);
check(q.length === 2 && q.some((x) => x.opacidade > 0 && x.opacidade < 1), `na troca para a frase ${j} (0,1 s depois): a anterior saindo, opacidades ${q.map((x) => x.opacidade.toFixed(2)).join(" e ")}`);
q = await quadro(showTime(j) + 0.22);
check(q.length === 2 && q.some((x) => x.opacidade === 0) && q.some((x) => x.opacidade > 0 && x.opacidade < 1), `0,22 s depois: a anterior já saiu, a nova entrando (opacidades ${q.map((x) => x.opacidade.toFixed(2)).join(" e ")})`);
q = await quadro(showTime(j) + 0.35);
check(q.length === 1, "0,35 s depois, só a nova (a troca dura 0,27 s)");
// 4. as fontes, sem internet
const sem = await page.evaluate((t) => window.__glyphs(t, ["Jua", "Nunito"]), song.lines.map((l) => l.text).join(" "));
check(sem.length === 0 && !fora.some((u) => /fonts\.(googleapis|gstatic)/.test(u)), `as fontes carregaram sem internet (caracteres sem fonte: ${sem.length}; pedidos de fonte para fora: ${fora.filter((u) => /fonts/.test(u)).length})`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
