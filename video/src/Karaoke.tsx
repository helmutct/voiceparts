import { loadFont as loadJua } from "@remotion/google-fonts/Jua";
import { loadFont as loadNunito } from "@remotion/google-fonts/Nunito";
import { AbsoluteFill, Audio, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";

const { fontFamily: nunito } = loadNunito("normal", { weights: ["900"] });
const { fontFamily: jua } = loadJua();

type Line = { start: number; end: number; text: string; rom: string; hasHangul: boolean };
export type Song = { artist: string; title: string; duration: number; lines: Line[] };
// os endereços vêm de fora: no render, arquivos locais; no celular, o R2
export type KaraokeProps = { song?: Song; audioUrl: string; backgroundUrl: string };

// o destaque vem um pouco antes da voz: o olho lê antes de cantar
const LEAD = 0.18;
// a frase aparece antes de começar a ser cantada
const SHOW_BEFORE = 0.9;
const FILL = "#ff5fa8";

const outline = "0 0 2px #000, 0 0 2px #000, 0 4px 18px rgba(0,0,0,.65)";

function currentLine(lines: Line[], t: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].start - SHOW_BEFORE <= t) idx = i;
    else break;
  }
  // numa pausa longa, a frase some 1 s depois de acabar
  if (idx >= 0 && t > lines[idx].end + 1 && (lines[idx + 1]?.start ?? Infinity) - lines[idx].end >= 4) return -1;
  return idx;
}

// cada palavra enche no seu pedaço do tempo (proporcional ao tamanho), então uma
// frase quebrada em duas linhas enche na ordem de leitura
const FillText = ({ text, progress, size, font }: { text: string; progress: number; size: number; font: string }) => {
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.reduce((n, w) => n + w.length, 0);
  let before = 0;
  return (
    <div style={{ fontFamily: font, fontSize: size, lineHeight: 1.15, textShadow: outline }}>
      {words.map((w, k) => {
        const p = Math.min(1, Math.max(0, (progress * total - before) / w.length));
        before += w.length;
        return (
          <span key={k} style={{ position: "relative", display: "inline-block", marginRight: "0.28em" }}>
            <span style={{ color: "#fff" }}>{w}</span>
            <span style={{ position: "absolute", inset: 0, color: FILL, clipPath: `inset(0 ${100 - p * 100}% 0 0)`, textShadow: "none" }}>
              {w}
            </span>
          </span>
        );
      })}
    </div>
  );
};

export const Karaoke = ({ song, audioUrl, backgroundUrl }: KaraokeProps) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  if (!song) return null;
  const t = frame / fps;
  const i = currentLine(song.lines, t);
  const line = i >= 0 ? song.lines[i] : undefined;
  const next = song.lines[i + 1];
  const progress = line
    ? interpolate(t + LEAD, [line.start, Math.max(line.end - 0.15, line.start + 0.2)], [0, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;
  const zoom = interpolate(frame, [0, durationInFrames], [1.05, 1.18]);
  // frase longa: no máximo 2 linhas, diminuindo a fonte (~40 letras cabem em 2 linhas a 72 px)
  const scale = line ? Math.min(1, Math.max(0.64, 40 / line.rom.length)) : 1;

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
            <FillText text={line.rom} progress={progress} size={Math.round(72 * scale)} font={nunito} />
            {line.hasHangul && (
              <div style={{ marginTop: 14 }}>
                <FillText text={line.text} progress={progress} size={Math.round(48 * Math.max(scale, 0.8))} font={jua} />
              </div>
            )}
          </>
        )}
        {next && (
          <div style={{ marginTop: 56, fontFamily: nunito, fontSize: 46, opacity: 0.5, textShadow: outline }}>{next.rom}</div>
        )}
      </div>

      <div style={{ position: "absolute", left: 70, right: 180, bottom: 470, height: 6, borderRadius: 3, background: "rgba(255,255,255,.25)" }}>
        <div style={{ width: `${(frame / durationInFrames) * 100}%`, height: "100%", borderRadius: 3, background: FILL }} />
      </div>
    </AbsoluteFill>
  );
};
