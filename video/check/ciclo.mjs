// Conferência do ciclo entre as telas (12/11/2026), no app no ar, num Chrome sem janela em tamanho de celular. Nada
// muda de verdade na nuvem: a lista de pedidos é trocada só dentro do navegador (um ajuste em andamento, o computador
// desligado, um You & Me sendo feito). Confere:
// 1. o player diz que o vídeo novo do ajuste está a caminho (e quando fica pronto, pelo computador ligado ou não) e,
//    pronto, oferece a troca, que continua do mesmo ponto;
// 2. o Início diz o que está sendo feito ("💞 You & Me de Cookie", "Seu ajuste");
// 3. a tela do You & Me se atualiza sozinha e avisa quando o vídeo fica pronto;
// 4. o Voltar volta para onde ela estava;
// 5. nos Ajustes, cada ajuste diz o que faz, e "Desfazer todos os meus ajustes" pergunta antes.
// Uso: node check/ciclo.mjs <url> <slug com membros>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const texto = (page, sel) => page.$eval(sel, (e) => (e.closest("[hidden]") ? "" : e.innerText)).catch(() => "");
const cookie = { name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true };
const real = await (await fetch(`${BASE}/api/musicas`, { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}` } })).json();
const song = await (await fetch(`${BASE}/files/musicas/${SLUG}/song.json`, { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}` } })).json();
const musica = real.musicas.find((m) => m.slug === SLUG), [A, Y] = song.members, PAR = `${A.id}_${Y.id}`;

// a lista de pedidos trocada no navegador: `cena()` devolve o que a nuvem "diz" agora
let cena = () => real, cancao = null, pedidosDueto = 0;
async function abrir(caminho, { referer } = {}) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setCookie(cookie);
  page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/musicas" && r.method() === "GET") {
      const c = cena();   // null: a internet piscou (a consulta falha)
      return c ? r.respond({ status: 200, contentType: "application/json", body: JSON.stringify(c) }) : r.abort("failed");
    }
    // o pedido de You & Me não vai para a nuvem: só conta
    if (r.method() === "POST" && /\/dueto$/.test(new URL(r.url()).pathname)) { pedidosDueto++; return r.respond({ status: 200, contentType: "application/json", body: '{"ok":true,"pedido":0}' }); }
    if (cancao && new URL(r.url()).pathname === `/files/musicas/${SLUG}/song.json`) return r.respond({ status: 200, contentType: "application/json", body: JSON.stringify(cancao) });
    r.continue();
  });
  // (o tour da primeira vez já visto)
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem("tourPlayer", "visto"); } catch {} });
  await page.goto(`${BASE}${caminho}`, { waitUntil: "domcontentloaded", ...(referer ? { referer } : {}) });
  return page;
}
const pedido = (extra) => ({ id: 999001, slug: SLUG, titulo: musica.titulo, artista: musica.artista, estado: "preparando", etapa: "vídeo", progresso: 0.4, tentativas: 0, capa: musica.capa, ...extra });

// 1. o player: o vídeo novo do ajuste a caminho, e a troca
cena = () => ({ ...real, pc: { ligado: true }, pedidos: [pedido({ tipo: "ajuste" })] });
let page = await abrir(`/video?musica=${SLUG}&v=karaoke`);
await page.waitForFunction(() => !document.getElementById("faixa-estado").hidden, { timeout: 10000 }).catch(() => {});
let f = await texto(page, "#faixa-estado");
check(/vídeo com o seu ajuste \(40%\): fica pronto em uns 10 minutos/.test(f) && f.includes("o de antes"), `player, PC ligado: "${f}"`);
cena = () => ({ ...real, pc: { ligado: false }, pedidos: [pedido({ tipo: "ajuste", estado: "esperando", progresso: null })] });
await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await wait(1500);
f = await texto(page, "#faixa-estado");
check(f.includes("quando o computador ligar 💻"), `player, PC desligado: "${f}"`);
await page.evaluate(() => { const v = document.getElementById("v"); v.currentTime = 30; });
await wait(800);
cena = () => ({ ...real, pc: { ligado: true }, pedidos: [], musicas: real.musicas.map((m) => (m.slug === SLUG ? { ...m, atualizada: new Date().toISOString() } : m)) });
await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
await page.waitForSelector("#trocar", { timeout: 10000 }).catch(() => {});
const aviso = await texto(page, "#aviso");
check(aviso.includes("ficou pronto") && (await texto(page, "#faixa-estado")) === "", `pronto: a faixa sai e o aviso oferece a troca ("${aviso.replace(/\s+/g, " ")}")`);
await page.tap("#trocar").catch(() => fails.push("sem o botão Trocar agora"));
await page.waitForFunction(() => document.getElementById("v").src.includes("?v=") && document.getElementById("v").readyState >= 1, { timeout: 20000 }).catch(() => {});
await wait(800);
const tr = await page.evaluate(() => ({ src: document.getElementById("v").src, t: document.getElementById("v").currentTime }));
check(tr.src.includes("video-karaoke.mp4?v=") && Math.abs(tr.t - 30) < 1.5, `"Trocar agora" carrega o vídeo novo do mesmo ponto (${tr.t.toFixed(1)} s)`);
await page.close();

// 2. o Início diz o que está sendo feito
cena = () => ({ ...real, pc: { ligado: true }, pedidos: [pedido({ tipo: `dueto:${A.id}:${Y.id}`, id: 999002 }), pedido({ tipo: "ajuste", id: 999003 })] });
page = await abrir("/");
await page.waitForSelector('[data-pedido="999002"]', { timeout: 15000 }).catch(() => {});
const m2 = await texto(page, '[data-pedido="999002"]'), a3 = await texto(page, '[data-pedido="999003"]');
check(m2.includes(`💞 You & Me de ${musica.titulo}`), `Início, You & Me: "${m2.replace(/\s+/g, " ")}"`);
check(a3.includes("Seu ajuste"), `Início, ajuste: "${a3.replace(/\s+/g, " ")}"`);
await page.close();

// 3. a tela do You & Me se atualiza sozinha e avisa quando fica pronto
cena = () => ({ ...real, pc: { ligado: true }, pedidos: [pedido({ tipo: `dueto:${A.id}:${Y.id}`, id: 999002, estado: "esperando", progresso: null })] });
page = await abrir(`/dueto?musica=${SLUG}`);
await page.waitForSelector(`[data-par="${PAR}"] [data-fazendo]`, { timeout: 15000 }).catch(() => {});
check(!!(await page.$(`[data-par="${PAR}"] [data-fazendo]`)), `You & Me: o vídeo pedido aparece "Fazendo…"`);
check(/\bME\b/.test(await texto(page, "#ajuda")) && /\bYOU\b/.test(await texto(page, "#ajuda")), "You & Me: a tela explica o que o vídeo tem (ME e YOU)");
// 17/11/2026: a internet pisca no meio da espera: a tela não pode achar que acabou (antes, avisava "não deu certo" e
// parava de conferir, e o vídeo pronto nunca aparecia)
const fazendo = cena; cena = () => null;
await wait(12000);
check(!!(await page.$(`[data-par="${PAR}"] [data-fazendo]`)) && !/não deu certo/.test(await texto(page, "#toast")), "You & Me: uma consulta que falha não vira \"não deu certo\", e o par continua \"Fazendo…\"");
cena = fazendo; await wait(11000);
cena = () => ({ ...real, pc: { ligado: true }, pedidos: [], musicas: real.musicas.map((m) => (m.slug === SLUG ? { ...m, duetos_prontos: [{ voiceparts: A.id, you: Y.id }] } : m)) });
await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 15000 }).catch(() => {});
const t3 = await texto(page, "#toast");
check(/You & Me/.test(t3) && /ficou pronto/.test(t3) && !song.members.some((m) => t3.includes(m.name)), `You & Me: sem recarregar, a tela avisa, sem nome de membro ("${t3}")`);
check(!!(await page.$(`[data-par="${PAR}"] a[data-cantar][href*="v=dueto-${PAR}"]`)), "You & Me: pronto, o par ganha ▶ Cantar");
await page.close();

// 18/11/2026 (revisão): na primeira vez, ela mexe na divisão logo e toca em "Fazer o vídeo" quando o tour abriria (2 s):
// o tour não abre por cima do botão, e o toque vale (antes, o balão aparecia na hora e o toque se perdia)
cena = () => real;
page = await abrir(`/dueto?musica=${SLUG}`);
await page.waitForSelector("#inverter", { visible: true, timeout: 15000 });
// (duas vezes: volta à divisão recomendada, que ainda não tem vídeo; uma vez só, numa dupla, podia cair num vídeo pronto)
await page.tap("#inverter"); await wait(150); await page.tap("#inverter");
await page.waitForFunction(() => performance.now() > 1900).catch(() => {});
await wait(250);
// (19/11/2026: o "Fazer o vídeo" passa pelas fotos do ME e do YOU, e o pedido sai de lá)
await page.tap("#fazer");
await page.waitForSelector("#continuar", { visible: true, timeout: 20000 }).catch(() => {}); await wait(600); await page.tap("#continuar").catch(() => {}); await wait(800);
check(pedidosDueto === 1 && !(await page.$eval("#tour", (t) => !t.hidden).catch(() => false)), `You & Me: escolhendo logo, o tour não fica por cima e o "Fazer o vídeo" vale (${pedidosDueto} pedido)`);
await page.close();

// 4. o Voltar volta para onde ela estava
page = await abrir("/");
await page.waitForSelector(`a.cover[data-slug="${SLUG}"]`, { timeout: 15000 });
await page.evaluate((s) => (location.href = `/dueto?musica=${s}`), SLUG);
await page.waitForSelector("#voltar"); await wait(500);
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#voltar")]);
check(new URL(page.url()).pathname === "/", `vindo do Início, o Voltar volta ao Início (${new URL(page.url()).pathname})`);
await page.close();
page = await abrir(`/dueto?musica=${SLUG}`);
await page.waitForSelector("#voltar"); await wait(500);
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#voltar")]);
check(page.url().includes(`/video?musica=${SLUG}`), "aberto direto (um aviso, um link), o Voltar vai para o player da música");
await page.close();

// 18/11/2026 (revisão): o You & Me que não deu certo tem a saída dele (não "procurar outra versão"); e uma folha aberta
// no Início não fica por cima da busca
cena = () => ({ ...real, pc: { ligado: true }, pedidos: [pedido({ tipo: `dueto:${A.id}:${Y.id}`, id: 999004, estado: "erro", progresso: null })] });
page = await abrir("/");
await page.waitForSelector('#lista-nao-deu [data-pedido="999004"]', { timeout: 15000 }).catch(() => {});
const nd = await texto(page, '#lista-nao-deu [data-pedido="999004"]');
check(nd.includes("You & Me") && !nd.includes("Procurar outra") && !nd.includes("Colar a letra")
  && (await page.$eval('#lista-nao-deu [data-pedido="999004"] a[href^="/dueto"]', (a) => a.getAttribute("href")).catch(() => "")) === `/dueto?musica=${SLUG}`,
  `Início: o You & Me que não deu oferece tentar de novo ("${nd.replace(/\s+/g, " ")}")`);
cena = () => real;
await page.waitForSelector(`[data-mais="${SLUG}"]`, { timeout: 15000 });
await page.tap(`[data-mais="${SLUG}"]`); await wait(500);
await page.evaluate(() => (location.hash = "#buscar")); await wait(600);
check(await page.$eval("#folha", (f) => f.hidden), "Início: ir para a busca fecha a folha do ⋯ (ela não fica por cima)");
await page.close();

// 5. os Ajustes
page = await abrir(`/ajustes?musica=${SLUG}`);
await page.waitForFunction(() => window.ajustes?.song, { timeout: 30000 }).catch(() => {});
const aj = await texto(page, "main");
check(["Acertar o tempo de uma frase", "Colar a letra certa", "Desfazer o último ajuste", "Desfazer todos os meus ajustes"].every((t) => aj.includes(t))
  && (await page.$$eval(".col .opt small", (s) => s.filter((x) => !x.closest("[hidden]")).length)) >= 4, "Ajustes: cada ajuste com o nome do que faz e uma linha de explicação");
await page.tap("#comeco"); await wait(400);
check((await texto(page, "#folha-comeco")).includes("Desfazer todos os meus ajustes?"), "\"Desfazer todos os meus ajustes\" pergunta antes");
await page.tap("#folha-comeco .fechar"); await wait(300);
check(await page.$eval("#folha-comeco", (x) => x.hidden), "\"Deixa como está\" fecha sem desfazer");
await page.close();

// 18/11/2026 (revisão): a frase que ela marcou no "Fora do tempo" aparece primeiro na lista, com 🚩 ("dá pra acertar
// depois, nos Ajustes")
cancao = { ...song, lines: song.lines.map((l, i) => (i === 7 ? { ...l, marcada: true } : l)) };
page = await abrir(`/ajustes?musica=${SLUG}`);
await page.waitForFunction(() => window.ajustes?.song, { timeout: 30000 }).catch(() => {});
await page.tap("#errada"); await wait(400);
const primeira = await page.$eval("#frases a", (a) => ({ t: a.innerText, href: a.getAttribute("href") })).catch(() => ({}));
check(primeira.t?.startsWith("🚩") && primeira.href?.endsWith("&frase=7"), `Ajustes: a frase marcada vem primeiro, com 🚩 ("${primeira.t}")`);
cancao = null;
await page.close();

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
