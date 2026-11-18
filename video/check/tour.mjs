// Conferência dos botões do player que se explicam (12/11/2026), no app no ar, num Chrome sem janela, no celular e no
// computador. O papai achou os botões "pobres": não dava para entender o que cada um faz. Confere:
// 1. na primeira vez, um tour curto aponta cada botão e diz o que ele faz; não trava a tela (o play funciona com ele
//    aberto) e não volta depois de visto; dá para rever em "⋯ Mais" → "Como funciona";
// 2. cada botão diz o que faz (ícone com texto) e responde ao toque com uma frase do que mudou;
// 3. (18/11/2026) no alto, o seletor "🎤 Karaokê | 💞 You & Me" (música de grupo); na barra, Voz guia, Gravar e Mais; o "Mais" tem Treinar (a folha da
//    velocidade e do repetir), Fora do tempo, salvar, ajustes e como funciona, cada um com uma linha do que faz;
// 4. o "You & Me" só em música de grupo que o app conhece (cantor solo, banda e grupo sem quem canta cada parte: não);
// 5. a tela de fim leva a todos os próximos passos, inclusive voltar ao Início.
// Uso: node check/tour.mjs <url> <slug com membros> <slug sem membros>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, COM, SEM] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const visivel = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return !e.closest("[hidden]") && r.width > 0 && r.height > 0 && s.visibility !== "hidden" && +s.opacity > 0; }).catch(() => false);
const texto = (page, sel) => page.$eval(sel, (e) => e.innerText).catch(() => "");

async function abrir(ctx, tela, slug) {
  const page = await ctx.newPage();
  await page.setViewport(tela);
  await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
  page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
  await page.goto(`${BASE}/video?musica=${slug}&v=karaoke`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("titulo").textContent && document.getElementById("v").readyState >= 1, { timeout: 60000 });
  await wait(1500);
  return page;
}

for (const [nome, tela] of [["celular", { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ["computador", { width: 1366, height: 768 }]]) {
  const toque = async (page, sel) => (tela.hasTouch ? page.tap(sel) : page.click(sel)).catch(() => fails.push(`não achei ${sel}`));
  const ctx = await browser.createBrowserContext();
  let page = await abrir(ctx, tela, COM);

  // 1. o tour da primeira vez
  check(await visivel(page, "#tour"), `${nome}: na primeira vez, o tour aparece`);
  const passos = [];
  for (let k = 0; k < 8 && (await visivel(page, "#tour")); k++) {
    passos.push({ texto: await texto(page, "#tour-texto"), alvo: await page.evaluate(() => document.querySelector(".tour-alvo")?.id) });
    await toque(page, "#tour-proximo"); await wait(300);
  }
  const ids = passos.map((p) => p.alvo);
  check(["guia", "modos", "gravar", "mais"].every((id) => ids.includes(id)), `${nome}: o tour aponta Voz guia, o seletor Karaokê | You & Me, Gravar e Mais (${ids.join(", ")})`);
  check(passos.every((p) => p.texto.length > 40), `${nome}: cada passo explica o botão numa frase (${passos.map((p) => p.texto.length).join(", ")} letras)`);
  await page.reload({ waitUntil: "domcontentloaded" }); await wait(3000);
  check(!(await visivel(page, "#tour")), `${nome}: visto uma vez, o tour não volta`);

  // 2. cada botão diz o que faz, e responde ao toque
  check((await texto(page, "#guia")).includes("Voz guia") && (await texto(page, "#gravar")).includes("Gravar") && (await texto(page, "#mais")).includes("Mais"),
    `${nome}: os botões com ícone e texto: "${(await texto(page, ".acoes")).replace(/\s+/g, " ")}"`);
  // o seletor: o Karaokê marcado (é o que está tocando); o You & Me leva ao vídeo pronto (se só tem um) ou à tela de fazer
  const modoDueto = await page.$eval("#modo-dueto", (a) => a.getAttribute("href")).catch(() => "");
  check((await texto(page, "#modos")).includes("Karaokê") && (await texto(page, "#modos")).includes("You & Me")
    && (await page.$eval("#modo-karaoke", (a) => a.getAttribute("aria-current")).catch(() => "")) === "page"
    && (modoDueto === `/dueto?musica=${COM}` || modoDueto.startsWith(`/video?musica=${COM}&v=dueto-`)), `${nome}: no alto, "Karaokê | You & Me", com o Karaokê marcado (You & Me → ${modoDueto})`);
  check((await page.$eval("#gravar", (a) => a.getAttribute("href")).catch(() => "")) === `/gravar?musica=${COM}`, `${nome}: o Gravar leva à música certa`);
  await toque(page, "#guia"); await wait(500);
  check((await texto(page, "#aviso")).includes("Voz guia ligada"), `${nome}: ligar a voz guia diz o que mudou: "${await texto(page, "#aviso")}"`);

  // 3. as folhas: o Treinar fica no Mais
  await toque(page, "#mais"); await wait(400);
  await toque(page, "#treinar"); await wait(400);
  check(await visivel(page, "#folha-treinar"), `${nome}: "Treinar" abre a folha do treino`);
  const treinar = await texto(page, "#folha-treinar");
  check(/tom/i.test(treinar) && /repet/i.test(treinar), `${nome}: a folha explica a velocidade (o tom não muda) e o repetir`);
  await toque(page, '.vel [data-vel="0.75"]'); await wait(400);
  check((await texto(page, "#aviso")).includes("75%") && (await texto(page, "#mais")).includes("75%"), `${nome}: 75% avisa e aparece no botão "Mais" ("${(await texto(page, "#mais")).replace(/\s+/g, " ")}")`);
  await toque(page, "#folha-treinar .fechar"); await wait(400);
  check(!(await visivel(page, "#folha-treinar")), `${nome}: a folha fecha`);
  await toque(page, "#mais"); await wait(400);
  const mais = await texto(page, "#folha-mais");
  check(await visivel(page, "#folha-mais"), `${nome}: "⋯ Mais" abre a folha`);
  check(["Treinar", "Fora do tempo", "Salvar", "Ajustes", "Como funciona"].every((t) => mais.includes(t)) && (await page.$$eval("#folha-mais .opt small", (s) => s.length)) >= 5,
    `${nome}: a folha "Mais" tem treinar, fora do tempo, salvar, ajustes e como funciona, cada um com o que faz`);
  check((await page.$eval("#folha-mais a[href^='/ajustes']", (a) => a.getAttribute("href")).catch(() => "")) === `/ajustes?musica=${COM}`, `${nome}: os ajustes levam à música certa`);
  await toque(page, "#rever-tour"); await wait(500);
  check(await visivel(page, "#tour") && !(await visivel(page, "#folha-mais")), `${nome}: "Como funciona" mostra o tour de novo`);
  await toque(page, "#tour-pular"); await wait(300);
  check(!(await visivel(page, "#tour")), `${nome}: "Pular" fecha o tour`);

  // 5. a tela de fim
  await page.evaluate(() => { const v = document.getElementById("v"); v.currentTime = v.duration - 0.3; v.play(); });
  await page.waitForFunction(() => !document.getElementById("fim").hidden, { timeout: 15000 }).catch(() => {});
  const fim = await texto(page, "#fim");
  check(["Cantar de novo", "Outra música", "Gravar", "Salvar", "You & Me"].every((t) => fim.includes(t)) && (await page.$("#fim a[href='/']")) !== null,
    `${nome}: a tela de fim leva a todos os próximos passos, inclusive ao Início`);
  await page.close();

  // 1b. o tour não trava: num aparelho novo, o play funciona com ele aberto, e ele sai da frente tocando
  const ctx2 = await browser.createBrowserContext();
  page = await abrir(ctx2, tela, COM);
  await toque(page, "#bigplay"); await wait(1500);
  check(!(await page.evaluate(() => document.getElementById("v").paused)) && !(await visivel(page, "#tour")), `${nome}: com o tour aberto, o play toca, e o tour sai da frente`);
  await page.close();

  // 4. de quem não é grupo conhecido: sem o seletor e sem o You & Me no fim
  page = await abrir(ctx2, tela, SEM);
  await wait(1500);
  check(!(await visivel(page, "#modos")) && (await page.$eval("#fim-dueto", (e) => e.hidden)), `${nome}: música de quem não é grupo conhecido não mostra o "You & Me"`);
  await page.close();
}

// 5. (18/11/2026) o seletor "Karaokê | You & Me" fica na barra do alto, inteiro, sem cobrir o título do vídeo, os botões
// do alto nem o play do meio; num iPhone, num Android pequeno e no computador (antes, ficava no meio da tela, embaixo
// do play)
for (const [nome, tela] of [["iPhone", { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ["Android", { width: 360, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ["computador", { width: 1366, height: 768 }]]) {
  const ctx3 = await browser.createBrowserContext();
  const page = await abrir(ctx3, tela, COM);
  await page.evaluate(() => document.getElementById("tour")?.setAttribute("hidden", ""));
  const g = await page.evaluate(() => {
    const r = (e) => { const b = e?.getBoundingClientRect(); return b && b.width ? { l: b.left, t: b.top, r: b.right, b: b.bottom } : null; };
    const v = document.getElementById("v"), vb = v.getBoundingClientRect();
    const s = Math.min(vb.width / v.videoWidth, vb.height / v.videoHeight), alto = v.videoHeight * s;
    const topoVideo = vb.top + (vb.height - alto) / 2;
    const modos = document.getElementById("modos");
    return { modos: r(modos), back: r(document.querySelector(".ptop .back")), ajuda: r(document.querySelector(".ptop .ajuda-tela")),
      play: r(document.getElementById("bigplay")), tituloVideo: topoVideo + (200 / 1920) * alto, largura: innerWidth,
      cortado: [...modos.querySelectorAll("a")].some((a) => a.scrollWidth > a.clientWidth + 1) };
  });
  const cruza = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const m = g.modos;
  check(m && !g.cortado && m.l >= 0 && m.r <= g.largura && m.b <= g.tituloVideo + 2 && !cruza(m, g.back) && !cruza(m, g.ajuda) && !cruza(m, g.play),
    `${nome}: o seletor no alto, inteiro (y ${m?.t.toFixed(0)}–${m?.b.toFixed(0)}, o título do vídeo em ${g.tituloVideo.toFixed(0)}), sem cobrir os botões nem o play${g.cortado ? " (texto cortado)" : ""}${cruza(m, g.play) ? " (embaixo do play)" : ""}`);
  await ctx3.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
