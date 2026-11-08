// Conferência dos "não dá" e dos botões (2.23): no Chrome sem janela, em tamanho de iPhone, no app no ar.
// 1. cada motivo de "não dá" mostra a frase dela; tocando, a folha com o porquê e as saídas: "Procurar outra" abre a
//    busca já preenchida, e "Tirar da lista" pede à nuvem para tirar (a resposta da biblioteca e o tirar são simulados);
// 2. nenhum botão leva a nada: em cada tela, todo botão e link visível tem um destino de verdade, ou alguém escutando
//    o toque nele ou num elemento acima (a página delega os toques).
// Uso: node check/botoes.mjs <url> <slug de uma música da biblioteca>
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// quem escuta toques: registrado antes de a página carregar (addEventListener e onclick)
const ESCUTA = () => {
  const ouve = new WeakSet(); window.__ouve = ouve;
  const orig = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (tipo, ...resto) {
    if (["click", "pointerdown", "touchstart"].includes(tipo)) ouve.add(this);
    return orig.call(this, tipo, ...resto);
  };
};
const nova = async () => {
  const page = await browser.newPage();
  await page.setViewport((process.env.CELULAR === "android" ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }));
  await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
  page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
  await page.evaluateOnNewDocument(ESCUTA);
  return page;
};

// 1. os "não dá"
const FRASES = { sem_oficial: "Essa ainda não tem versão oficial 😢", sem_letra: "Não achei a letra dessa 😢", japones: "Ainda não sei cantar em japonês 😢",
  letra_errada: "A letra que achei não bate com a música 😢", defeito: "Essa está difícil 😢 — já avisei o papai" };
{
  const page = await nova();
  const tirados = [];
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    if (r.url().endsWith("/api/musicas")) return r.respond({ contentType: "application/json", body: JSON.stringify({ musicas: [], pc: { ligado: true },
      pedidos: Object.keys(FRASES).map((c, k) => ({ id: 100 + k, titulo: `Teste ${c}`, artista: "Grupo", estado: "não dá", codigo: c, etapa: null, progresso: null, tentativas: 0, capa: null }))
        .concat([{ id: 200, titulo: "Teste erro", artista: "Grupo", estado: "erro", codigo: null }]) }) });
    if (r.url().includes("/tirar")) { tirados.push(r.url().match(/pedidos\/(\d+)/)[1]); return r.respond({ contentType: "application/json", body: '{"ok":true}' }); }
    r.continue();
  });
  await page.goto(BASE, { waitUntil: "networkidle2" });
  for (const [c, frase] of Object.entries(FRASES)) {
    const k = Object.keys(FRASES).indexOf(c);
    const linha = await page.$eval(`[data-pedido="${100 + k}"] span:not(.art)`, (e) => e.innerText);
    check(linha === frase, `${c}: "${linha}"`);
  }
  check((await page.$eval('[data-pedido="200"] span:not(.art)', (e) => e.innerText)) === FRASES.defeito, "erro do programa: a frase do defeito");
  await page.$eval('[data-pedido="102"]', (e) => e.scrollIntoView({ inline: "center" }));
  await page.tap('[data-pedido="102"]');
  await page.waitForFunction(() => !document.getElementById("folha").hidden, { timeout: 5000 }).catch(() => {});
  const folha = await page.$eval("#folha-conteudo", (f) => f.innerText.replace(/\s+/g, " "));
  check(folha.includes("japonês") && folha.includes("Procurar outra") && folha.includes("Tirar da lista"), `a folha: ${folha.slice(0, 110)}…`);
  await page.tap('[data-acao="procurar"]');
  await page.waitForFunction(() => location.hash === "#buscar" && document.getElementById("q").value, { timeout: 5000 }).catch(() => {});
  check((await page.$eval("#q", (q) => q.value)) === "Grupo Teste japones", `"Procurar outra" abre a busca preenchida ("${await page.$eval("#q", (q) => q.value)}")`);
  await page.goto(BASE, { waitUntil: "networkidle2" });
  await page.$eval('[data-pedido="100"]', (e) => e.scrollIntoView({ inline: "center" }));
  await page.tap('[data-pedido="100"]'); await wait(300);
  await page.tap('[data-acao="tirar"]'); await wait(800);
  check(tirados.includes("100"), "\"Tirar da lista\" pede à nuvem para tirar");
  await page.close();
}

// 2. nenhum botão sem função, em cada tela
async function botoesSemFuncao(page) {
  return page.evaluate(() => {
    const sem = [];
    for (const x of document.querySelectorAll("button, a, [role=button]")) {
      const r = x.getBoundingClientRect(), st = getComputedStyle(x);
      if (!(r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none" && !x.closest("[hidden]"))) continue;
      const href = x.tagName === "A" ? x.getAttribute("href") : null;
      if (href && href !== "#" && !href.startsWith("javascript")) continue;
      let ouvido = window.__ouve.has(window) || window.__ouve.has(document);
      for (let e = x; e && !ouvido; e = e.parentElement) ouvido = window.__ouve.has(e) || typeof e.onclick === "function";
      if (!ouvido) sem.push((x.textContent || x.getAttribute("aria-label") || "(sem nome)").trim().slice(0, 30));
    }
    return sem;
  });
}
const telas = [["início", "/"], ["buscar", "/#buscar"], ["player", `/video?musica=${SLUG}`], ["ajustes", `/ajustes?musica=${SLUG}`],
  ["ajustar uma frase", `/ajustar?musica=${SLUG}&frase=2`], ["me ajuda a conferir", `/conferir?musica=${SLUG}`]];
for (const [nome, url] of telas) {
  const page = await nova();
  await page.goto(BASE + url, { waitUntil: "networkidle2" }); await wait(1500);
  const sem = await botoesSemFuncao(page);
  check(sem.length === 0, `${nome}: nenhum botão sem função${sem.length ? ` (sem função: ${sem.join(", ")})` : ""}`);
  await page.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
