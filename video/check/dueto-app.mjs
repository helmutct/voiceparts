// Conferência do You & Me de ponta a ponta (17/11/2026), no app no ar, num Chrome sem janela em tamanho de iPhone, com o
// preparador de verdade fazendo o vídeo: na tela do You & Me, escolhe quem ela vai ser (VOICEPARTS) e a dupla (YOU), toca
// em "Fazer o vídeo"; o computador faz o vídeo do dueto; a tela, sem recarregar, avisa e mostra "▶ Cantar"; o player
// toca o vídeo do dueto (sem a voz guia, que é outro vídeo); o Gravar daquele dueto toca o mesmo vídeo. Mede o tempo do
// toque ao vídeo pronto (o "uns N minutos" da tela vem daqui).
// Uso: node check/dueto-app.mjs <url> <slug> <membro VOICEPARTS> <membro YOU>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, A, Y] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PAR = `${A}_${Y}`;

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => { console.log("   erro na página:", e.message); fails.push(`erro na página: ${e.message}`); });
// (o tour da primeira vez já visto: ele abre 2 s depois e ficaria na frente do botão)
await page.evaluateOnNewDocument(() => { try { localStorage.setItem("tourDueto", "visto"); } catch {} });
await page.goto(`${BASE}/dueto?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(`#fotos-voiceparts [data-membro="${A}"]`, { timeout: 30000 });
await page.evaluate(() => { const t = document.getElementById("tour"); if (t) t.hidden = true; });
// a escolha, com toques: quem ela é, e a dupla
if ((await page.$eval(`#fotos-voiceparts [data-membro="${A}"]`, (b) => b.getAttribute("aria-pressed"))) !== "true") await page.tap(`#fotos-voiceparts [data-membro="${A}"]`);
await wait(300);
await page.tap(`#fotos-you [data-membro="${Y}"]`); await wait(300);
check(await page.$eval(`#fotos-you [data-membro="${A}"]`, (b) => b.disabled), "quem ela é fica apagada na escolha da YOU");
const t0 = Date.now();
await page.tap("#fazer");
await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 15000 }).catch(() => {});
const pedido = await page.$eval("#toast", (t) => t.textContent);
check(/Pedido feito! Fica pronto/.test(pedido), `o pedido: "${pedido}"`);
// o computador faz; a tela se atualiza sozinha (a cada 10 s)
// (em esperas curtas: o Chrome automatizado corta qualquer chamada de mais de 180 s)
for (let k = 0; k < 150 && !(await page.$(`[data-par="${PAR}"] a[data-cantar]`)); k++) {
  await wait(10000);
  if (k % 3 === 2) console.log(`   ${((Date.now() - t0) / 60000).toFixed(1)} min:`, JSON.stringify(await page.evaluate(() => ({ fazendo: window.dueto.fazendo, prontos: window.dueto.prontos,
    lista: document.getElementById("lista").innerText.replace(/\s+/g, " "), toast: document.getElementById("toast").hidden ? "" : document.getElementById("toast").innerText }))));
}
const min = (Date.now() - t0) / 60000;
const pronto = await page.$(`[data-par="${PAR}"] a[data-cantar]`);
check(!!pronto, `o vídeo ficou pronto e a tela mostra ▶ Cantar, sem recarregar (${min.toFixed(1)} min do toque)`);
console.log(`TEMPO ${min.toFixed(1)} min`);
if (pronto) {
  const href = await page.$eval(`[data-par="${PAR}"] a[data-cantar]`, (a) => a.getAttribute("href"));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap(`[data-par="${PAR}"] a[data-cantar]`)]);
  await page.waitForFunction(() => document.getElementById("v").readyState >= 2, { timeout: 30000 }).catch(() => {});
  const src = await page.$eval("#v", (v) => v.currentSrc);
  await page.tap("#bigplay").catch(() => {}); await wait(3000);
  const t = await page.$eval("#v", (v) => v.currentTime);
  check(href.includes(`v=dueto-${PAR}`) && src.includes(`video-dueto-${PAR}.mp4`) && t > 1, `o player toca o vídeo do dueto (${src.split("/").pop()}, ${t.toFixed(1)} s)`);
  check(await page.$eval("#guia", (b) => b.hidden), "no dueto, sem a voz guia (é outro vídeo)");
  check((await page.$eval("#gravar", (a) => a.getAttribute("href"))).includes(`v=dueto-${PAR}`), "o Gravar do player leva para gravar por cima do dueto");
  await page.goto(`${BASE}/gravar?musica=${SLUG}&v=dueto-${PAR}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("karaoke").readyState >= 1, { timeout: 30000 }).catch(() => {});
  check((await page.$eval("#karaoke", (v) => v.currentSrc)).includes(`video-dueto-${PAR}.mp4`) && (await page.$eval("#marca", (e) => e.textContent)).includes("minha parte"),
    "o Gravar do dueto toca o vídeo do dueto, e diz que é a parte dela");
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
