// O passeio dela pelo app inteiro (12/11/2026), como uma pessoa: num celular novo (nada visto antes), com toques de
// verdade, no app no ar. Nada muda na nuvem: o pedido, a marca e a lista de músicas são respondidos dentro do navegador.
// Em cada tela nova, confere que ela entende onde está (o tour da primeira vez, ou o "❓") e que o próximo passo existe:
// primeiro acesso → apresentação → o mapa do app → buscar → pedir → Preparando → ficou pronta → cantar → Fora do tempo
// pelo ⋯ Mais (e "Foi sem querer") → acertar a frase → voltar → Gravar → ajustes ("Algo errado na letra?") → You & Me
// (pelo seletor do alto; a divisão já pronta) → volta ao Início. (17/11/2026: o app simplificado; o conferir e o Ser um membro saíram)
// Uso: node check/passeio.mjs <url> <slug com membros>   (FOTOS=<pasta> guarda uma foto de cada passo)
import { mkdirSync, readdirSync, statSync } from "node:fs";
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
const FOTOS = process.env.FOTOS; if (FOTOS) mkdirSync(FOTOS, { recursive: true });
let n = 0;
const foto = async (page, nome) => { if (FOTOS) await page.screenshot({ path: join(FOTOS, `${String(++n).padStart(2, "0")}-${nome}.png`) }); };
const cookie = `aos=${process.env.APP_ACCESS_KEY}`;
const real = await (await fetch(`${BASE}/api/musicas`, { headers: { Cookie: cookie } })).json();
const musica = real.musicas.find((m) => m.slug === SLUG);

// a nuvem, dentro do navegador: a lista muda conforme o passeio
let cena = { ...real, pc: { ligado: true }, pedidos: [] }, desfeitas = 0, salvas = 0;
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
await page.setRequestInterception(true);
page.on("request", (r) => {
  const u = new URL(r.url());
  if (u.pathname === "/api/musicas" && r.method() === "GET") return r.respond({ status: 200, contentType: "application/json", body: JSON.stringify(cena) });
  if (u.pathname === "/api/pedidos" && r.method() === "POST") return r.respond({ status: 200, contentType: "application/json", body: '{"ok":true,"id":999100}' });
  if (u.pathname === "/api/marcas" && r.method() === "POST") return r.respond({ status: 200, contentType: "application/json", body: '{"ok":true,"id":0,"frase":5}' });
  if (/^\/api\/marcas\/\d+\/desfazer$/.test(u.pathname)) { desfeitas++; return r.respond({ status: 200, contentType: "application/json", body: '{"ok":true}' }); }
  if (/^\/api\/musicas\/[^/]+\/song$/.test(u.pathname) && r.method() === "PUT") { salvas++; return r.respond({ status: 200, contentType: "application/json", body: '{"ok":true,"pedido":0,"perguntas":2}' }); }
  if (u.pathname === "/api/tocou" || u.pathname === "/api/eventos") return r.respond({ status: 200, contentType: "application/json", body: '{"ok":true}' });
  r.continue();
});
const visivel = (sel) => page.$eval(sel, (e) => !e.closest("[hidden]") && e.getBoundingClientRect().width > 0).catch(() => false);
const texto = (sel) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, " ").trim()).catch(() => "");
// o tour de uma tela nova: aparece sozinho, e ela vai até o fim tocando em "Próximo"
async function tourDaTela(nome, minimo = 2) {
  await page.waitForFunction(() => !document.getElementById("tour")?.hidden, { timeout: 8000 }).catch(() => {});
  const passos = [];
  for (let k = 0; k < 10 && (await visivel("#tour")); k++) {
    passos.push(await texto("#tour-texto"));
    if (k === 0) await foto(page, `tour-${nome}`);
    await page.tap("#tour-proximo"); await wait(400);
  }
  check(passos.length >= minimo && passos.every((t) => t.length > 30), `${nome}: na primeira vez, o tour explica a tela (${passos.length} passos)`);
}

// 1. primeiro acesso: a apresentação do app
await page.goto(BASE, { waitUntil: "networkidle2" });
await tourDaTela("Início", 4);
check((await texto("#pc")).includes("computador do papai"), `o Início diz o papel do computador: "${await texto("#pc")}"`);
// o mapa do app: o "❓" do Início
await page.tap("#inicio [data-ajuda]"); await wait(600);
const mapa = await texto("#folha-mapa");
check((mapa.match(/Quando usar/g) || []).length >= 4 && ["Karaokê", "You & Me", "Gravar e mandar", "Pedir uma música", "Algo errado?"].every((x) => mapa.includes(x)),
  `o "❓" abre o mapa do app: os dois jeitos de cantar, gravar, pedir e o que fazer se algo der errado (${(mapa.match(/Quando usar/g) || []).length} com quando usar)`);
await foto(page, "mapa");
await page.tap("#folha-mapa .fechar"); await wait(400);

// 2. buscar e pedir
await page.tap("#inicio .cabeca .search"); await wait(800);
await tourDaTela("Buscar");
check((await texto("#resultados")).includes("Digita o nome"), "a Buscar vazia explica o que digitar e dá exemplos");
await page.type("#q", "aespa Supernova", { delay: 60 });
await page.waitForFunction(() => document.querySelector("#resultados .big"), { timeout: 20000 }).catch(() => {});
await foto(page, "busca");
check((await texto("#resultados .big")).includes("É essa?"), "a busca mostra \"É essa?\" com a mais provável");
const pedir = await page.$("#resultados [data-pedir]");
if (pedir) {
  await pedir.tap();
  await page.waitForFunction(() => !document.getElementById("toast").hidden, { timeout: 8000 }).catch(() => {});
  const t = await texto("#toast");
  check(t.includes("Pedido feito") && t.includes("Preparando"), `depois de pedir, ela sabe o que vem: "${t}"`);
} else check(true, "(a busca já tinha essa música: sem pedido)");

// 3. Preparando, e depois pronta
cena = { ...cena, pedidos: [{ id: 999100, slug: null, titulo: "Supernova", artista: "aespa", estado: "preparando", etapa: "Separando a voz", progresso: 0.3, tentativas: 0, capa: musica.capa, tipo: null }] };
await page.goto(BASE, { waitUntil: "networkidle2" }); await wait(1500);
check((await texto('[data-pedido="999100"]')).includes("Ficando pronta"), `em Preparando, quanto falta: "${await texto('[data-pedido="999100"]')}"`);
await foto(page, "preparando");
cena = { ...cena, pedidos: [] };

// 4. cantar: o player, com o tour dele
await page.tap(`a.cover[data-slug="${SLUG}"]`);
await page.waitForFunction(() => document.getElementById("titulo")?.textContent, { timeout: 20000 }).catch(() => {});
await wait(1500);
await tourDaTela("Player", 4);
await page.tap("#bigplay"); await wait(2500);
check(!(await page.evaluate(() => document.getElementById("v").paused)), "o play toca");

// 5. Fora do tempo: marcou sem querer, desfaz; marca de novo e acerta a frase
const barra = async () => { if (await page.$eval("#ctrls", (c) => c.classList.contains("hide"))) { await page.tap("#v"); await wait(300); } };
await barra();
await page.tap("#mais"); await wait(600);
check((await texto("#estranho")).includes("Fora do tempo"), "no ⋯ Mais, o botão diz que é sobre o tempo: \"Fora do tempo\"");
await page.tap("#estranho");
await page.waitForSelector("#arrumar", { timeout: 8000 }).catch(() => {});
await foto(page, "fora-do-tempo");
check((await texto("#aviso")).startsWith("Marquei a parte"), "Fora do tempo: o aviso diz o que foi marcado e oferece acertar");
const semQuerer = await page.$$eval("#aviso button", (bs) => bs.findIndex((b) => b.textContent.includes("Foi sem querer")));
if (semQuerer >= 0) { await (await page.$$("#aviso button"))[semQuerer].tap(); await wait(800); }
check(desfeitas === 1 && (await texto("#aviso")).includes("desmarquei"), "\"Foi sem querer\" desfaz a marca");
await barra(); await page.tap("#mais"); await wait(600); await page.tap("#estranho");
await page.waitForSelector("#arrumar", { timeout: 8000 }).catch(() => {});
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#arrumar")]).catch(() => fails.push("sem o Arrumar agora"));
await wait(1500);
check((await texto(".top .brand")) === "Acertar o tempo de uma frase", `a tela tem o nome do que faz: "${await texto(".top .brand")}"`);
await tourDaTela("Acertar o tempo");
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#voltar")]);
check(page.url().includes(`/video?musica=${SLUG}`), "o Voltar volta ao player");
await wait(2000);

// 6. Gravar (na barra) e os ajustes (no Mais)
await barra();
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#gravar")]);
await wait(1500);
await tourDaTela("Gravar");
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#voltar")]);
await wait(2000);
await barra(); await page.tap("#mais"); await wait(500);
await foto(page, "mais");
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#ir-ajustes")]);
await page.waitForFunction(() => window.ajustes?.song, { timeout: 30000 }).catch(() => {});
await wait(1000);
await tourDaTela("Ajustes");
const oque = await texto("#o-que");
check(["toda chega antes ou depois", "Só uma frase", "palavras estão erradas"].every((t) => oque.includes(t)), "Ajustes: \"Algo errado na letra?\" diz onde consertar cada problema");
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#voltar")]);
await wait(2000);

// 7. You & Me (18/11/2026): pelo seletor no alto do player; a tela já vem com a divisão (EU, NÓS e VOCÊ), e ela pode
// trocar os lados (sem pedir o vídeo)
await barra();
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#modo-dueto")]).catch(() => fails.push("sem o You & Me no alto do player"));
await wait(2000);
if (new URL(page.url()).pathname === "/video") {
  // só um You & Me pronto: o seletor abre ele; a tela de dividir fica no ⋯ Mais ("Mudar a divisão")
  check((await texto("#titulo")).includes("You & Me") && (await page.$eval("#modo-dueto", (a) => a.getAttribute("aria-current")).catch(() => "")) === "page",
    `o seletor abriu o You & Me pronto ("${await texto("#titulo")}")`);
  await barra(); await page.tap("#mais"); await wait(600);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#mudar-divisao")]).catch(() => fails.push("sem o Mudar a divisão"));
}
await page.waitForFunction(() => window.dueto?.ls, { timeout: 15000 }).catch(() => {});
await wait(1500);
await tourDaTela("You & Me");
const porc = await texto("#porcentos"), av = await texto("#avatares");
check(/(^|\s)ME \d+%/.test(porc) && /ME & YOU \d+%/.test(porc) && /(^|[^&] )YOU \d+%/.test(porc) && av.includes("ME") && av.includes("YOU"), `You & Me: já vem dividida ("${porc.replace(/\s+/g, " ")}"), com as fotos de ME e YOU`);
const euAntes = await page.$$eval("#lado-voiceparts [data-mover]", (bs) => bs.map((b) => b.dataset.mover).join());
await page.tap("#inverter"); await wait(400);
const voceDepois = await page.$$eval("#lado-you [data-mover]", (bs) => bs.map((b) => b.dataset.mover).join());
check(euAntes === voceDepois && !(await page.$eval("#fazer", (b) => b.disabled)), "You & Me: \"Trocar ME e YOU\" troca os lados, e dá pra pedir o vídeo");
await foto(page, "you-and-me");
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap("#voltar")]);
await wait(1500);
if (new URL(page.url()).search.includes("v=dueto-")) { await page.goto(`${BASE}/video?musica=${SLUG}`, { waitUntil: "domcontentloaded" }); await wait(1500); }

// 9. de volta ao Início
await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap(".ptop .back")]);
await wait(1500);
check(new URL(page.url()).pathname === "/" && !(await visivel("#tour")), "de volta ao Início, sem o tour de novo");
await foto(page, "inicio-de-volta");

await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
