// Conferência dos temas (5.2): no Chrome sem janela, em tamanho de celular, no app no ar. Nos Ajustes da música, tocar
// num tema muda a prévia na hora (a fonte e a cor da letra); a escolha fica salva (recarregando a página e na outra tela
// de prévia, a letra continua no tema). No fim, volta ao tema que estava.
// Uso: node check/tema.mjs <url> <slug> <tema>   (CELULAR=android para o tamanho de Android)
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, TEMA] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));

// a letra que a prévia está desenhando: a fonte e a cor da parte cantada
const letra = () => page.evaluate(() => {
  const el = document.querySelector('[data-check="rom"]');
  return el && { fonte: el.style.fontFamily, cheio: getComputedStyle(el.querySelector("span > span:last-child")).color };
});
const esperarLetra = (fonte) => page.waitForFunction((f) => document.querySelector('[data-check="rom"]')?.style.fontFamily.includes(f), { timeout: 15000 }, fonte);
const api = (method, body) => page.evaluate(async (m, b) => (await fetch("/api/tema", { method: m, headers: { "Content-Type": "application/json" }, body: b && JSON.stringify(b), cache: "no-store" })).json(), method, body);

await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#temas button[data-tema]", { timeout: 30000 });
const antes = (await api("GET")).tema;
const temas = await page.evaluate(() => Previa.temas);
check(Object.keys(temas).length === 3, `três temas para escolher: ${Object.values(temas).map((t) => t.nome).join(", ")}`);
await esperarLetra(temas[antes].fonte);
const l0 = await letra();
check(await page.$eval(`#temas [data-tema="${antes}"]`, (b) => b.getAttribute("aria-pressed") === "true"), `o tema salvo (${antes}) aparece escolhido`);

// tocar no tema: a prévia muda na hora
const alvo = TEMA === antes ? Object.keys(temas).find((t) => t !== antes) : TEMA;
const t0 = Date.now();
await page.tap(`#temas [data-tema="${alvo}"]`);
await esperarLetra(temas[alvo].fonte);
const ms = Date.now() - t0;
const l1 = await letra();
check(ms < 1500 && l1.fonte !== l0.fonte && l1.cheio !== l0.cheio, `tocar em ${temas[alvo].nome} muda a prévia em ${ms} ms (fonte ${l0.fonte} → ${l1.fonte}; cor ${l0.cheio} → ${l1.cheio})`);
await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 15000 }).catch(() => {});
check((await page.$eval("#toast", (x) => x.innerText)).includes("próximos vídeos"), `aviso: "${await page.$eval("#toast", (x) => x.innerText)}"`);
check((await api("GET")).tema === alvo, `a nuvem guardou ${alvo}`);

// a escolha fica: recarregando, e na outra tela de prévia
await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#temas button[data-tema]", { timeout: 30000 });
await esperarLetra(temas[alvo].fonte).then(() => check(true, "recarregando, a prévia continua no tema"), () => check(false, "recarregando, a prévia continua no tema"));
check(await page.$eval(`#temas [data-tema="${alvo}"]`, (b) => b.getAttribute("aria-pressed") === "true"), "e o botão dele continua marcado");
await page.goto(`${BASE}/previa?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await esperarLetra(temas[alvo].fonte).then(() => check(true, "a outra tela de prévia também mostra o tema"), () => check(false, "a outra tela de prévia também mostra o tema"));

if (process.env.MANTER !== "1") { await api("PUT", { tema: antes }); console.log(`(voltou a ${antes})`); }
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
