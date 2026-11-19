// "O palco" (18/11/2026): o que dá vida ao vídeo, igual em todos os tipos.
// 19/11/2026 (o vídeo branco): saem a luz e o DANCE BREAK; ficam
//  - a capa do álbum, nas músicas sem membros, na faixa do alto;
//  - a contagem (3 pontos) antes de a voz entrar: no começo e depois de uma pausa longa;
//  - a abertura (título, artista e modo, só no começo) e o final (título e artista).
import { Img } from "remotion";

import { BRANCO, type Tema } from "./temas";

const hex = (c: string) => { const h = c.replace("#", ""); return [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)); };
const doHex = (rgb: number[]) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
// a mistura de cores pelos pesos (a luz passa de uma cor para outra junto com a troca de quem canta)
export function mistura(cores: string[], pesos: number[]): string | null {
  const total = pesos.reduce((a, b) => a + b, 0);
  if (!cores.length || total <= 0) return null;
  const acc = [0, 0, 0];
  cores.forEach((c, k) => hex(c).forEach((v, j) => (acc[j] += (v * pesos[k]) / total)));
  return doHex(acc);
}

// a cor da capa feita luz: viva e clara o bastante para acender o palco; uma capa sem cor (cinza, branco, preto) não serve
export function vivo(c: string | undefined): string | null {
  if (!c) return null;
  const [r, g, b] = hex(c).map((v) => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (s < 0.2) return null;
  let h = d === 0 ? 0 : mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const S = Math.max(s, 0.7), L = Math.max(l, 0.62), C = (1 - Math.abs(2 * L - 1)) * S, X = C * (1 - Math.abs(((h / 60) % 2) - 1)), m = L - C / 2;
  const [a, bb, cc] = h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X];
  return doHex([(a + m) * 255, (bb + m) * 255, (cc + m) * 255]);
}

// a força da luz (0 a 1): os graves da música naquele quadro, que o computador mede (song.energia, 0–100 por quadro); sem a
// medida, uma respiração lenta
export const forcaDe = (energia: number[] | undefined, frame: number, t: number) =>
  energia?.length ? Math.max(0, Math.min(1, (energia[Math.min(energia.length - 1, frame)] ?? 0) / 100)) : 0.55 + 0.15 * Math.sin(2 * Math.PI * 0.5 * t);

// sem membros (19/11/2026, o vídeo branco): a capa inteira, na altura toda da faixa do alto, no meio; as laterais lisas na
// cor principal da capa (song.paleta[0]): sem cortar nem esticar a capa
export const Capa = ({ src, cor }: { src?: string; cor?: string }) => (
  <div data-check="capa" style={{ position: "absolute", top: 0, left: 0, width: 1080, height: 720, background: cor ?? "#eceaf0", overflow: "hidden" }}>
    {src && <Img src={src} style={{ position: "absolute", top: 0, left: (1080 - 720) / 2, width: 720, height: 720, objectFit: "cover", boxShadow: "0 0 60px rgba(0,0,0,.18)" }} />}
  </div>
);

// a contagem antes de a voz entrar: 3 pontos que acendem um por segundo (3, 2, 1)
export const CONTAGEM_S = 3;
export const Contagem = ({ falta, cor, alinhar = "flex-start" }: { falta: number; cor: string; alinhar?: "flex-start" | "center" | "flex-end" }) => {
  if (falta <= 0 || falta > CONTAGEM_S) return null;
  const acesos = CONTAGEM_S - Math.floor(falta - 1e-6);   // 3 s antes: 1 aceso; 1 s antes: 3
  return (
    <div data-check="contagem" data-n={acesos} style={{ display: "flex", gap: 18, justifyContent: alinhar }}>
      {[0, 1, 2].map((k) => (
        <div key={k} style={{ width: 26, height: 26, borderRadius: "50%", background: k < acesos ? cor : BRANCO.apagada, transform: k === acesos - 1 ? "scale(1.25)" : undefined }} />
      ))}
    </div>
  );
};

// a abertura (19/11/2026): no começo, antes da primeira frase, no lugar da letra: a capa pequena (quando a faixa do alto
// não é a capa), o título, o artista e o modo (You & Me), com a contagem. Some quando a música começa: o título e o artista
// não ficam no vídeo depois disso
export const Abertura = ({ titulo, artista, modo, T, fonte, opacidade, falta, capa, cor }: { titulo: string; artista: string; modo?: string; T: Tema; fonte: string;
  opacidade: number; falta: number; capa?: string; cor: string }) => (
  <div data-check="intro" style={{ position: "absolute", top: 760, left: 80, width: 920, height: 690, display: "flex", flexDirection: "column", alignItems: "center",
    justifyContent: "center", textAlign: "center", gap: 14, opacity: opacidade, fontFamily: fonte, fontWeight: T.rom.peso, color: BRANCO.tinta }}>
    {capa && <Img data-check="capa-intro" src={capa} style={{ width: 230, height: 230, objectFit: "cover", borderRadius: 12, boxShadow: "0 14px 40px rgba(0,0,0,.2)", marginBottom: 16 }} />}
    <div style={{ fontSize: 96, lineHeight: 1.05, overflowWrap: "anywhere", textWrap: "balance" } as React.CSSProperties}>{titulo}</div>
    <div style={{ fontSize: 50, fontWeight: 700, color: BRANCO.han }}>{artista}</div>
    {modo && <div style={{ marginTop: 12, padding: "10px 36px", borderRadius: 999, background: BRANCO.me, color: "#fff", fontSize: 44 }}>{modo}</div>}
    <div style={{ marginTop: 24 }}><Contagem falta={falta} cor={cor} alinhar="center" /></div>
  </div>
);

// o final: só o título e o artista (nada de marca no vídeo)
export const Final = ({ titulo, artista, T, fonte, opacidade }: { titulo: string; artista: string; T: Tema; fonte: string; opacidade: number }) => (
  <div data-check="final" style={{ position: "absolute", top: 760, left: 80, width: 920, height: 690, display: "flex", flexDirection: "column", alignItems: "center",
    justifyContent: "center", textAlign: "center", opacity: opacidade, fontFamily: fonte, fontWeight: T.rom.peso, color: BRANCO.tinta }}>
    <div style={{ fontSize: 80, lineHeight: 1.05, overflowWrap: "anywhere" }}>{titulo}</div>
    <div style={{ fontSize: 46, marginTop: 14, fontWeight: 700, color: BRANCO.han }}>{artista}</div>
  </div>
);
