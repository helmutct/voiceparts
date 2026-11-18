import { AbsoluteFill, Composition, staticFile } from "remotion";
import { Karaoke, type KaraokeProps } from "./Karaoke";

const FPS = 30;

// pasta da música em public/ e qual áudio usar ("instrumental" ou "original"); o tema (5.2) vem nas props do render
type RenderProps = KaraokeProps & { folder: string; audio: string };

const defaults: RenderProps = { folder: "_teste/unforgiven", audio: "instrumental", audioUrl: "", backgroundUrl: "" };

// 5.1: com o MV casando com a música inteira, o fundo é ele (fundo.mp4, já cortado no começo da música)

const metadata = async ({ props }: { props: RenderProps }) => {
  const song = await fetch(staticFile(`${props.folder}/song.json`)).then((r) => r.json());
  // a capa do álbum (o palco das músicas sem membros), se o computador já a recortou
  const temCapa = await fetch(staticFile(`${props.folder}/capa.jpg`), { method: "HEAD" }).then((r) => r.ok).catch(() => false);
  return {
    durationInFrames: Math.ceil(song.duration * FPS),
    props: {
      ...props,
      song,
      audioUrl: staticFile(`${props.folder}/${props.audio}.m4a`),
      backgroundUrl: staticFile(`${props.folder}/fundo.jpg`),
      capaUrl: temCapa ? staticFile(`${props.folder}/capa.jpg`) : undefined,
      backgroundVideoUrl: song.fundo === "mv" ? staticFile(`${props.folder}/fundo.mp4`) : undefined,
    },
  };
};

// o vídeo do celular: o mesmo desenho de 1080×1920, reduzido para 720×1280
const KaraokeRender = (props: RenderProps) => <Karaoke {...props} />;

const KaraokeCelular = (props: RenderProps) => (
  <AbsoluteFill style={{ width: 1080, height: 1920, transform: "scale(0.6666667)", transformOrigin: "top left" }}>
    <Karaoke {...props} />
  </AbsoluteFill>
);

export const Root = () => (
  <>
    <Composition id="Karaoke" component={KaraokeRender} width={1080} height={1920} fps={FPS} durationInFrames={FPS * 10}
      defaultProps={defaults} calculateMetadata={metadata} />
    <Composition id="KaraokeCelular" component={KaraokeCelular} width={720} height={1280} fps={FPS} durationInFrames={FPS * 10}
      defaultProps={defaults} calculateMetadata={metadata} />
  </>
);
