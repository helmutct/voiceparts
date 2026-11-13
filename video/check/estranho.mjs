// Conferência do "Tá estranho" (2.19), hoje "Fora do tempo": no Chrome sem janela, em tamanho de iPhone, no app no ar.
// Pula para o meio de uma frase conhecida, toca no botão e confere: a frase dela, e a marca na nuvem com a frase certa
// (pelo song.json da nuvem) e a versão. 12/11/2026: e o ciclo da marca: a frase vira pergunta (`marcada` no song.json),
// a música vira "quase pronta", e o "Me ajuda a conferir?" pergunta essa frase primeiro. No fim, desfaz a marca e confere
// que a música voltou como estava (MANTER_MARCA=1 deixa a marca, para o script de prova ver se ela chega ao histórico do PC).
// Uso: node check/estranho.mjs <url> <slug> <índice da frase>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, I] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
const SITUACAO_ANTES = (await (await fetch(`${BASE}/api/musicas`, { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}` } })).json()).musicas.find((x) => x.slug === SLUG)?.situacao;
const song = await page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/song.json`, { cache: "no-store" })).json(), SLUG);
const l = song.lines[+I], meio = (l.start + l.end) / 2 + (song.lyrics_offset ?? 0);
await page.tap("#bigplay");
await page.$eval("#v", (v, t) => { v.currentTime = t; }, meio);
await wait(800);
let marcou = null;
page.on("response", async (r) => { if (r.url().endsWith("/api/marcas")) marcou = await r.json().catch(() => null); });
// (toca no vídeo só para trazer a barra: com ela aberta, o toque no meio cai na área vazia e a esconde)
if (await page.$eval("#ctrls", (c) => c.classList.contains("hide"))) { await page.tap("#v"); await wait(200); }
await page.tap("#estranho");
await page.waitForFunction(() => !document.getElementById("aviso").hidden, { timeout: 8000 }).catch(() => {});
const dito = await page.$eval("#aviso", (a) => a.innerText);
check(/^Marquei a parte do \d+:\d\d 🚩/.test(dito) && dito.includes("Continuar cantando") && dito.includes("Foi sem querer"), `o aviso diz o que foi marcado e o que dá para fazer: "${dito.replace(/\s+/g, " ")}"`);
// 2.26: e o "Arrumar agora?", que abre essa frase no "Ajustar uma frase"
const arrumar = await page.$eval("#arrumar", (x) => x.getAttribute("href")).catch(() => null);
check(arrumar === `/ajustar?musica=${SLUG}&frase=${I}`, `"Arrumar agora" leva para a frase (${arrumar})`);
// como o PC vê
const r = await fetch(`${BASE}/api/pc/marcas`, { headers: { Authorization: `Bearer ${process.env.APP_UPLOAD_SECRET}` } });
const m = (await r.json()).marcas.find((x) => x.id === marcou?.id);
check(m?.frase === +I, `a marca caiu na frase ${m?.frase} (esperada ${I}: "${l.text}")`);
check(m && m.slug === SLUG && m.texto === l.text && Math.abs(m.instante - meio) < 1.5, `na nuvem: ${m?.slug}, ${m?.instante?.toFixed(1)} s, "${m?.texto}", versão ${m?.versao}`);
// 12/11/2026: a marca vira pergunta
const comCookie = { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}` } };
const situacao = async () => (await (await fetch(`${BASE}/api/musicas`, comCookie)).json()).musicas.find((x) => x.slug === SLUG)?.situacao;
const nuvem = async () => (await fetch(`${BASE}/files/musicas/${SLUG}/song.json?t=${Date.now()}`, { ...comCookie, cache: "no-store" })).json();
check((await nuvem()).lines[+I].marcada === true && (await situacao()) === "quase pronta", `a frase ${I} virou pergunta (marcada no song.json) e a música está "quase pronta"`);
check((await page.$eval("#conferir", (c) => !c.hidden && c.innerText.includes("Você marcou"))), "o fim da música convida a conferir a parte marcada");
await page.goto(`${BASE}/conferir?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.querySelector("#pergunta h3"), { timeout: 30000 }).catch(() => {});
const p1 = await page.$eval("#pergunta", (x) => x.innerText).catch(() => "");
check(p1.startsWith("Você marcou essa parte 🚩") && p1.includes(l.rom), `o conferir pergunta primeiro a parte que ela marcou: "${p1.split(/\n/).slice(0, 2).join(" / ")}"`);
await browser.close();
if (!process.env.MANTER_MARCA && marcou?.id) {
  // a limpeza: desfaz a marca (a frase deixa de ser pergunta se não houver outra marca nela)
  const antes = SITUACAO_ANTES;
  await fetch(`${BASE}/api/marcas/${marcou.id}/desfazer`, { method: "POST", ...comCookie });
  const depois = await nuvem();
  check(!depois.lines[+I].marcada && (await situacao()) === antes, `desfeita a marca, a música voltou como estava ("${antes}", sem a frase marcada)`);
}
console.log(`MARCA ${marcou?.id}`);
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
