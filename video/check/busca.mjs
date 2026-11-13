// Conferência da busca (2.5): no Chrome sem janela, em tamanho de celular, no app no ar, só pela tela.
// 1. um artista que a busca de músicas do iTunes não traz ("Bad Bunny Soliá") aparece no card "É essa?", sem pedir;
// 2. um pedido por nome e 3. um por link entram na fila (pedidos de verdade: escolha músicas que o PC já preparou);
// 4. a música que ela já tem mostra "Você já tem essa!".
// Uso: node check/busca.mjs <url> "<nome>" <itunes_id do nome> "<link>" <itunes_id do link> "<nome de uma que ela tem>"
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, NOME, NOME_ID, LINK, LINK_ID, TEM] = process.argv.slice(2);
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
const pedidos = [];
page.on("request", (r) => { if (r.url().endsWith("/api/pedidos") && r.method() === "POST") pedidos.push(JSON.parse(r.postData())); });

// pela tela: toca na busca, digita (ou cola), espera o card
async function procurar(q) {
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.tap('a[href="#buscar"]');
  await page.waitForSelector("#q", { visible: true });
  await page.type("#q", q, { delay: 20 });
  await page.waitForFunction(() => document.querySelector("#resultados .big, #resultados .card h3"), { timeout: 30000 });
  return page.evaluate(() => ({ titulo: document.querySelector(".big h3")?.innerText, linha: document.querySelector(".big p")?.innerText,
    botao: document.querySelector(".big .btn")?.innerText, texto: document.getElementById("resultados").innerText }));
}

let r = await procurar("Bad Bunny Soliá");
check(r.titulo === "Soliá" && r.linha?.startsWith("Bad Bunny"), `artista que a busca não traz: "${r.titulo}" · ${r.linha}`);

for (const [q, id, como] of [[NOME, NOME_ID, "por nome"], [LINK, LINK_ID, "por link"]]) {
  r = await procurar(q);
  check(r.botao === "Pedir essa música 🎤", `${como}: card "${r.titulo}" · ${r.linha} com "${r.botao}"`);
  await page.tap(".big .btn");
  await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 15000 }).catch(() => {});
  const toast = await page.$eval("#toast", (t) => t.innerText);
  check(toast.startsWith("Pedido feito!"), `${como}: "${toast}"`);
  check(pedidos.at(-1)?.itunes_id === Number(id), `${como}: pediu o id ${pedidos.at(-1)?.itunes_id} (esperado ${id})`);
  // a fila, como o app vê
  const fila = await page.evaluate(async () => (await (await fetch("/api/musicas", { cache: "no-store" })).json()).pedidos.map((p) => p.titulo));
  check(fila.includes(pedidos.at(-1)?.titulo), `${como}: "${pedidos.at(-1)?.titulo}" está na fila (${fila.join(", ")})`);
}

r = await procurar(TEM);
check(r.botao?.startsWith("Você já tem essa!"), `música que ela já tem: "${r.titulo}" com "${r.botao}"`);

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
