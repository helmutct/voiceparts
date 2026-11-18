// "O palco" (18/11/2026): o que dá vida ao vídeo, igual em todos os tipos.
//  - A luz: desce do alto e se acende na cor de quem canta (a do membro, a do lado no You & Me, a da capa nas músicas sem
//    membros), indo até quem canta; pulsa de leve com os graves da música (a energia que o computador mede, por quadro).
//  - A capa do álbum, nas músicas sem membros, no lugar da fila.
//  - A contagem (3 pontos) antes de a voz entrar: no começo e depois de uma pausa longa.
//  - Os cartões: a abertura (título), o DANCE BREAK e o final.
import { Img } from "remotion";

import type { Tema } from "./temas";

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

export const Luz = ({ cor, x, forca, acesa }: { cor: string; x: number; forca: number; acesa: number }) => {
  const a = acesa * (0.55 + 0.45 * forca);
  const px = (x / 1080) * 100;
  const alfa = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");
  return (
    <div data-check="luz" data-cor={cor} style={{ position: "absolute", inset: 0, pointerEvents: "none",
      background: [
        // o feixe, do alto até o palco
        `radial-gradient(ellipse 34% 30% at ${px}% 2%, ${cor}${alfa(0.75 * a)}, ${cor}${alfa(0.26 * a)} 55%, transparent 100%)`,
        // o chão do palco aceso embaixo de quem canta
        `radial-gradient(ellipse 30% 7% at ${px}% 33%, ${cor}${alfa(0.45 * a)}, transparent 100%)`,
      ].join(", ") }} />
  );
};

// a capa do álbum no palco, flutuando devagar
export const Capa = ({ src, t, topo }: { src?: string; t: number; topo: number }) => {
  if (!src) return null;
  const lado = 300;
  return (
    <div data-check="capa" style={{ position: "absolute", top: topo, left: 540 - lado / 2, width: lado, height: lado, borderRadius: 28, overflow: "hidden",
      transform: `translateY(${Math.sin(t * 0.8) * 6}px)`, boxShadow: "0 24px 60px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.08)" }}>
      <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
    </div>
  );
};

// a contagem antes de a voz entrar: 3 pontos que acendem um por segundo (3, 2, 1)
export const CONTAGEM_S = 3;
export const Contagem = ({ falta, cor, alinhar = "flex-start" }: { falta: number; cor: string; alinhar?: "flex-start" | "center" | "flex-end" }) => {
  if (falta <= 0 || falta > CONTAGEM_S) return null;
  const acesos = CONTAGEM_S - Math.floor(falta - 1e-6);   // 3 s antes: 1 aceso; 1 s antes: 3
  return (
    <div data-check="contagem" data-n={acesos} style={{ display: "flex", gap: 18, justifyContent: alinhar }}>
      {[0, 1, 2].map((k) => (
        <div key={k} style={{ width: 26, height: 26, borderRadius: "50%", background: k < acesos ? cor : "rgba(255,255,255,.22)",
          boxShadow: k < acesos ? `0 0 18px ${cor}` : "none", transform: k === acesos - 1 ? "scale(1.25)" : undefined }} />
      ))}
    </div>
  );
};

const sombra = "0 0 2px #000, 0 4px 18px rgba(0,0,0,.65)";

// a abertura: o título grande, antes da primeira frase
// capa: a do álbum, ao lado do título (nas músicas de grupo, em que o palco é a fila de membros; nas outras, ela já está no palco)
export const Abertura = ({ titulo, artista, T, fonte, opacidade, falta, capa }: { titulo: string; artista: string; T: Tema; fonte: string; opacidade: number; falta: number; capa?: string }) => (
  <div data-check="intro" style={{ position: "absolute", top: 760, left: 80, width: 820, opacity: opacidade, fontFamily: fonte, fontWeight: T.rom.peso, textShadow: sombra }}>
    <div style={{ fontSize: 30, letterSpacing: 6, color: T.cheio }}>♪ VAMOS CANTAR</div>
    <div style={{ display: "flex", gap: 32, alignItems: "center", marginTop: 18 }}>
      {capa && <div data-check="capa" style={{ width: 190, height: 190, flex: "none", borderRadius: 24, overflow: "hidden", boxShadow: `0 18px 50px rgba(0,0,0,.55), 0 0 0 2px ${T.cheio}55` }}>
        <Img src={capa} style={{ width: "100%", height: "100%", objectFit: "cover" }} /></div>}
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: capa ? 68 : 76, lineHeight: 1.05, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflowWrap: "anywhere" }}>{titulo}</div>
        <div style={{ fontSize: 38, marginTop: 12, opacity: 0.8, fontWeight: 600 }}>{artista}</div>
      </div>
    </div>
    <div style={{ marginTop: 40 }}><Contagem falta={falta} cor={T.cheio} /></div>
  </div>
);

export const DanceBreak = ({ T, fonte, opacidade, pulso, falta }: { T: Tema; fonte: string; opacidade: number; pulso: number; falta: number }) => (
  <div data-check="dance" style={{ position: "absolute", top: 780, left: 80, width: 820, opacity: opacidade, fontFamily: fonte, fontWeight: T.rom.peso }}>
    <div style={{ fontSize: 112, lineHeight: 0.95, letterSpacing: 4, color: T.cheio, transform: `scale(${pulso})`, transformOrigin: "left center",
      textShadow: `0 0 28px ${T.cheio}88, ${sombra}` }}>DANCE<br />BREAK</div>
    <div style={{ marginTop: 40 }}><Contagem falta={falta} cor={T.cheio} /></div>
  </div>
);

export const Final = ({ titulo, artista, T, fonte, opacidade, recado }: { titulo: string; artista: string; T: Tema; fonte: string; opacidade: number; recado?: string }) => (
  <div data-check="final" style={{ position: "absolute", top: 780, left: 80, width: 820, opacity: opacidade, fontFamily: fonte, fontWeight: T.rom.peso, textShadow: sombra }}>
    <div style={{ fontSize: 84, lineHeight: 1, color: T.cheio, textShadow: `0 0 30px ${T.cheio}77, ${sombra}` }}>VOICEPARTS<br />ON STAGE</div>
    <div style={{ fontSize: 40, marginTop: 28 }}>{titulo}</div>
    <div style={{ fontSize: 30, marginTop: 6, opacity: 0.75, fontWeight: 600 }}>{artista}</div>
    {recado && <div style={{ fontSize: 40, marginTop: 36 }}>{recado}</div>}
  </div>
);
