import { loadFont as loadJua } from "@remotion/google-fonts/Jua";
import { loadFont as loadNunito } from "@remotion/google-fonts/Nunito";
import { measureText } from "@remotion/layout-utils";
import { useEffect, useState } from "react";
import { AbsoluteFill, Audio, Img, continueRender, delayRender, interpolate, useCurrentFrame, useVideoConfig } from "remotion";

const nunitoFont = loadNunito("normal", { weights: ["900"] });
const juaFont = loadJua();
const { fontFamily: nunito } = nunitoFont;
const { fontFamily: jua } = juaFont;
// o measureText guarda a primeira medida: medir antes de a fonte carregar dava a largura da
// fonte de reserva, a fonte não diminuía o bastante e a frase ia para 3 linhas (1.27)
const fontsReady = Promise.all([nunitoFont.waitUntilDone(), juaFont.waitUntilDone()]);
// o que a Jua não tem (letras acentuadas, ex.: "é") vem da Nunito, não de uma fonte do sistema
const HANGUL_FONT = `${jua}, ${nunito}`;

import { currentLine, wordProgress, type Line } from "./timing";

// lyrics_offset (2.8): positivo atrasa a letra; a posição da letra é a do áudio menos ele
export type Song = { artist: string; title: string; duration: number; lines: Line[]; lyrics_offset?: number };
// os endereços vêm de fora: no render, arquivos locais; no celular, o R2
export type KaraokeProps = { song?: Song; audioUrl: string; backgroundUrl: string };

const FILL = "#ff5fa8";

const outline = "0 0 2px #000, 0 0 2px #000, 0 4px 18px rgba(0,0,0,.65)";

// espaço entre palavras (margem à direita de cada palavra)
const GAP_EM = 0.28;

// uma palavra pode quebrar depois de um hífen ("ringdingdong-ringdingdong"): cada pedaço é
// uma caixa; sem isso uma palavra enorme não cabe em 2 linhas nem com a fonte pela metade
const pieces = (word: string) => word.split(/(?<=-)/);

// cada palavra enche no tempo em que é cantada (timing.ts), então uma frase
// quebrada em duas linhas enche na ordem de leitura e no ritmo do cantor
const FillText = ({ text, progress, size, font, role }: { text: string; progress: number[]; size: number; font: string; role: string }) => {
  const words = text.split(/\s+/).filter(Boolean);
  // a romanização pode ter outro número de palavras que o Hangul: aí enche pela média
  const avg = progress.length ? progress.reduce((a, b) => a + b, 0) / progress.length : 0;
  const total = words.reduce((n, w) => n + w.length, 0);
  let before = 0;
  return (
    <div data-check={role} style={{ fontFamily: font, fontSize: size, lineHeight: 1.15, textShadow: outline }}>
      {words.flatMap((w, k) => {
        const p = words.length === progress.length ? progress[k] : Math.min(1, Math.max(0, (avg * total - before) / w.length));
        before += w.length;
        const parts = pieces(w);
        let done = 0;
        return parts.map((part, j) => {
          // cada pedaço enche na sua parte do tempo da palavra
          const pp = Math.min(1, Math.max(0, (p * w.length - done) / part.length));
          done += part.length;
          return (
            <span key={`${k}-${j}`} style={{ position: "relative", display: "inline-block", marginRight: j === parts.length - 1 ? `${GAP_EM}em` : 0 }}>
              <span style={{ color: "#fff" }}>{part}</span>
              <span style={{ position: "absolute", inset: 0, color: FILL, clipPath: `inset(0 ${100 - pp * 100}% 0 0)`, textShadow: "none" }}>
                {part}
              </span>
            </span>
          );
        });
      })}
    </div>
  );
};

// largura útil da letra na área segura (x de 70 a 900, 1.10)
const TEXT_WIDTH = 830;

// quantas linhas o texto ocupa a este tamanho, com as mesmas caixas e margens do FillText
function rowsAt(text: string, fontFamily: string, fontSize: number, fontWeight: string): number {
  let rows = 1, x = 0;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const parts = pieces(w);
    parts.forEach((part, j) => {
      // arredondado para cima: o navegador quebra a linha um pouco antes da conta exata (1.45)
      const ww = Math.ceil(measureText({ text: part, fontFamily, fontSize, fontWeight }).width + (j === parts.length - 1 ? GAP_EM * fontSize : 0)) + 1;
      if (x > 0 && x + ww > TEXT_WIDTH) { rows++; x = 0; }
      x += ww;
    });
  }
  return rows;
}

// a maior escala (até 1) em que o texto cabe em 2 linhas; no mínimo 0,5
function fitScale(text: string, fontFamily: string, base: number, fontWeight: string): number {
  for (let s = 1; s > 0.5; s -= 0.04) if (rowsAt(text, fontFamily, Math.round(base * s), fontWeight) <= 2) return s;
  return 0.5;
}

export const Karaoke = ({ song, audioUrl, backgroundUrl }: KaraokeProps) => {
  const [ready, setReady] = useState(false);
  const [handle] = useState(() => delayRender("fontes da letra"));
  useEffect(() => {
    fontsReady.then(() => { setReady(true); continueRender(handle); });
  }, [handle]);
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  if (!song || !ready) return null;
  const t = frame / fps - (song.lyrics_offset ?? 0);
  const i = currentLine(song.lines, t);
  const line = i >= 0 ? song.lines[i] : undefined;
  const next = song.lines[i + 1];
  const progress = line ? wordProgress(line, t) : [];
  const zoom = interpolate(frame, [0, durationInFrames], [1.05, 1.18]);
  // frase longa: no máximo 2 linhas, diminuindo a fonte até caber (medindo a largura real)
  const scale = line ? fitScale(line.rom, nunito, 72, "900") : 1;

  return (
    <AbsoluteFill style={{ backgroundColor: "#120c1c", color: "#fff" }}>
      <Img src={backgroundUrl} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom})` }} />
      {/* fundo sempre escuro, seja qual for a capa: a letra precisa ser legível */}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(10,6,18,.55) 0%, rgba(10,6,18,.72) 40%, rgba(10,6,18,.72) 70%, rgba(10,6,18,.55) 100%)" }} />
      <Audio src={audioUrl} />

      <div style={{ position: "absolute", top: 260, left: 70, right: 180, fontFamily: nunito, fontSize: 34, letterSpacing: 4, opacity: 0.85 }}>
        {song.title.toUpperCase()} · {song.artist.toUpperCase()}
      </div>
      <div style={{ position: "absolute", top: 310, left: 70, fontFamily: nunito, fontSize: 26, letterSpacing: 6, color: FILL }}>VOICEPARTS ON STAGE</div>

      <div style={{ position: "absolute", top: 760, left: 70, right: 180, textAlign: "left" }}>
        {line && (
          <>
            <FillText role="rom" text={line.rom} progress={progress} size={Math.round(72 * scale)} font={nunito} />
            {line.hasHangul && (
              <div style={{ marginTop: 14 }}>
                <FillText role="hangul" text={line.text} progress={progress} size={Math.round(48 * fitScale(line.text, jua, 48, "400"))} font={HANGUL_FONT} />
              </div>
            )}
          </>
        )}
        {next && (
          <div data-check="next" style={{ marginTop: 56, fontFamily: nunito, fontSize: 46, opacity: 0.5, textShadow: outline }}>{next.rom}</div>
        )}
      </div>

      <div style={{ position: "absolute", left: 70, right: 180, bottom: 470, height: 6, borderRadius: 3, background: "rgba(255,255,255,.25)" }}>
        <div style={{ width: `${(frame / durationInFrames) * 100}%`, height: "100%", borderRadius: 3, background: FILL }} />
      </div>
    </AbsoluteFill>
  );
};
