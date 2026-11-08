// A prévia dos ajustes (2.20): o mesmo componente do vídeo (Karaoke), desenhado no celular, com a letra mudando
// na hora. As telas de ajuste (2.8, 2.17, 2.26) montam a prévia num elemento e mandam o song.json novo a cada mudança.
// Uso: const p = Previa.montar(el, { song, audioUrl, backgroundUrl }); p.atualizar(songNovo); p.player()?.seekTo(quadro)
// Sem os botões do Remotion (pequenos demais para o dedo): um toque na prévia toca e pausa, e cada tela põe os seus
import { Player, type PlayerRef } from "@remotion/player";
import { createRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Karaoke, type Song } from "../src/Karaoke";

export const FPS = 30;
type Opts = { song: Song; audioUrl: string; backgroundUrl: string };

function montar(el: HTMLElement, opts: Opts) {
  const ref = createRef<PlayerRef>();
  let trocar: (s: Song) => void = () => {};
  const App = () => {
    const [song, setSong] = useState(opts.song);
    trocar = setSong;
    return (
      <Player ref={ref} component={Karaoke} inputProps={{ song, audioUrl: opts.audioUrl, backgroundUrl: opts.backgroundUrl }}
        durationInFrames={Math.ceil(song.duration * FPS)} fps={FPS} compositionWidth={1080} compositionHeight={1920}
        clickToPlay acknowledgeRemotionLicense style={{ width: "100%", height: "100%" }} />
    );
  };
  createRoot(el).render(<App />);
  return { atualizar: (s: Song) => trocar(s), player: () => ref.current, FPS };
}

(window as unknown as { Previa: unknown }).Previa = { montar, FPS };
