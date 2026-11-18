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

// 3.10: o nome do perfil do grupo, igual ao do PC (grupo.slug)
export const grupoSlug = (nome: string) => nome.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "grupo";
type Perfil = { editado?: string; members: { id: string; color: string; photo?: string; foto_nova?: string }[] };
// a cor e a foto trocadas na tela do grupo valem na prévia na hora (o vídeo, no próximo que o PC fizer)
export function comGrupo(song: Song, perfil?: Perfil | null): Song {
  if (!perfil || !song.members?.length) return song;
  const por = new Map(perfil.members.map((m) => [m.id, m]));
  return { ...song, members: song.members.map((m) => {
    const p = por.get(m.id);
    if (!p) return m;
    const photo = p.foto_nova ? `/files/${p.foto_nova}` : p.photo ? `/files/grupos/${p.photo}?v=${encodeURIComponent(p.editado ?? "")}` : m.photo;
    return { ...m, color: p.color, photo };
  }) };
}
type Opts = { song: Song; audioUrl: string; backgroundUrl: string; tema?: string };

function montar(el: HTMLElement, opts: Opts) {
  const ref = createRef<PlayerRef>();
  let trocar: (s: Song) => void = () => {};
  let perfil: Perfil | null = null, ultima = opts.song;
  let trocarTema: (t: string) => void = () => {};
  // o tema de agora fica guardado fora do React: a resposta da nuvem pode chegar antes do primeiro desenho
  let atual = opts.tema;
  const mudarTema = (t: string) => { atual = t; trocarTema(t); };
  const App = () => {
    const [song, setSong] = useState(() => comGrupo(opts.song, perfil));
    const [tema, setTema] = useState(() => atual);
    // 18/11/2026: a capa do álbum (o palco das músicas sem membros), se a nuvem tiver
    const [capaUrl, setCapa] = useState<string | undefined>(undefined);
    useState(() => { const c = opts.backgroundUrl.replace(/fundo\.jpg$/, "capa.jpg"); fetch(c, { method: "HEAD" }).then((r) => r.ok && setCapa(c)).catch(() => {}); return 0; });
    trocar = (s) => { ultima = s; setSong(comGrupo(s, perfil)); };
    trocarTema = setTema;
    return (
      <Player ref={ref} component={Karaoke} inputProps={{ song, audioUrl: opts.audioUrl, backgroundUrl: opts.backgroundUrl, capaUrl, tema }}
        durationInFrames={Math.ceil(song.duration * FPS)} fps={FPS} compositionWidth={1080} compositionHeight={1920}
        clickToPlay acknowledgeRemotionLicense style={{ width: "100%", height: "100%" }} />
    );
  };
  createRoot(el).render(<App />);
  // 5.2: sem tema dado, o salvo na nuvem, para todas as telas de ajuste mostrarem a letra como o vídeo vai sair;
  // trocar o tema (p.tema) muda a prévia na hora, e a escolha dela vale mais que a resposta que chegar depois
  let escolhido = opts.tema !== undefined;
  if (!escolhido) fetch("/api/tema", { cache: "no-store" }).then((r) => r.json()).then((d) => { if (!escolhido && d.tema) mudarTema(d.tema); }).catch(() => {});
  if (opts.song.members?.length) fetch(`/api/grupos/${grupoSlug(opts.song.artist)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
    .then((p) => { if (p) { perfil = p; trocar(ultima); } }).catch(() => {});
  return { atualizar: (s: Song) => trocar(s), tema: (t: string) => { escolhido = true; mudarTema(t); }, player: () => ref.current, FPS };
}

// os temas, para as telas mostrarem os nomes
const temas = Object.fromEntries(Object.entries(TEMAS).map(([id, t]) => [id, { nome: t.nome, cheio: t.cheio, base: t.base, fonte: t.rom.familia }]));
(window as unknown as { Previa: unknown }).Previa = { montar, FPS, temas };
