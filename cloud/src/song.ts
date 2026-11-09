// O formato do `song.json` (1.1) conferido na nuvem antes de gravar um ajuste (2.20). É a mesma regra de
// `app/song.py`, nas partes que um ajuste pode estragar; o PC confere de novo, inteiro, antes de renderizar.

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const MAX_OFFSET_S = 30;
const ROUNDING_S = 0.01;

export function problemas(song: any): string[] {
  const out: string[] = [];
  if (!song || typeof song !== "object") return ["não é um song.json"];
  for (const k of ["artist", "title"]) if (typeof song[k] !== "string" || !song[k]) out.push(`falta ${k}`);
  if (!num(song.duration) || song.duration <= 0) out.push("duration inválida");
  if ("lyrics_offset" in song && !(num(song.lyrics_offset) && Math.abs(song.lyrics_offset) <= MAX_OFFSET_S)) out.push(`lyrics_offset fora de ±${MAX_OFFSET_S} s`);
  // 5.1: o fundo do vídeo, o MV ou a capa
  if (!["mv", "capa"].includes(song.fundo ?? "capa") || ("mv_offset" in song && !num(song.mv_offset))) out.push("fundo deve ser mv ou capa, com mv_offset em segundos");
  const lines = song.lines;
  if (!Array.isArray(lines) || !lines.length) return [...out, "sem frases"];
  let antes = -Infinity;
  lines.forEach((l: any, i: number) => {
    if (!(num(l?.start) && num(l?.end) && typeof l.text === "string" && l.text.trim() && typeof l.rom === "string" && typeof l.hasHangul === "boolean")) {
      out.push(`frase ${i}: faltam start, end, text, rom ou hasHangul`);
      return;
    }
    if (l.end <= l.start) out.push(`frase ${i}: termina antes de começar`);
    if (l.start < antes - ROUNDING_S) out.push(`frase ${i}: começa antes da anterior`);
    if (l.start < -ROUNDING_S || (num(song.duration) && l.end > song.duration + ROUNDING_S)) out.push(`frase ${i}: fora do áudio`);
    antes = l.start;
    const n = l.text.split(/\s+/).filter(Boolean).length;
    if (!Array.isArray(l.words) || l.words.length !== n) out.push(`frase ${i}: tempos de palavras para ${n} palavras`);
    else if (l.words.some((w: any) => w !== null && !(Array.isArray(w) && (w.length === 2 || w.length === 3) && w.every(num)
      && w.every((v: number, k: number) => k === 0 || v >= w[k - 1] - ROUNDING_S)))) out.push(`frase ${i}: palavra com tempo inválido`);
    if ("romWords" in l && !(Array.isArray(l.romWords) && l.romWords.length === n && l.romWords.every((r: unknown) => typeof r === "string" && r)))
      out.push(`frase ${i}: romWords precisa de uma romanização por palavra (${n})`);
    // 3.6: quem canta. O número de palavras não é conferido aqui: um ajuste de texto pode mudá-lo, e o PC refaz quem
    // canta depois de aplicar o ajuste (e confere tudo antes de gravar)
    const ids = (x: unknown) => Array.isArray(x) && x.length > 0 && x.every((y) => typeof y === "string" && y);
    if ("singers" in l && !ids(l.singers)) out.push(`frase ${i}: singers precisa ser uma lista de ids`);
    if ("wordSingers" in l && !(Array.isArray(l.wordSingers) && l.wordSingers.every(ids))) out.push(`frase ${i}: wordSingers precisa ser uma lista de ids por palavra`);
  });
  return out;
}
