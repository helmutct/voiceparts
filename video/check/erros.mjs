// Conferência dos erros amigáveis (2.12): no Chrome sem janela, em tamanho de celular, com o cookie do link secreto.
// Força: internet caindo com a biblioteca aberta; um pedido com falha no preparo (com o detalhe técnico na resposta)
// e um "preparando" com o PC desligado; um vídeo que não abre. Reprova se aparecer termo técnico na tela, se faltar a
// frase da tabela de estados, ou se o detalhe do vídeo não for para o registro do Worker.
// Uso: node check/erros.mjs https://app.voiceparts.workers.dev
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const BASE = process.argv[2];
const TECH = /error|erro\b|exception|traceback|http|null|undefined|cuda|runtime|stack|\{|\}/i;
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };

async function phone() {
  const page = await browser.newPage();
  await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
  await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
  page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
  return page;
}
const seen = (page) => page.evaluate(() => document.body.innerText);

// 1. a internet cai com a biblioteca aberta: a lista fica, com o aviso; voltando, o aviso some
{
  const page = await phone();
  await page.goto(BASE, { waitUntil: "networkidle0" });
  const covers = await page.$$eval(".cover", (c) => c.length);
  await page.setOfflineMode(true);
  await page.evaluate(() => carregar());
  let text = await seen(page);
  check(text.includes("Sem internet 📶 — as músicas voltam quando conectar"), "sem internet: aviso na tela");
  check((await page.$$eval(".cover", (c) => c.length)) === covers && covers > 0, `sem internet: as ${covers} músicas continuam na tela`);
  check(!TECH.test(text), "sem internet: nenhum termo técnico");
  await page.setOfflineMode(false);
  await page.waitForFunction(() => document.getElementById("offline").hidden, { timeout: 15000 }).catch(() => {});
  check(await page.$eval("#offline", (e) => e.hidden), "internet de volta: o aviso some sozinho");
  await page.close();
}

// 2. a nuvem responde com um pedido que falhou (com o detalhe técnico junto) e um preparando com o PC desligado
{
  const page = await phone();
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    if (!r.url().endsWith("/api/musicas")) return r.continue();
    r.respond({ contentType: "application/json", body: JSON.stringify({ musicas: [], pc: { ligado: false, ultimo_sinal: null }, pedidos: [
      { id: 1, titulo: "Falhou", artista: "Grupo", estado: "erro", etapa: null, progresso: null, motivo: "RuntimeError: CUDA out of memory" },
      { id: 2, titulo: "No meio", artista: "Grupo", estado: "preparando", etapa: "Fazendo o vídeo…", progresso: 0.4 },
      { id: 3, titulo: "Depois", artista: "Grupo", estado: "tentar depois", etapa: null, progresso: null, motivo: "YouTube: HTTP Error 503" }] }) });
  });
  await page.goto(BASE, { waitUntil: "networkidle0" });
  const text = await seen(page);
  check(text.includes("Essa está difícil 😢 — já avisei o papai"), "falha no preparo: frase amigável");
  check((text.match(/Fica pronta quando o computador ligar 💻/g) || []).length === 2, "PC desligado: preparando e tentar depois viram 'Fica pronta quando o computador ligar'");
  check(!TECH.test(text), "falha no preparo: nenhum termo técnico");
  await page.close();
}

// 3. um vídeo que não abre: frase amigável, e o detalhe vai para o registro do Worker
{
  const page = await phone();
  let logged = null;
  page.on("response", (r) => { if (r.url().endsWith("/api/registro")) logged = r.status(); });
  await page.goto(`${BASE}/video?musica=nao-existe-${Date.now()}`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !document.getElementById("aviso").hidden, { timeout: 15000 }).catch(() => {});
  const text = await seen(page);
  check(text.includes("Essa não abriu agora 😢"), "vídeo que não abre: frase amigável");
  check(!TECH.test(text), "vídeo que não abre: nenhum termo técnico");
  check(logged === 200, `vídeo que não abre: detalhe enviado ao registro (${logged})`);
  await page.close();
}

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
