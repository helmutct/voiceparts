import { Composition, staticFile } from "remotion";
import { Karaoke, type KaraokeProps } from "./Karaoke";

const FPS = 30;

export const Root = () => (
  <Composition
    id="Karaoke"
    component={Karaoke}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={FPS * 10}
    defaultProps={{ folder: "_teste/unforgiven" } satisfies KaraokeProps}
    calculateMetadata={async ({ props }) => {
      const song = await fetch(staticFile(`${props.folder}/song.json`)).then((r) => r.json());
      return { durationInFrames: Math.ceil(song.duration * FPS), props: { ...props, song } };
    }}
  />
);
