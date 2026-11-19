// Conferência do andamento da letra (5.11; 19/11/2026, o vídeo branco): o componente real do vídeo (a página do teste
// visual, 1.21), num Chrome sem janela com a rede bloqueada. Confere nos quadros, a cada 0,25 s da música:
// 1. no começo, antes da primeira frase: o título, o artista (e "You & Me" no dueto), sem letra; depois, nunca mais;
// 2. no máximo uma frase na tela; durante o canto de uma frase, só ela;
// 3. a palavra cantada sobe;
// 4. numa pausa longa entre frases, a próxima frase apagada, com a contagem (3 pontos) nos últimos 3 s antes da voz;
// 5. nada de barra do andamento, de luz, de retrato ou de DANCE BREAK (saíram no vídeo branco);
// 6. as fontes carregam sem internet.
// Uso: node check/visual511.mjs <song.json>   (depois de `npm run build:check`)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const song = JSON.parse(readFileSync(process.argv[2], "utf-8")), L = song.lines, off = song.lyrics_offset ?? 0;
// 5.11: as fontes vêm do projeto, no CSS que o pacote gera ao lado do JS (sem ele, a medida usaria a fonte de reserva)
const bundle = readFileSync("out/visual-page.js", "utf-8"), fontes = readFileSync("out/visual-page.css", "utf-8");
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const browser = await puppeteer.launch({ executablePath: walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f)), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
await page.setViewport({ width: 1080, height: 1920 });
// sem internet: só o que vem no pacote
await page.setRequestInterception(true);
page.on("request", (r) => (r.url().startsWith("data:") || r.url().startsWith("about:") ? r.continue() : r.abort()));
await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
await page.waitForFunction(() => window.__measure, { timeout: 30000 });
const ver = async (t) => {
  await page.evaluate((f) => window.__measure(f), Math.round((t + off) * 30));
  return page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const sobe = [...document.querySelectorAll('[data-check="rom"] > span')].some((s) => /translateY\(-/.test(s.style.transform));
    return { intro: !!q('[data-check="intro"]'), frases: document.querySelectorAll('[data-check="frase"]').length, proximas: document.querySelectorAll('[data-check="proxima"]').length,
      bloco: q("[data-bloco]")?.dataset.bloco, contagem: q('[data-check="contagem"]')?.dataset.n ?? null, sobe,
      velhos: ["barra", "luz", "retrato", "dance", "cabecalho"].filter((k) => q(`[data-check="${k}"]`)), texto: document.body.innerText };
  });
};
const fim = (l) => l.sungEnd ?? l.end;
const primeira = L[0].start;
let introOk = 0, introN = 0, introFora = 0, duas = 0, outra = 0, cantando = 0, velhos = new Set(), sobeVisto = false, pausas = 0, pausaOk = 0, contaOk = 0, contaN = 0;
const ruins = [];
for (let t = 0; t < song.duration; t += 0.25) {
  const v = await ver(t);
  v.velhos.forEach((k) => velhos.add(k));
  if (t < primeira - 1) { introN++; introOk += v.intro && v.texto.includes(song.title) && v.frases === 0; }
  else if (t > primeira + 0.5 && v.intro) introFora++;
  if (v.frases + v.proximas > 1) duas++;
  // dentro do canto de uma frase (longe das bordas), só ela na tela
  // (a próxima pode entrar até 0,9 s antes da voz dela, quando a de agora já está acabando: timing.ts)
  const i = L.findIndex((l, j) => t > l.start + 0.3 && t < fim(l) - 0.3 && (j + 1 >= L.length || t < L[j + 1].start - 1));
  if (i >= 0) { cantando++; if (!(v.frases === 1 && Number(v.bloco) === i)) { outra++; if (ruins.length < 3) ruins.push(`${t.toFixed(2)} s: frase ${v.bloco ?? "nenhuma"}, esperada ${i}`); } if (v.sobe) sobeVisto = true; }
  // numa pausa longa (4 s ou mais: antes disso a frase cantada fica na tela, timing.ts), depois que ela sai: a próxima
  // apagada; nos últimos 3 s, a contagem
  const k = L.findIndex((l, j) => j > 0 && l.start - fim(L[j - 1]) >= 4 && t > fim(L[j - 1]) + 1.2 && t < l.start - 1);
  if (k > 0) { pausas++; pausaOk += v.proximas === 1 && Number(v.bloco) === k; if (L[k].start - t <= 3) { contaN++; contaOk += v.contagem !== null; } }
}
check(introN === 0 || introOk === introN, `${song.title}: no começo, o título sem a letra (${introOk} de ${introN} instantes)`);
check(introFora === 0, `${song.title}: o título não volta depois do começo (${introFora} instantes)`);
check(duas === 0, `${song.title}: nunca duas frases na tela (${duas} instantes)`);
check(cantando > 0 && outra === 0, `${song.title}: durante o canto, só a frase cantada (${cantando - outra} de ${cantando})${ruins.length ? `: ${ruins.join("; ")}` : ""}`);
check(sobeVisto, `${song.title}: a palavra cantada sobe`);
if (pausas) check(pausaOk === pausas, `${song.title}: nas pausas, a próxima frase apagada (${pausaOk} de ${pausas} instantes)`);
if (contaN) check(contaOk === contaN, `${song.title}: a contagem nos 3 s antes da voz voltar (${contaOk} de ${contaN})`);
check(velhos.size === 0, `${song.title}: nada da barra, da luz, do retrato nem do DANCE BREAK${velhos.size ? ` (apareceu: ${[...velhos].join(", ")})` : ""}`);
const semFonte = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "error").map((f) => f.family));
check(semFonte.length === 0, `${song.title}: as fontes carregam sem internet${semFonte.length ? ` (falharam: ${semFonte.join(", ")})` : ""}`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
