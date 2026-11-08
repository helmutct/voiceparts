// A prévia dos ajustes (2.20): o mesmo componente do vídeo (Karaoke), desenhado no celular, com a letra mudando
// na hora. As telas de ajuste (2.8, 2.17, 2.26) montam a prévia num elemento e mandam o song.json novo a cada mudança.
// Uso: const p = Previa.montar(el, { song, audioUrl, backgroundUrl, tema }); p.atualizar(songNovo); p.tema("neon"); p.player()?.seekTo(quadro)
// Sem os botões do Remotion (pequenos demais para o dedo): um toque na prévia toca e pausa, e cada tela põe os seus
import { Player, type PlayerRef } from "@remotion/player";
import { createRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Karaoke, type Song } from "../src/Karaoke";
import { TEMAS } from "../src/temas";

export const FPS = 30;
type Opts = { song: Song; audioUrl: string; backgroundUrl: string; tema?: string };

function montar(el: HTMLElement, opts: Opts) {
  const ref = createRef<PlayerRef>();
  let trocar: (s: Song) => void = () => {};
  let trocarTema: (t: string) => void = () => {};
  // o tema de agora fica guardado fora do React: a resposta da nuvem pode chegar antes do primeiro desenho
  let atual = opts.tema;
  const mudarTema = (t: string) => { atual = t; trocarTema(t); };
  const App = () => {
    const [song, setSong] = useState(opts.song);
    const [tema, setTema] = useState(() => atual);
    trocar = setSong;
    trocarTema = setTema;
    return (
      <Player ref={ref} component={Karaoke} inputProps={{ song, audioUrl: opts.audioUrl, backgroundUrl: opts.backgroundUrl, tema }}
        durationInFrames={Math.ceil(song.duration * FPS)} fps={FPS} compositionWidth={1080} compositionHeight={1920}
        clickToPlay acknowledgeRemotionLicense style={{ width: "100%", height: "100%" }} />
    );
  };
  createRoot(el).render(<App />);
  // 5.2: sem tema dado, o salvo na nuvem, para todas as telas de ajuste mostrarem a letra como o vídeo vai sair;
  // trocar o tema (p.tema) muda a prévia na hora, e a escolha dela vale mais que a resposta que chegar depois
  let escolhido = opts.tema !== undefined;
  if (!escolhido) fetch("/api/tema", { cache: "no-store" }).then((r) => r.json()).then((d) => { if (!escolhido && d.tema) mudarTema(d.tema); }).catch(() => {});
  return { atualizar: (s: Song) => trocar(s), tema: (t: string) => { escolhido = true; mudarTema(t); }, player: () => ref.current, FPS };
}

// os temas, para as telas mostrarem os nomes
const temas = Object.fromEntries(Object.entries(TEMAS).map(([id, t]) => [id, { nome: t.nome, cheio: t.cheio, base: t.base, fonte: t.rom.familia }]));
(window as unknown as { Previa: unknown }).Previa = { montar, FPS, temas };
