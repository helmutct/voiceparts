// Conferência das telas do app (2.3): cada página, no Chrome sem janela, em tamanho de iPhone, de Android e de computador
// (o computador entrou em 09/11/2026: é onde o papai testa e onde se canta melhor).
// Reprova: erro na página; rolagem para o lado; texto de leitura ou de botão menor que 16 px (o mínimo que se lê sem
// zoom, e abaixo dele o iPhone dá zoom nos campos); qualquer texto menor que 12 px; área de toque menor que 44 px
// (o mínimo da Apple). Com o cookie do link secreto (APP_ACCESS_KEY no ambiente), abre as páginas protegidas.
// Uso: node check/telas.mjs <url ou arquivo> [...] [--fotos <pasta>]
import { mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import puppeteer from "puppeteer-core";

const PHONES = [
  { name: "iphone", width: 390, height: 844, deviceScaleFactor: 3 },
  { name: "android", width: 412, height: 915, deviceScaleFactor: 2.625 },
  { name: "computador", width: 1366, height: 768, deviceScaleFactor: 1, mouse: true },
];
const READ_MIN_PX = 16, ANY_MIN_PX = 12, TOUCH_MIN_PX = 44;

function chrome() {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => f.endsWith("chrome-headless-shell.exe") || f.endsWith("chrome-headless-shell"));
}

// roda dentro da página: o que está fora da regra
function measure({ READ_MIN_PX, ANY_MIN_PX, TOUCH_MIN_PX, width }) {
  const out = [];
  // em modo celular, a página larga demais alarga a área de layout: compara com a largura da tela do aparelho
  const wide = Math.max(document.documentElement.scrollWidth, innerWidth);
  if (wide > width + 1) out.push(`rolagem para o lado: ${wide}px em ${width}px`);
  const visible = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0; };
  const own = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  for (const el of document.body.querySelectorAll("*")) {
    if (!visible(el) || !own(el) || el.closest("[aria-hidden=true]")) continue;
    const px = parseFloat(getComputedStyle(el).fontSize), text = el.textContent.trim().slice(0, 30);
    const reading = el.closest("p, li, button, a, label, input, textarea, [role=button]") && !el.closest("small, .note, .muted-small, [data-rotulo]");
    // 18/11/2026: o texto não pode ser maior que a própria caixa (cortado ou por baixo do vizinho: "Wonyou" no grupo);
    // as reticências de propósito ("…", como nos títulos e nas capas) avisam que tem mais, e valem
    const cs = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 && cs.display !== "inline" && cs.textOverflow !== "ellipsis") out.push(`texto não cabe (${el.scrollWidth}px em ${el.clientWidth}px): "${text}"`);
    if (px < ANY_MIN_PX) out.push(`texto de ${px}px: "${text}"`);
    else if (reading && px < READ_MIN_PX) out.push(`texto de leitura de ${px}px: "${text}"`);
  }
  for (const el of document.body.querySelectorAll("button, a[href], input, textarea, select, [role=button]")) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (Math.min(r.width, r.height) < TOUCH_MIN_PX) out.push(`toque de ${Math.round(r.width)}×${Math.round(r.height)}px: "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)}"`);
  }
  return out;
}

const args = process.argv.slice(2);
const fi = args.indexOf("--fotos"); const shots = fi >= 0 ? args.splice(fi, 2)[1] : null;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
let failed = false;
for (const target of args) {
  const url = /^https?:/.test(target) ? target : pathToFileURL(target).href;
  for (const phone of PHONES) {
    const page = await browser.newPage();
    const { name, mouse, ...tela } = phone;
    await page.setViewport({ ...tela, isMobile: !mouse, hasTouch: !mouse });
    if (process.env.APP_ACCESS_KEY && url.startsWith("https://")) {
      await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(url).hostname, secure: true, httpOnly: true });
    }
    const errors = [];
    page.on("pageerror", (e) => errors.push(`erro na página: ${e.message}`));
    // "quase parada": um vídeo continua baixando, e a página já está pronta
    const r = await page.goto(url, { waitUntil: "networkidle2" });
    if (r && r.status() >= 400) errors.push(`HTTP ${r.status()}`);
    await page.evaluate(() => document.fonts.ready);
    const problems = [...errors, ...(await page.evaluate(measure, { READ_MIN_PX, ANY_MIN_PX, TOUCH_MIN_PX, width: phone.width }))];
    if (shots) await page.screenshot({ path: join(shots, `${new URL(url).pathname.replace(/\W+/g, "_")}_${phone.name}.png`), fullPage: true });
    console.log(`${problems.length ? "FALHOU" : "PASSOU"} ${url.replace(/\?.*/, "")} ${phone.name}${problems.length ? ": " + problems.slice(0, 6).join(" | ") : ""}`);
    failed ||= problems.length > 0;
    await page.close();
  }
}
await browser.close();
process.exit(failed ? 1 : 0);
