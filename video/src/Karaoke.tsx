// O vídeo do karaokê. 18/11/2026, "o palco": cabeçalho em cima; no palco, a fila do grupo (karaokê), as duas fotos (You &
// Me) ou a capa (sem membros), com a luz na cor de quem canta; a letra numa pilha que sobe a cada frase (a de antes
// pequena em cima, a atual grande sempre na mesma altura, a próxima pequena embaixo); a abertura, o DANCE BREAK e o
// final; e a barra do andamento. No You & Me, cada frase fica do lado de quem canta: EU à esquerda, VOCÊ à direita, NÓS
// no meio. As áreas seguras do vertical (1.10) continuam: nada nos 200 px de cima nem nos 470 de baixo, a letra até x=900.
// 5.11: as fontes vêm do projeto (os pacotes @fontsource, importados em temas.ts), não do Google Fonts no render.
import { measureText } from "@remotion/layout-utils";
import { useEffect, useMemo, useState } from "react";
import { AbsoluteFill, Audio, Easing, Img, OffthreadVideo, continueRender, delayRender, interpolate, useCurrentFrame, useVideoConfig } from "remotion";

import { CENTRO, Dupla, NOME } from "./Dupla";
import { Escalacao, Foto, PALCO, centros, corDe, luz, tintaSobre, type Membro } from "./Escalacao";
import { Abertura, Capa, Contagem, DanceBreak, Final, Luz, forcaDe, mistura, vivo } from "./Palco";
import { OURO, tema as acharTema, type Tema } from "./temas";
import { abertura, alinharDe, vezEm, vezes, virar, type Alinhar, type Dueto } from "./dueto";
import { adlibs, currentLine, danceBreak, leadDe, lineEnd, retratos, showTime, wordProgress, type Line } from "./timing";

// lyrics_offset (2.8): positivo atrasa a letra; a posição da letra é a do áudio menos ele
// members (3.7): os membros do grupo na ordem do perfil, com a foto na mesma pasta do fundo
// fundo_letra (3.8): o fundo medido atrás da letra; as cores dos membros são clareadas contra ele
// paleta e energia (18/11/2026, o computador mede): as cores da capa (a luz das músicas sem membros) e os graves por quadro
export type Song = { artist: string; title: string; duration: number; lines: Line[]; lyrics_offset?: number; fundo?: "mv" | "capa"; members?: Membro[];
  fundo_letra?: string; paleta?: string[]; energia?: number[] };
// os endereços vêm de fora: no render, arquivos locais; no celular, o R2. capaUrl: a capa do álbum (o palco das músicas
// sem membros). dueto (You & Me): o membro de cada lado (a foto) e o lado de cada membro (app/dueto.py)
export type KaraokeProps = { song?: Song; audioUrl: string; backgroundUrl: string; backgroundVideoUrl?: string; capaUrl?: string; tema?: string; dueto?: Dueto };

// o measureText guarda a primeira medida: medir antes de a fonte carregar dava a largura da fonte de reserva (1.27). As
// fontes vêm em pedaços por faixa de caracteres (o Hangul em mais de 100): carregar os pedaços desta música
const EXTRAS = " ★♪💞 EU VOCÊ NÓS TODOS DANCE BREAK VOICEPARTS ON STAGE VAMOS CANTAR Gostou? Canta com a gente";
const fontsReady = (song: Song, T: Tema) => typeof document === "undefined" ? Promise.resolve() : Promise.all([
  document.fonts.load(`${T.rom.peso} 80px "${T.rom.familia}"`, song.lines.map((l) => l.rom).join(" ") + song.title + song.artist + EXTRAS + (song.members ?? []).map((m) => m.name.toUpperCase()).join("")),
  document.fonts.load(`600 40px "${T.rom.familia}"`, song.title + song.artist),
  document.fonts.load(`${T.hangulPeso} 50px "${T.hangul}"`, song.lines.map((l) => l.text).join(" ") || "가"),
  document.fonts.load(`${T.rom.peso} 48px "${T.rom.familia}"`, song.lines.map((l) => l.text).join(" ")),
  // a reserva de todos os temas: o que a fonte do tema não tem vem da Nunito, não do sistema
  document.fonts.load(`900 72px "Nunito"`, song.lines.map((l) => l.rom + l.text).join(" ")),
]);
const familias = (...f: string[]) => f.map((x) => `"${x}"`).join(", ");
const outline = "0 0 2px #000, 0 0 2px #000, 0 4px 18px rgba(0,0,0,.65)";

// a pilha da letra: a frase atual começa sempre em FOCO; a de antes e a próxima ficam em ESCALA_VIZINHA, mas nunca com a
// letra menor que VIZINHA_MIN px (uma frase longa já encolhe para caber em duas linhas: encolher de novo a deixava ilegível)
const FOCO = 880, VAO = 34, ESCALA_VIZINHA = 0.6, ESCALA_VIZINHA_MAX = 0.85, VIZINHA_MIN = 42, ESPERA_DY = 250;
// a troca de frase: a pilha sobe em TROCA_S, desacelerando no fim
const TROCA_S = 0.35;
const LETRA = { esquerda: 80, largura: 820 };   // x de 80 a 900 (1.10)
// 18/11/2026: o Hangul é a linha de apoio (a principal é a romanização): menor, mais fino, um pouco apagado e com mais
// espaço entre os dois (HAN_VAO), para não se confundir com a romanização
const ROM = 80, HAN = 42, HAN_VAO = 26, HAN_ALFA = 0.72, ADL = 34, LH = 1.15, ETIQ = 50;
// espaço entre palavras (margem à direita de cada palavra)
const GAP_EM = 0.28;

// uma palavra pode quebrar depois de um hífen ("ringdingdong-ringdingdong"): cada pedaço é uma caixa
const pieces = (word: string) => word.split(/(?<=-)/);

// cada palavra enche no tempo em que é cantada (timing.ts), então uma frase quebrada em duas linhas enche na ordem de
// leitura e no ritmo do cantor
const FillText = ({ text, progress, size, font, weight, role, T, cores }: { text: string; progress: number[]; size: number; font: string; weight: string; role?: string; T: Tema; cores?: string[] }) => {
  // 5.11: a palavra que está sendo cantada sobe um pouquinho
  const sobe = Math.round(size * 0.08);
  const words = text.split(/\s+/).filter(Boolean);
  // a romanização pode ter outro número de palavras que o Hangul: aí enche pela média
  const avg = progress.length ? progress.reduce((a, b) => a + b, 0) / progress.length : 0;
  const total = words.reduce((n, w) => n + w.length, 0);
  let before = 0;
  return (
    <div data-check={role} style={{ fontFamily: font, fontWeight: weight, fontSize: size, lineHeight: LH, textShadow: outline }}>
      {words.flatMap((w, k) => {
        const p = words.length === progress.length ? progress[k] : Math.min(1, Math.max(0, (avg * total - before) / w.length));
        before += w.length;
        const parts = pieces(w);
        let done = 0;
        return parts.map((part, j) => {
          // cada pedaço enche na sua parte do tempo da palavra
          const pp = Math.min(1, Math.max(0, (p * w.length - done) / part.length));
          done += part.length;
          return (
            <span key={`${k}-${j}`} style={{ position: "relative", display: "inline-block", marginRight: j === parts.length - 1 ? `${GAP_EM}em` : 0,
              transform: p > 0 && p < 1 ? `translateY(-${sobe}px)` : undefined }}>
              <span style={{ color: T.texto }}>{part}</span>
              <span data-cor={cores?.[k] ?? T.cheio} style={{ position: "absolute", inset: 0, clipPath: `inset(0 ${100 - pp * 100}% 0 0)`, ...pinta(cores?.[k] ?? T.cheio, T) }}>
                {part}
              </span>
            </span>
          );
        });
      })}
    </div>
  );
};

// quantas linhas o texto ocupa a este tamanho, com as mesmas caixas e margens do FillText
function rowsAt(text: string, fontFamily: string, fontSize: number, fontWeight: string): number {
  let rows = 1, x = 0;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const parts = pieces(w);
    parts.forEach((part, j) => {
      // arredondado para cima: o navegador quebra a linha um pouco antes da conta exata (1.45)
      const ww = Math.ceil(measureText({ text: part, fontFamily, fontSize, fontWeight }).width + (j === parts.length - 1 ? GAP_EM * fontSize : 0)) + 1;
      if (x > 0 && x + ww > LETRA.largura) { rows++; x = 0; }
      x += ww;
    });
  }
  return rows;
}

// a maior escala (até 1) em que o texto cabe em 2 linhas; no mínimo 0,45
function fitScale(text: string, fontFamily: string, base: number, fontWeight: string): number {
  for (let s = 1; s > 0.45; s -= 0.04) if (rowsAt(text, fontFamily, Math.round(base * s), fontWeight) <= 2) return s;
  return 0.45;
}

// a cor de quem canta: um membro, a cor dele; dois ou mais, um degradê com as cores deles; todos (ou NÓS), dourado
export const TODOS = OURO;
// 3.9: o retrato grande: suave, entrando e saindo em 0,3 s; escurecido para a cor do membro continuar legível (3.5)
const RETRATO_ALFA = 0.18, RETRATO_FADE_S = 0.3, RETRATO_BRILHO = 0.45;
function corQuem(ids: string[] | undefined, cor: Record<string, string>, T: Tema): string {
  if ((ids ?? []).includes("all")) return TODOS;
  const c = (ids ?? []).map((x) => cor[x]).filter(Boolean);
  return !c.length ? T.cheio : c.length === 1 ? c[0] : `linear-gradient(90deg, ${c.join(", ")})`;
}
// a palavra cantada: cor lisa, ou o degradê recortado no texto
const pinta = (c: string, T: Tema): React.CSSProperties => c.startsWith("linear-gradient")
  ? { color: "transparent", backgroundImage: c, WebkitBackgroundClip: "text", backgroundClip: "text", textShadow: "none" }
  : { color: c, textShadow: c === T.cheio ? T.brilho ?? "none" : "none" };

const justificar = (a: Alinhar) => (a === "right" ? "flex-end" : a === "center" ? "center" : "flex-start");
// a etiqueta de quem canta, acima da frase: um selo na cor de cada um; TODOS (karaokê) com as fotinhas, NÓS (You & Me)
const Quem = ({ ids, membros, cor, T, role, dueto, pasta, alinhar }: { ids?: string[]; membros: Membro[]; cor: Record<string, string>; T: Tema; role?: string; dueto?: boolean; pasta: string; alinhar: Alinhar }) => {
  if (!ids?.length || !membros.length) return null;
  const selo = (txt: string, c: string, key: string, antes?: React.ReactNode) => (
    <span key={key} style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "4px 16px", borderRadius: 999, background: c, color: tintaSobre(c), whiteSpace: "nowrap" }}>{antes}{txt}</span>
  );
  const todos = ids.includes("all");
  return (
    <div data-check={role} style={{ height: ETIQ - 12, marginBottom: 12, display: "flex", gap: 10, justifyContent: justificar(alinhar), fontFamily: familias(T.rom.familia, "Nunito"),
      fontWeight: T.rom.peso, fontSize: 26, letterSpacing: 1.5, lineHeight: 1.15 }}>
      {todos ? selo(dueto ? NOME.all : "TODOS", TODOS, "all", dueto ? undefined : (
          <span style={{ display: "inline-flex" }}>{membros.slice(0, 4).map((m, k) => (
            <span key={m.id} style={{ marginLeft: k ? -10 : 0 }}><Foto m={m} lado={28} pasta={pasta} cor={TODOS} borda={2} /></span>))}</span>))
        : ids.map((x) => membros.find((m) => m.id === x)).filter(Boolean).map((m) =>
          selo(dueto ? NOME[m!.id as "voiceparts" | "you"] ?? m!.name : m!.name.toUpperCase(), cor[m!.id], m!.id))}
    </div>
  );
};

// as partes de uma frase: a romanização e o Hangul sem o ad-lib (o ad-lib vai para uma linha menor embaixo, se a
// romanização tiver uma palavra para cada palavra)
function partesDe(l: Line, temMembros: boolean) {
  const ws = l.text.split(/\s+/).filter(Boolean), romWs = l.rom.split(/\s+/).filter(Boolean);
  const ad = temMembros ? adlibs(l.text) : ws.map(() => false);
  const sep = ad.some(Boolean) && romWs.length === ws.length;
  const pega = <X,>(xs: X[], adlib: boolean) => xs.filter((_, k) => !sep || ad[k] === adlib);
  return { ws, romWs, ad, sep, pega, rom: pega(romWs, false).join(" "), han: pega(ws, false).join(" ") };
}
const tamanhos = (l: Line, T: Tema, temMembros: boolean) => {
  const p = partesDe(l, temMembros);
  const romT = Math.round(ROM * fitScale(p.rom, T.rom.familia, ROM, T.rom.peso));
  const hanT = Math.round(HAN * fitScale(p.han, T.hangul, HAN, T.hangulPeso));
  return { p, romT, hanT };
};
// a altura da frase inteira (com o Hangul e o ad-lib) e só da etiqueta e da romanização: a pilha calcula onde cada frase fica
function alturas(l: Line, T: Tema, temMembros: boolean) {
  const { p, romT, hanT } = tamanhos(l, T, temMembros);
  const etiq = temMembros && l.singers?.length ? ETIQ : 0;
  const rom = etiq + rowsAt(p.rom, T.rom.familia, romT, T.rom.peso) * romT * LH;
  const han = l.hasHangul ? HAN_VAO + rowsAt(p.han, T.hangul, hanT, T.hangulPeso) * hanT * LH : 0;
  return { cheia: rom + han + (p.sep ? 10 + ADL * LH : 0), rom, viz: Math.min(ESCALA_VIZINHA_MAX, Math.max(ESCALA_VIZINHA, VIZINHA_MIN / romT)) };
}

// uma frase na tela. `atual`: a frase que está sendo cantada (só ela tem os nomes que as conferências medem);
// `resto`: a opacidade do Hangul e do ad-lib (somem quando a frase vira a de antes ou a próxima)
const Frase = ({ l, progress, T, membros, fundo, dueto, atual, alinhar, resto, pasta }: { l: Line; progress: number[]; T: Tema; membros: Membro[]; fundo?: string;
  dueto?: boolean; atual: boolean; alinhar: Alinhar; resto: number; pasta: string }) => {
  const cor = corDe(membros, fundo);
  const { p, romT, hanT } = tamanhos(l, T, membros.length > 0);
  const cores = membros.length ? p.ws.map((_, k) => corQuem(l.wordSingers?.[k] ?? l.singers, cor, T)) : undefined;
  const quem = l.singers?.includes("all") ? ["all"] : (l.singers ?? []).filter((x) => !p.sep || p.ws.some((_, j) => !p.ad[j] && (l.wordSingers?.[j] ?? l.singers)?.includes(x)));
  return (
    <div style={{ textAlign: alinhar }}>
      <Quem ids={quem} membros={membros} cor={cor} T={T} role={atual ? "quem" : undefined} dueto={dueto} pasta={pasta} alinhar={alinhar} />
      <FillText role={atual ? "rom" : "outra"} text={p.rom} progress={p.pega(progress, false)} size={romT} font={familias(T.rom.familia, "Nunito")} weight={T.rom.peso}
        T={T} cores={cores && p.pega(cores, false)} />
      {l.hasHangul && (
        <div style={{ marginTop: HAN_VAO, opacity: HAN_ALFA * resto }}>
          <FillText role={atual ? "hangul" : undefined} text={p.han} progress={p.pega(progress, false)} size={hanT} font={familias(T.hangul, T.rom.familia, "Nunito")}
            weight={T.hangulPeso} T={T} cores={cores && p.pega(cores, false)} />
        </div>
      )}
      {p.sep && (
        <div style={{ marginTop: 10, opacity: 0.9 * resto }}>
          <FillText role={atual ? "adlib" : undefined} text={p.pega(p.romWs, true).join(" ")} progress={p.pega(progress, true)} size={ADL}
            font={familias(T.rom.familia, "Nunito")} weight={T.rom.peso} T={T} cores={cores && p.pega(cores, true)} />
        </div>
      )}
    </div>
  );
};

// o véu (o brilho do tema), de cima para baixo; com o MV, mais claro em cima e embaixo, onde ele aparece (5.1)
const veu = (T: Tema, mv: boolean) => {
  const c = (a: number) => `rgba(${T.veu.cor},${a})`;
  if (!mv) { const [a, b, d] = T.veu.capa; return `linear-gradient(180deg, ${c(a)} 0%, ${c(b)} 40%, ${c(b)} 70%, ${c(d)} 100%)`; }
  const [a, b, d] = T.veu.mv;
  return `linear-gradient(180deg, ${c(a)} 0%, ${c(a + 0.625 * (b - a))} 12%, ${c(b)} 36%, ${c(b)} 77%, ${c(d)} 92%)`;
};

type Pose = { top: number; s: number; op: number; resto: number };
const entre = (a: Pose, b: Pose, k: number): Pose => ({ top: a.top + (b.top - a.top) * k, s: a.s + (b.s - a.s) * k, op: a.op + (b.op - a.op) * k, resto: a.resto + (b.resto - a.resto) * k });
const ATUAL: Pose = { top: FOCO, s: 1, op: 1, resto: 1 };
const esperando = (s: number): Pose => ({ top: FOCO + ESPERA_DY, s, op: 0.5, resto: 0 });

export const Karaoke = ({ song: original, audioUrl, backgroundUrl, backgroundVideoUrl, capaUrl, tema, dueto }: KaraokeProps) => {
  const T = acharTema(tema);
  // You & Me: a música vira de duas pessoas, EU e VOCÊ, com as fotos dos membros recomendados
  const song = useMemo(() => (original && dueto && original.members ? virar(original, dueto, T) : original), [original, dueto, T]);
  const vs = useMemo(() => (song && dueto ? vezes(song.lines) : []), [song, dueto]);
  const D = !!dueto;
  const [ready, setReady] = useState(false);
  const [handle] = useState(() => delayRender("fontes da letra"));
  const [liberado] = useState(() => ({ feito: false }));
  useEffect(() => {
    if (!song) return;
    // a prévia (2.20) troca a música e o tema (5.2): carrega o que faltar; o render só é liberado uma vez
    fontsReady(song, T).then(() => { setReady(true); if (!liberado.feito) { liberado.feito = true; continueRender(handle); } });
  }, [handle, song, liberado, T]);
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  // 3.9: os trechos longos de uma pessoa só, calculados uma vez por música
  const fotos = useMemo(() => (song?.members ?? []).filter((m) => m.photo), [song]);
  const trechos = useMemo(() => (song && fotos.length ? retratos(song.lines, fotos.map((m) => m.id)) : []), [song, fotos]);
  // a altura de cada frase (a pilha calcula a posição de cada uma com ela), uma vez por música, depois das fontes
  const hs = useMemo(() => (song && ready ? song.lines.map((l) => alturas(l, T, !!song.members?.length)) : []), [song, ready, T]);
  if (!song || !ready) return null;
  const membros = song.members ?? [];
  const pasta = backgroundUrl.slice(0, backgroundUrl.lastIndexOf("/"));
  const L = song.lines;
  const t = frame / fps - (song.lyrics_offset ?? 0);
  const i = currentLine(L, t);
  const intro = i < 0 && L.length > 0 && t < showTime(L, 0);
  // a próxima frase a aparecer (na introdução e nas pausas longas)
  const prox = i >= 0 ? (i + 1 < L.length ? i + 1 : -1) : L.findIndex((_, k) => showTime(L, k) > t);
  const zoom = interpolate(frame, [0, durationInFrames], [1.05, 1.18]);
  const pulso = 1 + 0.05 * Math.max(0, Math.sin(2 * Math.PI * 2 * t));
  const alinhar = (l: Line | undefined): Alinhar => (D ? alinharDe(l) : "left");

  // a pilha da letra: cada frase numa pose (posição, tamanho, opacidade), e a troca anda de uma pose para a outra
  const vizinha = (j: number, cur: number): Pose => ({ top: FOCO + hs[cur].cheia + VAO, s: hs[j].viz, op: 0.5, resto: 0 });
  const antes = (j: number): Pose => ({ top: FOCO - VAO - hs[j].rom * hs[j].viz, s: hs[j].viz, op: 0.35, resto: 0 });
  const blocos: { j: number; pose: Pose }[] = [];
  if (i >= 0) {
    const entrou = showTime(L, i);
    const k = Easing.out(Easing.cubic)(Math.min(1, Math.max(0, (t - entrou) / TROCA_S)));
    const deLacuna = i === 0 || currentLine(L, entrou - 0.01) !== i - 1;
    blocos.push({ j: i, pose: entre(deLacuna ? esperando(hs[i].viz) : vizinha(i, i - 1), ATUAL, k) });
    if (!deLacuna) {
      blocos.push({ j: i - 1, pose: entre(ATUAL, antes(i - 1), k) });
      if (i >= 2 && currentLine(L, showTime(L, i - 1) - 0.01) === i - 2) blocos.push({ j: i - 2, pose: entre(antes(i - 2), { ...antes(i - 2), top: antes(i - 2).top - 120, op: 0 }, k) });
    }
    if (i + 1 < L.length) blocos.push({ j: i + 1, pose: entre({ ...vizinha(i + 1, i), top: vizinha(i + 1, i).top + 120, op: 0 }, vizinha(i + 1, i), k) });
  } else if (prox >= 0) {
    blocos.push({ j: prox, pose: esperando(hs[prox].viz) });
  }
  const progressoDe = (j: number) => (j === i ? wordProgress(L[j], t, leadDe(L, j)) : j < i ? L[j].text.split(/\s+/).filter(Boolean).map(() => 1) : L[j].text.split(/\s+/).filter(Boolean).map(() => 0));

  // 5.5: na pausa longa no meio da música, "DANCE BREAK" no lugar da letra
  const db = i < 0 && !intro ? danceBreak(L, t) : undefined;
  const dbOpacity = db ? Math.min(1, (t - db[0]) / 0.3, (db[1] - t) / 0.3) : 0;
  // a contagem: antes da primeira frase, e antes da volta da voz depois de uma pausa de 6 s ou mais
  const faltaPara = prox >= 0 ? L[prox].start - t : Infinity;
  const pausaLonga = prox > 0 && L[prox].start - lineEnd(L[prox - 1]) >= 6;
  // o final: depois da última frase
  const ultimo = L.length ? lineEnd(L[L.length - 1]) : 0;
  const final = i < 0 && prox < 0 && L.length > 0 && t > ultimo + 1.2 ? Math.min(1, (t - ultimo - 1.2) / 0.5) : 0;

  // a luz do palco: a cor e o lugar de quem canta (pesados pela luz de cada um, que já troca suave)
  const forca = forcaDe(song.energia, frame, t);
  const luzDe = (): { cor: string; x: number; acesa: number } => {
    if (membros.length) {
      const pesos = luz(L, membros, t), cor = corDe(membros, song.fundo_letra);
      const xs = D ? membros.map((m) => CENTRO[m.id as "voiceparts" | "you"] ?? 540) : centros(membros.length);
      const w = membros.map((m) => pesos[m.id]), soma = w.reduce((a, b) => a + b, 0);
      const c = mistura(membros.map((m) => cor[m.id]), w);
      if (!c || soma <= 0) return { cor: T.cheio, x: 540, acesa: 0.3 };
      return { cor: c, x: xs.reduce((a, x, k) => a + x * w[k], 0) / soma, acesa: Math.min(1, 0.3 + soma) };
    }
    return { cor: song.paleta?.map(vivo).find(Boolean) ?? T.cheio, x: 540, acesa: i >= 0 ? 0.9 : 0.5 };
  };
  const lz = luzDe();

  return (
    <AbsoluteFill style={{ backgroundColor: T.base, color: T.texto }}>
      {/* 5.1: o MV desfocado e escurecido acompanhando a música; sem ele, a capa com zoom lento */}
      {backgroundVideoUrl ? <OffthreadVideo src={backgroundVideoUrl} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        : <Img src={backgroundUrl} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom})` }} />}
      {/* fundo sempre escuro atrás da letra: a letra precisa ser legível (3.5) */}
      <AbsoluteFill style={{ background: veu(T, !!backgroundVideoUrl) }} />
      {/* a luz do palco, na cor de quem canta */}
      <Luz cor={lz.cor} x={lz.x} forca={forca} acesa={lz.acesa} />
      {/* 3.9: o retrato grande de quem canta um trecho longo, suave, atrás da letra; entra e sai em RETRATO_FADE_S */}
      {(() => {
        const r = trechos.find((x) => t >= x.de - RETRATO_FADE_S && t < x.ate + RETRATO_FADE_S);
        const m = r && fotos.find((x) => x.id === r.id);
        if (!r || !m) return null;
        const a = Math.max(0, Math.min(1, (t - r.de + RETRATO_FADE_S) / RETRATO_FADE_S, (r.ate + RETRATO_FADE_S - t) / RETRATO_FADE_S));
        return (
          <Img data-check="retrato" data-membro={m.id} data-alfa={a.toFixed(2)} src={/^(data:|https?:|\/)/.test(m.photo!) ? m.photo! : `${pasta}/${m.photo}`}
            style={{ position: "absolute", left: 140, top: 640, width: 800, height: 800, borderRadius: "50%", objectFit: "cover", opacity: RETRATO_ALFA * a, filter: `brightness(${RETRATO_BRILHO})`,
              WebkitMaskImage: "radial-gradient(circle, #000 45%, transparent 70%)", maskImage: "radial-gradient(circle, #000 45%, transparent 70%)" }} />
        );
      })()}
      <Audio src={audioUrl} />

      {/* o cabeçalho */}
      <div data-check="cabecalho" style={{ position: "absolute", top: 200, left: 80, right: 80, fontFamily: familias(T.rom.familia, "Nunito"), fontWeight: T.rom.peso, textShadow: outline }}>
        <div style={{ fontSize: 22, letterSpacing: 6, color: T.cheio }}>VOICEPARTS ON STAGE</div>
        <div style={{ fontSize: 46, lineHeight: 1.15, marginTop: 6, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{song.title}</div>
        <div style={{ fontSize: 30, fontWeight: 600, opacity: 0.78, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {song.artist}{D ? " · 💞 You & Me" : ""}
        </div>
      </div>

      {/* o palco: as duas fotos (You & Me), a fila do grupo (karaokê) ou a capa (sem membros) */}
      {D && membros.length ? <Dupla membros={membros} lines={L} t={t} pasta={pasta} T={T} fundo={song.fundo_letra} vez={vezEm(vs, t)} topo={PALCO.topo} />
        : membros.length ? <Escalacao membros={membros} lines={L} t={t} pasta={pasta} T={T} fundo={song.fundo_letra} />
        : <Capa src={capaUrl} t={t} topo={PALCO.topo} />}

      {/* a letra: a pilha, com as bordas de cima e de baixo esmaecidas */}
      <AbsoluteFill style={{ WebkitMaskImage: "linear-gradient(180deg, transparent 680px, #000 735px, #000 1395px, transparent 1450px)",
        maskImage: "linear-gradient(180deg, transparent 680px, #000 735px, #000 1395px, transparent 1450px)" }}>
        {blocos.map(({ j, pose }) => {
          const a = alinhar(L[j]);
          return (
            <div key={j} data-bloco={j} data-top={pose.top.toFixed(1)} data-escala={pose.s.toFixed(3)} style={{ position: "absolute", top: pose.top, left: LETRA.esquerda, width: LETRA.largura, opacity: intro && j === 0 ? Math.min(pose.op, 0.5) : pose.op,
              transform: `scale(${pose.s})`, transformOrigin: a === "right" ? "right top" : a === "center" ? "center top" : "left top" }}>
              <Frase l={L[j]} progress={progressoDe(j)} T={T} membros={membros} fundo={song.fundo_letra} dueto={D} atual={j === i} alinhar={a} resto={pose.resto} pasta={pasta} />
            </div>
          );
        })}
      </AbsoluteFill>

      {/* a abertura: o título (karaokê) ou "EU 💞 VOCÊ" (You & Me), com a contagem antes da primeira frase */}
      {intro && !D && <Abertura titulo={song.title} artista={song.artist} T={T} fonte={familias(T.rom.familia, "Nunito")}
        opacidade={Math.min(1, t / 0.4 + 0.2, (showTime(L, 0) - t) / 0.4)} falta={faltaPara} capa={membros.length ? capaUrl : undefined} />}
      {D && abertura(L, t) && (
        <div data-check="abertura" style={{ position: "absolute", top: 760, left: 80, width: 820, fontFamily: familias(T.rom.familia, "Nunito"), fontWeight: T.rom.peso, textShadow: outline,
          opacity: Math.min(1, t / 0.4 + 0.2, (showTime(L, 0) - t) / 0.4) }}>
          <div style={{ fontSize: 96, lineHeight: 1 }}><span style={{ color: T.cheio }}>EU</span> 💞 <span style={{ color: corDe(membros, song.fundo_letra).you ?? T.par }}>VOCÊ</span></div>
          <div style={{ fontSize: 42, marginTop: 26, lineHeight: 1.25 }}>Canta comigo! Quando aparecer <span style={{ color: corDe(membros, song.fundo_letra).you ?? T.par }}>VOCÊ</span>, é a sua vez 🎤</div>
          <div style={{ marginTop: 36 }}><Contagem falta={faltaPara} cor={T.cheio} /></div>
        </div>
      )}
      {/* a contagem antes da volta da voz depois de uma pausa longa (no DANCE BREAK ela vem dentro dele) */}
      {!intro && !db && i < 0 && pausaLonga && faltaPara <= 3 && (
        <div style={{ position: "absolute", top: FOCO, left: LETRA.esquerda, width: LETRA.largura }}>
          <Contagem falta={faltaPara} cor={T.cheio} alinhar={justificar(alinhar(L[prox]))} />
        </div>
      )}
      {db && <DanceBreak T={T} fonte={familias(T.rom.familia, "Nunito")} opacidade={dbOpacity} pulso={pulso} falta={faltaPara} />}
      {final > 0 && <Final titulo={song.title} artista={song.artist} T={T} fonte={familias(T.rom.familia, "Nunito")} opacidade={final} recado={D ? "Gostou? Canta com a gente 💞" : undefined} />}

      {/* o andamento */}
      <div data-check="barra" style={{ position: "absolute", left: 80, right: 180, bottom: 478, height: 6, borderRadius: 3, background: "rgba(255,255,255,.22)" }}>
        <div style={{ width: `${(frame / durationInFrames) * 100}%`, height: "100%", borderRadius: 3, background: T.cheio, boxShadow: `0 0 10px ${T.cheio}` }} />
      </div>
    </AbsoluteFill>
  );
};
