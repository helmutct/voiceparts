// Conferência do "Salvar na galeria" (2.10): no Chrome sem janela, em tamanho de iPhone, o botão entrega ao menu de
// compartilhar do celular (simulado aqui; salvar de verdade é o Teste do papai, 2.27) o MP4 que está tocando, com o
// tamanho do arquivo no ar. Também: o celular recusa abrir o menu depois do download (iPhone) → o segundo toque abre;
// com a voz guia ligada, vai o vídeo com voz guia.
// Uso: node check/salvar.mjs <url> <slug>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG] = process.argv.slice(2);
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
// o menu de compartilhar do celular, simulado: guarda o que recebeu; `recusar` imita o iPhone recusando depois da demora
await page.evaluateOnNewDocument(() => {
  window.__menu = []; window.__recusar = 0;
  navigator.canShare = (d) => !!d?.files?.length;
  navigator.share = async (d) => {
    if (window.__recusar > 0) { window.__recusar--; throw new DOMException("sem toque recente", "NotAllowedError"); }
    const hash = async (f) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");
    window.__menu.push(await Promise.all(d.files.map(async (f) => ({ name: f.name, type: f.type, size: f.size, sha: await hash(f) }))));
  };
});
const tamanhoNoAr = (arq) => page.evaluate(async (u) => +(await fetch(u, { method: "HEAD", headers: { "Accept-Encoding": "identity" } })).headers.get("Content-Length"), arq);
const conteudo = (arq) => page.evaluate(async (u) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", await (await fetch(u)).arrayBuffer()))]
  .map((b) => b.toString(16).padStart(2, "0")).join(""), arq);
// (o salvar fica na folha "⋯ Mais": abre a folha antes, se ela estiver fechada)
// (toca no vídeo só para trazer a barra: com ela aberta, o toque no meio cai na área vazia e a esconde)
const tocar = async (sel) => {
  if (await page.$eval("#ctrls", (c) => c.classList.contains("hide"))) { await page.tap("#v"); await new Promise((r) => setTimeout(r, 200)); }
  if (sel.startsWith("#folha-mais") && (await page.$eval("#folha-mais", (f) => f.hidden))) { await page.tap("#mais"); await new Promise((r) => setTimeout(r, 400)); }
  await page.tap(sel);
};
const esperarMenu = (n) => page.waitForFunction((k) => window.__menu.length >= k, { timeout: 60000 }, n).catch(() => {});

await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("titulo").textContent, { timeout: 15000 }).catch(() => {});

// 1. karaokê
await tocar('#folha-mais [data-salvar]');
await esperarMenu(1);
let menu = await page.evaluate(() => window.__menu);
const k = await tamanhoNoAr(`/files/musicas/${SLUG}/video-karaoke.mp4`);
check(menu.length === 1 && menu[0].length === 1, "um arquivo entregue ao menu de compartilhar");
check(menu[0]?.[0].type === "video/mp4" && menu[0][0].name.endsWith(".mp4"), `arquivo ${menu[0]?.[0].name} (${menu[0]?.[0].type})`);
check(menu[0]?.[0].size === k && k > 1e6, `tamanho igual ao do arquivo no ar (${menu[0]?.[0].size} = ${k} bytes)`);

// 2. o celular recusa depois do download: o botão pede o segundo toque, que abre o menu com o mesmo arquivo
await page.evaluate(() => { window.__recusar = 1; });
await tocar('#folha-mais [data-salvar]');
await page.waitForFunction(() => document.querySelector("#folha-mais [data-salvar]").textContent.includes("Toca de novo"), { timeout: 10000 }).catch(() => {});
check((await page.$eval("#folha-mais [data-salvar]", (b) => b.textContent)) === "Toca de novo para salvar 📲", "recusado: o botão pede outro toque");
await tocar('#folha-mais [data-salvar]');
await esperarMenu(2);
menu = await page.evaluate(() => window.__menu);
check(menu.length === 2 && menu[1][0].size === k, "o segundo toque abre o menu com o arquivo já pronto");

// 3. com a voz guia ligada, vai o vídeo com voz guia
await tocar("#guia");
await tocar('#folha-mais [data-salvar]');
await esperarMenu(3);
menu = await page.evaluate(() => window.__menu);
const [shaK, shaG] = [await conteudo(`/files/musicas/${SLUG}/video-karaoke.mp4`), await conteudo(`/files/musicas/${SLUG}/video-comvoz.mp4`)];
check(menu[0]?.[0].sha === shaK, "o primeiro foi o vídeo do karaokê (mesmo conteúdo)");
check(menu[2]?.[0].sha === shaG && shaG !== shaK, "voz guia ligada: vai o vídeo com voz guia (mesmo conteúdo, e é outro arquivo)");
// 4. o botão grande da tela de fim também salva
check(await page.$('#fim [data-salvar]') !== null, "a tela de fim tem o \"Salvar na galeria\"");

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
