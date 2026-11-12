// Quando cada frase aparece, enche e sai da tela. O player, o render e o teste
// automático (check/tela.ts) usam este mesmo código.

export type Line = {
  start: number;
  // fim estimado (início da próxima, limitado a 6 s)
  end: number;
  // fim do canto medido no áudio, quando confiável
  sungEnd?: number;
  // início e fim de cada palavra de `text` (separadas por espaço), medidos no áudio;
  // um terceiro valor, quando existe, é o fim da sustentação (a voz segura a última
  // sílaba depois do fim marcado); null quando a palavra não foi medida
  words?: ([number, number] | [number, number, number] | null)[];
  text: string;
  rom: string;
  hasHangul: boolean;
  // sincronia sem duas provas: sem medida por palavra, a frase acende inteira
  duvidosa?: boolean;
  // 5.5: depois desta frase vem um dance break (o pipeline mediu que ninguém canta na pausa)
  dance_break?: boolean;
  // 3.6: quem canta (ids do perfil do grupo; ["all"] = todos) e, quando troca no meio, quem canta cada palavra
  singers?: string[];
  wordSingers?: string[][];
};

// o destaque vem um pouco antes da voz: o olho lê antes de cantar
export const LEAD = 0.18;
// depois de uma pausa (e na primeira frase), a frase já está na tela há tempo de ser lida, e a cor vira o sinal de
// começar: vem junto com a voz (12/11/2026, o papai: "a frase é colorida antes de a pessoa cantar, quando tem espaço
// antes"; medido em 630 frases depois de pausa de 107 músicas, a voz começa em média 0,05 s antes do início marcado, e
// com o LEAD inteiro a cor chegava 0,13 s antes dela)
export const LEAD_PAUSA = 0.05;
export const PAUSA_S = 0.5;
export function leadDe(lines: Line[], i: number): number {
  if (i <= 0) return LEAD_PAUSA;
  return lines[i].start - lineEnd(lines[i - 1]) >= PAUSA_S ? LEAD_PAUSA : LEAD;
}
// depois de uma pausa, a frase aparece com esta antecedência
export const SHOW_BEFORE = 0.9;
// numa pausa longa, a frase sai da tela este tempo depois de acabar
export const HIDE_AFTER = 1.0;
export const LONG_GAP = 4;
// o mínimo na tela para dar tempo de ler: o padrão de legendas profissionais, 5/6 s (1.46)
export const MIN_ON_SCREEN = 5 / 6;

export const lineEnd = (l: Line) => l.sungEnd ?? l.end;

// A frase entra assim que a anterior acabou de ser cantada, mas nunca mais de
// SHOW_BEFORE antes do seu início, e sempre pelo menos LEAD antes dele.
// Em canto contínuo, isso dá "troca no início da próxima"; depois de uma pausa,
// "aparece SHOW_BEFORE antes".
export function showTime(lines: Line[], i: number): number {
  const l = lines[i];
  const prevEnd = i > 0 ? lineEnd(lines[i - 1]) : -Infinity;
  return Math.min(Math.max(prevEnd, l.start - SHOW_BEFORE), l.start - LEAD);
}

export function currentLine(lines: Line[], t: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (showTime(lines, i) <= t) idx = i;
    else break;
  }
  if (idx >= 0) {
    const end = lineEnd(lines[idx]);
    const nextStart = lines[idx + 1]?.start ?? Infinity;
    if (nextStart - end >= LONG_GAP && t > end + HIDE_AFTER) return -1;
  }
  return idx;
}

// 5.5: numa pausa de DANCE_BREAK_S ou mais entre duas frases (no meio da música, não na introdução nem no fim) em que
// ninguém canta (marcada pelo pipeline, que mede a voz), o "DANCE BREAK" ocupa o lugar da letra: do momento em que a
// frase anterior sai até a próxima entrar
export const DANCE_BREAK_S = 8;

// [início, fim] do dance break em que `t` está, ou undefined
export function danceBreak(lines: Line[], t: number): [number, number] | undefined {
  for (let i = 0; i + 1 < lines.length; i++) {
    const end = lineEnd(lines[i]);
    if (!lines[i].dance_break || lines[i + 1].start - end < DANCE_BREAK_S) continue;
    const from = end + HIDE_AFTER, to = showTime(lines, i + 1);
    if (t >= from && t < to) return [from, to];
  }
  return undefined;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

// Início e fim de cada palavra de `text`. Usa o tempo medido; palavra sem medida
// ocupa o espaço entre as vizinhas; frase sem nenhuma medida divide o tempo da
// frase pelo tamanho das palavras (o preenchimento uniforme).
export function wordTimes(l: Line): [number, number][] {
  const words = l.text.split(/\s+/).filter(Boolean);
  const end = lineEnd(l);
  const measured = l.words && l.words.length === words.length && l.words.some(Boolean) ? l.words : undefined;
  if (!measured) {
    const lens = words.map((w) => Math.max(1, w.replace(/\W/g, "").length));
    const total = lens.reduce((a, b) => a + b, 0);
    let acc = 0;
    return lens.map((n) => {
      const a = l.start + ((end - l.start) * acc) / total;
      acc += n;
      return [a, l.start + ((end - l.start) * acc) / total];
    });
  }
  return measured.map((w, k): [number, number] => {
    if (w) return [w[0], w[1]];
    const prev = measured.slice(0, k).reverse().find(Boolean);
    const next = measured.slice(k + 1).find(Boolean);
    return [prev ? prev[1] : l.start, next ? next[0] : end];
  });
}

// sílabas de uma palavra: blocos de Hangul, ou grupos de vogais no latim
function syllables(word: string): number {
  const hangul = word.match(/[가-힣]/g)?.length ?? 0;
  if (hangul) return hangul;
  return Math.max(1, word.toLowerCase().match(/[aeiouy]+/g)?.length ?? 1);
}

// quanto de cada palavra já foi cantado (0 a 1), com o LEAD (ou o `leadDe` da frase). Numa sustentação, as
// primeiras sílabas enchem até o fim marcado e a última se estica até a voz parar.
export function wordProgress(l: Line, t: number, lead = LEAD): number[] {
  const words = l.text.split(/\s+/).filter(Boolean);
  if (l.duvidosa) return words.map(() => (t + lead >= l.start ? 1 : 0));
  return wordTimes(l).map(([a, b], k) => {
    const hold = l.words?.[k]?.[2];
    const x = t + lead;
    if (hold === undefined || hold <= b) return clamp01((x - a) / Math.max(b - a, 0.08));
    const n = syllables(words[k] ?? "");
    const split = n > 1 ? (n - 1) / n : 0.5;
    if (x <= b) return clamp01((x - a) / Math.max(b - a, 0.08)) * split;
    return split + (1 - split) * clamp01((x - b) / (hold - b));
  });
}

// quanto da frase já foi cantado (0 a 1): a fração das palavras já cheias
export function lineProgress(l: Line, t: number): number {
  const p = wordProgress(l, t);
  return p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0;
}

// 3.7: quem está cantando em `t` (ids do perfil; "all" = todos), pela palavra que começou por último na frase que está
// sendo cantada (do início dela ao fim do canto). Entre frases, ninguém. Sem a marcação de membros (3.6), undefined
export function cantando(lines: Line[], t: number): string[] | undefined {
  if (!lines.some((l) => l.singers)) return undefined;
  let i = -1;
  for (let k = 0; k < lines.length && lines[k].start <= t; k++) i = k;
  const l = lines[i];
  if (!l || t > lineEnd(l) || !l.singers) return [];
  let w = -1;
  (l.words ?? []).forEach((x, k) => { if (x && x[0] <= t) w = k; });
  return (w >= 0 && l.wordSingers?.[w]) || l.singers;
}

// 3.8: as palavras de um ad-lib, entre parênteses no meio da frase ("너 누구야 (Drop)"); a frase inteira entre
// parênteses não é ad-lib separado, é a frase
export function adlibs(text: string): boolean[] {
  let dentro = false;
  const out = text.split(/\s+/).filter(Boolean).map((w) => {
    const abre = w.startsWith("(") || dentro;
    dentro = abre && !/\)[,.!?]*$/.test(w);
    return abre;
  });
  return out.every(Boolean) ? out.map(() => false) : out;
}

// quem canta em `t` e se é um ad-lib (a escalação acende pela metade, 3.8)
export function cantandoAdlib(lines: Line[], t: number): boolean {
  let i = -1;
  for (let k = 0; k < lines.length && lines[k].start <= t; k++) i = k;
  const l = lines[i];
  if (!l || t > lineEnd(l)) return false;
  let w = -1;
  (l.words ?? []).forEach((x, k) => { if (x && x[0] <= t) w = k; });
  return w >= 0 && adlibs(l.text)[w];
}

// 3.9: o retrato grande: quando a mesma pessoa canta RETRATO_MIN_S ou mais seguidos (vãos de até RETRATO_VAO_S sem
// ninguém não quebram), a foto dela aparece atrás da letra, do começo ao fim do trecho + RETRATO_SAI_S. Um retrato
// nunca fica menos de RETRATO_TROCA_MIN_S: o próximo que viria antes disso espera
export const RETRATO_MIN_S = 4, RETRATO_VAO_S = 1, RETRATO_SAI_S = 0.5, RETRATO_TROCA_MIN_S = 2.5;

export function retratos(lines: Line[], ids: string[]): { id: string; de: number; ate: number }[] {
  const fim = lines.length ? Math.max(...lines.map(lineEnd)) : 0;
  const trechos: { id: string; de: number; ate: number }[] = [];
  let cur: { id: string; de: number; ate: number } | undefined;
  for (let t = 0; t <= fim + 0.01; t += 0.01) {   // a mesma varredura de 10 ms da conferência (check/retrato.mjs)
    const q = cantando(lines, t) ?? [];
    const so = q.length === 1 && q[0] !== "all" && ids.includes(q[0]) ? q[0] : undefined;
    if (so && cur && cur.id === so && t - cur.ate <= RETRATO_VAO_S) cur.ate = t;
    else if (so) { if (cur) trechos.push(cur); cur = { id: so, de: t, ate: t }; }
    else if (q.length && cur) { trechos.push(cur); cur = undefined; }   // outra pessoa, ou todos: o trecho acaba
  }
  if (cur) trechos.push(cur);
  const out: { id: string; de: number; ate: number }[] = [];
  for (const x of trechos.filter((x) => x.ate - x.de >= RETRATO_MIN_S)) {
    const r = { id: x.id, de: x.de, ate: x.ate + RETRATO_SAI_S }, ant = out.at(-1);
    if (ant && r.de < ant.ate) {
      // o anterior fica pelo menos RETRATO_TROCA_MIN_S; o novo entra depois disso
      r.de = Math.max(r.de, ant.de + RETRATO_TROCA_MIN_S);
      ant.ate = r.de;
      if (r.ate - r.de < 1) continue;
    }
    out.push(r);
  }
  return out;
}

// 3.14: o "Seja um membro": as partes em que só o membro escolhido canta (as palavras dele sozinho, juntas quando
// seguidas por menos de 0,3 s; o mesmo de app/seja.py), e as entradas: a parte que vem depois de SUA_VEZ_S ou mais sem ele
export const SUA_VEZ_S = 2;
export function partesDe(lines: Line[], membro: string): [number, number][] {
  const out: [number, number][] = [];
  for (const l of lines) {
    const ws = l.text.split(/\s+/).filter(Boolean);
    const so = ws.map((_, k) => { const q = l.wordSingers?.[k] ?? l.singers ?? []; return q.length === 1 && q[0] === membro; });
    if (!so.some(Boolean)) continue;
    const tempos = l.words ?? ws.map(() => null);
    if (so.every(Boolean) && !tempos.some(Boolean)) { out.push([l.start, lineEnd(l)]); continue; }
    tempos.forEach((w, k) => { if (so[k] && w) out.push([w[0], w[w.length - 1]]); });
  }
  out.sort((a, b) => a[0] - b[0]);
  const juntas: [number, number][] = [];
  for (const [a, b] of out) {
    const u = juntas[juntas.length - 1];
    if (u && a - u[1] < 0.3) u[1] = Math.max(u[1], b);
    else juntas.push([a, b]);
  }
  return juntas;
}
export function entradas(lines: Line[], membro: string): number[] {
  const p = partesDe(lines, membro);
  return p.filter((x, k) => k === 0 || x[0] - p[k - 1][1] >= SUA_VEZ_S).map((x) => x[0]);
}
