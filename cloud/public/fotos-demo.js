// A prévia da tela das fotos do vídeo (19/11/2026): um pedaço curto que se repete, com cada foto acendendo na sua vez.
// Com o song.json da música, o trecho dela em que mais gente canta; sem ele (a música ainda está sendo feita), uma
// "letra de exemplo" com o título, o artista e os membros do perfil. Sem som (a prévia é para ver as fotos).

// um ponto branco (o fundo, que o vídeo branco não usa) e um silêncio curto (o vídeo pede um áudio)
export const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
export function silencio(segundos = 1) {
  const sr = 8000, n = Math.round(sr * segundos), b = new Uint8Array(44 + n), v = new DataView(b.buffer);
  const txt = (o, s) => [...s].forEach((c, k) => (b[o + k] = c.charCodeAt(0)));
  txt(0, "RIFF"); v.setUint32(4, 36 + n, true); txt(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); txt(36, "data"); v.setUint32(40, n, true);
  b.fill(128, 44);
  let s = ""; for (const x of b) s += String.fromCharCode(x);
  return `data:audio/wav;base64,${btoa(s)}`;
}

const LETRA = ["Essa é a letra de exemplo", "Cada foto acende na sua vez", "Quem canta fica maior", "E a letra vem no meio", "Agora todo mundo junto", "Uma vez mais, do começo"];
const INICIO = 3, FRASE = 2.6, VAO = 0.25;
const frase = (start, text, singers) => {
  const ws = text.split(" "), passo = (FRASE - 0.2) / ws.length;
  return { start, end: start + FRASE, sungEnd: start + FRASE - 0.1, text, rom: text, hasHangul: false,
    words: ws.map((_, k) => [+(start + k * passo).toFixed(2), +(start + (k + 1) * passo).toFixed(2)]), ...(singers ? { singers } : {}) };
};

// a letra de exemplo. `membros`: [{ id, name, color, photo? }]; `modo`: "grupo" (cada membro uma frase, até 6, e no fim
// todos), "dueto" (`dueto`: { voiceparts, you }: ME, YOU e ME & YOU) ou "capa" (sem membros)
export function demo({ titulo, artista, membros = [], modo, dueto } = {}) {
  let quem;
  if (modo === "dueto" && dueto) quem = [[dueto.voiceparts], [dueto.you], [dueto.voiceparts, dueto.you], [dueto.voiceparts], [dueto.you]];
  else if (modo === "grupo" && membros.length) quem = [...membros.slice(0, 5).map((m) => [m.id]), ["all"]];
  else quem = [null, null, null, null];
  const lines = quem.map((q, k) => frase(INICIO + k * (FRASE + VAO), LETRA[k % LETRA.length], q));
  const fim = lines.at(-1).end + 1.5;
  return { artist: artista || "", title: titulo || "", duration: +fim.toFixed(2), lines, ...(modo !== "capa" && membros.length ? { members: membros } : {}) };
}

// o trecho da música (de `segundos`) em que mais gente diferente canta, começando 3 s antes da primeira frase dele
export function trecho(song, segundos = 24) {
  const L = song.lines || [];
  if (!L.length) return song;
  let melhor = 0, nota = -1;
  L.forEach((l, i) => {
    const quem = new Set(L.filter((x) => x.start >= l.start && x.end <= l.start + segundos).flatMap((x) => x.singers || []));
    if (quem.size > nota) { nota = quem.size; melhor = i; }
  });
  const t0 = L[melhor].start, desloca = t0 - INICIO;
  const mover = (t) => (typeof t === "number" ? +(t - desloca).toFixed(3) : t);
  const lines = L.filter((x) => x.start >= t0 && x.end <= t0 + segundos).map((l) => {
    const { dance_break, ...resto } = l;
    return { ...resto, start: mover(l.start), end: mover(l.end), ...(l.sungEnd != null ? { sungEnd: mover(l.sungEnd) } : {}),
      ...(l.words ? { words: l.words.map((w) => (w ? w.map(mover) : w)) } : {}) };
  });
  if (!lines.length) return song;
  const duration = +(Math.max(...lines.map((l) => l.end)) + 1.5).toFixed(2);
  const out = { ...song, lines, duration, lyrics_offset: 0 };
  delete out.fundo; delete out.mv_offset;
  if (song.energia) out.energia = song.energia.slice(Math.max(0, Math.round(desloca * 30)), Math.max(0, Math.round(desloca * 30)) + Math.ceil(duration * 30));
  return out;
}

// a capa do iTunes de um pedido (100×100) num tamanho que dá para ver
export const capaGrande = (url) => (url ? url.replace(/\/\d+x\d+bb\./, "/600x600bb.") : null);
