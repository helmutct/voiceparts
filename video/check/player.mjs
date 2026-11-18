// Conferência do player (2.7): no Chrome sem janela, em tamanho de iPhone e de Android, o vídeo de uma música da
// biblioteca toca pelo play enorme, os botões somem em 3 s e voltam com um toque, pula para qualquer ponto, chega ao
// fim com "Daebak! 🎉" (música em coreano) ou "Arrasou! 🎉" (as outras), e "Cantar de novo" volta ao começo. O som de verdade fica no Teste do papai (2.27).
// Uso: node check/player.mjs <url> <slug>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG] = process.argv.slice(2);
// a letra em coreano (pelo song.json da nuvem, não pelo nome da música) decide o título do fim
const coreana = (await (await fetch(`${BASE}/files/musicas/${SLUG}/song.json`, { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}` } })).json()).lines.some((l) => l.hasHangul);
const TITULO = coreana ? "Daebak! 🎉" : "Arrasou! 🎉";
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=user-gesture-required"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

for (const phone of [{ name: "iphone", width: 390, height: 844, deviceScaleFactor: 3 }, { name: "android", width: 412, height: 915, deviceScaleFactor: 2.625 }]) {
  const page = await browser.newPage();
  await page.setViewport({ ...phone, isMobile: true, hasTouch: true });
  await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
  page.on("pageerror", (e) => fails.push(`${phone.name}: erro na página: ${e.message}`));
  await page.goto(`${BASE}/video?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
  const v = (f) => page.$eval("#v", f);
  const dur = await v((x) => x.duration);
  check(dur > 60, `${phone.name}: vídeo carregado (${dur.toFixed(1)} s)`);
  check(await page.$eval("#bigplay", (b) => !b.hidden), `${phone.name}: o play enorme aparece`);
  await page.waitForFunction(() => document.getElementById("titulo").textContent, { timeout: 10000 }).catch(() => {});
  console.log(`   título: ${await page.$eval("#titulo", (t) => t.textContent)}`);

  await page.tap("#bigplay");
  await wait(2500);
  const t1 = await v((x) => x.currentTime);
  check(!(await v((x) => x.paused)) && t1 > 1, `${phone.name}: tocando (${t1.toFixed(1)} s)`);
  check(await page.$eval("#bigplay", (b) => b.hidden), `${phone.name}: o play enorme some tocando`);
  await wait(1500);
  check(await page.$eval("#ctrls", (c) => c.classList.contains("hide")), `${phone.name}: os botões somem depois de 3 s`);
  await page.tap("#v");
  check(await page.$eval("#ctrls", (c) => !c.classList.contains("hide")), `${phone.name}: um toque traz os botões de volta`);

  // pular para o meio e para perto do fim, pela barra
  for (const frac of [0.5, (dur - 3) / dur]) {
    await page.$eval("#seek", (s, val) => { s.value = val; s.dispatchEvent(new Event("input")); s.dispatchEvent(new Event("change")); }, Math.round(frac * 1000));
    await page.waitForFunction((alvo) => Math.abs(document.getElementById("v").currentTime - alvo) < 2 && document.getElementById("v").readyState >= 3, { timeout: 20000 }, frac * dur).catch(() => {});
    const t = await v((x) => x.currentTime);
    check(Math.abs(t - frac * dur) < 2, `${phone.name}: pulou para ${(frac * dur).toFixed(0)} s (está em ${t.toFixed(1)} s)`);
  }
  await page.waitForFunction(() => !document.getElementById("fim").hidden, { timeout: 15000 }).catch(() => {});
  const fim = await page.$eval("#fim", (f) => (f.hidden ? null : f.innerText));
  check(fim?.includes(TITULO) && (coreana === fim.includes("em coreano")) && fim.includes("Cantar de novo") && fim.includes("Outra música"), `${phone.name}: tela de fim (${fim?.replace(/\s+/g, " ")})`);
  await page.tap("#denovo");
  await wait(1500);
  const t2 = await v((x) => x.currentTime);
  check(!(await v((x) => x.paused)) && t2 < 3 && (await page.$eval("#fim", (f) => f.hidden)), `${phone.name}: "Cantar de novo" volta ao começo e toca (${t2.toFixed(1)} s)`);
  await page.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
