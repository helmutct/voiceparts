// Conferência do "Quem canta?" nos Ajustes (3.11), de ponta a ponta, no app no ar, num Chrome sem janela em tamanho de
// celular, com uma música de verdade da biblioteca: tocar numa frase, escolher outro membro; a prévia mostra na hora;
// a nuvem guarda (com a frase marcada quem_por_ela); o preparador da bandeja (o de verdade, ligado) refaz e o vídeo
// novo sai com a troca; "Desfazer" volta ao anterior, e o PC refaz de novo.
// Uso: node check/quem.mjs <url> <slug>   (CELULAR=android para o Android)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG] = process.argv.slice(2);
const LOCAL = `../data/songs/${SLUG}/song.json`;
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
const android = process.env.CELULAR === "android";
await page.setViewport(android ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
const nuvem = () => page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/song.json`, { cache: "no-store" })).json(), SLUG);
// o vídeo no ar, pela ETag (a nuvem não manda Last-Modified)
const video = () => page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/video-karaoke.mp4`, { method: "HEAD", cache: "no-store" })).headers.get("ETag"), SLUG);
// o PC refez: o vídeo no ar mudou depois do ajuste, e o song.json do PC tem a frase como esperado (até 20 min)
async function refeito(desde, i, quem) {
  const t0 = Date.now();
  while (Date.now() - t0 < 20 * 60000) {
    const v = await video();
    const local = JSON.parse(readFileSync(LOCAL, "utf-8"));
    if (v !== desde && JSON.stringify(local.lines[i].singers) === JSON.stringify(quem)) return { min: (Date.now() - t0) / 60000, local };
    await wait(20000);
  }
  return null;
}

await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.ajustes?.song && !document.getElementById("quem").hidden, { timeout: 60000 });
const antes = await page.evaluate(() => window.ajustes.song);
// uma frase de uma pessoa só, e outro membro para ela
const i = antes.lines.findIndex((l) => l.start > 5 && l.singers?.length === 1 && l.singers[0] !== "all");
const era = antes.lines[i].singers[0], outro = antes.members.find((m) => m.id !== era).id;
await page.tap("#quem");
await page.tap(`[data-quem-frase="${i}"]`);
await page.waitForSelector(`[data-escolha="${i}"] [data-membro="${outro}"]`);
check(await page.$eval(`[data-escolha="${i}"] [data-membro="${era}"]`, (b) => b.getAttribute("aria-pressed") === "true"), `a frase ${i} abre as fotos com ${era} marcada`);
const salvou = page.waitForResponse((r) => r.url().endsWith(`/api/musicas/${SLUG}/song`) && r.request().method() === "PUT", { timeout: 30000 });
await page.tap(`[data-escolha="${i}"] [data-membro="${outro}"]`);
await page.tap(`[data-escolha="${i}"] [data-membro="${era}"]`);
const quando = await video();
const r = await salvou;
check(r.status() === 200, `trocar ${era} por ${outro} salva na nuvem`);
check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "a tela cabe na largura do celular");

// a prévia, na frase: a etiqueta mostra o membro novo
await page.evaluate((s) => window.ajustes.player().seekTo(Math.round(s * 30)), antes.lines[i].start + 0.6);
await wait(600);
const nomeOutro = antes.members.find((m) => m.id === outro).name.toUpperCase(), nomeEra = antes.members.find((m) => m.id === era).name.toUpperCase();
const etiqueta = await page.$eval('#previa [data-check="quem"]', (e) => e.textContent).catch(() => "");
check(etiqueta.includes(nomeOutro) && !etiqueta.includes(nomeEra), `a prévia mostra quem canta agora: "${etiqueta}"`);
const n = await nuvem();
check(JSON.stringify(n.lines[i].singers) === JSON.stringify([outro]) && n.lines[i].quem_por_ela, `na nuvem, a frase ${i} com ${outro} e marcada como escolha dela`);

// o PC refaz: o vídeo novo sai com a troca
let f = await refeito(quando, i, [outro]);
check(!!f, `o PC refez${f ? ` em ${f.min.toFixed(1)} min` : ""}: o vídeo novo sai com ${outro} na frase ${i}`);
check(!!f && f.local.lines[i].quem_por_ela && f.local.lines.filter((l) => l.singers).length === antes.lines.filter((l) => l.singers).length, "o pipeline não recalculou a escolha dela, e as outras frases seguem com cantor");

// Desfazer volta ao anterior, e o PC refaz de novo
await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.ajustes?.song);
const desfez = page.waitForResponse((x) => x.url().endsWith(`/api/musicas/${SLUG}/desfazer`), { timeout: 30000 });
const quando2 = await video();
await page.tap("#desfazer");
await desfez;
const n2 = await nuvem();
check(JSON.stringify(n2.lines[i].singers) === JSON.stringify([era]) && !n2.lines[i].quem_por_ela, `"Desfazer" volta a frase ${i} para ${era}`);
f = await refeito(quando2, i, [era]);
check(!!f && !f.local.lines[i].quem_por_ela, `o PC refez de novo${f ? ` em ${f.min.toFixed(1)} min` : ""}, com ${era}`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
