// You & Me: a divisão da música entre VOICEPARTS e YOU. A mesma conta de app/dueto.py (a do computador, que o cover usa);
// check/divisao.mjs confere que as duas dão o mesmo em todas as músicas. Este arquivo serve ao vídeo (dueto.ts) e ao
// celular (empacotado em cloud/public/divisao.js: a tela do You & Me mostra a divisão antes de pedir).
//  - cada membro vai inteiro para um lado: os dois escolhidos, e os outros na divisão mais equilibrada pelos segundos
//    que cada um canta sozinho (ou na que ela escolher);
//  - a palavra com cantores dos dois lados, ou de "todos", é JUNTAS;
//  - um pedacinho de um lado (menos de CURTA_S) no meio do outro lado, colado dos dois lados, também vira JUNTAS.

export type Lado = "voiceparts" | "you" | "juntas";
type Linha = { start: number; end: number; sungEnd?: number; text: string; singers?: string[]; wordSingers?: (string[] | null)[]; words?: (number[] | null)[] };
type Musica = { lines: Linha[]; members?: { id: string }[] };

export const JUNTA_S = 0.3, CURTA_S = 1.5, VIZINHO_S = 1.0;

const fimDe = (l: Linha) => l.sungEnd || l.end;
const palavrasDe = (l: Linha) => l.text.split(/\s+/).filter(Boolean);
// (como o Python: o texto separado por espaço; "split()" do Python e este dão o mesmo para o texto das letras)
const quemDe = (l: Linha) => palavrasDe(l).map((_, k) => l.wordSingers?.[k] || l.singers || []);
const temposDe = (l: Linha) => palavrasDe(l).map((_, k) => l.words?.[k] ?? null);

export function segundos(song: Musica): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries((song.members ?? []).map((m) => [m.id, 0]));
  for (const l of song.lines) {
    const quem = quemDe(l), tempos = temposDe(l);
    quem.forEach((q, k) => {
      const w = tempos[k];
      if (q.length === 1 && q[0] in out) out[q[0]] += w ? w[1] - w[0] : (fimDe(l) - l.start) / Math.max(1, quem.length);
    });
  }
  return out;
}

export function lados(song: Musica, voiceparts: string, you: string, comVoiceparts?: string[]): Record<string, "voiceparts" | "you"> {
  const ids = (song.members ?? []).map((m) => m.id);
  if (!ids.includes(voiceparts) || !ids.includes(you) || voiceparts === you) throw new Error("precisa de dois membros diferentes da música");
  const restoIds = ids.filter((i) => i !== voiceparts && i !== you);
  const base: Record<string, "voiceparts" | "you"> = { [voiceparts]: "voiceparts", [you]: "you" };
  if (comVoiceparts) {
    for (const m of restoIds) base[m] = comVoiceparts.includes(m) ? "voiceparts" : "you";
    return base;
  }
  const seg = segundos(song);
  const resto = [...restoIds].sort((a, b) => seg[b] - seg[a] || ids.indexOf(a) - ids.indexOf(b));
  if (resto.length <= 14) {
    // a divisão mais equilibrada de todas; no empate, a primeira (a mesma ordem do Python)
    let melhor = 0, menor = Infinity;
    for (let k = 0; k < 2 ** resto.length; k++) {
      // (somado na mesma ordem do Python: os outros primeiro, depois a diferença dos dois; o empate sai igual)
      let soma = 0;
      resto.forEach((m, j) => { soma += seg[m] * ((k >> j) & 1 ? -1 : 1); });
      const d = seg[voiceparts] - seg[you] + soma;
      if (Math.abs(d) < menor) { menor = Math.abs(d); melhor = k; }
    }
    resto.forEach((m, j) => { base[m] = (melhor >> j) & 1 ? "you" : "voiceparts"; });
    return base;
  }
  const total = { voiceparts: seg[voiceparts], you: seg[you] };
  for (const m of resto) { const l = total.voiceparts <= total.you ? "voiceparts" : "you"; base[m] = l; total[l] += seg[m]; }
  return base;
}

export function ladoDe(quem: string[] | null | undefined, ls: Record<string, string>): Lado | null {
  if (!quem?.length) return null;
  if (quem.includes("all")) return "juntas";
  const s = [...new Set(quem.map((q) => ls[q]).filter(Boolean))];
  return s.length > 1 ? "juntas" : ((s[0] as Lado) ?? null);
}

// o lado de cada palavra de cada frase, já com as trocas rápidas viradas em JUNTAS
export function palavras(song: Musica, ls: Record<string, string>): (Lado | null)[][] {
  const base = song.lines.map((l) => quemDe(l).map((q) => ladoDe(q, ls)));
  type Unidade = [number, number, Lado | null, [number, number][]];
  const unidades: Unidade[] = [];
  song.lines.forEach((l, i) => {
    const tempos = temposDe(l);
    if (tempos.some(Boolean)) tempos.forEach((w, k) => { if (w) unidades.push([w[0], w[1], base[i][k], [[i, k]]]); });
    else if (tempos.length && new Set(base[i]).size === 1) unidades.push([l.start, fimDe(l), base[i][0], tempos.map((_, k) => [i, k])]);
  });
  unidades.sort((a, b) => a[0] - b[0]);   // (estável, como o sort do Python)
  const vezes: Unidade[] = [];
  for (const [a, b, lado, ps] of unidades) {
    const u = vezes[vezes.length - 1];
    if (u && u[2] === lado && a - u[1] < JUNTA_S) { u[1] = Math.max(u[1], b); u[3] = [...u[3], ...ps]; }
    else vezes.push([a, b, lado, [...ps]]);
  }
  const out = base.map((x) => [...x]);
  for (let j = 1; j < vezes.length - 1; j++) {
    const [a, b, lado, ps] = vezes[j], antes = vezes[j - 1], depois = vezes[j + 1];
    if ((lado === "voiceparts" || lado === "you") && b - a < CURTA_S && antes[2] === depois[2] && (antes[2] === "voiceparts" || antes[2] === "you")
      && antes[2] !== lado && a - antes[1] < VIZINHO_S && depois[0] - b < VIZINHO_S) for (const [i, k] of ps) out[i][k] = "juntas";
  }
  return out;
}

// quanto cada lado canta, em segundos (as palavras de cada um, e as juntas)
export function segundosLados(song: Musica, ls: Record<string, string>): Record<Lado, number> {
  const out: Record<Lado, number> = { voiceparts: 0, you: 0, juntas: 0 };
  const pl = palavras(song, ls);
  song.lines.forEach((l, i) => {
    const tempos = temposDe(l);
    pl[i].forEach((lado, k) => { if (lado) out[lado] += tempos[k] ? tempos[k]![1] - tempos[k]![0] : (fimDe(l) - l.start) / Math.max(1, pl[i].length); });
  });
  return out;
}

// a divisão que a tela recomenda (18/11/2026): a bias (`preferida`) ou quem mais canta do lado dela, e todos os outros
// membros na divisão mais equilibrada; as fotos de cada lado são quem mais canta em cada lado (a mesma conta do Python)
export function divisaoPadrao(song: Musica, preferida?: string | null): { voiceparts: string; you: string; lados: Record<string, "voiceparts" | "you"> } {
  const ids = (song.members ?? []).map((m) => m.id);
  if (ids.length < 2) throw new Error("precisa de pelo menos dois membros");
  const seg = segundos(song);
  const topo = [...ids].sort((a, b) => seg[b] - seg[a] || ids.indexOf(a) - ids.indexOf(b));
  const voiceparts = preferida && ids.includes(preferida) ? preferida : topo[0];
  const resto = topo.filter((i) => i !== voiceparts);
  const ls: Record<string, "voiceparts" | "you"> = { [voiceparts]: "voiceparts" };
  if (resto.length <= 14) {
    let melhor = 1, menor = Infinity;
    for (let k = 1; k < 2 ** resto.length; k++) {
      let soma = 0;
      resto.forEach((m, j) => { soma += seg[m] * ((k >> j) & 1 ? -1 : 1); });
      const d = Math.abs(seg[voiceparts] + soma);
      if (d < menor) { menor = d; melhor = k; }
    }
    resto.forEach((m, j) => { ls[m] = (melhor >> j) & 1 ? "you" : "voiceparts"; });
  } else {
    ls[resto[0]] = "you";
    const total = { voiceparts: seg[voiceparts], you: seg[resto[0]] };
    for (const m of resto.slice(1)) { const l = total.voiceparts <= total.you ? "voiceparts" : "you"; ls[m] = l; total[l] += seg[m]; }
  }
  const you = resto.find((m) => ls[m] === "you")!;
  return { voiceparts, you, lados: Object.fromEntries(ids.map((i) => [i, ls[i]])) as Record<string, "voiceparts" | "you"> };
}

// a foto de cada lado numa divisão qualquer (quando ela troca um membro de lado): a bias, se estiver naquele lado, ou
// quem mais canta nele
export function fotosDe(song: Musica, ls: Record<string, string>, preferida?: string | null): { voiceparts?: string; you?: string } {
  const ids = (song.members ?? []).map((m) => m.id), seg = segundos(song);
  const topo = [...ids].sort((a, b) => seg[b] - seg[a] || ids.indexOf(a) - ids.indexOf(b));
  const de = (lado: string) => (preferida && ls[preferida] === lado ? preferida : topo.find((m) => ls[m] === lado));
  return { voiceparts: de("voiceparts"), you: de("you") };
}
