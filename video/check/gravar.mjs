// 08/12/2026: as gravações ficam no celular, com a prévia do vídeo com a voz; só a escolhida vai para a nuvem.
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
// (o aviso do envio: "Chegou" ou o erro; não o aviso de antes, como o "Gravação apagada")
const toast = async () => { await page.waitForFunction(() => !document.getElementById("toast").hidden && /Chegou|Não consegui|grande|internet/.test(document.getElementById("toast").innerText), { timeout: 60000 }).catch(() => {}); return page.$eval("#toast", (t) => t.innerText); };

// a entrada: o botão na tela de fim do player
await page.goto(`${BASE}/video?musica=${SLUG}&v=karaoke`, { waitUntil: "domcontentloaded" });
check((await page.$eval("#cover", (a) => a.getAttribute("href"))) === `/gravar?musica=${SLUG}`, `a tela de fim do player leva a /gravar?musica=${SLUG}`);

await page.goto(`${BASE}/gravar?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("karaoke").readyState >= 1 && window.gravar, { timeout: 30000 });
// (as gravações deste celular de um teste anterior saem antes)
await page.evaluate(() => new Promise((ok) => { const r = indexedDB.deleteDatabase("aos-gravacoes"); r.onsuccess = r.onerror = r.onblocked = ok; }));
// (o tour da primeira vez já visto: ele não fica por cima dos botões da lista nos toques do teste)
await page.evaluate(() => { localStorage.setItem("tourGravar2", "visto"); localStorage.setItem("tourGravar2-passos", JSON.stringify(["gravar", "ver", "mandar"])); });
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.getElementById("karaoke").readyState >= 1 && window.gravar, { timeout: 30000 });

// 08/12/2026: grava, e a prévia é o vídeo com a voz dela, no tempo, na hora (sem enviar nada)
async function gravarUma(s) {
  const noInicio = !(await page.$eval("#inicio", (e) => e.hidden));
  await page.tap(noInicio ? "#voz" : "#outra");
  await page.waitForFunction(() => !document.getElementById("gravando").hidden, { timeout: 15000 });
  await wait(s * 1000);
  await page.tap("#parar");
  await page.waitForFunction(() => !document.getElementById("pronta").hidden && window.gravar.estado().tocando, { timeout: 15000 });
}
await gravarUma(4.2);
check(!(await page.$eval("#tour", (t) => !t.hidden).catch(() => false)), "o tour não fica na frente dos botões");
await wait(2500);
const previa = await page.evaluate(() => { const k = document.getElementById("karaoke"), v = document.getElementById("voz-previa"), e = window.gravar.estado();
  return { k: k.currentTime, kParado: k.paused, v: v.currentTime, vParada: v.paused, atraso: e.atraso, selo: !document.getElementById("selo-previa").hidden, controles: k.controls }; });
check(!previa.kParado && !previa.vParada && previa.selo && previa.controles, `a prévia toca o vídeo e a voz juntos (vídeo em ${previa.k.toFixed(1)} s, voz em ${previa.v.toFixed(1)} s)`);
check(Math.abs(previa.v - (previa.k + previa.atraso)) < 0.2, `a voz está no tempo do vídeo (diferença ${(previa.v - previa.k - previa.atraso).toFixed(2)} s; atraso medido ${previa.atraso.toFixed(2)} s)`);
// pausar o vídeo pausa a voz
await page.evaluate(() => document.getElementById("karaoke").pause()); await wait(400);
check(await page.$eval("#voz-previa", (v) => v.paused), "pausar o vídeo pausa a voz");

// a segunda gravação não apaga a primeira; as duas ficam na lista, também depois de recarregar
await gravarUma(3.2);
const tomadas = await page.evaluate(async () => (await window.gravar.tomadas()).map((t) => ({ id: t.id, tamanho: t.blob.size, duracao: t.duracao })));
check(tomadas.length === 2 && tomadas.every((t) => t.tamanho > 10000), `duas gravações na lista (${tomadas.map((t) => `${t.duracao.toFixed(1)} s`).join(", ")})`);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.gravar && document.querySelectorAll("[data-tomada]").length === 2, { timeout: 15000 }).catch(() => {});
check((await page.$$("[data-tomada]")).length === 2, "as gravações continuam neste celular depois de recarregar");
// ver uma da lista
await page.tap(`[data-ver="${tomadas[1].id}"]`); await wait(1500);
check((await page.evaluate(() => window.gravar.estado().tocando)) === tomadas[1].id && !(await page.$eval("#voz-previa", (v) => v.paused)), "▶ Ver toca a gravação escolhida com a música");
// apagar pede um segundo toque
await page.tap(`[data-apagar-tomada="${tomadas[0].id}"]`); await wait(300);
check((await page.$$("[data-tomada]")).length === 2, "o primeiro toque em 🗑️ não apaga");
await page.tap(`[data-apagar-tomada="${tomadas[0].id}"]`); await wait(800);
check((await page.$$("[data-tomada]")).length === 1, "o segundo toque apaga a gravação");

// fazer o vídeo: só a escolhida vai para a nuvem
await page.tap(`[data-fazer="${tomadas[1].id}"]`);
check((await toast()).includes("Chegou"), `aviso: "${await page.$eval("#toast", (t) => t.innerText)}"`);
const marcada = await page.evaluate(async () => { const t = (await window.gravar.tomadas())[0]; return { cover: t.cover }; });
const lista = await page.evaluate(async (s) => (await (await fetch(`/api/gravacoes?musica=${s}`, { cache: "no-store" })).json()).gravacoes, SLUG);
const reg = lista.find((x) => x.id === marcada.cover);
const enviada = reg;
check(reg && reg.tipo === "microfone" && reg.tamanho === tomadas[1].tamanho && reg.inicio_s !== null, `no D1: gravação ${reg?.id}, ${reg?.tipo}, ${reg?.tamanho} bytes, início ${reg?.inicio_s}; a gravação ficou marcada`);
// o que chegou ao R2 tem a voz do microfone: o tom de 440 Hz
const arq = join(dir, "voz.bin");
writeFileSync(arq, Buffer.from(await baixar(reg.chave), "base64"));
const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", arq, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], { maxBuffer: 64 << 20 });
const x = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
let cruz = 0; for (let i = 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) cruz++;
const hz = cruz / 2 / (x.length / 8000), dur = x.length / 8000;
check(Math.abs(hz - 440) < 15 && dur > 2.5, `no R2: ${dur.toFixed(1)} s de áudio, com o tom do microfone (${hz.toFixed(0)} Hz)`);
// o vídeo do cover sai da nuvem, com imagem e som
let pronto = null;
for (let i = 0; i < 36 && !pronto; i++) {
  await wait(5000);
  const g = (await page.evaluate(async (s) => (await (await fetch(`/api/gravacoes?musica=${s}`, { cache: "no-store" })).json()).gravacoes, SLUG)).find((y) => y.id === reg.id);
  if (g?.cover || g?.erro) pronto = g;
}
if (pronto?.cover) {
  const mp4 = join(dir, "cover.mp4");
  writeFileSync(mp4, Buffer.from(await baixar(pronto.cover), "base64"));
  const fluxos = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", mp4], { encoding: "utf-8" }).split(/\s+/).filter(Boolean);
  check(fluxos.includes("video") && fluxos.includes("audio"), `o vídeo do cover ficou pronto, com imagem e som (${fluxos.join(", ")})`);
  await page.waitForFunction(() => document.querySelector("#lista video"), { timeout: 20000 }).catch(() => {});
  check(!!(await page.$("#lista video")), "o vídeo aparece em Seus vídeos, para ver, salvar ou apagar");
} else check(false, `o vídeo do cover não ficou pronto (${pronto?.erro ?? "demorou mais de 3 min"})`);

// só a voz: sem câmera e sem "enviar um vídeo" (o rosto dela não vai nos vídeos)
check(!(await page.$("#camera")) && !(await page.$("#arquivo")), "a gravação é só de voz (sem câmera e sem enviar um vídeo)");
// por cima de um You & Me: toca o vídeo do dueto, e a gravação leva o dueto no nome (a nuvem monta o cover em cima dele)
let v = null;
if (DUETO) {
  await page.goto(`${BASE}/gravar?musica=${SLUG}&v=${DUETO}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("karaoke").readyState >= 1 && window.gravar, { timeout: 30000 });
  check((await page.$eval("#karaoke", (k) => k.currentSrc)).includes(`video-${DUETO}.mp4`), `no You & Me, toca o vídeo do dueto (${DUETO})`);
  check((await page.$$("[data-tomada]")).length === 0, "as gravações do karaokê não aparecem no You & Me");
  await gravarUma(2.5);
  await page.tap("#fazer-ultima");
  check((await toast()).includes("Chegou"), "a gravação do dueto foi aceita");
  const id = await page.evaluate(() => window.gravar.estado().enviada);
  v = (await page.evaluate(async (s) => (await (await fetch(`/api/gravacoes?musica=${s}`, { cache: "no-store" })).json()).gravacoes, SLUG)).find((y) => y.id === id);
  check(v?.chave?.includes(`~${DUETO}.`), `no R2, com o dueto no nome (${v?.chave})`);
}

// arrumar: as gravações de teste saem da nuvem
for (const id of [enviada?.id, v?.id].filter(Boolean)) await page.evaluate(async (i) => fetch(`/api/gravacoes/${i}`, { method: "DELETE" }), id);
const sobrou = (await page.evaluate(async (s) => (await (await fetch(`/api/gravacoes?musica=${s}`, { cache: "no-store" })).json()).gravacoes, SLUG)).filter((x) => [enviada?.id, v?.id].includes(x.id));
check(sobrou.length === 0, "as gravações de teste foram apagadas");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
