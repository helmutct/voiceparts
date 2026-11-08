// Conferência do "Ajustar uma frase" (2.26): no Chrome sem janela, em tamanho de iPhone, no app no ar. A frase toca
// de verdade a 75%, e o "dedo" toca sempre 0,2 s (de verdade) depois: nos 4 bipes da calibração e em cada palavra
// (os tempos medidos pelo alinhamento do pipeline: o "cantor"). Confere: as palavras caem no tempo da voz (até 0,08 s),
// a prévia aparece, e "Ficou bom!" grava a frase na nuvem, marcada por_ela, com o pedido para o PC refazer o vídeo.
// Uso: node check/ajustar.mjs <url> <slug> <índice da frase>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, I] = process.argv.slice(2);
const ATRASO = 0.2;
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };

const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
await page.goto(`${BASE}/ajustar?musica=${SLUG}&frase=${I}`, { waitUntil: "networkidle2" });
await page.waitForFunction(() => window.ajustePronto, { timeout: 30000 });
const voz = await page.evaluate(() => window.ajuste.song.lines[window.ajuste.i].words.map((w) => w?.[0] ?? null));
check(voz.every((x) => x !== null), `a frase ${I} tem o tempo de cada palavra (${voz.length} palavras: ${(await page.evaluate(() => window.ajuste.palavras.join(" ")))})`);

// o "dedo": um toque 0,2 s depois de cada palavra, no tempo do som que está tocando
await page.tap("#comecar");
await page.evaluate((voz, atraso) => {
  const som = document.getElementById("som"), botao = document.getElementById("toque"), offset = window.ajuste.song.lyrics_offset ?? 0;
  const tocar = () => botao.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  let bipe = 0;
  const passo = () => {
    const E = window.ajuste;
    // nos bipes: 0,2 s depois de cada um, no relógio do som
    if (E.fase === "calibrar" && E.bipes && bipe < E.bipes.length && E.ctx.currentTime >= E.bipes[bipe] + atraso) { bipe++; tocar(); }
    // nas palavras: 0,2 s de verdade depois, que a 75% são 0,15 s da música
    if (E.fase === "marcar" && E.k < voz.length && som.currentTime >= voz[E.k] + offset + atraso * som.playbackRate) {
      // quanto o próprio "dedo" da prova atrasou (o quadro em que ele viu a hora): separa atraso da prova de erro da tela
      (window.__dedo ||= []).push(som.currentTime - (voz[E.k] + offset + atraso * som.playbackRate)); tocar(); }
    if (E.fase !== "rever") requestAnimationFrame(passo);
  };
  passo();
}, voz, ATRASO);
await page.waitForFunction(() => window.ajuste.fase === "rever", { timeout: 60000 }).catch(() => {});
const E = await page.evaluate(() => ({ fase: window.ajuste.fase, comecos: window.ajuste.comecos, atraso: window.ajuste.atraso, rate: document.getElementById("som").playbackRate }));
check(E.fase === "rever", `todas as palavras marcadas, tocando a ${E.rate * 100}%`);
const erro = (E.comecos || []).map((c, k) => Math.abs(c - voz[k]));
const dedo = await page.evaluate(() => window.__dedo || []);
console.log(`   atraso do dedo simulado em cada toque (s de música): ${dedo.map((x) => x.toFixed(3)).join(" ")}`);
console.log(`   erro de cada palavra: ${erro.map((x) => x.toFixed(3)).join(" ")}`);
check(Math.abs(E.atraso - ATRASO) < 0.05, `a calibração mediu o atraso do dedo: ${E.atraso?.toFixed(3)} s (o dedo: ${ATRASO} s)`);
check(erro.length === voz.length && erro.every((e) => e < 0.08), `as palavras caem no tempo da voz: erro máximo ${Math.max(...erro).toFixed(3)} s`);
await page.waitForFunction(() => document.querySelector("#previa canvas, #previa div div"), { timeout: 15000 }).catch(() => {});
check(await page.$eval("#rever", (r) => !r.hidden) && (await page.$("#previa div")) !== null, "a prévia mostra o resultado");

// ficou bom: grava na nuvem (num refrão, "Só nesta")
await page.tap("#pronto");
await new Promise((r) => setTimeout(r, 800));
if (await page.$eval("#folha", (f) => !f.hidden)) await page.tap('[data-refrao="nao"]');
await page.waitForFunction(() => window.ajuste.salvo, { timeout: 15000 }).catch(() => {});
const salvo = await page.evaluate(() => window.ajuste.salvo);
check(salvo?.ok && salvo.pedido, `"Ficou bom!" gravou; pedido ${salvo?.pedido} para o PC refazer o vídeo`);
const nuvem = await (await fetch(`${BASE}/files/musicas/${SLUG}/song.json`, { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}`, "Cache-Control": "no-cache" } })).json();
const l = nuvem.lines[+I];
check(l.por_ela && l.words.every((w, k) => Math.abs(w[0] - E.comecos[k]) < 0.002), `na nuvem: frase ${I} por_ela, palavras em ${l.words.map((w) => w[0].toFixed(2)).join(" ")}`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
