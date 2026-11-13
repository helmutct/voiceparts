// Conferência de que cada tela se explica (12/11/2026), no app no ar, num Chrome sem janela, no celular e no
// computador. As regras valem para todas as telas dela, não só para o player:
// 1. todo botão diz o que faz: ícone sozinho, só os universais (voltar, fechar, tocar, a linha do tempo), com aria-label;
// 2. toda opção (.opt) tem uma linha do que acontece;
// 4. a faixa de estado (o que está sendo feito, e quando fica pronto) existe em toda tela;
// 5. toda tela tem o "❓ Como funciona", e na primeira visita o tour abre sozinho; visto, não volta;
// 6. toda tela tem um caminho para a frente (um link ou botão principal, além do Voltar);
// 7. nenhum nome antigo ou interno no texto que ela vê.
// Nada muda na nuvem: só abre as telas.
// Uso: node check/explica.mjs <url> <slug com membros>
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
const grupo = (await (await fetch(`${BASE}/files/musicas/${SLUG}/song.json`, { headers: { Cookie: `aos=${process.env.APP_ACCESS_KEY}` } })).json()).artist;
const TELAS = [
  ["Início", "/"],
  ["Buscar", "/#buscar"],
  ["Player", `/video?musica=${SLUG}&v=karaoke`],
  ["Conferir", `/conferir?musica=${SLUG}`],
  ["Acertar o tempo", `/ajustar?musica=${SLUG}&frase=3`],
  ["Ajustes", `/ajustes?musica=${SLUG}`],
  ["Ser um membro", `/seja?musica=${SLUG}`],
  ["Adivinha", `/jogo?musica=${SLUG}`],
  ["Grupo", `/grupo?nome=${encodeURIComponent(grupo)}`],
  ["Gravar", `/gravar?musica=${SLUG}`],
];
const PROIBIDOS = /Seja um membro|Tá estranho|Salvar vídeo|Salvar na galeria|Ajustar uma frase|quase pronta|\bfila\b/i;

// roda na página: o que está fora das regras 1, 2, 6 e 7
function medir(PROIBIDOS_SRC) {
  const out = [];
  const visivel = (el) => { if (el.closest("[hidden],[aria-hidden=true]")) return false; const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  // ícones universais, que podem ficar só com o aria-label
  const universal = (el) => el.matches(".back, .fechar, .pp, .bigplay, .seek, #tour-pular, input, textarea, [data-universal]");
  const nome = (el) => (el.innerText || el.value || "").replace(/[\p{Extended_Pictographic}‍️★✕‹›⋯…↩️↺◀▶⏸⏹⏮️]/gu, "").trim();
  for (const el of document.querySelectorAll("button, a[href], [role=button], label.btn")) {
    if (!visivel(el)) continue;
    if (!/\p{L}{2,}/u.test(nome(el)) && !(universal(el) && el.getAttribute("aria-label")))
      out.push(`regra 1, botão sem nome do que faz: "${(el.innerText || el.getAttribute("aria-label") || el.id || el.className).trim().slice(0, 30)}"`);
  }
  for (const el of document.querySelectorAll(".opt")) if (visivel(el) && !el.querySelector("small")) out.push(`regra 2, opção sem a linha do que acontece: "${el.innerText.trim().slice(0, 30)}"`);
  const frente = [...document.querySelectorAll("a[href], button.btn:not(.soft), .opt, .chip[data-busca]")].filter((el) => visivel(el) && !el.matches(".back, #voltar"));
  if (!frente.length) out.push("regra 6, sem caminho para a frente");
  const re = new RegExp(PROIBIDOS_SRC, "i"), t = document.body.innerText.match(re);
  if (t) out.push(`regra 7, nome antigo ou interno no que ela vê: "${t[0]}"`);
  // (no Início, a faixa é a seção "Preparando")
  if (!document.getElementById("faixa-estado") && !document.getElementById("preparando")) out.push("regra 4, sem a faixa de estado");
  return out;
}

for (const [aparelho, tela] of [["celular", { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ["computador", { width: 1366, height: 768 }]]) {
  // (TELAS=Início,Buscar: só essas)
  for (const [nome, caminho] of TELAS.filter(([n]) => !process.env.TELAS || process.env.TELAS.split(",").includes(n))) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport(tela);
    await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
    page.on("pageerror", (e) => fails.push(`${aparelho}, ${nome}: erro na página: ${e.message}`));
    await page.goto(`${BASE}${caminho}`, { waitUntil: "networkidle2", timeout: 60000 }).catch(() => {});
    await wait(2500);
    // 5. o tour da primeira vez e o "❓"
    const tourAbriu = await page.$eval("#tour", (t) => !t.hidden).catch(() => false);
    const temAjuda = await page.$$eval("[data-ajuda]", (bs) => bs.some((b) => b.getBoundingClientRect().width > 0 && !b.closest("[hidden]"))).catch(() => false);
    if (tourAbriu) { await page.click("#tour-pular").catch(() => {}); await wait(300); }
    const problemas = await page.evaluate(medir, PROIBIDOS.source);
    await page.reload({ waitUntil: "networkidle2" }).catch(() => {}); await wait(2500);
    const voltou = await page.$eval("#tour", (t) => !t.hidden).catch(() => false);
    check(tourAbriu && !voltou && temAjuda, `${aparelho}, ${nome}: tour na primeira vez (${tourAbriu}), não volta (${!voltou}), "❓" (${temAjuda})`);
    check(!problemas.length, `${aparelho}, ${nome}: ${problemas.length ? problemas.slice(0, 6).join(" | ") : "cada botão diz o que faz, cada opção explica, tem caminho para a frente"}`);
    await ctx.close();
  }
}
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
