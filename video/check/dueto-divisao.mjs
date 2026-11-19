// Conferência da tela do You & Me (18/11/2026), no app no ar, num Chrome sem janela em tamanho de celular, com toques; o
// pedido não vai para a nuvem (é interceptado e conferido):
// 1. a tela abre com a divisão recomendada (a do computador, app/dueto.py, com a bias do perfil): EU, NÓS e VOCÊ com as
//    porcentagens do computador, e os membros de cada lado; as fotos de cada lado, sem nome de membro;
// 2. tocar num membro o troca de lado, e as porcentagens mudam para as da nova divisão (as do computador também);
//    o último membro de um lado não sai dele;
// 3. "Fazer" manda as fotos de cada lado e a divisão; "Voltar pra divisão recomendada" volta;
// 4. com a divisão de um vídeo pronto, "▶ Cantar"; mudando, "🔄 Fazer de novo".
// Uso: node check/dueto-divisao.mjs <url> <slug>
import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { fotosDe } from "../../cloud/public/divisao.js";

const [BASE, SLUG] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cookie = { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}` } };
const song = await (await fetch(`${BASE}/files/musicas/${SLUG}/song.json`, cookie)).json();
const grupo = song.artist.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const perfil = await (await fetch(`${BASE}/api/grupos/${grupo}`, cookie)).json();
const bias = song.members.some((m) => m.id === perfil.bias) ? perfil.bias : "";
const todas = JSON.parse(execFileSync("uv", ["run", "python", "-m", "app.dueto", join("video", "public", "musicas", SLUG), "--todas"], { cwd: "..", encoding: "utf-8", maxBuffer: 256 << 20 }));
// as porcentagens do computador de uma divisão
const pcDe = (ls) => {
  const f = fotosDe(song, ls, bias || null);
  const com = Object.keys(ls).filter((m) => ls[m] === "voiceparts" && m !== f.voiceparts);
  const py = JSON.parse(execFileSync("uv", ["run", "python", "-m", "app.dueto", join("video", "public", "musicas", SLUG), f.voiceparts, f.you, "--com-voiceparts", com.join(",")], { cwd: "..", encoding: "utf-8" }).split("\n")[0]);
  const sg = py.segundos, t = sg.voiceparts + sg.you + sg.juntas;
  return { pc: [sg.voiceparts, sg.juntas, sg.you].map((x) => Math.round((100 * x) / t)), fotos: f, com };
};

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
await page.evaluateOnNewDocument(() => { try { localStorage.setItem("tourDueto", "visto"); localStorage.setItem("tourDueto-passos", '["oque2","divisao2","gravar2"]'); } catch {} });
// (a tela redesenha a lista quando a consulta da nuvem chega: um toque nessa hora pega um botão que acabou de sair)
const tocar = async (sel) => { for (let k = 0; k < 4; k++) { try { await page.tap(sel); return; } catch { await wait(400); } } await page.tap(sel); };
const abrir = async () => { await page.goto(`${BASE}/dueto?musica=${SLUG}`, { waitUntil: "domcontentloaded" }); await page.waitForSelector("#lado-voiceparts [data-mover]", { timeout: 20000 }); await wait(800); };
const tela = () => page.evaluate(() => ({
  pc: [...document.querySelectorAll("#porcentos span")].map((x) => +x.textContent.match(/(\d+)%/)[1]),
  rotulos: [...document.querySelectorAll("#porcentos span")].map((x) => x.textContent.replace(/\s*\d+%/, "")),
  eu: [...document.querySelectorAll("#lado-voiceparts [data-mover]")].map((b) => b.dataset.mover).sort(),
  voce: [...document.querySelectorAll("#lado-you [data-mover]")].map((b) => b.dataset.mover).sort(),
  avatares: document.getElementById("avatares").innerText.replace(/\s+/g, " ").trim(),
  equilibrar: !document.getElementById("equilibrar").hidden, fazer: document.getElementById("fazer").textContent,
}));
const ladosDe = (t) => Object.fromEntries([...t.eu.map((m) => [m, "voiceparts"]), ...t.voce.map((m) => [m, "you"])]);

// 1. a divisão recomendada
await abrir();
let t = await tela();
const rec = todas._padrao[bias];
const recEu = Object.keys(rec.lados).filter((m) => rec.lados[m] === "voiceparts").sort();
const p0 = pcDe(rec.lados);
check(JSON.stringify(t.eu) === JSON.stringify(recEu) && JSON.stringify(t.pc) === JSON.stringify(p0.pc) && t.rotulos.join(" ") === "ME ME & YOU YOU" && !t.equilibrar,
  `abre com a divisão recomendada${bias ? ` (bias ${bias} do lado dela)` : ""}: ME ${t.eu.join(", ")}; ${t.pc.join("% / ")}% (o computador: ${p0.pc.join("% / ")}%)`);
check(t.avatares.includes("ME") && t.avatares.includes("YOU") && !song.members.some((m) => t.avatares.toUpperCase().includes(m.name.toUpperCase())), `as fotos de cada lado com ME e YOU, sem nome de membro ("${t.avatares}")`);
// 2. um membro do lado de VOCÊ vem para o lado dela
const mover = t.voce.length > 1 ? t.voce[0] : null;
if (mover) {
  await tocar(`#lado-you [data-mover="${mover}"]`); await wait(500);
  t = await tela();
  const p1 = pcDe(ladosDe(t));
  check(t.eu.includes(mover) && JSON.stringify(t.pc) === JSON.stringify(p1.pc) && t.equilibrar,
    `tocando em ${mover}, ele vai pro lado dela: ${t.pc.join("% / ")}% (o computador: ${p1.pc.join("% / ")}%)`);
  // 3. o pedido leva as fotos e a divisão
  // (19/11/2026: o "Fazer o vídeo" passa pelas fotos do ME e do YOU, e o pedido sai de lá)
  await tocar("#fazer");
  await page.waitForSelector("#continuar", { visible: true, timeout: 20000 }).catch(() => {}); await wait(600); await page.tap("#continuar").catch(() => {}); await wait(800);
  const ped = pedidos.at(-1);
  check(ped && ped.voiceparts === p1.fotos.voiceparts && ped.you === p1.fotos.you && JSON.stringify([...ped.comVoiceparts].sort()) === JSON.stringify([...p1.com].sort()),
    `o pedido leva as fotos de cada lado e a divisão (${JSON.stringify(ped)})`);
  await abrir();
  await tocar(`#lado-you [data-mover="${mover}"]`); await wait(400);
  await tocar("#equilibrar"); await wait(400);
  t = await tela();
  check(!t.equilibrar && JSON.stringify(t.eu) === JSON.stringify(recEu), "\"Voltar pra divisão recomendada\" volta");
}
// o último membro de um lado não sai dele; "Trocar EU e VOCÊ" inverte tudo
await abrir();
t = await tela();
if (t.voce.length === 1) {
  await tocar(`#lado-you [data-mover="${t.voce[0]}"]`); await wait(400);
  check((await tela()).voce.length === 1, "o último membro do lado de YOU não sai dele");
}
const antesInv = await tela();
await tocar("#inverter"); await wait(400);
const inv = await tela();
check(JSON.stringify(inv.eu) === JSON.stringify(antesInv.voce) && JSON.stringify(inv.voce) === JSON.stringify(antesInv.eu), `"Trocar ME e YOU" inverte a divisão (ME agora: ${inv.eu.join(", ")})`);
// 4. a divisão de um vídeo pronto: "Cantar"; mudando, "Fazer de novo"
const prontos = (await (await fetch(`${BASE}/api/musicas`, cookie)).json()).musicas.find((m) => m.slug === SLUG)?.duetos_prontos ?? [];
for (const d of prontos) {
  const k = `${d.voiceparts}_${d.you}`;
  const alvo = (await (await fetch(`${BASE}/files/musicas/${SLUG}/video-dueto-${k}.json`, cookie)).json()).lados;
  const f = fotosDe(song, alvo, bias || null);
  if (`${f.voiceparts}_${f.you}` !== k) continue;   // (um vídeo de antes, com outras fotos: a tela não chega nele pelos toques)
  await abrir();
  // leva a tela até a divisão do vídeo: inverte, se for mais perto, e depois membro a membro
  t = await tela();
  if (song.members.filter((m) => ladosDe(t)[m.id] !== alvo[m.id]).length > song.members.length / 2) { await tocar("#inverter"); await wait(300); }
  for (let n = 0; n < song.members.length; n++) {
    t = await tela();
    const dif = song.members.map((m) => m.id).find((m) => ladosDe(t)[m] !== alvo[m]);
    if (!dif) break;
    await tocar(`[data-mover="${dif}"]`); await wait(300);
  }
  t = await tela();
  check(t.fazer.includes("Cantar"), `com a divisão do vídeo pronto (${k}): "${t.fazer}"`);
  const outro = [...t.eu, ...t.voce].find((m) => (t.eu.includes(m) ? t.eu.length : t.voce.length) > 1);
  if (outro) { await tocar(`[data-mover="${outro}"]`); await wait(400); check((await tela()).fazer.includes("Fazer de novo") || (await tela()).fazer.includes("Fazer o vídeo"), `mudando um membro de lado: "${(await tela()).fazer}"`); }
  break;
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
