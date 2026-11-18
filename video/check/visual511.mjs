// Conferência das animações da letra (5.11; 18/11/2026, "o palco"): o componente real do vídeo (a página do teste
// visual, 1.21), num Chrome sem janela com a rede bloqueada. Confere nos quadros:
// 1. na introdução, a primeira frase espera embaixo, apagada e sem encher;
// 2. a palavra cantada sobe;
// 3. na troca, a pilha sobe: a nova frase cresce até o lugar da atual, e a antiga encolhe e vai para cima (0,35 s);
// 4. a frase atual fica sempre na mesma altura, a de antes em cima e a próxima embaixo;
// 5. as fontes carregam sem internet.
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
const FOCO = 880, TROCA_S = 0.35;
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1080, height: 1920 });
// sem internet: qualquer pedido para fora é recusado
const fora = [];
await page.setRequestInterception(true);
page.on("request", (r) => (/^https?:/.test(r.url()) ? (fora.push(r.url()), r.abort()) : r.continue()));
await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
await page.waitForFunction(() => window.__measure, { timeout: 30000 });
const off = song.lyrics_offset ?? 0;
// os blocos da pilha: a frase, a posição, o tamanho e a opacidade; e a frase atual (a que tem os nomes medidos)
const quadro = (t) => page.evaluate(async (f) => {
  await window.__measure(f);
  const blocos = [...document.querySelectorAll("[data-bloco]")].map((b) => ({ j: +b.dataset.bloco, top: +b.dataset.top, s: +b.dataset.escala, op: +b.style.opacity,
    atual: !!b.querySelector('[data-check="rom"]'),
    letra: parseFloat(getComputedStyle(b.querySelector('[data-check="rom"], [data-check="outra"]') ?? b).fontSize),
    cheio: [...b.querySelectorAll('[data-check] span > span:last-child')].map((x) => x.style.clipPath),
    subindo: [...(b.querySelector('[data-check="rom"]')?.children ?? [])].filter((x) => /translateY\(-/.test(x.style.transform)).map((x) => x.textContent) }));
  return blocos;
}, Math.round((t + off) * 30));

const fim = (l) => l.sungEnd ?? l.end;
const showTime = (i) => { const l = song.lines[i], prevEnd = i > 0 ? fim(song.lines[i - 1]) : -Infinity;
  return Math.min(Math.max(prevEnd, l.start - 0.9), l.start - 0.18); };
// 1. introdução
const t0 = Math.max(0.2, showTime(0) - 1.5);
let q = await quadro(t0);
const b0 = q.find((b) => b.j === 0);
// (sem introdução, a primeira frase já começa cantando: nada a conferir aqui)
if (t0 >= showTime(0) - 0.3) console.log(`(sem introdução: a primeira frase começa em ${song.lines[0].start.toFixed(1)} s)`);
else check(b0 && !b0.atual && b0.op <= 0.5 && b0.top > FOCO && b0.cheio.every((c) => /inset\(0px 100%|inset\(0 100%/.test(c)),
  `introdução (${t0.toFixed(1)} s): a primeira frase espera embaixo (y=${b0?.top}), apagada (${b0?.op}) e sem encher`);
// 2. a palavra cantada sobe
const i = song.lines.findIndex((l, k) => k > 2 && l.words?.length > 2 && l.words.every(Boolean));
const w = song.lines[i].words[1];
// (a letra enche um pouco antes da voz: 0,18 s, ou 0,05 s depois de uma pausa, como em src/timing.ts)
const lead = song.lines[i].start - fim(song.lines[i - 1]) >= 0.5 ? 0.05 : 0.18;
q = await quadro((w[0] + w[1]) / 2 - lead);
const atual = q.find((b) => b.atual);
check(atual?.subindo.length >= 1, `no meio da palavra 2 da frase ${i}, ela sobe ("${atual?.subindo.join(" ")}")`);
// 3. a troca: uma frase que entra logo depois da anterior
const j = song.lines.findIndex((l, k) => k > 1 && showTime(k) - fim(song.lines[k - 1]) < 0.05 && song.lines[k].start - showTime(k) < 1);
q = await quadro(showTime(j) + 0.08);
const nova = q.find((b) => b.j === j), velha = q.find((b) => b.j === j - 1);
check(nova && velha && nova.s > 0.6 && nova.s < 1 && nova.top > FOCO && velha.s < 1 && velha.top < FOCO,
  `na troca para a frase ${j} (0,08 s depois): a nova crescendo (${nova?.s}, y=${nova?.top}) e a antiga subindo (${velha?.s}, y=${velha?.top})`);
q = await quadro(showTime(j) + TROCA_S + 0.05);
const n2 = q.find((b) => b.j === j), v2 = q.find((b) => b.j === j - 1), p2 = q.find((b) => b.j === j + 1);
check(n2?.atual && n2.s === 1 && Math.abs(n2.top - FOCO) < 0.5 && v2 && v2.s <= 0.85 && v2.top < FOCO && (!p2 || p2.top > FOCO),
  `0,4 s depois: a nova no lugar (y=${n2?.top}), a antiga pequena em cima (y=${v2?.top}), a próxima embaixo (y=${p2?.top})`);
// 4. a frase atual sempre na mesma altura (quando não está trocando)
let iguais = 0, total = 0;
for (let k = 0; k < song.lines.length; k += Math.max(1, Math.floor(song.lines.length / 15))) {
  const l = song.lines[k];
  if (fim(l) - showTime(k) < TROCA_S + 0.2) continue;
  q = await quadro(Math.min(fim(l) - 0.05, showTime(k) + TROCA_S + 0.1));
  const a = q.find((b) => b.atual);
  if (!a) continue;
  total++; iguais += Math.abs(a.top - FOCO) < 0.5 && a.s === 1;
}
check(total > 5 && iguais === total, `a frase atual sempre em y=${FOCO}, no tamanho cheio (${iguais} de ${total} frases)`);
// 4b. a frase de antes e a próxima continuam legíveis: a letra com pelo menos 40 px (ou 80% do tamanho dela, se a frase
// inteira já for menor), mesmo nas frases longas, que encolhem para caber em duas linhas
let legiveis = 0, vizinhas = 0;
const miudas = [];
for (let k = 1; k < song.lines.length; k++) {
  const l = song.lines[k];
  q = await quadro(Math.min(fim(l) - 0.05, showTime(k) + TROCA_S + 0.1));
  for (const b of q.filter((x) => !x.atual && x.op > 0.2)) {
    vizinhas++;
    const ef = b.letra * b.s, ok = ef >= Math.min(40, 0.8 * b.letra) - 0.5;
    legiveis += ok;
    if (!ok && miudas.length < 3) miudas.push(`frase ${b.j}: ${ef.toFixed(0)} px`);
  }
}
check(vizinhas > 5 && legiveis === vizinhas, `a frase de antes e a próxima com letra legível (${legiveis} de ${vizinhas}${miudas.length ? `; miúdas: ${miudas.join(", ")}` : ""})`);
// 5. as fontes, sem internet
const sem = await page.evaluate((t) => window.__glyphs(t, ["Noto Sans KR", "Outfit", "Nunito"]), song.lines.map((l) => l.text).join(" "));
check(sem.length === 0 && !fora.some((u) => /fonts\.(googleapis|gstatic)/.test(u)), `as fontes carregaram sem internet (caracteres sem fonte: ${sem.length}; pedidos de fonte para fora: ${fora.filter((u) => /fonts/.test(u)).length})`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
