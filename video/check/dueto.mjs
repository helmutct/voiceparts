// Conferência do visual do You & Me: o componente real do vídeo, num Chrome sem janela. Os lados de cada membro vêm do
// app/dueto.py (a fonte da divisão); o resto é calculado aqui, por conta própria, a partir do song.json:
//   - em cada frase, ME, YOU ou ME & YOU (19/11/2026; antes EU, VOCÊ e NÓS), e uma frase só na tela;
//   - o aviso de vez nos 2 s antes de cada entrada de um lado, e nunca fora deles;
//   - as duas fotos na tela a música inteira, com "ME · Minji" e "YOU · Y/N" (os nomes fixos), e nenhum nome de membro;
//   - a foto que ela escolheu para ME (dueto.fotos) no lugar da do membro;
//   - a abertura (título, artista e "You & Me") só na introdução sem voz.
// Uso: node check/dueto.mjs <pasta da música em data/songs> <membro VOICEPARTS> <membro YOU>   (depois de `npm run build:check`)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const bundle = readFileSync("out/visual-page.js", "utf-8"), fontes = readFileSync("out/visual-page.css", "utf-8");
const FPS = 30, PASSO = 0.25, VEZ_S = 2, JUNTA_S = 0.3;
const [pasta, A, Y] = process.argv.slice(2);
const slug = pasta.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
const pub = `public/musicas/${slug}`;
const song = JSON.parse(readFileSync(`${pub}/song.json`, "utf-8")), L = song.lines, off = song.lyrics_offset ?? 0;
// a divisão e o lado de cada palavra (com as trocas rápidas em JUNTAS) vêm do computador (app/dueto.py), na mesma letra
// que o vídeo desenha; o vídeo tem que mostrar exatamente isso
const todas = JSON.parse(execFileSync("uv", ["run", "python", "-m", "app.dueto", join("video", pub), "--todas"], { cwd: "..", encoding: "utf-8", maxBuffer: 256 << 20 }));
const { lados, palavras: PL } = todas[`${A}_${Y}`];
for (const m of song.members) {
  const f = join(pub, m.photo ?? "");
  if (m.photo && existsSync(f)) m.photo = `data:image/png;base64,${readFileSync(f).toString("base64")}`;
}
const fim = (l) => l.sungEnd ?? l.end;
const quemPalavra = (l) => l.text.split(/\s+/).filter(Boolean).map((_, k) => l.wordSingers?.[k] ?? l.singers ?? []);
const adlib = (text) => { let d = false; const m = text.split(/\s+/).filter(Boolean).map((w) => { const a = w.startsWith("(") || d; d = a && !/\)[,.!?]*$/.test(w); return a; }); return m.every(Boolean) ? m.map(() => false) : m; };
// os nomes que a frase pode mostrar: os lados das palavras da letra principal (o ad-lib não dá o nome; JUNTAS só se
// todas forem das duas). A frase tem que mostrar pelo menos um e nenhum outro
const ladosFrase = L.map((l, i) => {
  if (!l.singers) return undefined;
  const ad = adlib(l.text), principal = PL[i].filter((x, k) => x && !ad[k]);
  const u = [...new Set(principal.length ? principal : PL[i].filter(Boolean))], sem = u.filter((x) => x !== "juntas");
  return sem.length ? sem : u.length ? u : undefined;
});
const ladoFrase = ladosFrase.map((x) => x?.[0]);
// as partes de cada lado e as entradas (a parte que vem depois de 2 s ou mais sem aquele lado)
const entradas = [];
for (const x of ["voiceparts", "you", "juntas"]) {
  const p = [];
  for (const [i, l] of L.entries()) {
    const so = PL[i].map((q) => q === x);
    if (!so.some(Boolean)) continue;
    if (so.every(Boolean) && !(l.words ?? []).some(Boolean)) { p.push([l.start, fim(l)]); continue; }
    (l.words ?? []).forEach((w, k) => { if (so[k] && w) p.push([w[0], w[w.length - 1]]); });
  }
  p.sort((a, b) => a[0] - b[0]);
  const j = [];
  for (const [a, b] of p) { const u = j.at(-1); if (u && a - u[1] < JUNTA_S) u[1] = Math.max(u[1], b); else j.push([a, b]); }
  j.forEach((s, k) => { if (k === 0 || s[0] - j[k - 1][1] >= VEZ_S) entradas.push({ t: s[0], lado: x }); });
}
entradas.sort((a, b) => a.t - b.t);
// 18/11/2026: as pessoas do You & Me são EU, VOCÊ e NÓS; nenhum nome de membro aparece no vídeo
const NOME = { voiceparts: "ME", you: "YOU", juntas: "ME & YOU" };
const showTime = (i) => { const l = L[i], prevEnd = i > 0 ? fim(L[i - 1]) : -Infinity; return Math.min(Math.max(prevEnd, l.start - 0.9), l.start - 0.18); };
const nomesMembros = song.members.map((m) => m.name.toUpperCase());

const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
await page.setViewport({ width: 1080, height: 1920 });
await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)};window.__DUETO=${JSON.stringify({ voiceparts: A, you: Y, lados })}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
await page.waitForFunction(() => window.__measure, { timeout: 30000 });
const ver = async (t) => { await page.evaluate((f) => window.__measure(f), Math.round((t + off) * FPS));
  return page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const dupla = q('[data-check="dupla"]');
    const atual = q('[data-check="rom"]')?.closest("[data-bloco]");
    return { quem: q('[data-check="quem"]')?.textContent ?? "", selos: [...(q('[data-check="quem"]')?.children ?? [])].map((c) => c.textContent.trim()), vez: q('[data-check="vez"]')?.textContent ?? "", abertura: !!q('[data-check="intro"]'),
      fotos: dupla ? dupla.querySelectorAll("[data-membro]").length : 0, nomes: dupla?.innerText ?? "", frases: document.querySelectorAll('[data-check="frase"], [data-check="proxima"]').length,
      fotoMe: dupla?.querySelector('[data-membro="voiceparts"] img')?.getAttribute("src") ?? "",
      tudo: document.querySelector("#app").innerText.toUpperCase().replace(/MINJI|Y\/N/g, "") };
  }); };

console.log(`${song.title}: ${JSON.stringify(lados)}; ${entradas.length} entradas`);
// cada frase: o lado certo
let certas = 0, n = 0;
const ruins = [];
for (let i = 0; i < L.length; i++) {
  if (!ladoFrase[i]) continue;
  const l = L[i], t = Math.max(l.start + 0.3, Math.min(l.start + 0.6, fim(l) - 0.05));
  const v = await ver(t);
  n++;
  const pode = ladosFrase[i].map((x) => NOME[x]);
  const etiquetas = v.selos;
  // a etiqueta (ME, YOU ou ME & YOU), e só a frase atual na tela
  const ok = etiquetas.length > 0 && etiquetas.every((x) => pode.includes(x)) && v.frases === 1;
  certas += ok;
  if (!ok) ruins.push(`frase ${i} (${ladosFrase[i]}): "${v.quem}", ${v.frases} frases na tela`);
}
check(n > 0 && certas === n, `${song.title}: cada frase com ME, YOU ou ME & YOU, uma frase só na tela: ${certas} de ${n}${ruins.length ? ` (${ruins.slice(0, 3).join("; ")})` : ""}`);
const conta = Object.fromEntries(["voiceparts", "you", "juntas"].map((x) => [x, ladoFrase.filter((y) => y === x).length]));
check(conta.voiceparts > 0 && conta.you > 0, `${song.title}: os dois cantam (${conta.voiceparts} frases do ME, ${conta.you} do YOU, ${conta.juntas} de ME & YOU)`);

// o aviso de vez, o nome certo nos 2 s antes de cada entrada, e nunca fora; as duas fotos sempre; a abertura só no começo
let dentro = 0, visto = 0, fora = 0, total = 0, semFotos = 0, aberturaFora = 0, comNome = 0;
const comNomeEm = [];
const foraEm = [], erradoEm = [];
const primeira = L[0]?.start ?? 0;
for (let t = 0; t < song.duration; t += PASSO) {
  const e = entradas.find((x) => t >= x.t - VEZ_S + 0.05 && t < x.t - 0.05);
  const borda = entradas.some((x) => Math.abs(t - (x.t - VEZ_S)) < 0.05 || Math.abs(t - x.t) < 0.05);
  const v = await ver(t);
  total++;
  if (v.fotos !== 2 || !v.nomes.includes("ME · Minji") || !v.nomes.includes("YOU · Y/N")) semFotos++;
  if (v.abertura && !(t < showTime(0))) aberturaFora++;
  // nenhum nome de membro em lugar nenhum do vídeo
  const achado = nomesMembros.find((x) => new RegExp(`(^|[^A-Z])${x}([^A-Z]|$)`).test(v.tudo));
  if (achado) { comNome++; if (comNomeEm.length < 3) comNomeEm.push(`${t.toFixed(1)} s: ${achado}`); }
  if (borda) continue;
  if (e) { dentro++; const ok = v.vez.startsWith(NOME[e.lado]); visto += ok; if (!ok) erradoEm.push(`${t.toFixed(2)} s: "${v.vez}" (esperado ${NOME[e.lado]})`); }
  else if (v.vez) { fora++; foraEm.push(t.toFixed(2)); }
}
check(dentro > 0 && visto === dentro, `${song.title}: o aviso de vez certo nos 2 s antes das ${entradas.length} entradas (${visto} de ${dentro} instantes)${erradoEm.length ? `: ${erradoEm.slice(0, 3).join("; ")}` : ""}`);
check(fora === 0, `${song.title}: e nunca fora deles (${fora} de ${total}${foraEm.length ? `: ${foraEm.slice(0, 3).join(", ")} s` : ""})`);
check(semFotos === 0, `${song.title}: as duas fotos, "ME · Minji" e "YOU · Y/N", em todo instante (faltaram em ${semFotos} de ${total})`);
check(comNome === 0, `${song.title}: nenhum nome de membro no vídeo (apareceu em ${comNome} de ${total}${comNomeEm.length ? `: ${comNomeEm.join(", ")}` : ""})`);
check(aberturaFora === 0, `${song.title}: o cartão de abertura só na introdução (fora dela em ${aberturaFora})`);
if (primeira > 1.3) check((await ver(Math.min(1, primeira - 1))).abertura, `${song.title}: o cartão de abertura aparece na introdução`);
// a foto que ela escolheu para ME (vale em todos os You & Me) no lugar da do membro
const MINHA = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)};window.__DUETO=${JSON.stringify({ voiceparts: A, you: Y, lados, fotos: { voiceparts: MINHA } })}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
await page.waitForFunction(() => window.__measure, { timeout: 30000 });
check((await ver(L[0].start + 0.5)).fotoMe === MINHA, `${song.title}: a foto escolhida para ME aparece no lugar da do membro`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
