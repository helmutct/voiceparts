// Conferência da divisão na tela do You & Me (18/11/2026), no app no ar, num Chrome sem janela em tamanho de celular,
// com toques; o pedido não vai para a nuvem (é interceptado e conferido):
// 1. escolhida a dupla, aparece quanto cada uma canta (as porcentagens do computador, app/dueto.py) e com quem fica cada
//    membro do resto do grupo;
// 2. tocar num membro o troca de lado, e as porcentagens mudam para as da nova divisão (as do computador também);
// 3. "Fazer" manda a divisão escolhida; "Voltar pra divisão equilibrada" volta, e aí o pedido vai sem divisão;
// 4. numa dupla com vídeo pronto, a divisão de outro jeito oferece "Fazer de novo com essa divisão".
// Uso: node check/dueto-divisao.mjs <url> <slug> <VOICEPARTS> <YOU> <VOICEPARTS de uma dupla pronta> <YOU dela>
import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, A, Y, PA, PY] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const doPC = (a, y, com) => JSON.parse(execFileSync("uv", ["run", "python", "-m", "app.dueto", join("video", "public", "musicas", SLUG), a, y,
  ...(com ? ["--com-voiceparts", com.join(",")] : [])], { cwd: "..", encoding: "utf-8" }).split("\n")[0]);
const porcentos = (sg) => { const t = sg.voiceparts + sg.you + sg.juntas; return [sg.voiceparts, sg.juntas, sg.you].map((x) => Math.round((100 * x) / t)); };

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
const pedidos = [];
await page.setRequestInterception(true);
page.on("request", (r) => {
  if (r.method() === "POST" && /\/dueto$/.test(new URL(r.url()).pathname)) { pedidos.push(JSON.parse(r.postData())); return r.respond({ status: 200, contentType: "application/json", body: '{"ok":true,"pedido":0}' }); }
  if (r.method() !== "GET") return r.respond({ status: 200, contentType: "application/json", body: "{}" });
  r.continue();
});
await page.evaluateOnNewDocument(() => { try { localStorage.setItem("tourDueto", "visto"); } catch {} });
await page.goto(`${BASE}/dueto?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(`#fotos-you [data-membro="${Y}"]`, { timeout: 20000 });
await wait(800);
const escolher = async (a, y) => {
  if ((await page.$eval(`#fotos-voiceparts [data-membro="${a}"]`, (b) => b.getAttribute("aria-pressed"))) !== "true") await page.tap(`#fotos-voiceparts [data-membro="${a}"]`);
  await wait(300);
  if ((await page.$eval(`#fotos-you [data-membro="${y}"]`, (b) => b.getAttribute("aria-pressed"))) !== "true") await page.tap(`#fotos-you [data-membro="${y}"]`);
  await wait(800);
};
const tela = () => page.evaluate(() => ({
  pc: [...document.querySelectorAll("#porcentos span")].map((x) => +x.textContent.match(/(\d+)%/)[1]),
  comVoce: [...document.querySelectorAll("#lado-voiceparts [data-mover]")].map((b) => b.dataset.mover),
  comYou: [...document.querySelectorAll("#lado-you [data-mover]")].map((b) => b.dataset.mover),
  fixos: [...document.querySelectorAll(".chip-m.fixo")].length, equilibrar: !document.getElementById("equilibrar").hidden,
  fazer: document.getElementById("fazer").textContent, visivel: !document.getElementById("divisao").hidden,
}));

// 1. a dupla escolhida: a divisão equilibrada, como o computador faz
await escolher(A, Y);
let t = await tela();
const pc0 = doPC(A, Y);
const voce0 = Object.keys(pc0.lados).filter((m) => pc0.lados[m] === "voiceparts" && m !== A).sort();
check(t.visivel && t.fixos === 2 && JSON.stringify(t.comVoce.sort()) === JSON.stringify(voce0) && JSON.stringify(t.pc) === JSON.stringify(porcentos(pc0.segundos)) && !t.equilibrar,
  `a divisão equilibrada na tela: com você ${t.comVoce.join(", ")}; ${t.pc.join("% / ")}% (o computador: ${porcentos(pc0.segundos).join("% / ")}%)`);
// 2. um membro do lado da YOU vem para o lado dela
const mover = t.comYou[0];
await page.tap(`#lado-you [data-mover="${mover}"]`); await wait(500);
t = await tela();
const pc1 = doPC(A, Y, [...voce0, mover]);
check(t.comVoce.includes(mover) && !t.comYou.includes(mover) && JSON.stringify(t.pc) === JSON.stringify(porcentos(pc1.segundos)) && t.equilibrar,
  `tocando em ${mover}, ele vai pro lado dela, e as porcentagens mudam: ${t.pc.join("% / ")}% (o computador: ${porcentos(pc1.segundos).join("% / ")}%)`);
// 3. o pedido leva a divisão escolhida
await page.tap("#fazer"); await wait(800);
check(pedidos.length === 1 && pedidos[0].voiceparts === A && pedidos[0].you === Y && JSON.stringify([...pedidos[0].comVoiceparts].sort()) === JSON.stringify([...voce0, mover].sort()),
  `o pedido leva a divisão escolhida (${JSON.stringify(pedidos[0])})`);
await page.goto(`${BASE}/dueto?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(`#fotos-you [data-membro="${Y}"]`, { timeout: 20000 }); await wait(800);
await escolher(A, Y);
await page.tap(`#lado-you [data-mover="${mover}"]`); await wait(400);
await page.tap("#equilibrar"); await wait(400);
t = await tela();
check(!t.equilibrar && JSON.stringify(t.comVoce.sort()) === JSON.stringify(voce0), "\"Voltar pra divisão equilibrada\" volta");
await page.tap("#fazer"); await wait(800);
check(pedidos.length === 2 && !("comVoiceparts" in pedidos[1]), `com a divisão equilibrada, o pedido vai sem divisão (${JSON.stringify(pedidos[1])})`);
// 4. a dupla com vídeo pronto: com a divisão do vídeo, "Cantar"; trocando alguém, "Fazer de novo"
if (PA && PY) {
  await page.goto(`${BASE}/dueto?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(`#fotos-you [data-membro="${PY}"]`, { timeout: 20000 }); await wait(1500);
  await escolher(PA, PY);
  t = await tela();
  check(t.fazer.includes("Cantar"), `a dupla pronta, com a divisão do vídeo: "${t.fazer}"`);
  await page.tap(`#lado-you [data-mover], #lado-voiceparts [data-mover]`); await wait(500);
  t = await tela();
  check(t.fazer.includes("Fazer de novo"), `trocando um membro de lado: "${t.fazer}"`);
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
