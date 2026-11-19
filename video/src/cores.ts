// Cores legíveis (3.5): a cor de um membro escura demais para o fundo da letra é clareada só na letra, mantendo o
// tom, até o contraste de 4,5:1 (WCAG AA). O perfil do grupo continua com a cor original.
// O fundo de referência: a camada escura do vídeo (rgba(10,6,18,.72)) sobre uma capa de brilho médio.

export const FUNDO_LETRA = "#2a2831";
export const CONTRASTE_MIN = 4.5;

const canal = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
export const luminancia = (hex: string) => { const [r, g, b] = rgb(hex).map(canal); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contraste = (a: string, b: string) => { const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

function hsl(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hex([h, s, l]: [number, number, number]): string {
  const f = (n: number) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return "#" + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
}

// 19/11/2026 (o vídeo branco): a cor como ela aparece sobre o branco: a mesma, se já se lê; senão, o mesmo tom, mais
// escura, até `alvo` (4,5:1 no texto; 3:1 numa borda)
export function escuro(cor: string, alvo = CONTRASTE_MIN, fundo = "#ffffff"): string {
  if (contraste(cor, fundo) >= alvo) return cor.toLowerCase();
  const [h, s, l] = hsl(cor);
  for (let x = l; x >= 0; x -= 0.01) {
    const c = hex([h, s, Math.max(0, x)]);
    if (contraste(c, fundo) >= alvo) return c;
  }
  return "#000000";
}

// a cor como ela aparece na letra: a mesma, se já se lê; senão, o mesmo tom, mais clara, até se ler
export function legivel(cor: string, fundo = FUNDO_LETRA): string {
  if (contraste(cor, fundo) >= CONTRASTE_MIN) return cor.toLowerCase();
  const [h, s, l] = hsl(cor);
  for (let x = l; x <= 1; x += 0.01) {
    const c = hex([h, s, Math.min(1, x)]);
    if (contraste(c, fundo) >= CONTRASTE_MIN) return c;
  }
  return "#ffffff";
}
