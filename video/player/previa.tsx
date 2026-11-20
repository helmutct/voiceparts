// A prévia dos ajustes (2.20): o mesmo componente do vídeo (Karaoke), desenhado no celular, com a letra mudando
// na hora. As telas de ajuste (2.8, 2.17, 2.26) montam a prévia num elemento e mandam o song.json novo a cada mudança.
// Uso: const p = Previa.montar(el, { song, audioUrl, pasta, tema }); p.atualizar(songNovo); p.tema("neon"); p.player()?.seekTo(quadro)
// 19/11/2026 (as fotos do vídeo): { capaUrl, dueto, loop, mudo, autoPlay, perfil } também; p.perfil(perfil) troca o perfil do
// grupo, p.fotos({ <membro>: url }) mostra uma foto na hora (a que ela acabou de escolher), p.capa(url) e p.dueto(d)
// Sem os botões do Remotion (pequenos demais para o dedo): um toque na prévia toca e pausa, e cada tela põe os seus
import { Player, type PlayerRef } from "@remotion/player";
import { createRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Karaoke, type Song } from "../src/Karaoke";
import type { Dueto } from "../src/dueto";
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
    const photo = p.foto_nova ? `/files/${p.foto_nova}` : p.photo ? `/files/grupos/${p.photo}?v=${encodeURIComponent(perfil.editado ?? "")}` : m.photo;
    return { ...m, color: p.color, photo };
  }) };
}
// pasta: o endereço da pasta da música (as fotos dos membros e a capa.jpg ficam nela)
type Opts = { song: Song; audioUrl: string; pasta?: string; tema?: string; capaUrl?: string; dueto?: Dueto; loop?: boolean; mudo?: boolean; autoPlay?: boolean;
  perfil?: Perfil | null };
// uma foto por membro, por cima do perfil (a que ela acabou de escolher, antes de a nuvem responder)
const comFotos = (song: Song, fotos: Record<string, string>): Song =>
  !song.members?.length || !Object.keys(fotos).length ? song : { ...song, members: song.members.map((m) => (fotos[m.id] ? { ...m, photo: fotos[m.id] } : m)) };

function montar(el: HTMLElement, opts: Opts) {
  const ref = createRef<PlayerRef>();
  let trocar: (s: Song) => void = () => {};
  let perfil: Perfil | null = opts.perfil ?? null, ultima = opts.song, fotos: Record<string, string> = {};
  const montada = (s: Song) => comFotos(comGrupo(s, perfil), fotos);
  let trocarCapa: (u?: string) => void = () => {}, trocarDueto: (d?: Dueto) => void = () => {};
  let capaAtual = opts.capaUrl, duetoAtual = opts.dueto;
  let trocarTema: (t: string) => void = () => {};
  // o tema de agora fica guardado fora do React: a resposta da nuvem pode chegar antes do primeiro desenho
  let atual = opts.tema;
  const mudarTema = (t: string) => { atual = t; trocarTema(t); };
  const App = () => {
    const [song, setSong] = useState(() => montada(opts.song));
    const [tema, setTema] = useState(() => atual);
    // 18/11/2026: a capa do álbum (o palco das músicas sem membros), se a nuvem tiver
    const [capaUrl, setCapa] = useState<string | undefined>(() => capaAtual);
    const [dueto, setDueto] = useState<Dueto | undefined>(() => duetoAtual);
    useState(() => { const c = `${opts.pasta}/capa.jpg`; if (!capaAtual && opts.pasta) fetch(c, { method: "HEAD" }).then((r) => r.ok && !capaAtual && setCapa(c)).catch(() => {}); return 0; });
    trocar = (s) => { ultima = s; setSong(montada(s)); };
    trocarCapa = setCapa; trocarDueto = setDueto;
    trocarTema = setTema;
    return (
      <Player ref={ref} component={Karaoke} inputProps={{ song, audioUrl: opts.audioUrl, pasta: opts.pasta, capaUrl, tema, dueto }}
        durationInFrames={Math.ceil(song.duration * FPS)} fps={FPS} compositionWidth={1080} compositionHeight={1920}
        clickToPlay loop={!!opts.loop} autoPlay={!!opts.autoPlay} initiallyMuted={!!opts.mudo} acknowledgeRemotionLicense style={{ width: "100%", height: "100%" }} />
    );
  };
  createRoot(el).render(<App />);
  // 5.2: sem tema dado, o salvo na nuvem, para todas as telas de ajuste mostrarem a letra como o vídeo vai sair;
  // trocar o tema (p.tema) muda a prévia na hora, e a escolha dela vale mais que a resposta que chegar depois
  let escolhido = opts.tema !== undefined;
  if (!escolhido) fetch("/api/tema", { cache: "no-store" }).then((r) => r.json()).then((d) => { if (!escolhido && d.tema) mudarTema(d.tema); }).catch(() => {});
  if (opts.song.members?.length && opts.perfil === undefined) fetch(`/api/grupos/${grupoSlug(opts.song.artist)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
    .then((p) => { if (p) { perfil = p; trocar(ultima); } }).catch(() => {});
  return { atualizar: (s: Song) => trocar(s), tema: (t: string) => { escolhido = true; mudarTema(t); }, player: () => ref.current, FPS,
    perfil: (p: Perfil | null) => { perfil = p; trocar(ultima); },
    fotos: (f: Record<string, string>) => { fotos = { ...f }; trocar(ultima); },
    capa: (u?: string) => { capaAtual = u; trocarCapa(u); },
    dueto: (d?: Dueto) => { duetoAtual = d; trocarDueto(d); } };
}

// os temas, para as telas mostrarem os nomes
const temas = Object.fromEntries(Object.entries(TEMAS).map(([id, t]) => [id, { nome: t.nome, cheio: t.cheio, base: t.base, fonte: t.rom.familia }]));
(window as unknown as { Previa: unknown }).Previa = { montar, FPS, temas };
