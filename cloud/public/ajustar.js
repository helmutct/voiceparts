// "Ajustar uma frase" (2.26): as contas, separadas da tela para poderem ser testadas.
// Um toque por palavra, no ritmo do cantor; cada toque vem um pouco depois do início da palavra (o fone, Bluetooth
// principalmente, e o reflexo). Esse atraso é medido antes, como nos jogos de ritmo: ela toca junto com 4 bipes de
// tempo conhecido. Medido em 08/11/2026 em 5 músicas: estimar o atraso pelos inícios de voz da própria frase errava
// demais (só 56–60% das palavras a menos de 0,08 s), porque uma frase tem poucas palavras e os inícios de voz são densos.

const MAX_ATRASO_S = 0.5;
const MIN_PALAVRA_S = 0.06;

// o atraso dela: a mediana de (toque − bipe mais próximo antes do toque); null se os toques não bateram com os bipes
export function atrasoDaCalibracao(toques, bipes) {
  const d = toques.map((t) => { const antes = bipes.filter((b) => b <= t + 0.05); return antes.length ? t - antes[antes.length - 1] : null; })
    .filter((x) => x !== null && x >= -0.05 && x <= MAX_ATRASO_S).sort((a, b) => a - b);
  if (d.length < Math.ceil(bipes.length * 0.75)) return null;
  return Math.max(0, d[Math.floor(d.length / 2)]);
}

// os começos das palavras: o toque menos o atraso, sempre em ordem, sem palavra de menos de 60 ms
export function comecos(toques, atraso) {
  const out = [];
  for (const t of toques) out.push(Math.max(t - atraso, out.length ? out[out.length - 1] + MIN_PALAVRA_S : 0));
  return out.map((x) => Math.round(x * 1000) / 1000);
}

// a frase `i` com as palavras nos começos dados; marcada por_ela, e nada antes da frase anterior
export function aplicar(song, i, inicio) {
  const s = structuredClone(song), l = s.lines[i], n = inicio.length;
  const antes = i > 0 ? s.lines[i - 1].start : 0;
  const c = inicio.map((x) => Math.max(x, antes + 0.001));
  const fim = Math.max(l.end, c[n - 1] + 0.3);
  l.words = c.map((x, k) => [x, k + 1 < n ? c[k + 1] : Math.max(x + MIN_PALAVRA_S, Math.min(fim, l.sungEnd ?? fim))]);
  l.start = c[0];
  l.end = Math.min(fim, s.duration);
  l.por_ela = true;
  return s;
}

// as outras frases com o mesmo texto (o refrão que repete)
export function iguais(song, i) {
  const t = song.lines[i].text.trim();
  return song.lines.map((l, j) => (j !== i && l.text.trim() === t ? j : -1)).filter((j) => j >= 0);
}

// o mesmo ritmo nas frases iguais: as palavras na mesma distância do começo de cada uma
export function copiar(song, i, js) {
  let s = song;
  const base = song.lines[i].words.map((w) => w[0] - song.lines[i].words[0][0]);
  for (const j of js) {
    const l = s.lines[j], zero = l.words?.[0]?.[0] ?? l.start;
    s = aplicar(s, j, base.map((d) => zero + d));
  }
  return s;
}

// as palavras que aparecem para tocar: a romanização de cada palavra, quando há uma para cada
export function palavrasNaTela(l) {
  const n = l.text.split(/\s+/).filter(Boolean).length;
  if (Array.isArray(l.romWords) && l.romWords.length === n) return l.romWords;
  const r = l.rom.split(/\s+/).filter(Boolean);
  return r.length === n ? r : l.text.split(/\s+/).filter(Boolean);
}
