// Quando cada frase aparece, enche e sai da tela. O player, o render e o teste
// automático (check/tela.ts) usam este mesmo código.

export type Line = {
  start: number;
  // fim estimado (início da próxima, limitado a 6 s)
  end: number;
  // fim do canto medido no áudio, quando confiável
  sungEnd?: number;
  text: string;
  rom: string;
  hasHangul: boolean;
};

// o destaque vem um pouco antes da voz: o olho lê antes de cantar
export const LEAD = 0.18;
// depois de uma pausa, a frase aparece com esta antecedência
export const SHOW_BEFORE = 0.9;
// numa pausa longa, a frase sai da tela este tempo depois de acabar
export const HIDE_AFTER = 1.0;
export const LONG_GAP = 4;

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

// quanto da frase já foi cantado (0 a 1), com o LEAD
export function lineProgress(l: Line, t: number): number {
  const a = l.start;
  const b = Math.max(lineEnd(l) - 0.05, a + 0.2);
  return Math.min(1, Math.max(0, (t + LEAD - a) / (b - a)));
}
