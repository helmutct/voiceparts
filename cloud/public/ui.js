// Peças de tela compartilhadas (12/11/2026): o tour de primeira vez e as folhas de baixo.
// O papai achou os botões "pobres": não dava para entender o que cada um faz. O tour aponta cada botão e diz numa frase
// o que ele faz; não trava a tela (o resto continua tocável) e não volta depois de visto. Sem tooltip de passar o mouse:
// no celular ele não existe.

// `passos()`: [{ alvo: Element, texto }] (os escondidos ficam de fora); `chave`: onde o "visto" fica guardado no
// aparelho; `vezes`: depois de aparecer tantas vezes sem ela terminar (ela foi direto tocar), também conta como visto
export function criarTour({ passos, chave, vezes = 3 }) {
  const el = document.createElement("div");
  el.id = "tour"; el.className = "tour"; el.hidden = true;
  el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Como funciona");
  el.innerHTML = `<div class="tour-balao"><p id="tour-texto" aria-live="polite"></p>
    <div class="tour-acoes"><button type="button" id="tour-pular" class="tour-pular">Pular</button><span id="tour-conta"></span>
    <button type="button" id="tour-proximo" class="btn">Próximo</button></div></div>`;
  document.body.append(el);
  const balao = el.firstElementChild, $ = (id) => el.querySelector(`#${id}`);
  const ler = (k) => { try { return localStorage.getItem(k); } catch { return "visto"; } };
  const gravar = (k, x) => { try { localStorage.setItem(k, x); } catch {} };
  const visivel = (x) => x && !x.closest("[hidden]") && x.getBoundingClientRect().width > 0;
  let lista = [], i = 0, alvo = null;

  function posicionar() {
    if (!alvo) return;
    const r = alvo.getBoundingClientRect(), w = Math.min(360, innerWidth - 32);
    balao.style.width = `${w}px`;
    balao.style.left = `${Math.max(16, Math.min(innerWidth - w - 16, r.left + r.width / 2 - w / 2))}px`;
    // em cima do botão quando ele está na metade de baixo da tela; embaixo, quando está em cima
    if (r.top > innerHeight / 2) { balao.style.top = ""; balao.style.bottom = `${innerHeight - r.top + 14}px`; }
    else { balao.style.bottom = ""; balao.style.top = `${r.bottom + 14}px`; }
  }
  function passo() {
    alvo?.classList.remove("tour-alvo");
    alvo = lista[i].alvo; alvo.classList.add("tour-alvo");
    $("tour-texto").textContent = lista[i].texto;
    $("tour-conta").textContent = `${i + 1} de ${lista.length}`;
    $("tour-proximo").textContent = i === lista.length - 1 ? "Entendi! 👍" : "Próximo";
    posicionar();
  }
  function fechar(visto) {
    el.hidden = true; alvo?.classList.remove("tour-alvo"); alvo = null;
    if (visto) gravar(chave, "visto");
  }
  $("tour-proximo").addEventListener("click", (e) => { e.stopPropagation(); if (++i >= lista.length) fechar(true); else passo(); });
  $("tour-pular").addEventListener("click", (e) => { e.stopPropagation(); fechar(true); });
  addEventListener("resize", posicionar);

  return {
    // `rever`: aberto por ela ("Como funciona"), mesmo já visto
    abrir(rever = false) {
      if (!rever && ler(chave) === "visto") return;
      lista = passos().filter((p) => visivel(p.alvo));
      if (!lista.length) return;
      i = 0; el.hidden = false; passo();
      if (!rever) { const n = (+ler(`${chave}-vezes`) || 0) + 1; gravar(`${chave}-vezes`, String(n)); if (n >= vezes) gravar(chave, "visto"); }
    },
    // ela foi fazer outra coisa (tocar a música): o tour sai da frente, e volta numa próxima vez
    interromper() { if (!el.hidden) fechar(false); },
    posicionar,
  };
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
