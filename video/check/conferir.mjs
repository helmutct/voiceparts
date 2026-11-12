// Conferência do "Me ajuda a conferir?" (2.17): no Chrome sem janela, em tamanho de iPhone, no app no ar, com uma
// música "quase pronta" da biblioteca. Confere: ela toca sem pergunta nenhuma (o convite só aparece no fim, opcional);
// pelo 👀 da capa, com respostas simuladas (A em uma, B na outra, "certo" nas sem B, "É sim!"), o 👀 some e a música
// vira pronta; e "Voltar ao começo", nos Ajustes, desfaz tudo (as dúvidas e o 👀 voltam).
// Uso: node check/conferir.mjs <url> <slug>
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

const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
const situacao = () => page.evaluate(async (s) => (await (await fetch("/api/musicas", { cache: "no-store" })).json()).musicas.find((m) => m.slug === s)?.situacao, SLUG);
const olho = async () => { await page.goto(BASE, { waitUntil: "networkidle2" }); return page.$(`.cell:has(a[data-slug="${SLUG}"]) .eye`); };
const olhoAntes = await olho();
check((await situacao()) === "quase pronta" && olhoAntes !== null, "a música está quase pronta, com o 👀 na capa");

// 1. tocar: nenhuma pergunta; o convite só no fim
await page.goto(`${BASE}/video?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
await page.tap("#bigplay"); await wait(2000);
const durante = await page.evaluate(() => [...document.querySelectorAll(".card, .sheet, [role=dialog]")].filter((x) => x.offsetParent !== null).map((x) => x.innerText));
check(durante.length === 0, `tocando: nenhuma pergunta na tela (${durante.length})`);
await page.$eval("#v", (v) => { v.currentTime = v.duration - 1.5; });
await page.waitForFunction(() => !document.getElementById("fim").hidden, { timeout: 15000 }).catch(() => {});
check(await page.$eval("#conferir", (c) => !c.hidden && c.innerText.includes("Me ajuda a conferir?")), "no fim, o convite \"Me ajuda a conferir?\" (só se quiser)");

// 2. pelo 👀: responde tudo
await olho();
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap(`.cell:has(a[data-slug="${SLUG}"]) .eye`)]);
await page.waitForFunction(() => window.conferir?.song && document.querySelector("#pergunta [data-r]"), { timeout: 30000 });
const perguntas = await page.evaluate(() => window.conferir.perguntas.map((q) => q.tipo));
console.log(`   perguntas: ${perguntas.join(", ")}`);
check(perguntas.length > 0, `${perguntas.length} pergunta(s)`);
let abs = 0;
for (const tipo of perguntas) {
  const r = tipo === "ab" ? (abs++ % 2 ? "B" : "A") : tipo === "tempo" ? "certo" : "sim";
  // de 3 em 3 vem uma pausa (2.22): continua
  await page.waitForSelector(`#pergunta [data-r="${r}"], #pergunta [data-pausa="continuar"]`, { timeout: 15000 });
  if (await page.$('#pergunta [data-pausa="continuar"]')) { await page.tap('#pergunta [data-pausa="continuar"]'); await page.waitForSelector(`#pergunta [data-r="${r}"]`, { timeout: 15000 }); }
  await page.tap(`#pergunta [data-r="${r}"]`);
  await wait(300);
}
await page.waitForFunction(() => window.conferir.fim, { timeout: 20000 }).catch(() => {});
const fim = await page.$eval("#pergunta", (p) => p.innerText);
check(fim.includes("Valeu! Ficou pronta 🎉"), `fim: ${fim.split("\n")[0]}`);
const olhoDepois = await olho();
check((await situacao()) === "pronta" && olhoDepois === null, "a música virou pronta e o 👀 sumiu");
const nuvem = await page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/song.json`, { cache: "no-store" })).json(), SLUG);
check(!nuvem.lines.some((l) => l.duvidosa) && !nuvem.confirmar_letra, "no song.json da nuvem, nenhuma dúvida sobrando");

// 3. "Voltar ao começo" desfaz tudo
await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.ajustes?.song, { timeout: 30000 });
await page.tap("#comeco"); await new Promise((r) => setTimeout(r, 400));
// (pergunta antes, numa folha)
await page.tap("#comeco-sim");
await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 15000 }).catch(() => {});
check((await page.$eval("#toast", (t) => t.innerText)).includes("Voltou ao começo"), "\"Voltar ao começo\" respondeu");
const volta = await page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/song.json`, { cache: "no-store" })).json(), SLUG);
check(volta.lines.filter((l) => l.duvidosa).length === perguntas.filter((t) => t !== "letra").length && !volta.ajustada_em, "as dúvidas voltaram, sem ajuste nenhum");
const olhoVolta = await olho();
check((await situacao()) === "quase pronta" && olhoVolta !== null, "e o 👀 voltou");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
