// Conferência do "Gravar meu cover" (7.1): no Chrome sem janela, em tamanho de celular, no app no ar. O microfone é
// falso e toca um tom de 440 Hz (um arquivo de áudio): gravar 4 s com o karaokê tocando, ouvir e enviar; a gravação
// chega ao R2 com o tom dentro e o ponto do karaokê em que começou. 17/11/2026: só a voz (sem câmera nem "enviar um
// vídeo"); e por cima de um You & Me, a página toca o vídeo do dueto e a gravação leva o dueto no nome. No fim, as
// gravações de teste são apagadas.
// Uso: node check/gravar.mjs <url> <slug> [<dueto-voiceparts_you pronto>]   (CELULAR=android para o tamanho de Android)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, DUETO] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "gravar-"));
const TOM = join(dir, "tom.wav"), VIDEO = join(dir, "teste.mp4");
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=30", "-ar", "48000", TOM]);
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=360x640:rate=30:duration=3", "-f", "lavfi", "-i", "sine=frequency=660:duration=3",
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", VIDEO]);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${TOM}`] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
const baixar = (chave) => page.evaluate(async (c) => { const b = new Uint8Array(await (await fetch(`/files/${c}`, { cache: "no-store" })).arrayBuffer()); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); }, chave);
const toast = async () => { await page.waitForFunction(() => !document.getElementById("toast").hidden && !/Enviando/.test(document.getElementById("toast").innerText), { timeout: 60000 }).catch(() => {}); return page.$eval("#toast", (t) => t.innerText); };

// a entrada: o botão na tela de fim do player
await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
check((await page.$eval("#cover", (a) => a.getAttribute("href"))) === `/gravar?musica=${SLUG}`, `a tela de fim do player leva a /gravar?musica=${SLUG}`);

await page.goto(`${BASE}/gravar?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("karaoke").readyState >= 1, { timeout: 30000 });
await page.tap("#voz");
await page.waitForFunction(() => !document.getElementById("gravando").hidden, { timeout: 15000 });
await wait(4200);
const tocando = await page.evaluate(() => ({ t: document.getElementById("karaoke").currentTime, pausado: document.getElementById("karaoke").paused }));
check(!tocando.pausado && tocando.t > 3, `gravando com o karaokê tocando (está em ${tocando.t.toFixed(1)} s)`);
// 18/11/2026: o tour da primeira vez (que abre 2 s depois de a tela carregar) não fica na frente do "Parar"
check(!(await page.$eval("#tour", (t) => !t.hidden).catch(() => false)), "gravando, o tour não fica na frente do \"Parar\"");
await page.tap("#parar");
await page.waitForFunction(() => !document.getElementById("pronta").hidden, { timeout: 15000 });
const g = await page.evaluate(() => ({ tamanho: window.cover.blob.size, tipo: window.cover.blob.type, inicio: window.cover.inicio }));
check(g.tamanho > 10000, `a gravação ficou pronta para ouvir (${g.tipo}, ${(g.tamanho / 1024).toFixed(0)} KB, começou em ${g.inicio?.toFixed(2)} s do karaokê)`);
await page.tap("#enviar");
check((await toast()).includes("Chegou"), `aviso: "${await page.$eval("#toast", (t) => t.innerText)}"`);
const enviada = await page.evaluate(() => window.cover.enviada);
const lista = await page.evaluate(async (s) => (await (await fetch(`/api/gravacoes?musica=${s}`, { cache: "no-store" })).json()).gravacoes, SLUG);
const reg = lista.find((x) => x.id === enviada?.id);
check(reg && reg.tipo === "microfone" && reg.tamanho === g.tamanho && reg.inicio_s !== null, `no D1: gravação ${reg?.id}, ${reg?.tipo}, ${reg?.tamanho} bytes, início ${reg?.inicio_s}`);
// o que chegou ao R2 tem a voz do microfone: o tom de 440 Hz
const arq = join(dir, "voz.bin");
writeFileSync(arq, Buffer.from(await baixar(reg.chave), "base64"));
const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", arq, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], { maxBuffer: 64 << 20 });
const x = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
let cruz = 0; for (let i = 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) cruz++;
const hz = cruz / 2 / (x.length / 8000), dur = x.length / 8000;
check(Math.abs(hz - 440) < 15 && dur > 3, `no R2: ${dur.toFixed(1)} s de áudio, com o tom do microfone (${hz.toFixed(0)} Hz)`);

// só a voz: sem câmera e sem "enviar um vídeo" (o rosto dela não vai nos vídeos)
check(!(await page.$("#camera")) && !(await page.$("#arquivo")), "a gravação é só de voz (sem câmera e sem enviar um vídeo)");
// por cima de um You & Me: toca o vídeo do dueto, e a gravação leva o dueto no nome (o PC monta o cover em cima dele)
let v = null;
if (DUETO) {
  await page.goto(`${BASE}/gravar?musica=${SLUG}&v=${DUETO}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("karaoke").readyState >= 1, { timeout: 30000 });
  check((await page.$eval("#karaoke", (k) => k.currentSrc)).includes(`video-${DUETO}.mp4`), `no You & Me, toca o vídeo do dueto (${DUETO})`);
  await page.tap("#voz");
  await page.waitForFunction(() => !document.getElementById("gravando").hidden, { timeout: 15000 });
  await wait(2500); await page.tap("#parar");
  await page.waitForFunction(() => !document.getElementById("pronta").hidden, { timeout: 15000 });
  await page.tap("#enviar");
  check((await toast()).includes("Chegou"), "a gravação do dueto foi aceita");
  v = await page.evaluate(() => window.cover.enviada);
  check(v?.chave?.includes(`~${DUETO}.`), `no R2, com o dueto no nome (${v?.chave})`);
}

// arrumar: as gravações de teste saem da nuvem
for (const id of [enviada?.id, v?.id].filter(Boolean)) await page.evaluate(async (i) => fetch(`/api/gravacoes/${i}`, { method: "DELETE" }), id);
const sobrou = (await page.evaluate(async (s) => (await (await fetch(`/api/gravacoes?musica=${s}`, { cache: "no-store" })).json()).gravacoes, SLUG)).filter((x) => [enviada?.id, v?.id].includes(x.id));
check(sobrou.length === 0, "as gravações de teste foram apagadas");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
