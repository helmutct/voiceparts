// Montar o vídeo (20/11/2026): o script da tela pedir.html. Três jeitos de abrir:
//  - "novo": uma música nova (?novo=1&itunes=&titulo=&artista=&capa=, que faz o pedido na hora, ou ?pedido=). A música é
//    preparada enquanto ela escolhe (o tipo, quem é quem no You & Me, as fotos); o vídeo só sai com "🎬 Fazer o vídeo".
//    Saindo sem ele: guardar para depois (a música espera em Preparando) ou descartar (os dados são apagados);
//  - "dueto": o You & Me de uma música pronta (?musica=&modo=dueto): a divisão e as fotos do ME e do YOU;
//  - "refazer": o "Refazer o vídeo" dos Ajustes (?musica=&depois=refazer): as fotos.
// O You & Me é de qualquer música: numa sem os membros (solo, banda), as partes da letra se alternam (divisao.js vozes).
import { capaGrande, demo, silencio, trecho } from "/fotos-demo.js";
import { NAO_DA, ajudaDaTela, avisar, fraseDoAviso, ligarFolha, pcLigado, quando, tempoDe } from "/ui.js";

// ---------- o estado ----------
const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const MODO = q.get("modo") === "dueto" ? "dueto" : q.get("musica") ? "refazer" : "novo";
const VOZES = ["parte-a", "parte-b"];
const NOMES = { me: "ME · Minji", you: "YOU · Y/N" };   // (os nomes do vídeo do You & Me são fixos)
const F = (window.pedir = {
  modo: null, slug: q.get("musica"), pedido: q.get("pedido"), grupo: null, song: null, perfil: null, dueto: null, capa: null,
  escolhida: {}, previa: null, titulo: "", artista: "", capaPedido: null,
  querDueto: false, par: null, ls: null, D: null, bias: null, prontos: [], fazendo: [], doVideo: {}, feito: false,
});

// ---------- utilidades ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const grupoSlug = (n) => n.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "grupo";
const json = (u, o) => fetch(u, { cache: "no-store", ...o }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const post = (u, b) => fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b ?? {}) });
const bg = (u) => (u ? `background-image:url('${esc(u)}')` : "");
const base = () => `/files/musicas/${encodeURIComponent(F.slug)}`;
const semRede = () => (navigator.onLine ? "Não consegui agora 😢 — tenta de novo" : "Sem internet 📶");

// ---------- os membros, as fotos e a prévia ----------
const membros = () => (F.song?.members?.length ? F.song.members : F.perfil?.members ?? []).map((m) => F.perfil?.members.find((x) => x.id === m.id) ?? m);
const fotoDoPerfil = (m) => m?.foto_nova ? `/files/${m.foto_nova}` : m?.photo ? `/files/grupos/${m.photo}?v=${encodeURIComponent(F.perfil?.editado ?? "")}` : "";
const fotoDaMusica = (m) => (m?.photo ? `${base()}/${m.photo}` : "");
const trocada = (m) => !!m.foto_nova || m.photo_padrao !== undefined;
const ehVoz = (id) => VOZES.includes(id);
// o par do You & Me: numa música pronta, pela divisão (divisao.js); numa nova, o que ela escolheu
function lados() {
  if (MODO === "dueto" && F.D && F.ls) { const f = F.D.fotosDe(F.song, F.ls, F.bias); return { voiceparts: f.voiceparts, you: f.you, lados: F.ls }; }
  return { voiceparts: F.par?.voiceparts, you: F.par?.you, lados: {} };
}
// a foto padrão de cada lado: a do membro; nas partes da letra (sem membros), o YOU é a capa e o ME, o selo
function padraoDoLado(lado) {
  const id = lados()[lado === "me" ? "voiceparts" : "you"];
  if (ehVoz(id)) return lado === "you" ? (F.slug ? `${base()}/capa.jpg` : F.capaPedido || "") : "";
  const m = membros().find((x) => x.id === id);
  return MODO === "dueto" ? fotoDaMusica(F.song?.members?.find((x) => x.id === id)) : fotoDoPerfil(m);
}
const fotoDoLado = (lado) => F.escolhida[lado] || F.dueto?.[lado]?.url || padraoDoLado(lado);
const capaAgora = () => F.escolhida.capa || F.capa?.nova?.url || F.capa?.padrao || F.capaPedido || undefined;
function duetoDaPrevia() {
  const d = lados(), fotos = {};
  if (F.escolhida.me || F.dueto?.me) fotos.voiceparts = F.escolhida.me || F.dueto.me.url;
  if (F.escolhida.you || F.dueto?.you) fotos.you = F.escolhida.you || F.dueto.you.url;
  return { ...d, ...(Object.keys(fotos).length ? { fotos } : {}) };
}
function montarPrevia() {
  if (!window.Previa || !F.modo || F.modo === "nenhum") return;
  const song = F.song ? trecho(F.song) : demo({ titulo: F.titulo, artista: F.artista, modo: F.modo, membros: (F.perfil?.members ?? []).map(({ id, name, color }) => ({ id, name, color })) });
  $("previa").hidden = false; $("previa").innerHTML = "";
  F.previa = Previa.montar($("previa"), { song, audioUrl: silencio(1), perfil: F.perfil, loop: true, mudo: true, autoPlay: true,
    capaUrl: F.modo === "capa" ? capaAgora() : undefined, dueto: F.modo === "dueto" ? duetoDaPrevia() : undefined });
  setTimeout(() => { try { F.previa.player()?.play(); } catch {} }, 600);
}
function atualizarPrevia() {
  if (!F.previa) return;
  if (F.modo === "grupo") { F.previa.perfil(F.perfil); F.previa.fotos(Object.fromEntries(Object.entries(F.escolhida).filter(([k]) => k.startsWith("m:")).map(([k, v]) => [k.slice(2), v]))); }
  if (F.modo === "dueto") F.previa.dueto(duetoDaPrevia());
  if (F.modo === "capa") F.previa.capa(capaAgora());
}
const linha = ({ chave, foto, nome, sub, cor, voltar, quadrada, inicial }) => `
  <div class="linha-foto" data-foto="${esc(chave)}" style="--c:${esc(cor || "var(--accent)")}">
    <span class="foto${quadrada ? " quadrada" : ""}" role="img" aria-label="Foto de ${esc(nome)}" style="background-image:${foto ? `url('${esc(foto)}')` : "none"}">${foto ? "" : esc(inicial ?? "")}</span>
    <span class="nome">${esc(nome)}${sub ? `<small>${esc(sub)}</small>` : ""}</span>
    <span class="acoes"><label class="btn soft" data-trocar>📷 Trocar foto<input type="file" accept="image/*" data-arquivo="${esc(chave)}" aria-label="Trocar a foto de ${esc(nome)}"></label>
      ${voltar ? `<button class="btn soft" data-voltar="${esc(chave)}">↩️ Voltar à padrão</button>` : ""}</span>
  </div>`;
const linhasDoDueto = () => ["me", "you"].map((l) => linha({ chave: l, foto: fotoDoLado(l), nome: NOMES[l], sub: l === "me" ? "a sua foto" : "a foto da sua dupla",
  cor: l === "me" ? "#d6247a" : "#087aa3", voltar: !!(F.escolhida[l] || F.dueto?.[l]), inicial: l === "me" ? "ME" : "YOU" })).join("");
function desenharFotos() {
  const tambem = MODO === "novo" && F.querDueto && F.par;
  $("lista").hidden = !F.modo && MODO !== "novo";
  $("esperando").hidden = !!F.modo;
  if (F.modo === "grupo") {
    $("vale").textContent = "As fotos do karaokê. Uma foto trocada vale em todas as músicas do grupo.";
    $("fotos").innerHTML = membros().map((m) => linha({ chave: `m:${m.id}`, foto: F.escolhida[`m:${m.id}`] || fotoDoPerfil(m), nome: m.name, cor: m.color,
      voltar: !!F.escolhida[`m:${m.id}`] || trocada(m), inicial: m.name[0] })).join("");
  } else if (F.modo === "dueto") {
    $("vale").textContent = "As fotos do ME e do YOU valem em todos os seus You & Me.";
    $("fotos").innerHTML = linhasDoDueto();
  } else if (F.modo === "capa") {
    $("vale").textContent = "A capa do karaokê. Ela vale só nesta música.";
    $("fotos").innerHTML = linha({ chave: "capa", foto: capaAgora(), nome: "A capa", sub: F.artista, quadrada: true, voltar: !!(F.escolhida.capa || F.capa?.nova) });
  } else {
    $("vale").textContent = F.modo === "nenhum" ? "Esta música não tem fotos no vídeo." : "";
    $("fotos").innerHTML = "";
  }
  $("vale-dueto").hidden = $("fotos-dueto").hidden = !tambem;
  $("fotos-dueto").innerHTML = tambem ? linhasDoDueto() : "";
  $("passo-fotos").textContent = MODO === "novo" ? (F.querDueto ? "3" : "2") : "2";
}

// ---------- trocar uma foto ----------
function miniatura(arquivo) {
  return new Promise((ok) => {
    const url = URL.createObjectURL(arquivo), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 720 / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      ok(c.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); ok(null); };
    img.src = url;
  });
}
const rota = (chave) => chave.startsWith("m:") ? `/api/grupos/${F.grupo}/membros/${encodeURIComponent(chave.slice(2))}/foto`
  : chave === "capa" ? `/api/musicas/${encodeURIComponent(F.slug)}/capa` : `/api/dueto/foto/${chave}`;
function guardarResposta(chave, r) { if (chave.startsWith("m:")) F.perfil = r; else if (chave === "capa") F.capa = r; else F.dueto = r; }
const redesenhar = () => { desenharFotos(); atualizarPrevia(); if (MODO === "dueto" && F.ls) desenharDivisao(); };
async function trocar(chave, arquivo) {
  const antes = F.escolhida[chave], mini = await miniatura(arquivo);
  if (mini) { F.escolhida[chave] = mini; redesenhar(); }
  try {
    const r = await fetch(rota(chave), { method: "POST", headers: { "Content-Type": arquivo.type || "image/jpeg" }, body: arquivo });
    if (!r.ok) { if (antes) F.escolhida[chave] = antes; else delete F.escolhida[chave]; redesenhar(); avisar(r.status === 413 ? "Essa foto é grande demais 😅" : semRede()); return; }
    guardarResposta(chave, await r.json());
    avisar("Foto trocada 📸");
  } catch { delete F.escolhida[chave]; redesenhar(); avisar(semRede()); }
}
async function voltarFoto(chave) {
  try {
    const r = await fetch(rota(chave), { method: "DELETE" });
    if (!r.ok) throw new Error(r.status);
    delete F.escolhida[chave]; guardarResposta(chave, await r.json());
    redesenhar(); avisar("Voltou a foto de antes ↩️");
  } catch { avisar(semRede()); }
}

// ---------- música nova ----------
const temGrupo = () => F.modo === "grupo" && (F.perfil?.members?.length ?? 0) >= 2;
// o par padrão: num grupo, a bias (ou o primeiro) e outro membro; sem grupo, as partes da letra
function parPadrao() {
  if (!temGrupo()) return { voiceparts: VOZES[0], you: VOZES[1] };
  const ms = F.perfil.members, bias = ms.find((m) => m.id === F.perfil.bias) ?? ms[0];
  return { voiceparts: bias.id, you: (ms.find((m) => m.id !== bias.id) ?? ms[1]).id };
}
function desenharTipo() {
  $("tipo").hidden = false;
  for (const b of document.querySelectorAll("[data-tipo]")) b.setAttribute("aria-pressed", String((b.dataset.tipo === "dueto") === F.querDueto));
  // (o grupo pode chegar depois de ela escolher o You & Me: o par vira o de membros)
  if (F.querDueto && (!F.par || ehVoz(F.par.voiceparts) === temGrupo())) F.par = parPadrao();
  $("dupla").hidden = !F.querDueto;
  if (F.querDueto) desenharDupla();
}
function desenharDupla() {
  const grupo = temGrupo();
  $("dupla-membros").hidden = !grupo; $("dupla-partes").hidden = grupo;
  if (!grupo) {
    $("comeca").textContent = F.par.voiceparts === VOZES[0] ? "Você (ME) começa." : "A sua dupla (YOU) começa.";
    return;
  }
  const chips = (lado) => `<b style="color:var(--${lado === "voiceparts" ? "voiceparts" : "you"})">${lado === "voiceparts" ? "ME · você é" : "YOU · a sua dupla é"}</b>`
    + F.perfil.members.map((m) => `<button class="chip-m" data-par="${lado}" data-id="${esc(m.id)}" aria-pressed="${F.par[lado] === m.id}" style="--c:${esc(m.color)}">
      <i style="${bg(fotoDoPerfil(m))}">${fotoDoPerfil(m) ? "" : esc(m.name[0] ?? "")}</i>${esc(m.name)}${m.id === F.perfil.bias ? " ★" : ""}</button>`).join("");
  $("esc-me").innerHTML = chips("voiceparts"); $("esc-you").innerHTML = chips("you");
}
// a linha do alto: o que está acontecendo com a música (sem tempo: o vídeo só sai com o botão)
function desenharAgora(p) {
  const t = $("agora-texto"), sub = $("agora-sub");
  sub.textContent = "O vídeo só é feito quando você tocar em 🎬 Fazer o vídeo.";
  if (!p) { t.textContent = "Pedindo… 🎶"; return; }
  if (p.estado === "baixar no pc") t.textContent = p.etapa ? "Baixando a música… ⏳" : "Já vou baixar a música ✨";
  else if (p.estado === "esperando") t.textContent = "Na fila pra preparar a música ✨";
  else if (p.estado === "preparando") t.textContent = `${(p.etapa || "Preparando a música…").replace(/…$/, "")}… enquanto você escolhe 🎶`;
  else if (p.estado === "escolher") {
    t.textContent = "A música está preparada ✨"; sub.textContent = "Falta só você tocar em 🎬 Fazer o vídeo.";
    $("sair-texto").textContent = "A música já está preparada. Você pode guardar e decidir depois, ou desistir dela (o que foi preparado é apagado).";
  }
  else if (["não dá", "erro"].includes(p.estado)) {
    const [frase, porque] = p.estado === "erro" ? NAO_DA.defeito : NAO_DA[p.codigo] || NAO_DA.outro;
    t.textContent = frase; sub.textContent = porque;
    $("fazer").disabled = true; F.feito = true;
  }
}
async function lerPedido() {
  const d = await json("/api/musicas");
  if (!d) return { falhou: true };
  const p = d.pedidos.find((x) => String(x.id) === F.pedido);
  if (p) { F.titulo = p.titulo; F.artista = p.artista; F.capaPedido = capaGrande(p.capa); }
  return { p, f: p?.fotos ? JSON.parse(p.fotos) : null };
}
function mostrarComeco() {
  $("titulo").textContent = `${F.titulo} · ${F.artista}`;
  $("agora").hidden = false; $("rodape").hidden = false; $("lista").hidden = false;
  if (F.capaPedido) $("agora-capa").style.backgroundImage = `url('${F.capaPedido.replace(/'/g, "%27")}')`;
}
// o pedido e a pré-análise (o grupo e as fotos chegam em segundos): de 4 em 4 s enquanto a tela está aberta
async function acompanhar() {
  clearTimeout(acompanhar.t);
  const { p, f, falhou } = await lerPedido();
  if (falhou) { acompanhar.t = setTimeout(acompanhar, 4000); return; }
  if (!p) { location.replace("/"); return; }   // (pronta, descartada ou tirada)
  if (f?.confirmado && !F.feito) { location.replace("/"); return; }   // (o vídeo já está sendo feito)
  mostrarComeco(); desenharAgora(p);
  if (f?.modo && !F.modo) {
    F.modo = f.modo; F.slug = f.slug || p.slug || null; F.grupo = f.grupo;
    if (F.modo === "grupo") F.perfil = await json(`/api/grupos/${F.grupo}`);
    if (F.modo === "grupo" && !F.perfil) F.modo = F.slug ? "capa" : "nenhum";
    if (F.modo === "capa" && F.slug) F.capa = await json(`/api/musicas/${encodeURIComponent(F.slug)}/capa`);
    F.dueto = await json("/api/dueto/fotos");
    desenharTipo(); montarPrevia(); desenharFotos();
    $("fazer").disabled = false;
  }
  if (!F.feito) acompanhar.t = setTimeout(acompanhar, 4000);
}
// o pedido sai na hora; a tela já está aberta, com o nome e a capa
async function pedirAgora() {
  F.titulo = q.get("titulo") || ""; F.artista = q.get("artista") || ""; F.capaPedido = capaGrande(q.get("capa"));
  mostrarComeco(); desenharTipo(); desenharFotos(); desenharAgora(null);
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      const r = await post("/api/pedidos", { itunes_id: Number(q.get("itunes")), titulo: F.titulo, artista: F.artista, capa: q.get("capa") || null });
      const d = await r.json();
      if (!r.ok) throw new Error(d.erro || r.status);
      if (d.ja_tem) { location.replace(`/video?musica=${encodeURIComponent(d.ja_tem)}`); return; }
      F.pedido = String(d.id);
      armarVoltar();
      return acompanhar();
    } catch (e) { console.warn("pedido não foi:", e); await new Promise((ok) => setTimeout(ok, 1500)); }
  }
  $("agora-texto").textContent = navigator.onLine ? "Não consegui pedir agora 😢" : "Sem internet 📶";
  $("agora-sub").textContent = "Volta e tenta de novo daqui a pouquinho.";
  $("rodape").hidden = $("tipo").hidden = $("lista").hidden = true; F.feito = true;
}
const escolhas = () => ({ dueto: F.querDueto && F.par ? { voiceparts: F.par.voiceparts, you: F.par.you } : null });
// saindo sem fazer o vídeo: guardar (a música espera em Preparando) ou descartar (apaga)
const folhaSair = ligarFolha($("folha-sair"));
const precisaPerguntar = () => MODO === "novo" && !!F.pedido && !F.feito;
async function descartar() {
  $("descartar").disabled = true;
  try {
    const r = await fetch(`/api/pedidos/${F.pedido}/descartar`, { method: "POST" });
    if (!r.ok && r.status !== 404) throw new Error(r.status);
    F.feito = true;
    location.href = "/?descartada=1";
  } catch { $("descartar").disabled = false; avisar(semRede()); }
}

// ---------- You & Me de uma música pronta: a divisão (a mesma conta do vídeo, divisao.js) ----------
const igual = (x, y) => !!x && !!y && Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((k) => x[k] === y[k]);
const vozesDaMusica = () => F.D.vozes(F.song);
const chaveDe = (ls) => { const f = F.D.fotosDe(F.song, ls, F.bias); return `${f.voiceparts}_${f.you}`; };
const porcentos = (ls) => { const sg = F.D.segundosLados(F.song, ls), t = sg.voiceparts + sg.you + sg.juntas || 1; return { eu: (100 * sg.voiceparts) / t, nos: (100 * sg.juntas) / t, voce: (100 * sg.you) / t }; };
const recomendada = () => F.D.divisaoPadrao(F.song, F.bias).lados;
function desenharDivisao() {
  const ls = F.ls, k = chaveDe(ls), p = porcentos(ls), ms = vozesDaMusica().members, sm = (id) => ms.find((m) => m.id === id);
  const avatar = (lado, cor, selo) => { const u = fotoDoLado(lado); return `<div class="avatar" style="--c:var(--${cor})"><i style="${bg(u)}">${u ? "" : selo}</i><span class="selo">${selo}</span></div>`; };
  $("avatares").innerHTML = `${avatar("me", "voiceparts", "ME")}<div style="font-size:32px">💞</div>${avatar("you", "you", "YOU")}`;
  $("barra").innerHTML = `<i style="width:${p.eu}%;background:var(--voiceparts)"></i><i style="width:${p.nos}%;background:var(--gold)"></i><i style="width:${p.voce}%;background:var(--you)"></i>`;
  $("porcentos").innerHTML = `<span style="color:var(--voiceparts)">ME ${Math.round(p.eu)}%</span><span style="color:var(--gold)">ME & YOU ${Math.round(p.nos)}%</span><span style="color:var(--you)">YOU ${Math.round(p.voce)}%</span>`;
  // (as partes da letra, sem membros, não têm o que trocar de lado: só "Trocar ME e YOU")
  const comMembros = !ehVoz(ms[0]?.id);
  for (const lado of ["voiceparts", "you"]) {
    $(`lado-${lado}`).hidden = !comMembros;
    if (!comMembros) continue;
    $(`lado-${lado}`).innerHTML = `<b style="color:var(--${lado})">${lado === "voiceparts" ? "ME · as suas partes" : "YOU · as da sua dupla"}</b>`
      + ms.filter((m) => ls[m.id] === lado).map((m) => `<button class="chip-m" data-mover="${esc(m.id)}" style="--c:${esc(m.color)}" aria-label="Trocar ${esc(m.name)} de lado"><i style="${bg(fotoDaMusica(m))}">${m.photo ? "" : esc(m.name[0] ?? "")}</i>${esc(m.name)}${m.id === F.bias ? " ★" : ""}</button>`).join("");
  }
  $("equilibrar").hidden = igual(ls, recomendada());
  const pronto = F.prontos.includes(k), fazendo = F.fazendo.includes(k), mesma = pronto && igual(ls, F.doVideo[k]);
  $("fazer").disabled = fazendo;
  $("fazer").textContent = fazendo ? "Fazendo o vídeo… ✨" : mesma ? "▶ Cantar esse You & Me" : pronto ? "🔄 Fazer de novo com essa divisão" : "🎬 Fazer o vídeo";
  $("fazer").dataset.pronto = mesma ? "1" : "";
  const pares = [...new Set([...F.prontos, ...F.fazendo])], enc = encodeURIComponent(F.slug);
  $("prontos").hidden = !pares.length;
  $("lista-prontos").innerHTML = pares.map((par) => {
    const [a, y] = par.split("_"), v = `dueto-${par}`, dele = F.doVideo[par], pp = dele ? porcentos(dele) : null;
    return `<div class="par"><span class="duo-fotos"><i style="--c:var(--voiceparts);${bg(fotoDaMusica(sm(a)))}">${sm(a)?.photo ? "" : "ME"}</i><i style="--c:var(--you);${bg(fotoDaMusica(sm(y)))}">${sm(y)?.photo ? "" : "YOU"}</i></span>
      <span>${pp ? `<b style="color:var(--voiceparts)">ME ${Math.round(pp.eu)}%</b> · <b style="color:var(--you)">YOU ${Math.round(pp.voce)}%</b>` : "💞 You & Me"}</span>
      ${F.prontos.includes(par) ? `<span class="acoes"><a class="btn" href="/video?musica=${enc}&v=${encodeURIComponent(v)}">▶ Cantar</a><a class="btn soft" href="/gravar?musica=${enc}&v=${encodeURIComponent(v)}">🎙️ Gravar</a></span>`
        : `<span class="muted" data-fazendo>Fazendo… ✨</span>`}</div>`;
  }).join("");
}
async function divisaoDoVideo(k, deNovo = false) {
  if (k in F.doVideo && !deNovo) return;
  F.doVideo[k] = await json(`${base()}/video-dueto-${encodeURIComponent(k)}.json`).then((j) => j?.lados ?? null);
}
async function atualizarDuetos() {
  const lista = await json("/api/musicas");
  clearTimeout(atualizarDuetos.t);
  if (!lista?.musicas) { atualizarDuetos.t = setTimeout(atualizarDuetos, 10000); return; }
  const antes = new Set(F.fazendo);
  F.fazendo = (lista.pedidos ?? []).filter((p) => p.tipo?.startsWith("dueto:") && p.slug === F.slug && ["esperando", "preparando", "tentar depois"].includes(p.estado))
    .map((p) => p.tipo.split(":").slice(1, 3).join("_"));
  F.prontos = ((lista.musicas ?? []).find((m) => m.slug === F.slug)?.duetos_prontos ?? []).map((d) => `${d.voiceparts}_${d.you}`);
  await Promise.all(F.prontos.map((k) => divisaoDoVideo(k, antes.has(k))));
  for (const k of antes) if (!F.fazendo.includes(k)) avisar(F.prontos.includes(k) ? "💞 O seu You & Me ficou pronto! Toca em ▶ Cantar" : "O You & Me não deu certo 😢 Tenta de novo");
  desenharDivisao();
  if (F.fazendo.length) atualizarDuetos.t = setTimeout(atualizarDuetos, 10000);
}

// ---------- uma música pronta: o You & Me ou o Refazer ----------
async function carregarMusica() {
  F.song = await json(`${base()}/song.json`);
  if (!F.song) { location.replace("/"); return; }
  F.titulo = F.song.title; F.artista = F.song.artist; F.grupo = grupoSlug(F.song.artist);
  $("titulo").textContent = `${F.titulo} · ${F.artista}`;
  $("rodape").hidden = false;
  if (MODO === "dueto") {
    $("marca").textContent = "💞 You & Me";
    $("voltar").href = `/video?musica=${encodeURIComponent(F.slug)}`;
    F.D = await import("/divisao.js");
    F.perfil = await json(`/api/grupos/${F.grupo}`);
    const ms = vozesDaMusica().members;
    if (F.perfil?.members?.length) $("ir-grupo").href = `/grupo?nome=${encodeURIComponent(F.song.artist)}`, ($("ir-grupo").hidden = ehVoz(ms[0].id));
    F.bias = ms.some((m) => m.id === F.perfil?.bias) ? F.perfil.bias : null;
    F.dueto = await json("/api/dueto/fotos");
    F.ls = recomendada();
    // (o link do aviso "tentar de novo" traz o par que ela tinha escolhido)
    if (q.get("voiceparts") && q.get("you")) {
      const com = (q.get("com") || "").split(",");
      F.ls = Object.fromEntries(ms.map((m) => [m.id, m.id === q.get("voiceparts") || com.includes(m.id) ? "voiceparts" : "you"]));
    }
    F.modo = "dueto";
    $("ajuda-dueto").hidden = $("divisao").hidden = false;
    montarPrevia(); desenharFotos(); await atualizarDuetos();
  } else {
    $("marca").textContent = "📸 Fotos do vídeo";
    $("voltar").href = `/ajustes?musica=${encodeURIComponent(F.slug)}`;
    F.modo = F.song.members?.length ? "grupo" : "capa";
    if (F.modo === "grupo") F.perfil = await json(`/api/grupos/${F.grupo}`);
    if (F.modo === "grupo" && !F.perfil) F.modo = "capa";
    if (F.modo === "capa") F.capa = await json(`/api/musicas/${encodeURIComponent(F.slug)}/capa`);
    $("fazer").textContent = "🔄 Refazer o vídeo";
    montarPrevia(); desenharFotos();
  }
  $("passo-fotos").textContent = "2";
  $("fazer").disabled = false;
  $("quando").textContent = `O vídeo fica pronto ${quando(await pcLigado(), await tempoDe(MODO === "dueto" ? "dueto" : "refazer"))}.`;
}

// ---------- o botão "🎬 Fazer o vídeo" ----------
async function fazer() {
  const b = $("fazer");
  if (b.disabled) return;
  try {
    if (MODO === "novo") {
      b.disabled = true;
      const r = await post(`/api/pedidos/${F.pedido}/escolhas`, escolhas());
      if (!r.ok && r.status !== 404) throw new Error(r.status);
      F.feito = true;
      location.href = `/?feito=${F.pedido}${F.querDueto ? "&dueto=1" : ""}`;
      return;
    }
    if (MODO === "dueto") {
      if (b.dataset.pronto) { location.href = `/video?musica=${encodeURIComponent(F.slug)}&v=dueto-${encodeURIComponent(chaveDe(F.ls))}`; return; }
      const d = lados(), com = Object.keys(F.ls).filter((m) => F.ls[m] === "voiceparts" && m !== d.voiceparts);
      b.disabled = true;
      const r = await post(`/api/musicas/${encodeURIComponent(F.slug)}/dueto`, { voiceparts: d.voiceparts, you: d.you, comVoiceparts: com });
      if (!r.ok) throw new Error(r.status);
      avisar(`Pedido feito! 💞 Fica pronto ${quando(await pcLigado(), await tempoDe("dueto"))}. ${await fraseDoAviso()}`, { ms: 5000 });
      await atualizarDuetos();
      return;
    }
    b.disabled = true;
    const r = await post(`/api/musicas/${encodeURIComponent(F.slug)}/refazer`);
    if (!r.ok) throw new Error(r.status);
    avisar(`Vou fazer o vídeo de novo ✨ Fica pronto ${quando(await pcLigado(), await tempoDe("refazer"))}. ${await fraseDoAviso()}`, { ms: 5000 });
    setTimeout(() => (location.href = $("voltar").href), 2500);
  } catch { b.disabled = false; avisar(semRede()); }
}

// ---------- os toques ----------
document.addEventListener("change", (e) => { const f = e.target.closest("[data-arquivo]"); if (f?.files[0]) trocar(f.dataset.arquivo, f.files[0]); if (f) f.value = ""; });
document.addEventListener("click", (e) => {
  const v = e.target.closest("[data-voltar]"); if (v) return voltarFoto(v.dataset.voltar);
  const t = e.target.closest("[data-tipo]");
  if (t) { F.querDueto = t.dataset.tipo === "dueto"; desenharTipo(); desenharFotos(); return; }
  const c = e.target.closest("[data-par]");
  if (c) {
    const lado = c.dataset.par, outro = lado === "voiceparts" ? "you" : "voiceparts", id = c.dataset.id;
    if (F.par[outro] === id) F.par[outro] = F.par[lado];   // (o mesmo membro dos dois lados: os dois trocam)
    F.par[lado] = id; desenharDupla(); desenharFotos(); return;
  }
  if (e.target.closest("#trocar-comeco")) { F.par = { voiceparts: F.par.you, you: F.par.voiceparts }; desenharDupla(); return; }
  const mv = e.target.closest("[data-mover]");
  if (mv) {
    const id = mv.dataset.mover, lado = F.ls[id];
    if (Object.values(F.ls).filter((x) => x === lado).length === 1) return avisar("Cada lado precisa de pelo menos um membro 🙂");
    F.ls = { ...F.ls, [id]: lado === "voiceparts" ? "you" : "voiceparts" }; redesenhar(); return;
  }
  if (e.target.closest("#equilibrar")) { F.ls = recomendada(); redesenhar(); return; }
  if (e.target.closest("#inverter")) { F.ls = Object.fromEntries(Object.entries(F.ls).map(([m, l]) => [m, l === "voiceparts" ? "you" : "voiceparts"])); redesenhar(); return; }
  if (e.target.closest("#fazer")) return fazer();
  if (e.target.closest("#guardar")) { F.feito = true; location.href = "/?guardada=1"; return; }
  if (e.target.closest("#descartar")) descartar();
});
// o "‹" pergunta antes de sair (antes do voltar do ui.js, que volta no histórico)
addEventListener("click", (e) => {
  if (e.target.closest("#voltar") && precisaPerguntar()) { e.preventDefault(); e.stopImmediatePropagation(); folhaSair.abrir(); }
}, true);
// e o voltar do celular também: uma entrada a mais no histórico, armada quando o pedido já tem número (o endereço com
// ?pedido=, para um recarregar não pedir de novo), que a pergunta repõe
function armarVoltar() {
  if (armarVoltar.feito) return;
  armarVoltar.feito = true;
  history.replaceState(null, "", `/pedir?pedido=${F.pedido}`);
  history.pushState({ pedir: 1 }, "", `/pedir?pedido=${F.pedido}`);
  addEventListener("popstate", () => {
    if (precisaPerguntar()) { history.pushState({ pedir: 1 }, "", `/pedir?pedido=${F.pedido}`); folhaSair.abrir(); } else history.back();
  });
}

const tour = ajudaDaTela({ chave: "tourPedir2", abrirAgora: false, passos: () => [
  { id: "agora", alvo: document.querySelector("#agora:not([hidden])") || document.querySelector("#divisao:not([hidden])"), texto: MODO === "novo" ? "Enquanto você escolhe, eu já preparo a música. O vídeo só é feito quando você mandar." : "Eu já dividi a música entre vocês. Dá pra trocar os lados." },
  { id: "tipo", alvo: document.querySelector("#tipo:not([hidden])"), texto: "Só o karaokê, ou o karaokê e um You & Me (um dueto com a sua dupla). O You & Me funciona em qualquer música." },
  { id: "trocar", alvo: document.querySelector("[data-trocar]"), texto: "📷 Trocar foto: escolhe outra do seu celular. Eu ajusto a foto em volta do rosto." },
  { id: "fazer", alvo: $("fazer"), texto: "Quando estiver do seu jeito, toca aqui: aí eu faço o vídeo." },
] });
// (sem as fotos em 30 s, a pré-análise está demorando: o vídeo pode sair assim mesmo, com as fotos que o app achar)
if (MODO === "novo") setTimeout(() => { if (!F.feito && F.pedido) $("fazer").disabled = false; }, 30000);
if (MODO === "novo" && F.pedido) armarVoltar();
(MODO === "novo" ? (F.pedido ? acompanhar() : pedirAgora()) : carregarMusica()).then(() => setTimeout(() => tour.abrir(), 1500));
