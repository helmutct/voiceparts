// Conferência do "Adivinha quem canta!" (3.12), de ponta a ponta, no app no ar, num Chrome sem janela em tamanho de
// celular, com uma música da biblioteca sem membros: os Ajustes oferecem o jogo; toques simulados nas fotos (um membro
// por frase, alternando, e "Todos" numa) viram quem canta cada frase; a prévia mostra a escalação; o preparador da
// bandeja (o de verdade) refaz e o vídeo novo sai com a escalação e as frases marcadas; "Desfazer" volta, e o PC refaz.
// Uso: node check/jogo.mjs <url> <slug>   (CELULAR=android para o Android)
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
const video = () => page.evaluate(async (s) => (await fetch(`/files/musicas/${s}/video-karaoke.mp4`, { method: "HEAD", cache: "no-store" })).headers.get("ETag"), SLUG);
async function refeito(antes, ok) {
  const t0 = Date.now();
  while (Date.now() - t0 < 25 * 60000) {
    const local = JSON.parse(readFileSync(LOCAL, "utf-8"));
    if ((await video()) !== antes && ok(local)) return { min: (Date.now() - t0) / 60000, local };
    await wait(20000);
  }
  return null;
}

// 0) uma música sem membros, como uma que o colorcodedlyrics não tem: se ela tem, os membros saem da versão da nuvem
// (no fim, "Voltar ao começo" devolve a versão do PC)
await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
const original = await nuvem();
if (original.members?.length) {
  const semMembros = { ...original, lines: original.lines.map(({ singers, wordSingers, quem_por_ela, ...l }) => l) };
  delete semMembros.members; delete semMembros.fundo_letra;
  const st = await page.evaluate(async (s, b) => (await fetch(`/api/musicas/${s}/song`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) })).status, SLUG, semMembros);
  console.log(`   (a música tinha membros: tirados da versão da nuvem, ${st})`);
}

// 1) os Ajustes de uma música sem membros oferecem o jogo
await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !document.getElementById("jogo").hidden, { timeout: 60000 }).catch(() => {});
check(!(await page.$eval("#jogo", (a) => a.hidden)), "os Ajustes de uma música sem membros oferecem \"🎮 Adivinha quem canta!\"");
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#jogo")]);
await page.waitForFunction(() => window.jogo?.previa && document.querySelectorAll("#botoes [data-membro]").length, { timeout: 60000 });
const { song, ids } = await page.evaluate(() => ({ song: window.jogo.song, ids: window.jogo.perfil.members.map((m) => m.id) }));
check(ids.length > 1, `o jogo mostra as fotos dos ${ids.length} membros e "Todos"`);
check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "a tela cabe na largura do celular");

// 2) toques simulados: um membro por frase, alternando; a frase 3 com "Todos"; um toque tocado de verdade na foto
const esperado = song.lines.map((_, i) => (i === 3 ? ["all"] : [ids[i % ids.length]]));
await page.evaluate((ls, esp) => ls.forEach((l, i) => window.jogo.tocar(l.start + 0.2, esp[i][0])), song.lines, esperado);
await page.evaluate(() => window.jogo.previa.player().seekTo(Math.round((window.jogo.song.lines[0].start + 0.2) * 30)));
await page.tap(`#botoes [data-membro="${ids[0]}"]`);
const placar = await page.$eval("#placar", (e) => e.textContent);
check(placar.startsWith(`${song.lines.length} `), `o placar conta as frases marcadas: "${placar}"`);
const antes = await video();
const salvou = page.waitForResponse((r) => r.url().endsWith(`/api/musicas/${SLUG}/song`) && r.request().method() === "PUT", { timeout: 30000 });
await page.tap("#terminei");
check((await salvou).status() === 200, "\"Terminei\" salva na nuvem");
const n = await nuvem();
const certas = n.lines.filter((l, i) => JSON.stringify(l.singers) === JSON.stringify(esperado[i]) && l.quem_por_ela).length;
check(certas === song.lines.length && n.members?.length === ids.length, `na nuvem: ${certas} de ${song.lines.length} frases com quem foi tocado, e os ${n.members?.length} membros`);

// 3) a prévia mostra a escalação, com quem foi marcado aceso
await page.evaluate((s) => window.jogo.previa.player().seekTo(Math.round(s * 30)), song.lines[1].start + 0.5);
await wait(800);
const acesa = await page.$$eval("#previa [data-membro]", (els) => els.map((e) => [e.dataset.membro, Number(e.dataset.luz)]));
check(acesa.length === ids.length && acesa.find(([id]) => id === esperado[1][0])?.[1] > 0.5, `a prévia mostra a escalação (${acesa.length} membros) com ${esperado[1][0]} aceso na frase 1`);

// 4) o PC refaz: o vídeo novo sai com a escalação e as frases marcadas
let f = await refeito(antes, (l) => l.members?.length === ids.length && l.lines.every((x, i) => JSON.stringify(x.singers) === JSON.stringify(esperado[i])));
check(!!f, `o PC refez${f ? ` em ${f.min.toFixed(1)} min` : ""}: o vídeo novo sai com a escalação e as ${song.lines.length} frases marcadas`);

// 5) Desfazer tira as marcações do jogo; "Voltar ao começo" devolve a versão do PC, e o PC refaz de novo
const antes2 = await video();
const desfez = page.waitForResponse((x) => x.url().endsWith(`/api/musicas/${SLUG}/desfazer`), { timeout: 30000 });
await page.tap("#desfazer");
await desfez;
const n2 = await nuvem();
check(!n2.lines.some((l) => l.quem_por_ela), "\"Desfazer\" tira as marcações do jogo");
const volta = await page.evaluate(async (s) => (await fetch(`/api/musicas/${s}/comeco`, { method: "POST" })).json(), SLUG);
console.log(`   (Voltar ao começo: ${JSON.stringify(volta)})`);
f = await refeito(antes2, (l) => !l.lines.some((x) => x.quem_por_ela));
check(!!f, `o PC refez de novo${f ? ` em ${f.min.toFixed(1)} min` : ""}, sem as marcações do jogo`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
