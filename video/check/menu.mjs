// Conferência do menu do player (10/11/2026), no app no ar, num Chrome sem janela: tocando, o menu de baixo some em 3 s.
// No computador, um menu de passar o mouse: o mouse entrando na região da barra a traz, e com ele em cima ela fica;
// saindo, ela fecha logo, mesmo com o mouse mexendo fora dela; o mouse saindo da janela também a fecha. No celular, deslizar o dedo para cima traz o menu (e o toque na tela, como antes).
// Com o menu escondido, a linha do progresso fica na borda de baixo (e o puxador, no celular), e a dica aparece na primeira vez.
// Uso: node check/menu.mjs <url> <slug>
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
const escondido = (page) => page.$eval("#ctrls", (c) => c.classList.contains("hide"));

async function abrir(tela) {
  // cada aparelho num navegador limpo (a dica da primeira vez fica guardada no aparelho)
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport(tela);
  await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
  page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
  await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("v").readyState >= 2, { timeout: 60000 });
  await page.evaluate(() => document.getElementById("v").play());
  await wait(4000);
  return page;
}

// computador
let page = await abrir({ width: 1366, height: 768 });
check(await escondido(page), "computador: tocando, o menu some");
check(await page.$eval("#mini", (m) => m.classList.contains("on") && getComputedStyle(m.querySelector(".puxador")).display === "none"),
  "computador: com o menu escondido, fica a linha do progresso (sem o puxador, que é de dedo)");
check(await page.$eval("#dica", (d) => !d.hidden && d.textContent.includes("mouse")), "computador: na primeira vez, a dica \"Passe o mouse aqui embaixo\"");
const prog = await page.$eval("#mini-prog", (i) => parseFloat(i.style.width));
check(prog > 0, `computador: a linha mostra o progresso (${prog.toFixed(1)}%)`);
await page.mouse.move(683, 300); await wait(300);
check(await escondido(page), "computador: o mouse no meio da tela não traz o menu");
await page.mouse.move(683, 700); await wait(300);
check(!(await escondido(page)), "computador: o mouse embaixo traz o menu");
const caixa = await page.$eval(".pbottom", (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
const topo = await page.$eval(".pbottom", (e) => e.getBoundingClientRect().top);
check(topo > 300, `computador: o meio da tela fica fora da região da barra (a barra começa em ${Math.round(topo)} px)`);
// com o mouse parado em cima da barra, ela fica (como YouTube e Netflix)
await page.mouse.move(caixa.x, caixa.y); await wait(4500);
check(!(await escondido(page)), "computador: com o mouse parado em cima da barra, ela fica (4,5 s)");
// o mouse sai e continua mexendo fora da barra, como a mão de verdade (10/11/2026: o mouse do robô mexia uma vez e
// parava, e a barra que só sumia com o mouse parado passava aqui e nunca sumia no Chrome do papai): fecha logo
await page.mouse.move(683, 200);
for (let k = 0; k < 5; k++) { await wait(200); await page.mouse.move(600 + k * 40, 200 + (k % 2) * 30); }
check(await escondido(page), "computador: o mouse sai da barra e continua mexendo fora dela, e ela fecha em 1 s");
await page.mouse.move(683, 120); await wait(500);
check(await escondido(page), "computador: mexer o mouse no alto, com a barra escondida, não a traz");
// o mouse sai da janela por cima da barra (o navegador nem sempre avisa a saída da barra): ela some logo
await page.mouse.move(683, 700); await page.mouse.move(caixa.x, caixa.y); await wait(300);
await page.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent("mouseleave")));
await wait(1200);
check(await escondido(page), "computador: o mouse saiu da janela, e a barra some logo");
// clique no vídeo, como no YouTube: tocando, pausa; pausada, toca, com a barra escondida ou aberta (12/11/2026: tocando,
// o clique só escondia ou mostrava a barra, e não pausava). O mouse do robô mexe antes de cada clique, como a mão
const pausada = () => page.evaluate(() => document.getElementById("v").paused);
const clicar = async (x, y) => { await page.mouse.move(x - 15, y + 10); await wait(80); await page.mouse.move(x, y); await page.mouse.click(x, y); await wait(400); };
check(await escondido(page), "computador: antes do clique, a barra está escondida");
await clicar(120, 200);
check(await pausada(), "computador: tocando, com a barra escondida, clicar no vídeo pausa");
check(!(await escondido(page)), "computador: pausada, a barra aparece e fica");
await clicar(400, 250);
check(!(await pausada()), "computador: pausada, clicar no vídeo toca a música");
await page.mouse.move(683, 700); await wait(200);
check(!(await escondido(page)), "computador: o mouse embaixo abre a barra");
await clicar(120, 200);
check(await pausada(), "computador: tocando, com a barra aberta, clicar na área vazia pausa");
await clicar(120, 200);
check(!(await pausada()), "computador: e clicar de novo toca");
await clicar(caixa.x, topo + 4);
check(!(await pausada()), "computador: clicar no fundo da barra de botões não pausa");
// com o mouse parado fora da barra, o Chrome dispara "movimentos" falsos quando algo muda embaixo dele: eles não seguram
// a barra (10/11/2026: no Chrome de verdade, a barra nunca sumia)
await page.mouse.move(683, 700); await wait(300);
await page.mouse.move(120, 200); await wait(200);
// (com a tela em 125%, o falso pode vir arredondado: 120,8 e 121 se alternam)
await page.evaluate(() => { let k = 0; window.__falsos = setInterval(() => document.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: k++ % 2 ? 120.8 : 121, clientY: 200.4, bubbles: true })), 250); });
await wait(3800);
check(await escondido(page), "computador: com o mouse parado fora da barra, os movimentos falsos do Chrome não a seguram");
await page.evaluate(() => clearInterval(window.__falsos));
await page.close();

// celular (o toque primeiro: depois dos toques simulados pelo protocolo, o toque do puppeteer não chega à página)
page = await abrir({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
check(await escondido(page), "celular: tocando, o menu some");
check(await page.$eval("#mini", (m) => m.classList.contains("on") && getComputedStyle(m.querySelector(".puxador")).display !== "none"),
  "celular: com o menu escondido, ficam a linha do progresso e o puxador");
check(await page.$eval("#dica", (d) => !d.hidden && d.textContent.includes("Toque na tela")), "celular: na primeira vez, a dica \"Toque na tela para ver os botões\"");
await page.touchscreen.tap(195, 300); await wait(300);
check(!(await escondido(page)) && !(await page.$eval("#mini", (m) => m.classList.contains("on"))), "celular: o toque na tela traz o menu (e a referência sai)");
await wait(3600);
const cdp = await page.createCDPSession();
const toque = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 195, y }] });
await toque("touchStart", 700); await toque("touchMove", 600); await toque("touchMove", 500); await toque("touchEnd"); await wait(300);
check(!(await escondido(page)), "celular: deslizar o dedo para cima traz o menu");
await wait(3600);
check(await escondido(page), "celular: e ele some de novo depois de 3 s");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
