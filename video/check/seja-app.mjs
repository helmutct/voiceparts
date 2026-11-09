// Conferência do "Seja um membro" no app (3.17), de ponta a ponta, no app no ar, num Chrome sem janela em tamanho de
// celular, com uma música de verdade da biblioteca: o player leva a "⭐ Seja um membro"; a tela mostra os membros; "Fazer
// o vídeo" pede ao PC; o preparador da bandeja (o de verdade) faz o áudio conferido e o vídeo do modo e manda para a
// nuvem; a tela passa a mostrar "▶ Cantar", e o player toca o vídeo do modo.
// Uso: node check/seja-app.mjs <url> <slug> <membro>   (CELULAR=android para o Android)
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, MEMBRO] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
const android = process.env.CELULAR === "android";
await page.setViewport(android ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));

// 1) o player leva à tela
await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#seja");
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.$eval("#seja", (a) => a.click())]);
check(page.url().includes(`/seja?musica=${SLUG}`), "o player leva a \"⭐ Seja um membro\"");
await page.waitForFunction(() => document.querySelectorAll("[data-membro]").length, { timeout: 60000 });
const ids = await page.$$eval("[data-membro]", (els) => els.map((e) => e.dataset.membro));
check(ids.includes(MEMBRO), `a tela mostra os ${ids.length} membros`);
check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "a tela cabe na largura do celular");

// 2) "Fazer o vídeo": o pedido vai para o PC (se o vídeo já existe, a conferência para aqui: não há o que pedir)
const ja = await page.$(`[data-membro="${MEMBRO}"] [data-cantar]`);
if (!ja) {
  const pediu = page.waitForResponse((r) => r.url().endsWith(`/api/musicas/${SLUG}/seja`), { timeout: 30000 });
  await page.tap(`[data-fazer="${MEMBRO}"]`);
  check((await pediu).status() === 200, `"Fazer o vídeo" de ${MEMBRO} pede ao PC`);
  check(!!(await page.$(`[data-membro="${MEMBRO}"] [data-fazendo]`)), "a tela mostra \"Fazendo… ✨\"");
  // 3) o PC faz (até 25 min): a tela, aberta de novo, mostra "▶ Cantar"
  const t0 = Date.now();
  let pronto = false;
  while (Date.now() - t0 < 25 * 60000 && !pronto) {
    await wait(30000);
    await page.goto(`${BASE}/seja?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.seja?.song && document.querySelectorAll("[data-membro]").length, { timeout: 60000 }).catch(() => {});
    pronto = !!(await page.$(`[data-membro="${MEMBRO}"] [data-cantar]`));
  }
  check(pronto, `o PC fez o vídeo do modo em ${((Date.now() - t0) / 60000).toFixed(1)} min: a tela mostra "▶ Cantar"`);
}

// 4) o player toca o vídeo do modo
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.$eval(`[data-membro="${MEMBRO}"] [data-cantar]`, (a) => a.click())]);
const src = await page.$eval("#v", (v) => v.src);
check(src.endsWith(`/video-seja-${MEMBRO}.mp4`), `o player abre o vídeo do modo (${src.split("/").pop()})`);
const ok = await page.waitForFunction(() => document.getElementById("v").readyState >= 2 && document.getElementById("v").duration > 0, { timeout: 60000 }).then(() => true, () => false);
await page.tap("#bigplay").catch(() => {});
await wait(3000);
const t = await page.evaluate(() => document.getElementById("v").currentTime);
check(ok && t > 1, `o vídeo do modo toca (${t.toFixed(1)} s)`);
check(await page.$eval("#guia", (b) => b.hidden), "sem a voz guia (é outro vídeo)");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
