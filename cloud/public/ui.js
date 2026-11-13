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
export function criarTour({ passos, chave, vezes = 3, aoTerminar }) {
  const el = balaoDoTour(), balao = el.firstElementChild, $ = (id) => el.querySelector(`#${id}`);
  const ler = (k) => { try { return localStorage.getItem(k); } catch { return "visto"; } };
  const gravar = (k, x) => { try { localStorage.setItem(k, x); } catch {} };
  const visivel = (x) => x && !x.closest("[hidden]") && x.getBoundingClientRect().width > 0;
  let lista = [], i = 0, alvo = null;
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
      alvo.scrollIntoView?.({ block: "center" });
      $("tour-texto").textContent = lista[i].texto;
      $("tour-conta").textContent = `${i + 1} de ${lista.length}`;
      $("tour-proximo").textContent = i === lista.length - 1 ? "Entendi! 👍" : "Próximo";
      setTimeout(() => eu.posicionar(), 250); eu.posicionar();
    },
    proximo() { if (++i >= lista.length) eu.fechar(true); else eu.passo(); },
    fechar(visto) {
      el.hidden = true; alvo?.classList.remove("tour-alvo"); alvo = null; if (ativo === eu) ativo = null;
      if (visto) { gravar(chave, "visto"); aoTerminar?.(); }
    },
    // `rever`: aberto por ela ("❓ Como funciona"), mesmo já visto
    abrir(rever = false) {
      if (!rever && ler(chave) === "visto") return;
      lista = passos().filter((p) => visivel(p.alvo));
      if (!lista.length) return;
      ativo?.fechar(false); ativo = eu;
      i = 0; el.hidden = false; eu.passo();
      if (!rever) { const n = (+ler(`${chave}-vezes`) || 0) + 1; gravar(`${chave}-vezes`, String(n)); if (n >= vezes) gravar(chave, "visto"); }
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
  try { return !!(await (await fetch("/api/musicas", { cache: "no-store" })).json()).pc?.ligado; } catch { return true; }
}
export const quando = (ligado, minutos) => (ligado ? (minutos ? `em uns ${minutos} minutos` : "em instantes ✨") : "quando o computador ligar 💻");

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
export function ajudaDaTela({ chave, passos, onde, aoTerminar, abrirAgora = true }) {
  const tour = criarTour({ passos, chave, aoTerminar });
  const b = Object.assign(document.createElement("button"), { type: "button", className: "ajuda-tela", textContent: "❓" });
  b.dataset.ajuda = ""; b.dataset.universal = ""; b.setAttribute("aria-label", "Como funciona esta tela"); b.title = "Como funciona esta tela";
  b.addEventListener("click", (e) => { e.stopPropagation(); tour.abrir(true); });
  (onde || document.querySelector(".top"))?.append(b);
  if (abrirAgora) setTimeout(() => tour.abrir(), 600);
  return tour;
}

// o que cada pedido está fazendo, numa frase dela (o mesmo texto no Início, na faixa e no player)
export const OFF = "Fica pronta quando o computador ligar 💻";
export const NAO_DA = {
  sem_oficial: ["Essa ainda não tem versão oficial 😢", "Eu só uso a música oficial, a que saiu no álbum, pra letra ficar certinha. Quando ela sair, é só pedir de novo!"],
  sem_letra: ["Não achei a letra dessa 😢", "Ninguém publicou a letra com o tempo de cada frase ainda. Dá pra colar a letra, ou tentar outra versão da música."],
  japones: ["Ainda não sei cantar em japonês 😢", "Essa versão é cantada em japonês. Tenta procurar a versão em coreano!"],
  letra_errada: ["A letra que achei não bate com a música 😢", "A única letra que achei é de outra versão. Dá pra colar a letra certa, ou tentar outra versão."],
  defeito: ["Essa está difícil 😢 — já avisei o papai", "Deu um problema do meu lado. O papai vai olhar."],
  outro: ["Essa ainda não deu certo 😢", "Dá pra procurar outra versão da música."],
};
// 2.6: o tempo que falta, pela fração da etapa e pelo total medido de cada tipo (09/11/2026, neste PC): música nova ~18 min,
// refazer uma já baixada ~10, ser um membro ~7
const total = (p) => (String(p.tipo || "").startsWith("seja:") ? 7 : ["ajuste", "refazer"].includes(p.tipo) ? 10 : 18);
const falta = (p) => `Ficando pronta… ~${Math.max(1, Math.round(total(p) * (1 - (p.progresso || 0))))} min`;
export const ABERTOS = ["esperando", "preparando", "tentar depois"];
export function linhaDoPedido(p, ligado) {
  if (p.estado === "não dá") return (NAO_DA[p.codigo] || NAO_DA.outro)[0];
  if (p.estado === "erro") return NAO_DA.defeito[0];
  if (!ligado) return OFF;
  if (["ajuste", "refazer"].includes(p.tipo)) return "Seu ajuste: fica pronto em instantes ✨";
  if (p.estado === "esperando" && !p.tentativas) return "Já vai começar ✨";
  return falta(p);
}
// o nome do que está sendo feito: a música, ou "⭐ Hanni em Cookie"
export function nomeDoPedido(p) {
  const m = String(p.tipo || "").startsWith("seja:") ? p.tipo.slice(5).replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : null;
  return m ? `⭐ ${m} em ${p.titulo}` : p.titulo;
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
    const abertos = d.pedidos.filter((p) => ABERTOS.includes(p.estado));
    if (abertos.length) {
      const p = abertos[0], mais = abertos.length > 1 ? ` (e mais ${abertos.length - 1})` : "";
      el.textContent = `⏳ ${nomeDoPedido(p)}: ${linhaDoPedido(p, d.pc.ligado)}${mais}`;
    }
    el.hidden = !abertos.length;
    // o que estava sendo feito e terminou
    if (antes) for (const p of antes) if (!abertos.some((x) => x.id === p.id)) {
      const agora = d.pedidos.find((x) => x.id === p.id);
      if (agora && ["não dá", "erro"].includes(agora.estado)) avisar(`${nomeDoPedido(p)}: ${linhaDoPedido(agora, d.pc.ligado)}`, { ms: 9000, acoes: [{ texto: "Ver o que fazer", href: "/", principal: true }] });
      else {
        const slug = p.slug || d.musicas.find((m) => m.titulo === p.titulo && m.artista === p.artista)?.slug;
        const seja = String(p.tipo || "").startsWith("seja:") ? `&v=seja-${encodeURIComponent(p.tipo.slice(5))}` : "";
        avisar(`✨ ${nomeDoPedido(p)} ficou pronta!`, { ms: 9000, acoes: slug ? [{ texto: "Cantar agora", href: `/video?musica=${encodeURIComponent(slug)}${seja}`, principal: true }] : [] });
      }
    }
    antes = abertos;
  }
  olhar(); setInterval(olhar, 20000); document.addEventListener("visibilitychange", olhar);
  return el;
}
