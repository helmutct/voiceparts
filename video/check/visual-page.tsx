// Página do teste visual (1.21): o componente real do vídeo, em 1080×1920, sem som,
// com uma função que leva a um quadro e mede os blocos de texto na tela.
import { Player, type PlayerRef } from "@remotion/player";
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { Karaoke, type Song } from "../src/Karaoke";

declare global {
  interface Window {
    __SONG: Song;
    __measure: (frame: number) => Promise<Record<string, { top: number; bottom: number; left: number; right: number; height: number; fontSize: number; rows: number }>>;
    __glyphs: (text: string, fonts: string[]) => string[];
  }
}

const FPS = 30;
const ref = createRef<PlayerRef>();
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";

createRoot(document.getElementById("app")!).render(
  <Player
    ref={ref}
    component={Karaoke}
    inputProps={{ song: window.__SONG, audioUrl: SILENCE, backgroundUrl: PIXEL }}
    durationInFrames={Math.ceil(window.__SONG.duration * FPS)}
    fps={FPS}
    compositionWidth={1080}
    compositionHeight={1920}
    style={{ width: 1080, height: 1920 }}
    acknowledgeRemotionLicense
  />,
);

window.__measure = async (frame) => {
  ref.current!.seekTo(frame);
  await new Promise((r) => setTimeout(r, 60));
  await document.fonts.ready;
  const out: Awaited<ReturnType<typeof window.__measure>> = {};
  document.querySelectorAll<HTMLElement>("[data-check]").forEach((el) => {
    const r = el.getBoundingClientRect();
    // linhas = posições verticais distintas das palavras (a altura do bloco engana com inline-block)
    const tops = new Set([...el.children].map((c) => Math.round((c as HTMLElement).getBoundingClientRect().top)));
    out[el.dataset.check!] = { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height,
      fontSize: parseFloat(getComputedStyle(el).fontSize), rows: el.children.length ? tops.size : 1 };
  });
  return out;
};

// caracteres que nenhuma das fontes tem: com cada fonte, a largura é igual à das fontes do sistema
window.__glyphs = (text, fonts) => {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const missing: string[] = [];
  for (const ch of new Set([...text].filter((c) => c.trim()))) {
    const w = (f: string) => { ctx.font = `72px ${f}`; return ctx.measureText(ch).width; };
    const has = (font: string) => !(w(`'${font}', monospace`) === w("monospace") && w(`'${font}', serif`) === w("serif"));
    if (!fonts.some(has)) missing.push(ch);
  }
  return missing;
};
