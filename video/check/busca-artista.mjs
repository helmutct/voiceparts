// Conferência da busca só com o nome de um artista (18/11/2026), no app no ar, num Chrome sem janela em tamanho de
// celular, só pela tela e sem pedir nada (só leitura):
// 1. "<artista>" sozinho mostra "Músicas de <artista>", sem destacar uma música qualquer como "É essa?", sem a mesma
//    música repetida (mesmo título e mesma duração), e com as músicas do artista primeiro;
// 2. tocar numa música da lista a destaca, com "É essa?" e o botão de pedir (que não é tocado);
// 3. "<artista> <música>" continua destacando a música certa.
// Uso: node check/busca-artista.mjs <url> "<artista>" "<artista> <música>" "<música esperada>"
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, ARTISTA, COM_MUSICA, MUSICA] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
// nada de pedido de verdade: um POST de pedido derruba o teste
await page.setRequestInterception(true);
page.on("request", (r) => (r.method() === "POST" && new URL(r.url()).pathname === "/api/pedidos" ? (fails.push("pediu uma música"), r.abort()) : r.continue()));
await page.evaluateOnNewDocument(() => { try { localStorage.setItem("tourBuscar", "visto"); localStorage.setItem("tourInicio", "visto"); } catch {} });
await page.goto(`${BASE}/#buscar`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#q", { visible: true });
const buscar = async (q) => {
  await page.$eval("#q", (i) => (i.value = ""));
  await page.type("#q", q); await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("#resultados .row, #resultados .big, #resultados .card h3"), { timeout: 30000 }).catch(() => {});
  await wait(500);
};

// 1. só o artista
await buscar(ARTISTA);
const r1 = await page.evaluate(() => ({
  titulo: document.querySelector("#resultados h2")?.innerText ?? "", grande: !!document.querySelector("#resultados .big"),
  linhas: [...document.querySelectorAll("#resultados .row")].map((b) => ({ t: b.querySelector("b").innerText, info: b.querySelector("div").innerText.replace(b.querySelector("b").innerText, "").trim() })),
}));
check(r1.titulo.includes(`Músicas de`) && !r1.grande, `"${ARTISTA}": "${r1.titulo}", sem destacar uma música como "É essa?"`);
const deles = r1.linhas.slice(0, 5).filter((l) => l.info.toLowerCase().startsWith(ARTISTA.toLowerCase())).length;
check(r1.linhas.length >= 5 && deles === 5, `as primeiras são do artista (${deles} de 5: ${r1.linhas.slice(0, 5).map((l) => `${l.t} [${l.info}]`).join(", ")})`);
const chave = (l) => `${l.t.toLowerCase()}|${(l.info.match(/\d+:\d\d/) || [""])[0]}`;
const repetidas = r1.linhas.filter((l, i) => r1.linhas.findIndex((x) => chave(x) === chave(l)) !== i).map((l) => l.t);
check(!repetidas.length, `nenhuma música repetida com a mesma duração${repetidas.length ? ` (${repetidas.join(", ")})` : ""}`);

// 2. tocar numa da lista
const escolhida = r1.linhas[2]?.t;
await page.tap('#resultados .row[data-escolher="2"]'); await wait(500);
const r2 = await page.evaluate(() => ({ eyebrow: document.querySelector("#resultados .big .eyebrow")?.innerText ?? "", h3: document.querySelector("#resultados .big h3")?.innerText ?? "",
  botao: !!document.querySelector("#resultados .big [data-pedir], #resultados .big a.btn") }));
check(r2.eyebrow === "É essa?" && r2.h3 === escolhida && r2.botao, `tocar em "${escolhida}" a destaca com "É essa?" e o botão (${r2.h3})`);

// 3. com a música, a música em destaque
await buscar(COM_MUSICA);
const r3 = await page.evaluate(() => ({ grande: document.querySelector("#resultados .big h3")?.innerText ?? "", info: document.querySelector("#resultados .big .info p")?.innerText ?? "" }));
check(r3.grande.toLowerCase() === MUSICA.toLowerCase() && r3.info.toLowerCase().startsWith(ARTISTA.toLowerCase()), `"${COM_MUSICA}": "É essa?" ${r3.grande} (${r3.info.split(" · ")[0]})`);

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
