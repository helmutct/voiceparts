import { Player } from "@remotion/player";
import { createRoot } from "react-dom/client";
import { Karaoke, type Song } from "../src/Karaoke";

const FPS = 30;
const params = new URLSearchParams(location.search);
const base = params.get("musica") ?? "_teste/unforgiven";
// teste de sincronia: tocar a música original, com a voz
const audio = params.get("voz") === "1" ? "original.m4a" : "instrumental.m4a";
const files = `/files/musicas/${base}`;

const App = ({ song }: { song: Song }) => (
  <Player
    component={Karaoke}
    inputProps={{ song, audioUrl: `${files}/${audio}`, backgroundUrl: `${files}/fundo.jpg` }}
    durationInFrames={Math.ceil(song.duration * FPS)}
    fps={FPS}
    compositionWidth={1080}
    compositionHeight={1920}
    controls
    allowFullscreen
    clickToPlay
    acknowledgeRemotionLicense
    style={{ width: "100%", height: "100%" }}
  />
);

fetch(`${files}/song.json`)
  .then((r) => r.json())
  .then((song: Song) => createRoot(document.getElementById("app")!).render(<App song={song} />));
