// Conferência do "aprender dentro da música" (2.25): no Chrome sem janela, em tamanho de iPhone. Uma música do
// gabarito (1.59) com muitas dúvidas A/B é servida no lugar do song.json de uma música da biblioteca (o som é o dela;
// nada é gravado de verdade). As respostas simuladas são as que o gabarito diz serem certas. Confere: poucas respostas
// resolvem a maioria, os erros contra o gabarito são os mesmos de responder todas, e o resultado vai pela gravação
// normal da nuvem (a que guarda o histórico do "Desfazer", 2.8).
// Uso: node check/aprender.mjs <url> <slug da biblioteca> <song.json do gabarito> <lrclib_id> <gabarito_palavras.json>
import { readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, SONG, LRCLIB_ID, GABARITO] = process.argv.slice(2);
const TOL = 0.25;
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };

const song = JSON.parse(readFileSync(SONG, "utf-8"));
const gab = JSON.parse(readFileSync(GABARITO, "utf-8")).find((g) => g.lrclib_id === +LRCLIB_ID);
const norm = (t) => t.toLowerCase().split(/\s+/).join(" ");
const verdade = (l) => {
  let c = gab.lines.filter((g) => norm(g.words.map((w) => w[0]).join(" ")) === norm(l.text));
  if (!c.length) c = gab.lines.filter((g) => Math.abs(g.start - l.start) <= 5);
  return c.length ? c.reduce((a, b) => (Math.abs(a.start - l.start) <= Math.abs(b.start - l.start) ? a : b)).start : null;
};
const ab = song.lines.map((l, i) => ({ i, l })).filter(({ l }) => l.duvidosa && l.alternativas?.length).map(({ i, l }) => ({ i, a: l.start, b: l.alternativas[0], v: verdade(l) }));
const certo = Object.fromEntries(ab.map((x) => [x.i, Math.abs(x.a - x.v) <= Math.abs(x.b - x.v) ? "A" : "B"]));
const errosTudo = ab.filter((x) => Math.abs((certo[x.i] === "A" ? x.a : x.b) - x.v) > TOL).length;

const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
let gravado = null, rota = null;
await page.setRequestInterception(true);
page.on("request", (r) => {
  if (r.url().endsWith(`/musicas/${SLUG}/song.json`)) return r.respond({ contentType: "application/json", body: JSON.stringify(song) });
  if (r.method() === "PUT" && r.url().endsWith(`/musicas/${SLUG}/song`)) { gravado = JSON.parse(r.postData()); rota = new URL(r.url()).pathname;
    return r.respond({ contentType: "application/json", body: JSON.stringify({ ok: true, perguntas: gravado.lines.filter((l) => l.duvidosa).length + (gravado.confirmar_letra ? 1 : 0) }) }); }
  r.continue();
});
await page.goto(`${BASE}/conferir?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.conferir?.perguntas.length && document.querySelector("#pergunta [data-r], #pergunta [data-pausa]"), { timeout: 30000 });
const total = await page.evaluate(() => window.conferir.perguntas.length);
let feitas = 0;
for (let n = 0; n < 60; n++) {
  const st = await page.evaluate(() => ({ fim: !!window.conferir.fim, pausa: !!document.querySelector("#pergunta [data-pausa]"), q: window.conferir.perguntas[window.conferir.k] }));
  if (st.fim || !st.q && !st.pausa) break;
  if (st.pausa) { await page.tap('[data-pausa="continuar"]'); continue; }
  const r = st.q.tipo === "ab" ? certo[st.q.i] : st.q.tipo === "tempo" ? "certo" : "sim";
  await page.waitForSelector(`#pergunta [data-r="${r}"]`, { timeout: 10000 });
  await page.tap(`#pergunta [data-r="${r}"]`); feitas++;
  await new Promise((x) => setTimeout(x, 150));
}
await page.waitForFunction(() => window.conferir.fim, { timeout: 15000 }).catch(() => {});
const abFeitas = await page.evaluate(() => window.conferir.respostas.filter((x) => x.tipo === "ab").length);
const aprendidas = await page.evaluate(() => window.conferir.aprendidas || 0);
console.log(`   ${ab.length} dúvidas A/B (o gabarito: ${Object.values(certo).filter((c) => c === "A").length} A, ${Object.values(certo).filter((c) => c === "B").length} B); ${total} perguntas no começo`);
check(abFeitas < ab.length && abFeitas + aprendidas === ab.length, `poucas respostas resolvem a maioria: ${abFeitas} respondidas A/B, ${aprendidas} resolvidas sozinha`);
const final = Object.fromEntries((gravado?.lines || []).map((l, i) => [i, l.start]));
const errosFim = ab.filter((x) => Math.abs(final[x.i] - x.v) > TOL).length;
check(gravado && errosFim <= errosTudo, `erros contra o gabarito: ${errosFim} (respondendo todas: ${errosTudo})`);
check(gravado && !gravado.lines.some((l) => l.duvidosa && l.alternativas), "nenhuma dúvida A/B sobrou");
check(rota === `/api/musicas/${SLUG}/song`, `vai pela gravação normal da nuvem (${rota}), que guarda a versão anterior para o "Desfazer"`);
const texto = await page.$eval("#pergunta", (p) => p.innerText.replace(/\s+/g, " "));
check(!aprendidas || texto.includes("resolvi mais"), `ela fica sabendo: ${texto.slice(0, 110)}`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
