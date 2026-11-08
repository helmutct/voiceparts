// Ações dela que viram dado (2.24), no Chrome sem janela, em tamanho de iPhone, no app no ar: no player, cantar até o
// fim, "Cantar de novo" e sair no meio; nos Ajustes, "Desfazer". (As respostas do "Me ajuda a conferir?", a frase
// corrigida, o ajuste e o "Voltar ao começo" vêm das conferências check/conferir.mjs e check/ajustar.mjs.)
// Uso: node check/eventos.mjs <url> <slug> (player | desfazer)
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, PARTE] = process.argv.slice(2);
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
const enviados = [];
page.on("request", (r) => { if (r.url().endsWith("/api/eventos") && r.method() === "POST") enviados.push(JSON.parse(r.postData()).tipo); });

if (PARTE === "player") {
  await page.goto(`${BASE}/video?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
  await page.tap("#bigplay"); await wait(1000);
  await page.$eval("#v", (v) => { v.currentTime = v.duration - 1.2; });
  await page.waitForFunction(() => !document.getElementById("fim").hidden, { timeout: 15000 }).catch(() => {});
  await page.tap("#denovo"); await wait(2500);
  // sai no meio: outra página
  await page.goto(BASE, { waitUntil: "networkidle2" }); await wait(1000);
  check(enviados.includes("tocou_ate_fim") && enviados.includes("de_novo") && enviados.includes("saiu_no_meio"), `o player mandou: ${enviados.join(", ")}`);
} else {
  await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.ajustes?.song, { timeout: 30000 });
  await page.tap("#desfazer");
  await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 15000 }).catch(() => {});
  check((await page.$eval("#toast", (t) => t.innerText)).includes("Desfeito"), "\"Desfazer\" respondeu");
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
