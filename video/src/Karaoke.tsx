// O vídeo do karaokê. 19/11/2026, "o vídeo branco" (o protótipo aprovado pelo papai):
//  - fundo branco; nada de MV, luz, barra do andamento nem marca;
//  - a faixa do alto (0–720): a fila do grupo em colunas (karaokê), as duas fotos ME e YOU (You & Me) ou a capa (sem
//    membros), com quem canta se alargando e ganhando a borda na cor dele;
//  - só a frase atual, no meio do espaço da letra (760–1450; de 1450 para baixo ficam os botões do player): o Hangul em
//    cima, como cantar no meio (grande, enchendo na cor de quem canta) e a tradução em inglês embaixo. O Hangul e o inglês
//    têm 69% do tamanho da linha do meio, e as três diminuem juntas numa frase longa;
//  - na pausa, a próxima frase apagada, com a contagem (3 pontos) antes de a voz voltar;
//  - o título, o artista e o modo só no começo; no fim, o título e o artista.
// 5.11: as fontes vêm do projeto (os pacotes @fontsource, importados em temas.ts), não do Google Fonts no render.
import { measureText } from "@remotion/layout-utils";
import { useEffect, useMemo, useState } from "react";
import { AbsoluteFill, Audio, continueRender, delayRender, useCurrentFrame, useVideoConfig } from "remotion";

import { COR, Dupla, NOME } from "./Dupla";
import { Escalacao, corDe, tintaSobre, type Membro } from "./Escalacao";
import { Abertura, Capa, Contagem, Final } from "./Palco";
import { BRANCO, tema as acharTema, type Tema } from "./temas";
import { vezEm, vezes, virar, type Dueto } from "./dueto";
import { currentLine, leadDe, lineEnd, showTime, wordProgress, type Line } from "./timing";

// lyrics_offset (2.8): positivo atrasa a letra; a posição da letra é a do áudio menos ele
// members (3.7): os membros do grupo na ordem do perfil, com a foto na mesma pasta do fundo
// paleta (18/11/2026, o computador mede): as cores da capa (paleta[0] pinta as laterais da capa, nas músicas sem membros)
export type Song = { artist: string; title: string; duration: number; lines: Line[]; lyrics_offset?: number; fundo?: "mv" | "capa"; members?: Membro[];
  fundo_letra?: string; paleta?: string[]; energia?: number[] };
// os endereços vêm de fora: no render, arquivos locais; no celular, o R2. capaUrl: a capa do álbum. dueto (You & Me): o
// membro de cada lado (a foto), o lado de cada membro (app/dueto.py) e as fotos que ela escolheu para ME e YOU
export type KaraokeProps = { song?: Song; audioUrl: string; backgroundUrl: string; backgroundVideoUrl?: string; capaUrl?: string; tema?: string; dueto?: Dueto };

// a fonte da tradução (a Outfit 500, importada em temas.ts, em todos os temas)
const EN_FONTE = "Outfit", EN_PESO = "500";
// o measureText guarda a primeira medida: medir antes de a fonte carregar dava a largura da fonte de reserva (1.27). As
// fontes vêm em pedaços por faixa de caracteres (o Hangul em mais de 100): carregar os pedaços desta música
const EXTRAS = " ★♪💞🎤 ME YOU & · Minji Y/N TODOS You & Me";
const fontsReady = (song: Song, T: Tema) => typeof document === "undefined" ? Promise.resolve() : Promise.all([
  document.fonts.load(`${T.rom.peso} 80px "${T.rom.familia}"`, song.lines.map((l) => l.rom).join(" ") + song.title + song.artist + EXTRAS + (song.members ?? []).map((m) => m.name.toUpperCase()).join("")),
  document.fonts.load(`700 40px "${T.rom.familia}"`, song.title + song.artist),
  document.fonts.load(`${T.hangulPeso} 50px "${T.hangul}"`, song.lines.map((l) => l.text).join(" ") || "가"),
  document.fonts.load(`${EN_PESO} 50px "${EN_FONTE}"`, song.lines.map((l) => l.en ?? "").join(" ") || "a"),
  // a reserva de todos os temas: o que a fonte do tema não tem vem da Nunito, não do sistema
  document.fonts.load(`900 72px "Nunito"`, song.lines.map((l) => l.rom + l.text).join(" ")),
]);
const familias = (...f: string[]) => f.map((x) => `"${x}"`).join(", ");

// o espaço da letra: de y=760 a 1450, de x=80 a 1000
export const LETRA = { topo: 760, base: 1450, esquerda: 80, largura: 920 };
// a linha do meio começa em ROM px; o Hangul e o inglês têm SEC dela; entre as linhas, VAO (que também diminui)
const ROM = 84, SEC = 0.69, LH = 1.15, LH_SEC = 1.3, VAO = 30, ETIQ = 64;
// espaço entre palavras (margem à direita de cada palavra)
const GAP_EM = 0.28;

// uma palavra pode quebrar depois de um hífen ("ringdingdong-ringdingdong"): cada pedaço é uma caixa
const pieces = (word: string) => word.split(/(?<=-)/);

// cada palavra enche no tempo em que é cantada (timing.ts), então uma frase quebrada em duas linhas enche na ordem de
// leitura e no ritmo do cantor
const FillText = ({ text, progress, size, font, weight, role, cores, cor }: { text: string; progress: number[]; size: number; font: string; weight: string; role?: string;
  cores?: string[]; cor: string }) => {
  // 5.11: a palavra que está sendo cantada sobe um pouquinho
  const sobe = Math.round(size * 0.08);
  const words = text.split(/\s+/).filter(Boolean);
  // a romanização pode ter outro número de palavras que o Hangul: aí enche pela média
  const avg = progress.length ? progress.reduce((a, b) => a + b, 0) / progress.length : 0;
  const total = words.reduce((n, w) => n + w.length, 0);
  let before = 0;
  return (
    <div data-check={role} style={{ fontFamily: font, fontWeight: weight, fontSize: size, lineHeight: LH, color: BRANCO.tinta }}>
      {words.flatMap((w, k) => {
        const p = words.length === progress.length ? progress[k] : Math.min(1, Math.max(0, (avg * total - before) / w.length));
        before += w.length;
        const parts = pieces(w);
        let done = 0;
        return parts.map((part, j) => {
          // cada pedaço enche na sua parte do tempo da palavra
          const pp = Math.min(1, Math.max(0, (p * w.length - done) / part.length));
          done += part.length;
          const c = cores?.[k] ?? cor;
          return (
            <span key={`${k}-${j}`} style={{ position: "relative", display: "inline-block", marginRight: j === parts.length - 1 ? `${GAP_EM}em` : 0,
              transform: p > 0 && p < 1 ? `translateY(-${sobe}px)` : undefined }}>
              <span>{part}</span>
              <span data-cor={c} style={{ position: "absolute", inset: 0, clipPath: `inset(0 ${100 - pp * 100}% 0 0)`, ...pinta(c) }}>{part}</span>
            </span>
          );
        });
      })}
    </div>
  );
};
// a palavra cantada: cor lisa, ou o degradê recortado no texto
const pinta = (c: string): React.CSSProperties => c.startsWith("linear-gradient")
  ? { color: "transparent", backgroundImage: c, WebkitBackgroundClip: "text", backgroundClip: "text" }
  : { color: c };

// quantas linhas o texto ocupa a este tamanho, com as mesmas caixas e margens do FillText
function rowsAt(text: string, fontFamily: string, fontSize: number, fontWeight: string, largura = LETRA.largura): number {
  let rows = 1, x = 0;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const parts = pieces(w);
    parts.forEach((part, j) => {
      // arredondado para cima: o navegador quebra a linha um pouco antes da conta exata (1.45)
      const ww = Math.ceil(measureText({ text: part, fontFamily, fontSize, fontWeight }).width + (j === parts.length - 1 ? GAP_EM * fontSize : 0)) + 1;
      // uma palavra mais larga que a linha inteira não cabe em linha nenhuma: a frase tem que diminuir
      if (ww > largura + GAP_EM * fontSize) rows += 99;
      if (x > 0 && x + ww > largura) { rows++; x = 0; }
      x += ww;
    });
  }
  return rows;
}

// o tamanho da frase: a maior escala (até 1) em que a linha do meio cabe em 3 linhas e as três linhas (e a etiqueta)
// cabem no espaço da letra; no mínimo 0,5
export function medidas(l: Line, T: Tema, etiqueta: boolean) {
  for (let s = 1; ; s -= 0.04) {
    const romT = Math.round(ROM * s), secT = Math.round(romT * SEC), vao = Math.round(VAO * s);
    const romR = rowsAt(l.rom, T.rom.familia, romT, T.rom.peso);
    const hanR = l.hasHangul ? rowsAt(l.text, T.hangul, secT, T.hangulPeso) : 0;
    const enR = l.en ? rowsAt(l.en, EN_FONTE, secT, EN_PESO) : 0;
    const altura = (etiqueta ? ETIQ : 0) + (hanR ? hanR * secT * LH_SEC + vao : 0) + romR * romT * LH + (enR ? vao + enR * secT * LH_SEC : 0);
    if ((romR <= 3 && altura <= LETRA.base - LETRA.topo) || s <= 0.5) return { romT, secT, vao, altura };
  }
}

// a cor de quem canta: um membro, a cor dele; dois ou mais, um degradê com as cores deles; todos (ou ME & YOU), dourado
function corQuem(ids: string[] | undefined, cor: Record<string, string>, base: string): string {
  if ((ids ?? []).includes("all")) return BRANCO.juntos;
  const c = (ids ?? []).map((x) => cor[x]).filter(Boolean);
  return !c.length ? base : c.length === 1 ? c[0] : `linear-gradient(90deg, ${c.join(", ")})`;
}

// a etiqueta de quem canta, acima da frase: no You & Me, ME, YOU ou ME & YOU; no grupo, o nome de cada um (TODOS)
const Quem = ({ ids, membros, cor, T, dueto }: { ids: string[]; membros: Membro[]; cor: Record<string, string>; T: Tema; dueto: boolean }) => {
  const selo = (txt: string, c: string, key: string) => (
    <span key={key} style={{ padding: "6px 22px", borderRadius: 999, background: c, color: tintaSobre(c), whiteSpace: "nowrap" }}>{txt}</span>
  );
  const todos = ids.includes("all");
  return (
    <div data-check="quem" style={{ height: ETIQ - 18, marginBottom: 18, display: "flex", gap: 12, justifyContent: "center", fontFamily: familias(T.rom.familia, "Nunito"),
      fontWeight: T.rom.peso, fontSize: 30, letterSpacing: 2, lineHeight: 1.15 }}>
      {todos ? selo(dueto ? NOME.all : "TODOS", BRANCO.juntos, "all")
        : ids.map((x) => membros.find((m) => m.id === x)).filter(Boolean).map((m) =>
          selo(dueto ? NOME[m!.id as "voiceparts" | "you"] : m!.name.toUpperCase(), cor[m!.id], m!.id))}
    </div>
  );
};

// a frase na tela: o Hangul em cima, como cantar no meio e a tradução embaixo
const Frase = ({ l, progress, T, membros, dueto, cor, atual }: { l: Line; progress: number[]; T: Tema; membros: Membro[]; dueto: boolean; cor: string; atual: boolean }) => {
  const corM = dueto ? { voiceparts: COR.voiceparts, you: COR.you } as Record<string, string> : corDe(membros);
  const quem = l.singers?.includes("all") ? ["all"] : l.singers ?? [];
  const etiqueta = membros.length > 0 && quem.length > 0;
  const m = medidas(l, T, etiqueta);
  const romWs = l.rom.split(/\s+/).filter(Boolean), ws = l.text.split(/\s+/).filter(Boolean);
  // cada palavra na cor de quem a canta (a romanização tem uma palavra para cada palavra do Hangul; senão, a da frase)
  const cores = membros.length ? (romWs.length === ws.length ? ws.map((_, k) => corQuem(l.wordSingers?.[k] ?? l.singers, corM, cor)) : romWs.map(() => corQuem(l.singers, corM, cor))) : undefined;
  return (
    <div data-check={atual ? "frase" : "proxima"} data-altura={m.altura.toFixed(0)} style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
      {etiqueta && <Quem ids={quem} membros={membros} cor={corM} T={T} dueto={dueto} />}
      {l.hasHangul && (
        <div data-check={atual ? "hangul" : undefined} style={{ fontFamily: familias(T.hangul, T.rom.familia, "Nunito"), fontWeight: T.hangulPeso, fontSize: m.secT, lineHeight: LH_SEC,
          color: BRANCO.han, wordBreak: "keep-all", marginBottom: m.vao }}>{l.text}</div>
      )}
      <FillText role={atual ? "rom" : "outra"} text={l.rom} progress={progress} size={m.romT} font={familias(T.rom.familia, "Nunito")} weight={T.rom.peso} cores={cores} cor={cor} />
      {l.en && (
        <div data-check={atual ? "en" : undefined} style={{ fontFamily: familias(EN_FONTE, "Nunito"), fontWeight: EN_PESO, fontStyle: "italic", fontSize: m.secT, lineHeight: LH_SEC,
          color: BRANCO.en, marginTop: m.vao }}>{l.en}</div>
      )}
    </div>
  );
};

export const Karaoke = ({ song: original, audioUrl, backgroundUrl, capaUrl, tema, dueto }: KaraokeProps) => {
  const T = acharTema(tema);
  // You & Me: a música vira de duas pessoas, ME e YOU, com as fotos de cada lado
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
  const { fps } = useVideoConfig();
  if (!song || !ready) return null;
  const membros = song.members ?? [];
  const pasta = backgroundUrl.slice(0, backgroundUrl.lastIndexOf("/"));
  const L = song.lines;
  const t = frame / fps - (song.lyrics_offset ?? 0);
  const i = currentLine(L, t);
  const intro = i < 0 && L.length > 0 && t < showTime(L, 0);
  // a próxima frase a aparecer (na introdução e nas pausas)
  const prox = i >= 0 ? (i + 1 < L.length ? i + 1 : -1) : L.findIndex((_, k) => showTime(L, k) > t);
  const faltaPara = prox >= 0 ? L[prox].start - t : Infinity;
  // a cor da letra cantada sem membros (violeta, que não se confunde com o ME)
  const cor = BRANCO.solo;
  // o final: depois da última frase
  const ultimo = L.length ? lineEnd(L[L.length - 1]) : 0;
  const final = i < 0 && prox < 0 && L.length > 0 && t > ultimo + 1.2 ? Math.min(1, (t - ultimo - 1.2) / 0.5) : 0;
  const fonte = familias(T.rom.familia, "Nunito");
  const progressoDe = (j: number) => (j === i ? wordProgress(L[j], t, leadDe(L, j)) : L[j].rom.split(/\s+/).filter(Boolean).map(() => 0));
  // a frase entra suave (0,2 s)
  const entrada = i >= 0 ? Math.min(1, Math.max(0, (t - showTime(L, i)) / 0.2)) : 0;

  return (
    <AbsoluteFill style={{ backgroundColor: BRANCO.fundo, color: BRANCO.tinta }}>
      <Audio src={audioUrl} />

      {/* a faixa do alto: as duas fotos (You & Me), as colunas do grupo (karaokê) ou a capa (sem membros) */}
      {D && membros.length ? <Dupla membros={membros} lines={L} t={t} pasta={pasta} T={T} vez={vezEm(vs, t)} />
        : membros.length ? <Escalacao membros={membros} lines={L} t={t} pasta={pasta} T={T} />
        : <Capa src={capaUrl} cor={song.paleta?.[0]} />}

      {/* a letra: só a frase atual, no meio do espaço da letra */}
      <div data-check="letra" style={{ position: "absolute", top: LETRA.topo, left: LETRA.esquerda, width: LETRA.largura, height: LETRA.base - LETRA.topo,
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
        {i >= 0 && (
          <div data-bloco={i} style={{ opacity: entrada, width: "100%" }}>
            <Frase l={L[i]} progress={progressoDe(i)} T={T} membros={membros} dueto={D} cor={cor} atual />
          </div>
        )}
        {/* na pausa: a próxima frase apagada, com a contagem antes de a voz voltar */}
        {i < 0 && !intro && !final && prox >= 0 && (
          <div data-bloco={prox} style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center", gap: 28 }}>
            <div style={{ opacity: 0.35, width: "100%" }}><Frase l={L[prox]} progress={progressoDe(prox)} T={T} membros={membros} dueto={D} cor={cor} atual={false} /></div>
            <Contagem falta={faltaPara} cor={D ? BRANCO.me : cor} alinhar="center" />
          </div>
        )}
      </div>

      {/* o começo: o título, o artista e o modo, com a contagem antes da primeira frase */}
      {intro && <Abertura titulo={song.title} artista={song.artist} modo={D ? "💞 You & Me" : undefined} T={T} fonte={fonte} cor={D ? BRANCO.me : cor}
        opacidade={Math.min(1, t / 0.4 + 0.2, (showTime(L, 0) - t) / 0.4)} falta={faltaPara} capa={membros.length ? capaUrl : undefined} />}
      {final > 0 && <Final titulo={song.title} artista={song.artist} T={T} fonte={fonte} opacidade={final} />}
    </AbsoluteFill>
  );
};
