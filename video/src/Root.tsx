import { Composition, staticFile } from "remotion";
import { Karaoke, type KaraokeProps } from "./Karaoke";

const FPS = 30;
const FOLDER = "_teste/unforgiven";

export const Root = () => (
  <Composition
    id="Karaoke"
    component={Karaoke}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={FPS * 10}
    defaultProps={{ audioUrl: staticFile(`${FOLDER}/instrumental.m4a`), backgroundUrl: staticFile(`${FOLDER}/fundo.jpg`) } satisfies KaraokeProps}
    calculateMetadata={async ({ props }) => {
      const song = await fetch(staticFile(`${FOLDER}/song.json`)).then((r) => r.json());
      return { durationInFrames: Math.ceil(song.duration * FPS), props: { ...props, song } };
    }}
  />
);
