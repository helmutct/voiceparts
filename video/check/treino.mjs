// Conferência do treino no player (5.7): no Chrome sem janela, em tamanho de celular, no app no ar. A velocidade de 75%
// toca a 0,75 do tempo do relógio com o tom preservado ligado, e continua ao trocar a voz guia; o trecho marcado (começo
// e fim) fica repetindo, sem passar do fim; um terceiro toque para de repetir.
// Uso: node check/treino.mjs <url> <slug>   (CELULAR=android para o tamanho de Android)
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
await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
await page.tap("#bigplay");
await page.$eval("#seek", (s) => { s.value = 300; s.dispatchEvent(new Event("input")); s.dispatchEvent(new Event("change")); });
await wait(2500);
const tocar = async (sel) => { await page.tap("#v").catch(() => {}); await wait(150); await page.$eval(sel, (b) => b.click()); };

// a velocidade de verdade: quanto o vídeo andou para cada segundo do relógio
const medir = async () => {
  const a = await page.evaluate(() => [document.getElementById("v").currentTime, performance.now()]);
  await wait(4000);
  const b = await page.evaluate(() => [document.getElementById("v").currentTime, performance.now()]);
  return (b[0] - a[0]) / ((b[1] - a[1]) / 1000);
};
await tocar('.vel [data-vel="0.75"]');
await wait(500);
const st = await page.evaluate(() => { const v = document.getElementById("v"); return { rate: v.playbackRate, pitch: v.preservesPitch }; });
const r75 = await medir();
check(st.rate === 0.75 && st.pitch === true && Math.abs(r75 - 0.75) < 0.06, `75%: playbackRate ${st.rate}, tom preservado ${st.pitch}, andou ${r75.toFixed(3)} s por segundo`);
await tocar("#guia");
await page.waitForFunction(() => document.getElementById("v").src.includes("comvoz") && !document.getElementById("v").paused, { timeout: 20000 });
await wait(800);
const r75g = await medir();
check(Math.abs(r75g - 0.75) < 0.06 && (await page.evaluate(() => document.getElementById("v").preservesPitch)), `trocando para a voz guia, continua a 75% (${r75g.toFixed(3)}) com o tom preservado`);
await tocar("#guia");
await page.waitForFunction(() => document.getElementById("v").src.includes("karaoke") && !document.getElementById("v").paused, { timeout: 20000 });
await tocar('.vel [data-vel="0.9"]');
const r90 = await medir();
check(Math.abs(r90 - 0.9) < 0.06, `90%: andou ${r90.toFixed(3)} s por segundo`);
await tocar('.vel [data-vel="1"]');
const r100 = await medir();
check(Math.abs(r100 - 1) < 0.06, `100%: andou ${r100.toFixed(3)} s por segundo`);

// repetir trecho: marca o começo, toca 3 s, marca o fim
await tocar("#trecho");
const de = await page.evaluate(() => window.treino.de);
await wait(3000);
await tocar("#trecho");
const ate = await page.evaluate(() => window.treino.ate);
check(de !== null && ate !== null && ate - de > 2.5, `trecho marcado: ${de?.toFixed(2)}–${ate?.toFixed(2)} s; botão "${await page.$eval("#trecho", (b) => b.textContent)}"`);
const amostras = [];
for (let k = 0; k < 90; k++) { amostras.push(await page.evaluate(() => document.getElementById("v").currentTime)); await wait(100); }
const voltas = amostras.slice(1).filter((t, k) => t < amostras[k] - 1).length;
const maior = Math.max(...amostras), menor = Math.min(...amostras);
check(voltas >= 2 && maior <= ate + 0.12 && menor >= de - 0.05, `em 9 s o trecho repetiu ${voltas} vezes, sempre entre ${menor.toFixed(2)} e ${maior.toFixed(2)} s (passou do fim no máximo ${Math.max(0, maior - ate).toFixed(2)} s)`);
await tocar("#trecho");
await wait(Math.max(0, (ate - (await page.evaluate(() => document.getElementById("v").currentTime))) * 1000) + 1500);
const depois = await page.evaluate(() => document.getElementById("v").currentTime);
check(depois > ate + 0.5 && (await page.evaluate(() => window.treino.ate)) === null, `um terceiro toque para de repetir: a música seguiu até ${depois.toFixed(2)} s`);

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
