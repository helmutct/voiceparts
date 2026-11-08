// Conferência do app na tela inicial (2.15): no Chrome sem janela. O manifest só sai para quem tem o cookie; o
// Chrome lê o manifest da página sem erro; os ícones abrem sem o cookie (no Android, quem baixa é o servidor do
// Google); e abrir o start_url num navegador sem cookie nenhum (como o app da tela inicial do iPhone) entra no app.
// Uso: node check/instalar.mjs <url>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const BASE = process.argv[2];
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const COOKIE = `aos=${process.env.APP_ACCESS_KEY}`;

// 1. o manifest: sem o cookie, 404; com o cookie, o app
let r = await fetch(`${BASE}/manifest.webmanifest`);
check(r.status === 404, `sem o cookie, o manifest não sai (${r.status})`);
r = await fetch(`${BASE}/manifest.webmanifest`, { headers: { Cookie: COOKIE } });
const m = r.ok ? await r.json() : {};
check(r.ok && m.display === "standalone" && m.name === "VOICEPARTS ON STAGE", `com o cookie: ${m.name} (${m.display})`);
check(new URL(m.start_url, BASE).searchParams.get("k") === process.env.APP_ACCESS_KEY, "o start_url leva o acesso");
for (const i of m.icons || []) {
  const ic = await fetch(new URL(i.src, BASE));
  check(ic.ok && ic.headers.get("content-type") === "image/png", `ícone ${i.sizes} abre sem o cookie (${ic.status})`);
}
check((await fetch(`${BASE}/`)).status === 404, "o app continua fechado sem o cookie");

const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
// 2. o Chrome lê o manifest da página, com o cookie
{
  const page = await browser.newPage();
  await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
  await page.goto(BASE, { waitUntil: "networkidle2" });
  const cdp = await page.createCDPSession();
  const app = await cdp.send("Page.getAppManifest");
  const lido = app.data ? JSON.parse(app.data) : {};
  check(!app.errors.length && lido.name === "VOICEPARTS ON STAGE", `o Chrome leu o manifest da página (${app.errors.map((e) => e.message).join("; ") || "sem erros"})`);
  await page.close();
}
// 3. o app da tela inicial: um navegador sem cookie nenhum abre o start_url
{
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  const resp = await page.goto(new URL(m.start_url, BASE).href, { waitUntil: "networkidle2" });
  const h1 = await page.$eval("h1", (h) => h.innerText).catch(() => "");
  check(resp.ok() && h1.startsWith("Oi, Voiceparts!"), `abrindo o start_url sem cookie: entrou no app ("${h1.split("\n")[0]}")`);
  check(!page.url().includes("k="), `a chave sai do endereço (${new URL(page.url()).pathname})`);
  const again = await page.goto(BASE, { waitUntil: "networkidle2" });
  check(again.ok(), "abrindo de novo, o cookie novo vale");
  await ctx.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
