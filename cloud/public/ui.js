// Peças de tela compartilhadas (12/11/2026): o tour de primeira vez e as folhas de baixo.
// O papai achou os botões "pobres": não dava para entender o que cada um faz. O tour aponta cada botão e diz numa frase
// o que ele faz; não trava a tela (o resto continua tocável) e não volta depois de visto. Sem tooltip de passar o mouse:
// no celular ele não existe.

// `passos()`: [{ alvo: Element, texto }] (os escondidos ficam de fora); `chave`: onde o "visto" fica guardado no
// aparelho; `vezes`: depois de aparecer tantas vezes sem ela terminar (ela foi direto tocar), também conta como visto
// um balão só na página, dividido pelos tours dela (o Início e a Buscar ficam na mesma página): o tour aberto é o `ativo`
let balaoTour = null, ativo = null;
function balaoDoTour() {
  if (balaoTour) return balaoTour;
  const el = document.createElement("div");
  el.id = "tour"; el.className = "tour"; el.hidden = true;
  el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Como funciona");
  el.innerHTML = `<div class="tour-balao"><p id="tour-texto" aria-live="polite"></p>
    <div class="tour-acoes"><button type="button" id="tour-pular" class="tour-pular">Pular</button><span id="tour-conta"></span>
    <button type="button" id="tour-proximo" class="btn">Próximo</button></div></div>`;
  document.body.append(el);
  el.querySelector("#tour-proximo").addEventListener("click", (e) => { e.stopPropagation(); ativo?.proximo(); });
  el.querySelector("#tour-pular").addEventListener("click", (e) => { e.stopPropagation(); ativo?.fechar(true); });
  addEventListener("resize", () => ativo?.posicionar());
  return (balaoTour = el);
}

// `passos()`: [{ alvo: Element, texto }] (os escondidos ficam de fora); `chave`: onde o "visto" fica guardado no
// aparelho; `vezes`: depois de aparecer tantas vezes sem ela terminar (ela foi direto tocar), também conta como visto;
// `aoTerminar`: depois de visto inteiro ou pulado
// 18/11/2026: o último toque na tela. O tour que abre sozinho não abre se ela tocou há pouco (está no meio de alguma
// coisa): o balão aparecia por cima do botão que ela ia tocar ("⏹ Parar" no Gravar, "Fazer o vídeo" no You & Me)
let ultimoToque = 0;
addEventListener("pointerdown", () => { ultimoToque = Date.now(); }, { capture: true, passive: true });
const TOCOU_HA_POUCO_MS = 2500;
// uma tela nova na mesma página (a Buscar, no Início): o toque que a abriu não conta
export const esquecerToque = () => { ultimoToque = 0; };
export function criarTour({ passos, chave, vezes = 3, aoTerminar }) {
  const el = balaoDoTour(), balao = el.firstElementChild, $ = (id) => el.querySelector(`#${id}`);
  const ler = (k) => { try { return localStorage.getItem(k); } catch { return "visto"; } };
  const gravar = (k, x) => { try { localStorage.setItem(k, x); } catch {} };
  const visivel = (x) => x && !x.closest("[hidden]") && x.getBoundingClientRect().width > 0;
  let lista = [], i = 0, alvo = null;
  // os passos já vistos, por id (ou pelo começo do texto), guardados no aparelho
  const idDe = (p) => p.id || p.texto.slice(0, 40);
  const vistos = () => { try { return new Set(JSON.parse(ler(`${chave}-passos`) || "[]")); } catch { return new Set(); } };
  const marcarVisto = (p) => { const v = vistos(); v.add(idDe(p)); gravar(`${chave}-passos`, JSON.stringify([...v])); if (passos().every((x) => v.has(idDe(x)))) gravar(chave, "visto"); };
  // (o "visto" antigo, de antes dos passos por id, ainda vale)
  if (ler(chave) === "visto" && !ler(`${chave}-passos`)) gravar(`${chave}-passos`, JSON.stringify(passos().map(idDe)));
  const eu = {
    posicionar() {
      if (!alvo) return;
      const r = alvo.getBoundingClientRect(), w = Math.min(360, innerWidth - 32);
      balao.style.width = `${w}px`;
      balao.style.left = `${Math.max(16, Math.min(innerWidth - w - 16, r.left + r.width / 2 - w / 2))}px`;
      // em cima do alvo quando ele está na metade de baixo da tela; embaixo, quando está em cima; sempre inteiro dentro
      // da tela (12/11/2026: com o alvo no fim da página, o balão ia parar abaixo da tela)
      const h = balao.offsetHeight || 200;
      const topo = r.top > innerHeight / 2 ? r.top - 14 - h : r.bottom + 14;
      balao.style.bottom = ""; balao.style.top = `${Math.max(16, Math.min(innerHeight - h - 16, topo))}px`;
    },
    passo() {
      alvo?.classList.remove("tour-alvo");
      alvo = lista[i].alvo; alvo.classList.add("tour-alvo");
      marcarVisto(lista[i]);
      alvo.scrollIntoView?.({ block: "center" });
      $("tour-texto").textContent = lista[i].texto;
      $("tour-conta").textContent = `${i + 1} de ${lista.length}`;
      $("tour-proximo").textContent = i === lista.length - 1 ? "Entendi! 👍" : "Próximo";
      setTimeout(() => eu.posicionar(), 250); eu.posicionar();
    },
    proximo() { if (++i >= lista.length) eu.fechar(true); else eu.passo(); },
    fechar(visto) {
      el.hidden = true; alvo?.classList.remove("tour-alvo"); alvo = null; if (ativo === eu) ativo = null;
      // "Pular" e "Entendi!": o que estava na tela conta como visto (o que ainda não apareceu fica para depois)
      if (visto) { lista.forEach(marcarVisto); aoTerminar?.(); }
    },
    // `rever`: aberto por ela ("❓"), mesmo já visto: todos os passos. Sozinho, só os que ela ainda não viu e que já
    // estão na tela (13/11/2026: com a biblioteca vazia, o tour pulava os passos das capas e ficava "visto" para
    // sempre; agora eles aparecem na primeira vez em que houver capa)
    abrir(rever = false) {
      if (ativo === eu && !el.hidden) return;   // já aberto (13/11/2026: aberto duas vezes, pulava o primeiro passo)
      const todos = passos();
      if (!rever && todos.every((p) => vistos().has(idDe(p)))) return;
      if (!rever && Date.now() - ultimoToque < TOCOU_HA_POUCO_MS) return;   // (volta numa próxima vez)
      lista = todos.filter((p) => visivel(p.alvo) && (rever || !vistos().has(idDe(p))));
      if (!lista.length) return;
      ativo?.fechar(false); ativo = eu;
      i = 0; el.hidden = false; eu.passo();
    },
    // ela foi fazer outra coisa (tocar a música): o tour sai da frente, e volta numa próxima vez
    interromper() { if (ativo === eu && !el.hidden) eu.fechar(false); },
  };
  return eu;
}

// folhas de baixo já escritas na página (`.scrim` com um `.sheet` dentro): abre, fecha no ✕, num toque fora e no Esc
export function ligarFolha(scrim, { aoFechar } = {}) {
  const fechar = () => { if (scrim.hidden) return; scrim.hidden = true; aoFechar?.(); };
  scrim.addEventListener("click", (e) => { if (e.target === scrim || e.target.closest(".fechar")) fechar(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") fechar(); });
  return { abrir: () => { scrim.hidden = false; }, fechar };
}

// "fica pronto quando?": o computador ligado faz em instantes (ou em uns N minutos); desligado, quando ele ligar. Antes
// as telas diziam sempre "em instantes", mesmo com o computador desligado
export async function pcLigado() {
  try { const d = await (await fetch("/api/musicas", { cache: "no-store" })).json(); lembrarPreparo(d.preparo); return !!d.pc?.ligado; } catch { return true; }
}
// 20/11/2026: onde as músicas são preparadas ("pc" ou "nuvem"), que muda o tempo de cada uma (o /api/musicas diz)
let PREPARO = null;
export const lembrarPreparo = (p) => { if (p) PREPARO = p; };
// o tempo de ponta a ponta, medido (`tipo`: "musica", "refazer" (ou "ajuste") e "dueto"). No PC (09/11 e 17/11/2026):
// música nova ~18 min, refazer ~10, You & Me ~5. Na nuvem (19 e 20/11/2026, os pedidos 94 a 99): música nova ~4 min
// (3,8 min a EVAN "Ride or Die", do pedido ao pronto), ajuste ~3, You & Me ~1 (arredondado para 2)
export function minutosDe(tipo) {
  const t = tipo === "ajuste" ? "refazer" : String(tipo || "").startsWith("dueto") ? "dueto" : tipo === "refazer" ? "refazer" : "musica";
  return (PREPARO === "nuvem" ? { musica: 4, refazer: 3, dueto: 2 } : { musica: 18, refazer: 10, dueto: 5 })[t];
}
export async function tempoDe(tipo) {
  if (!PREPARO) await pcLigado();
  return minutosDe(tipo);
}
// (13/11/2026: sem número, vale o tempo medido de um ajuste refeito, ~10 min; antes dizia "em instantes", que não é verdade)
export const quando = (ligado, minutos = 10) => (ligado ? `em uns ${minutos} minutos` : "quando o computador ligar 💻");

// o aviso no celular está ligado? (permissão dada e inscrição feita). "Eu te aviso" só é verdade com ele ligado
export async function avisoLigado() {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return false;
    return !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription());
  } catch { return false; }
}
// a frase do aviso: a promessa quando ele está ligado; senão, como ligar (no iPhone, primeiro pôr o app na tela de início)
export async function fraseDoAviso() {
  if (await avisoLigado()) return "Quando ficar pronto, aparece um aviso no celular 🔔";
  const iphone = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone && !matchMedia("(display-mode: standalone)").matches;
  return iphone ? "Pra receber aviso quando ficar pronto, põe o app na tela de início (Compartilhar → Adicionar à Tela de Início) e liga o 🔔 no Início"
    : "Pra receber aviso quando ficar pronto, liga o 🔔 lá no Início";
}

// o Voltar volta para onde ela estava (o Início, os Ajustes, o player…), e não sempre para o mesmo lugar. Vindo de fora do
// app (um aviso, o ícone), vale o destino escrito na página
const voltar = document.getElementById("voltar");
if (voltar) voltar.addEventListener("click", (e) => {
  let doApp = false;
  try { doApp = !!document.referrer && new URL(document.referrer).origin === location.origin && new URL(document.referrer).href !== location.href; } catch {}
  if (doApp && history.length > 1) { e.preventDefault(); history.back(); }
});

// ---------- 12/11/2026: as peças que toda tela usa (o app inteiro se explica, não só o player) ----------

// o aviso do que mudou: um de cada vez, no alto, com o que dá para fazer agora. `acoes`: [{ texto, href } ou
// { texto, fn, id, principal }]. Usa o #aviso (ou o #toast) da página, ou cria um
let avisoAte = 0;
export function avisar(texto, { acoes = [], ms = 3200 } = {}) {
  let el = document.getElementById("aviso") || document.getElementById("toast");
  if (!el) { el = Object.assign(document.createElement("div"), { id: "aviso", className: "toast" }); el.setAttribute("role", "status"); document.body.append(el); }
  el.replaceChildren(Object.assign(document.createElement("span"), { textContent: texto }));
  if (acoes.length) {
    const fila = Object.assign(document.createElement("div"), { className: "aviso-acoes" });
    for (const a of acoes) {
      const b = document.createElement(a.href ? "a" : "button");
      b.className = a.principal ? "btn" : "btn soft"; b.textContent = a.texto;
      if (a.id) b.id = a.id;
      if (a.href) b.href = a.href; else b.addEventListener("click", (e) => { e.stopPropagation(); el.hidden = true; a.fn?.(); });
      fila.append(b);
    }
    el.append(fila);
  }
  el.hidden = false; clearTimeout(avisoAte); avisoAte = setTimeout(() => (el.hidden = true), ms);
}

// o "❓ Como funciona" de cada tela: o botão no topo (em `onde`) e o tour daquela tela, que abre sozinho na primeira visita
// (sem travar nada) e sempre que ela tocar no "❓". `quando()`: se a tela está pronta para o tour (ex.: a música carregou)
// `aoAjuda`: o que o "❓" abre, se não for o tour (no Início, o mapa do app)
export function ajudaDaTela({ chave, passos, onde, aoTerminar, abrirAgora = true, aoAjuda }) {
  const tour = criarTour({ passos, chave, aoTerminar });
  const b = Object.assign(document.createElement("button"), { type: "button", className: "ajuda-tela", textContent: "❓" });
  b.dataset.ajuda = ""; b.dataset.universal = ""; b.setAttribute("aria-label", "Como funciona esta tela"); b.title = "Como funciona esta tela";
  b.addEventListener("click", (e) => { e.stopPropagation(); if (aoAjuda) aoAjuda(); else tour.abrir(true); });
  (onde || document.querySelector(".top"))?.append(b);
  if (abrirAgora) setTimeout(() => tour.abrir(), 600);
  return tour;
}

// o que cada pedido está fazendo, numa frase dela (o mesmo texto no Início, na faixa e no player)
export const OFF = "Fica pronta quando o computador ligar 💻";
// (13/11/2026: os motivos conferidos com o que o computador faz de verdade, app/pipeline.py e app/motivo.py)
export const NAO_DA = {
  sem_oficial: ["Não achei a gravação oficial dessa 😢", "Eu só uso a gravação oficial do álbum, pra letra ficar certinha, e não achei ela na internet. Dá pra procurar outra versão, ou pedir de novo outro dia."],
  sem_letra: ["Não achei a letra dessa 😢", "Ninguém publicou a letra dessa música ainda. Dá pra colar a letra de outro lugar, ou tentar outra versão."],
  japones: ["Ainda não sei cantar em japonês 😢", "Essa versão é cantada em japonês. Tenta procurar a versão em coreano!"],
  letra_errada: ["A letra que achei não bate com a música 😢", "A única letra que achei é de outra versão. Dá pra colar a letra certa, ou tentar outra versão."],
  defeito: ["Essa está difícil 😢 — já avisei o papai", "Deu um problema do meu lado. Ela aparece na lista do papai, e ele vai olhar."],
  outro: ["Essa ainda não deu certo 😢", "Dá pra procurar outra versão da música."],
};
// 2.6: o tempo que falta, pela fração da etapa e pelo total medido de cada tipo (09/11/2026, neste PC): música nova ~18 min,
// refazer uma já baixada ~10; You & Me ~5 (4,5 min de ponta a ponta, 17/11/2026)
const ehDueto = (p) => String(p.tipo || "").startsWith("dueto:");
const total = (p) => minutosDe(ehDueto(p) ? "dueto" : ["ajuste", "refazer"].includes(p.tipo) ? "refazer" : "musica");
const falta = (p) => `${ehDueto(p) ? "Ficando pronto" : "Ficando pronta"}… ~${Math.max(1, Math.round(total(p) * (1 - (p.progresso || 0))))} min`;
// 18/11/2026: um You & Me que não deu certo não é uma música que não deu: não tem "outra versão" nem letra para colar
export const NAO_DEU_DUETO = ["O vídeo do You & Me não saiu 😢", "Deu um problema no computador do papai; ele vai ver. Dá pra tentar de novo."];
export const ABERTOS = ["esperando", "preparando", "tentar depois", "baixar no pc", "escolher"];
// 20/11/2026: uma música nova cujo vídeo ela ainda não mandou fazer ("🎬 Fazer o vídeo", na tela Montar o vídeo)
export const semAprovar = (p) => ["musica", "colar", undefined, null].includes(p.tipo) && (() => { try { return !JSON.parse(p.fotos || "null")?.confirmado; } catch { return true; } })();
// `antes`: quantos pedidos dela estão na frente deste (o computador faz um de cada vez, do mais antigo)
// `computador` (20/11/2026, preparo na nuvem): se o computador do papai, que só baixa o áudio das novas, está ligado
export function linhaDoPedido(p, ligado, antes = 0, computador = ligado) {
  if (p.estado === "não dá") return (NAO_DA[p.codigo] || NAO_DA.outro)[0];
  if (p.estado === "erro") return NAO_DA.defeito[0];
  if (p.estado === "escolher") return "Falta você escolher como vai ser o vídeo ✨";
  if (semAprovar(p) && p.estado !== "baixar no pc") return "Preparando a música enquanto você escolhe ✨";
  if (p.estado === "baixar no pc") return p.etapa ? "Baixando a música… ⏳" : computador ? "Já vai começar ✨" : "Começa quando o computador do papai ligar 💻";
  if (p.estado === "esperando" && /^A nuvem não respondeu/.test(p.motivo || "")) return "A nuvem está demorando a responder: tento de novo sozinho ⏳";
  if (!ligado) return OFF;
  if (p.estado === "esperando" && !p.tentativas && antes) return `Esperando a vez: ${antes === 1 ? "tem 1 antes" : `tem ${antes} antes`} ✨`;
  if (p.estado === "esperando" && !p.tentativas) return p.tipo === "ajuste" ? "Seu ajuste: já vai começar ✨" : "Já vai começar ✨";
  const resto = Math.max(1, Math.round(total(p) * (1 - (p.progresso || 0))));
  if (p.tipo === "ajuste") return `Seu ajuste: fica pronto em ~${resto} min`;
  if (p.tipo === "refazer") return `Trazendo de volta: fica pronta em ~${resto} min`;
  return falta(p);
}
// quantos pedidos abertos estão antes deste
export const antesDe = (p, abertos) => abertos.filter((x) => x.id < p.id).length;
// o nome do que está sendo feito: a música, ou "💞 You & Me de Kitsch"
export function nomeDoPedido(p) {
  return ehDueto(p) ? `💞 You & Me de ${p.titulo}` : p.titulo;
}

// a faixa de estado: em qualquer tela, o que é dela e está sendo preparado (e quando fica pronto); quando algo fica
// pronto, um aviso com o que fazer. Toque na faixa leva ao Início, onde está tudo. `depois`: onde ela fica na tela
export function faixaDeEstado({ depois } = {}) {
  const el = Object.assign(document.createElement("a"), { id: "faixa-estado", className: "faixa-estado", href: "/" });
  el.hidden = true; el.setAttribute("role", "status");
  const lugar = depois || document.querySelector(".top");
  if (lugar) lugar.after(el); else document.body.prepend(el);
  let antes = null;
  async function olhar() {
    if (document.hidden) return;
    let d; try { d = await (await fetch("/api/musicas", { cache: "no-store" })).json(); } catch { return; }
    lembrarPreparo(d.preparo);
    const abertos = d.pedidos.filter((p) => ABERTOS.includes(p.estado));
    if (abertos.length) {
      const p = abertos[0], mais = abertos.length > 1 ? ` (e mais ${abertos.length - 1})` : "";
      el.textContent = `⏳ ${nomeDoPedido(p)}: ${linhaDoPedido(p, d.pc.ligado, antesDe(p, abertos), d.pc.computador)}${mais}`;
    }
    el.hidden = !abertos.length;
    // o que estava sendo feito e terminou
    if (antes) for (const p of antes) if (!abertos.some((x) => x.id === p.id)) {
      const agora = d.pedidos.find((x) => x.id === p.id);
      if (agora && ["não dá", "erro"].includes(agora.estado)) avisar(`${nomeDoPedido(p)}: ${ehDueto(p) ? NAO_DEU_DUETO[0] : linhaDoPedido(agora, d.pc.ligado)}`, { ms: 9000, acoes: [{ texto: "Ver o que fazer", href: "/", principal: true }] });
      else {
        const slug = p.slug || d.musicas.find((m) => m.titulo === p.titulo && m.artista === p.artista)?.slug;
        const v = ehDueto(p) ? `&v=dueto-${encodeURIComponent(p.tipo.split(":").slice(1, 3).join("_"))}` : "";
        avisar(ehDueto(p) ? `${nomeDoPedido(p)} ficou pronto!` : `✨ ${nomeDoPedido(p)} ficou pronta!`, { ms: 9000, acoes: slug ? [{ texto: "Cantar agora", href: `/video?musica=${encodeURIComponent(slug)}${v}`, principal: true }] : [] });
      }
    }
    antes = abertos;
  }
  olhar(); setInterval(olhar, 20000); document.addEventListener("visibilitychange", olhar);
  return el;
}
