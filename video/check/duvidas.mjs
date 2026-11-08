// Conferência de muitas dúvidas (2.22): no Chrome sem janela, em tamanho de iPhone. Uma música de teste com muitas
// frases duvidosas (o song.json da nuvem trocado na resposta: 18 duvidosas, 5 com "B"; nada é gravado de verdade).
// Confere: nunca mais que 3 perguntas seguidas; as que mais ajudam primeiro (A/B); na pausa, "Continuar", "Parar por
// aqui" e "Cantar assim mesmo"; parar guarda o que ela respondeu; e a música toca sem responder nenhuma.
// Uso: node check/duvidas.mjs <url> <slug>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const original = await (await fetch(`${BASE}/files/musicas/${SLUG}/song.json`, { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}`, "Cache-Control": "no-cache" } })).json();
const teste = structuredClone(original);
teste.lines.forEach((l) => { delete l.duvidosa; delete l.alternativas; });   // só as dúvidas do teste
const duv = teste.lines.map((_, i) => i).filter((i) => i % 2 === 0).slice(0, 18);
duv.forEach((i, k) => { const l = teste.lines[i]; l.duvidosa = true; l.words = l.words.map(() => null); delete l.alternativas;
  if (k % 4 === 3 && i + 1 < teste.lines.length) l.alternativas = [Math.round((l.start + Math.min(0.6, (teste.lines[i + 1].start - l.start) / 2)) * 1000) / 1000]; });
const comB = duv.filter((i) => teste.lines[i].alternativas).length;

const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
let gravado = null;
await page.setRequestInterception(true);
page.on("request", (r) => {
  if (r.url().endsWith(`/musicas/${SLUG}/song.json`)) return r.respond({ contentType: "application/json", body: JSON.stringify(teste) });
  if (r.method() === "PUT" && r.url().endsWith(`/musicas/${SLUG}/song`)) { gravado = JSON.parse(r.postData());
    return r.respond({ contentType: "application/json", body: JSON.stringify({ ok: true, perguntas: gravado.lines.filter((l) => l.duvidosa).length }) }); }
  r.continue();
});

await page.goto(`${BASE}/conferir?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.conferir?.perguntas.length && document.querySelector("#pergunta [data-r]"), { timeout: 30000 });
const ordem = await page.evaluate(() => window.conferir.perguntas.map((q) => q.tipo));
const N = duv.length;
check(N >= 10 && ordem.length === N && ordem.slice(0, comB).every((t) => t === "ab"), `${N} perguntas, as ${comB} com A/B primeiro (${ordem.slice(0, 6).join(", ")}…)`);
// A e B alternados: as respostas discordam, e o "aprender dentro da música" (2.25, com prova própria) não entra
let abN = 0;
const responder = async () => {
  const tipo = await page.evaluate(() => window.conferir.perguntas[window.conferir.k].tipo);
  const r = tipo === "ab" ? (abN++ % 2 ? "B" : "A") : "certo";
  await page.waitForSelector(`#pergunta [data-r="${r}"]`, { timeout: 15000 }); await page.tap(`#pergunta [data-r="${r}"]`); await wait(250);
};
let seguidas = 0, maior = 0, pausas = [];
for (let n = 0; n < 7; n++) {
  if (await page.$("#pergunta [data-pausa]")) {
    pausas.push(await page.$$eval("#pergunta [data-pausa]", (b) => b.map((x) => x.textContent)));
    maior = Math.max(maior, seguidas); seguidas = 0;
    if (pausas.length === 1) { await page.tap('[data-pausa="continuar"]'); await wait(250); }
    else break;
  }
  await responder(); seguidas++;
}
maior = Math.max(maior, seguidas);
check(maior <= 3, `nunca mais que 3 perguntas seguidas (no máximo ${maior})`);
check(pausas.length >= 2 && pausas[0].includes("Continuar") && pausas[0].includes("Parar por aqui") && pausas[0].includes("Cantar assim mesmo 🎤"),
  `na pausa: ${pausas[0]?.join(" / ")}`);
await page.tap('[data-pausa="parar"]');
await page.waitForFunction(() => window.conferir.fim, { timeout: 15000 }).catch(() => {});
const fim = await page.$eval("#pergunta", (p) => p.innerText);
const resolvidas = gravado ? gravado.lines.filter((l) => l.por_ela).length : 0;
check(resolvidas === 6 && gravado.lines.filter((l) => l.duvidosa).length === N - 6, `parar guarda o que ela respondeu: ${resolvidas} conferidas, ${gravado?.lines.filter((l) => l.duvidosa).length} para depois`);
check(fim.includes(`Ainda tem ${N - 6} partinhas`), `fim: ${fim.replace(/\s+/g, " ").slice(0, 120)}`);

// "Cantar assim mesmo" vai para o player; e a música toca sem responder nenhuma
await page.goto(`${BASE}/conferir?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.querySelector("#pergunta [data-r]"), { timeout: 30000 });
for (let n = 0; n < 3; n++) await responder();
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap('[data-pausa="cantar"]')]);
check(page.url().includes(`/video?musica=${SLUG}`), "\"Cantar assim mesmo\" abre o player");
await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
await page.tap("#bigplay"); await wait(2000);
check(!(await page.$eval("#v", (v) => v.paused)), "e a música toca, sem responder nenhuma");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
