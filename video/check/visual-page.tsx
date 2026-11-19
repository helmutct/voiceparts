// Página do teste visual (1.21): o componente real do vídeo, em 1080×1920, sem som,
// com uma função que leva a um quadro e mede os blocos de texto na tela.
import { Player, type PlayerRef } from "@remotion/player";
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { Karaoke, type Song } from "../src/Karaoke";
import { tema } from "../src/temas";

declare global {
  interface Window {
    __SONG: Song;
    __measure: (frame: number) => Promise<Record<string, { top: number; bottom: number; left: number; right: number; height: number; fontSize: number; rows: number }>>;
    __glyphs: (text: string, fonts: string[]) => string[];
    __BG?: string;
    __TEMA?: string;
    __CAPA?: string;
    __DUETO?: { voiceparts: string; you: string; lados: Record<string, "voiceparts" | "you">; fotos?: { voiceparts?: string; you?: string } };
    __temaFontes: { rom: string[]; hangul: string[] };
    __diff: (a: string, b: string) => Promise<number>;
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
    inputProps={{ song: window.__SONG, audioUrl: SILENCE, backgroundUrl: window.__BG ?? PIXEL, tema: window.__TEMA, capaUrl: window.__CAPA, dueto: window.__DUETO }}
    durationInFrames={Math.ceil(window.__SONG.duration * FPS)}
    fps={FPS}
    compositionWidth={1080}
    compositionHeight={1920}
    style={{ width: 1080, height: 1920 }}
    acknowledgeRemotionLicense
  />,
);

// 5.2: as fontes do tema, para a conferência dos caracteres (o que a fonte do tema não tem vem da Nunito)
const T = tema(window.__TEMA);
window.__temaFontes = { rom: [T.rom.familia, "Nunito"], hangul: [T.hangul, T.rom.familia, "Nunito"] };

window.__measure = async (frame) => {
  ref.current!.seekTo(frame);
  await new Promise((r) => setTimeout(r, 60));
  await document.fonts.ready;
  const out: Awaited<ReturnType<typeof window.__measure>> = {};
  document.querySelectorAll<HTMLElement>("[data-check]").forEach((el) => {
    const r = el.getBoundingClientRect();
    // linhas = posições verticais distintas das palavras (a altura do bloco engana com inline-block)
    // pela posição de layout (offsetTop), que ignora o deslocamento da palavra cantada que sobe (5.11)
    const tops = new Set([...el.children].map((c) => (c as HTMLElement).offsetTop));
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

// diferença média (0–255) entre duas imagens, reduzidas a 180×320 para o ruído da compressão não contar (1.34)
window.__diff = async (a, b) => {
  const load = (src: string) => new Promise<HTMLImageElement>((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = src; });
  const px = async (src: string) => {
    const c = document.createElement("canvas"); c.width = 180; c.height = 320;
    const ctx = c.getContext("2d")!; ctx.drawImage(await load(src), 0, 0, 180, 320);
    return ctx.getImageData(0, 0, 180, 320).data;
  };
  const [x, y] = await Promise.all([px(a), px(b)]);
  let sum = 0;
  for (let i = 0; i < x.length; i += 4) sum += Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]);
  return sum / ((x.length / 4) * 3);
};
