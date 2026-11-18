// 5.11: as fontes vêm do projeto (os pacotes @fontsource, importados em temas.ts e incluídos no pacote do vídeo),
// não do Google Fonts no render
import { measureText } from "@remotion/layout-utils";
import { useEffect, useMemo, useState } from "react";
import { AbsoluteFill, Audio, Img, OffthreadVideo, continueRender, delayRender, interpolate, useCurrentFrame, useVideoConfig } from "remotion";

import { tema as acharTema, type Tema } from "./temas";

// o measureText guarda a primeira medida: medir antes de a fonte carregar dava a largura da
// fonte de reserva, a fonte não diminuía o bastante e a frase ia para 3 linhas (1.27). As fontes vêm em pedaços por
// faixa de caracteres (o Hangul em mais de 100): carregar os pedaços de todos os caracteres desta música
const fontsReady = (song: Song, T: Tema) => typeof document === "undefined" ? Promise.resolve() : Promise.all([
  document.fonts.load(`${T.rom.peso} 72px "${T.rom.familia}"`, song.lines.map((l) => l.rom).join(" ") + song.title + song.artist + " ★" + (song.members ?? []).map((m) => m.name.toUpperCase()).join("")),
  document.fonts.load(`400 48px "${T.hangul}"`, song.lines.map((l) => l.text).join(" ") || "가"),
  document.fonts.load(`${T.rom.peso} 48px "${T.rom.familia}"`, song.lines.map((l) => l.text).join(" ")),
  // a reserva de todos os temas: o que a fonte do tema não tem (ex.: "é" na Jua) vem da Nunito, não do sistema
  document.fonts.load(`900 72px "Nunito"`, song.lines.map((l) => l.rom + l.text).join(" ")),
]);
const familias = (...f: string[]) => f.map((x) => `"${x}"`).join(", ");

import { Escalacao, corDe, type Membro } from "./Escalacao";
import { abertura, vezEm, vezes, virar, type Dueto } from "./dueto";
import { adlibs, cantando, currentLine, danceBreak, leadDe, retratos, showTime, wordProgress, type Line } from "./timing";

// 5.11: a troca de frase, em 0,27 s: a atual sai subindo na primeira metade, e a próxima sobe para o lugar na segunda
// (as duas juntas se sobrepunham e embaralhavam o texto)
const TROCA_S = 0.27;
const SOBE_PX = 46;

// lyrics_offset (2.8): positivo atrasa a letra; a posição da letra é a do áudio menos ele
// members (3.7): os membros do grupo na ordem do perfil, com a foto na mesma pasta do fundo
// fundo_letra (3.8): o fundo medido atrás da letra; as cores dos membros são clareadas contra ele
export type Song = { artist: string; title: string; duration: number; lines: Line[]; lyrics_offset?: number; fundo?: "mv" | "capa"; members?: Membro[]; fundo_letra?: string };
// os endereços vêm de fora: no render, arquivos locais; no celular, o R2
// dueto (You & Me): o membro dela, o da parceira e o lado de cada membro (app/dueto.py)
export type KaraokeProps = { song?: Song; audioUrl: string; backgroundUrl: string; backgroundVideoUrl?: string; tema?: string; dueto?: Dueto };

const outline = "0 0 2px #000, 0 0 2px #000, 0 4px 18px rgba(0,0,0,.65)";

// espaço entre palavras (margem à direita de cada palavra)
const GAP_EM = 0.28;

// uma palavra pode quebrar depois de um hífen ("ringdingdong-ringdingdong"): cada pedaço é
// uma caixa; sem isso uma palavra enorme não cabe em 2 linhas nem com a fonte pela metade
const pieces = (word: string) => word.split(/(?<=-)/);

// cada palavra enche no tempo em que é cantada (timing.ts), então uma frase
// quebrada em duas linhas enche na ordem de leitura e no ritmo do cantor
const FillText = ({ text, progress, size, font, weight, role, T, cores }: { text: string; progress: number[]; size: number; font: string; weight: string; role: string; T: Tema; cores?: string[] }) => {
  // 5.11: a palavra que está sendo cantada sobe um pouquinho
  const sobe = Math.round(size * 0.08);
  const words = text.split(/\s+/).filter(Boolean);
  // a romanização pode ter outro número de palavras que o Hangul: aí enche pela média
  const avg = progress.length ? progress.reduce((a, b) => a + b, 0) / progress.length : 0;
  const total = words.reduce((n, w) => n + w.length, 0);
  let before = 0;
  return (
    <div data-check={role} style={{ fontFamily: font, fontWeight: weight, fontSize: size, lineHeight: 1.15, textShadow: outline }}>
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

// largura útil da letra na área segura (x de 70 a 900, 1.10)
const TEXT_WIDTH = 830;

// quantas linhas o texto ocupa a este tamanho, com as mesmas caixas e margens do FillText
function rowsAt(text: string, fontFamily: string, fontSize: number, fontWeight: string): number {
  let rows = 1, x = 0;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const parts = pieces(w);
    parts.forEach((part, j) => {
      // arredondado para cima: o navegador quebra a linha um pouco antes da conta exata (1.45)
      const ww = Math.ceil(measureText({ text: part, fontFamily, fontSize, fontWeight }).width + (j === parts.length - 1 ? GAP_EM * fontSize : 0)) + 1;
      if (x > 0 && x + ww > TEXT_WIDTH) { rows++; x = 0; }
      x += ww;
    });
  }
  return rows;
}

// a maior escala (até 1) em que o texto cabe em 2 linhas; no mínimo 0,5
function fitScale(text: string, fontFamily: string, base: number, fontWeight: string): number {
  for (let s = 1; s > 0.5; s -= 0.04) if (rowsAt(text, fontFamily, Math.round(base * s), fontWeight) <= 2) return s;
  return 0.5;
}

// uma frase na tela: a romanização e, embaixo, o Hangul
// frase longa: no máximo 2 linhas, diminuindo a fonte até caber (medindo a largura real)
// 3.8: a cor de quem canta: um membro, a cor dele; dois ou mais (dueto, "todos"), um degradê com as cores deles
export const TODOS = "#ffd166";
// 3.9: o retrato grande: 22% de opacidade, entrando e saindo em 0,3 s
const RETRATO_ALFA = 0.22, RETRATO_FADE_S = 0.3;
// escurecido: o retrato não pode clarear o fundo atrás da letra a ponto de a cor do membro deixar de se ler (3.5)
const RETRATO_BRILHO = 0.45;
function corQuem(ids: string[] | undefined, cor: Record<string, string>, T: Tema): string {
  const c = (ids ?? []).includes("all") ? Object.values(cor) : (ids ?? []).map((x) => cor[x]).filter(Boolean);
  return !c.length ? T.cheio : c.length === 1 ? c[0] : `linear-gradient(90deg, ${c.join(", ")})`;
}
// a palavra cantada: cor lisa, ou o degradê recortado no texto
const pinta = (c: string, T: Tema): React.CSSProperties => c.startsWith("linear-gradient")
  ? { color: "transparent", backgroundImage: c, WebkitBackgroundClip: "text", backgroundClip: "text", textShadow: "none" }
  : { color: c, textShadow: c === T.cheio ? T.brilho ?? "none" : "none" };

// "● NOME" na cor de quem canta, acima da frase; todos: "TODOS", dourado
const Quem = ({ ids, membros, cor, T, size, role, dueto }: { ids?: string[]; membros: Membro[]; cor: Record<string, string>; T: Tema; size: number; role: string; dueto?: boolean }) => {
  if (!ids?.length || !membros.length) return null;
  const todos = ids.includes("all");
  return (
    <div data-check={role} style={{ fontFamily: familias(T.rom.familia, "Nunito"), fontWeight: T.rom.peso, fontSize: size, letterSpacing: 2, marginBottom: 8, textShadow: outline }}>
      {todos ? <span style={{ color: TODOS, textShadow: `0 0 14px ${TODOS}, ${outline}` }}>{dueto ? "★ JUNTAS" : "★ TODOS"}</span>
        : dueto ? ids.map((x) => membros.find((m) => m.id === x)).filter(Boolean).map((m) => (
          <span key={m!.id} style={{ color: cor[m!.id], marginRight: 18, textShadow: `0 0 14px ${cor[m!.id]}, ${outline}` }}>★ {m!.name}</span>))
        : ids.map((x) => membros.find((m) => m.id === x)).filter(Boolean).map((m) => (
          <span key={m!.id} style={{ color: cor[m!.id], marginRight: 18 }}>● {m!.name.toUpperCase()}</span>))}
    </div>
  );
};

const Frase = ({ l, progress, T, membros, fundo, dueto }: { l: Line; progress: number[]; T: Tema; membros: Membro[]; fundo?: string; dueto?: boolean }) => {
  const cor = corDe(membros, fundo);
  const ws = l.text.split(/\s+/).filter(Boolean);
  const romWs = l.rom.split(/\s+/).filter(Boolean);
  const ad = membros.length ? adlibs(l.text) : ws.map(() => false);
  const cores = membros.length ? ws.map((_, k) => corQuem(l.wordSingers?.[k] ?? l.singers, cor, T)) : undefined;
  // o ad-lib vai para uma linha menor embaixo (a romanização só se tiver uma palavra para cada palavra)
  const sep = ad.some(Boolean) && romWs.length === ws.length;
  const pega = <X,>(xs: X[], adlib: boolean) => xs.filter((_, k) => !sep || ad[k] === adlib);
  const rom = pega(romWs, false).join(" "), han = pega(ws, false).join(" ");
  const quem = l.singers?.includes("all") ? ["all"] : (l.singers ?? []).filter((x) => !sep || ws.some((_, j) => !ad[j] && (l.wordSingers?.[j] ?? l.singers)?.includes(x)));
  return (
    <div>
      <Quem ids={quem} membros={membros} cor={cor} T={T} size={30} role="quem" dueto={dueto} />
      <FillText role="rom" text={rom} progress={pega(progress, false)} size={Math.round(72 * fitScale(rom, T.rom.familia, 72, T.rom.peso))}
        font={familias(T.rom.familia, "Nunito")} weight={T.rom.peso} T={T} cores={cores && pega(cores, false)} />
      {l.hasHangul && (
        <div style={{ marginTop: 14 }}>
          <FillText role="hangul" text={han} progress={pega(progress, false)} size={Math.round(48 * fitScale(han, T.hangul, 48, "400"))}
            font={familias(T.hangul, T.rom.familia, "Nunito")} weight="400" T={T} cores={cores && pega(cores, false)} />
        </div>
      )}
      {sep && (
        <div style={{ marginTop: 12, opacity: 0.9 }}>
          <FillText role="adlib" text={pega(romWs, true).join(" ")} progress={pega(progress, true)} size={36}
            font={familias(T.rom.familia, "Nunito")} weight={T.rom.peso} T={T} cores={cores && pega(cores, true)} />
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

export const Karaoke = ({ song: original, audioUrl, backgroundUrl, backgroundVideoUrl, tema, dueto }: KaraokeProps) => {
  const T = acharTema(tema);
  // You & Me: a música vira de duas pessoas, VOICEPARTS e YOU, com as fotos dos dois membros escolhidos
  const song = useMemo(() => (original && dueto && original.members ? virar(original, dueto, T) : original), [original, dueto, T]);
  const vs = useMemo(() => (song && dueto ? vezes(song.lines) : []), [song, dueto]);
  const D = !!dueto;
  const [ready, setReady] = useState(false);
  const [handle] = useState(() => delayRender("fontes da letra"));
  const [liberado] = useState(() => ({ feito: false }));
  useEffect(() => {
    if (!song) return;
    // a prévia (2.20) troca a música: carrega os caracteres novos; o render só é liberado uma vez
    // a prévia troca a música e o tema (5.2): carrega o que faltar; o render só é liberado uma vez
    fontsReady(song, T).then(() => { setReady(true); if (!liberado.feito) { liberado.feito = true; continueRender(handle); } });
  }, [handle, song, liberado, T]);
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  // 3.9: os trechos longos de uma pessoa só, calculados uma vez por música
  const fotos = useMemo(() => (song?.members ?? []).filter((m) => m.photo), [song]);
  const trechos = useMemo(() => (song && fotos.length ? retratos(song.lines, fotos.map((m) => m.id)) : []), [song, fotos]);
  if (!song || !ready) return null;
  const t = frame / fps - (song.lyrics_offset ?? 0);
  const i = currentLine(song.lines, t);
  // 5.11: na introdução, antes de a primeira frase entrar, ela já aparece apagada e sem encher
  const intro = i < 0 && song.lines.length > 0 && t < showTime(song.lines, 0);
  const line = i >= 0 ? song.lines[i] : intro ? song.lines[0] : undefined;
  const next = i >= 0 ? song.lines[i + 1] : undefined;
  const progress = line && !intro ? wordProgress(line, t, leadDe(song.lines, i)) : line ? line.text.split(/\s+/).filter(Boolean).map(() => 0) : [];
  const zoom = interpolate(frame, [0, durationInFrames], [1.05, 1.18]);
  // 5.11: a troca: a frase que entra sobe para o lugar, e a que estava sai subindo
  const entrou = i >= 0 ? showTime(song.lines, i) : -Infinity;
  const k = Math.min(1, Math.max(0, (t - entrou) / TROCA_S));
  const saindo = i > 0 && k < 1 && currentLine(song.lines, entrou - 0.01) === i - 1 ? song.lines[i - 1] : undefined;
  // 5.5: na pausa longa no meio da música, "DANCE BREAK" no lugar da letra, pulsando duas vezes por segundo
  const db = i < 0 ? danceBreak(song.lines, t) : undefined;
  const dbOpacity = db ? Math.min(1, (t - db[0]) / 0.3, (db[1] - t) / 0.3) : 0;
  const pulso = 1 + 0.06 * Math.max(0, Math.sin(2 * Math.PI * 2 * t));

  return (
    <AbsoluteFill style={{ backgroundColor: T.base, color: T.texto }}>
      {/* 5.1: o MV desfocado e escurecido acompanhando a música; sem ele, a capa com zoom lento */}
      {backgroundVideoUrl ? <OffthreadVideo src={backgroundVideoUrl} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        : <Img src={backgroundUrl} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom})` }} />}
      {/* fundo sempre escuro, seja qual for a capa: a letra precisa ser legível. O MV já vem a 40% do brilho: escurece
          mais só atrás da letra (0,6 deixa 99,5% dos pontos do Fancy no fundo de referência das cores, 3.5) e aparece em cima e embaixo */}
      <AbsoluteFill style={{ background: veu(T, !!backgroundVideoUrl) }} />
      {/* 3.9: o retrato grande de quem canta um trecho longo, suave, atrás da letra; entra e sai em RETRATO_FADE_S */}
      {(() => {
        const r = trechos.find((x) => t >= x.de - RETRATO_FADE_S && t < x.ate + RETRATO_FADE_S);
        const m = r && fotos.find((x) => x.id === r.id);
        if (!r || !m) return null;
        const a = Math.max(0, Math.min(1, (t - r.de + RETRATO_FADE_S) / RETRATO_FADE_S, (r.ate + RETRATO_FADE_S - t) / RETRATO_FADE_S));
        const pasta = backgroundUrl.slice(0, backgroundUrl.lastIndexOf("/"));
        return (
          <Img data-check="retrato" data-membro={m.id} data-alfa={a.toFixed(2)} src={/^(data:|https?:|\/)/.test(m.photo!) ? m.photo! : `${pasta}/${m.photo}`}
            style={{ position: "absolute", left: 140, top: 560, width: 800, height: 800, borderRadius: "50%", objectFit: "cover", opacity: RETRATO_ALFA * a, filter: `brightness(${RETRATO_BRILHO})`,
              WebkitMaskImage: "radial-gradient(circle, #000 45%, transparent 70%)", maskImage: "radial-gradient(circle, #000 45%, transparent 70%)" }} />
        );
      })()}
      {/* 3.8: uma luz suave na cor de quem canta, atrás da letra */}
      {(() => {
        const q = song.members?.length ? cantando(song.lines, t) : undefined;
        if (!q?.length) return null;
        const cor = corDe(song.members!, song.fundo_letra), c = q.includes("all") ? TODOS : cor[q[0]];
        return c ? <AbsoluteFill data-check="luz" data-cor={c} style={{ background: `radial-gradient(ellipse 70% 30% at 40% 50%, ${c}33, transparent 70%)` }} /> : null;
      })()}
      <Audio src={audioUrl} />

      <div style={{ position: "absolute", top: 260, left: 70, right: 180, fontFamily: familias(T.rom.familia, "Nunito"), fontWeight: T.rom.peso, fontSize: 34, letterSpacing: 4, opacity: 0.85 }}>
        {song.title.toUpperCase()} · {song.artist.toUpperCase()}
      </div>
      <div style={{ position: "absolute", top: 310, left: 70, fontFamily: familias(T.rom.familia, "Nunito"), fontWeight: T.rom.peso, fontSize: 26, letterSpacing: 6, color: T.cheio }}>VOICEPARTS ON STAGE</div>
      {/* 3.7: a escalação; as fotos ficam na pasta do fundo (no render, no player e na prévia) */}
      {song.members?.length ? <Escalacao membros={song.members} lines={song.lines} t={t} pasta={backgroundUrl.slice(0, backgroundUrl.lastIndexOf("/"))} T={T} fundo={song.fundo_letra} dupla={D} /> : null}

      {/* You & Me: o aviso de vez, entre as duas fotos, nos 2 s antes de cada entrada de um lado (ou das duas juntas) */}
      {D && (() => {
        const v = vezEm(vs, t);
        if (!v) return null;
        const c = v.lado === "all" ? TODOS : corDe(song.members!, song.fundo_letra)[v.lado];
        return (
          <div data-check="vez" data-lado={v.lado} style={{ position: "absolute", top: 470, left: 70, width: 830, textAlign: "center", fontFamily: familias(T.rom.familia, "Nunito"),
            fontWeight: T.rom.peso, fontSize: 54, lineHeight: 1.1, color: c, textShadow: `0 0 18px ${c}, ${outline}`, transform: `scale(${pulso})` }}>
            {v.lado === "all" ? "JUNTAS" : v.lado === "you" ? "YOU" : "VOICEPARTS"}<br />🎤
          </div>
        );
      })()}
      {/* You & Me: o cartão de abertura, na introdução sem voz: quem assiste sabe logo que a parte da YOU é dele */}
      {D && abertura(song.lines, t) && (
        <div data-check="abertura" style={{ position: "absolute", top: 1120, left: 70, right: 180, fontFamily: familias(T.rom.familia, "Nunito"), fontWeight: T.rom.peso, textShadow: outline }}>
          <div style={{ fontSize: 92, lineHeight: 1 }}><span style={{ color: T.cheio }}>VOICEPARTS</span> 💞 <span style={{ color: corDe(song.members!, song.fundo_letra).you }}>YOU</span></div>
          <div style={{ fontSize: 46, marginTop: 24 }}>Canta comigo! A parte da <span style={{ color: corDe(song.members!, song.fundo_letra).you }}>YOU</span> é sua 🎤</div>
        </div>
      )}

      {saindo && (
        <div style={{ position: "absolute", top: 760, left: 70, right: 180, textAlign: "left", opacity: Math.max(0, 1 - 2 * k), transform: `translateY(${-SOBE_PX * 1.5 * k}px)` }}>
          <Frase l={saindo} progress={wordProgress(saindo, t, leadDe(song.lines, i - 1))} T={T} membros={song.members ?? []} fundo={song.fundo_letra} dueto={D} />
        </div>
      )}
      <div style={{ position: "absolute", top: 760, left: 70, right: 180, textAlign: "left",
        opacity: D && abertura(song.lines, t) ? 0 : intro ? 0.4 : saindo ? Math.max(0, 2 * k - 1) : 1, transform: saindo ? `translateY(${SOBE_PX * (1 - k)}px)` : undefined }}>
        {line && <Frase l={line} progress={progress} T={T} membros={song.members ?? []} fundo={song.fundo_letra} dueto={D} />}
        {next && (
          <div style={{ marginTop: 56, opacity: 0.5 }}>
            {/* 3.8: a próxima frase já mostra quem vai cantar */}
            <Quem ids={next.singers?.includes("all") ? ["all"] : next.singers} membros={song.members ?? []} cor={corDe(song.members ?? [], song.fundo_letra)} T={T} size={24} role="quem-next" dueto={D} />
            <div data-check="next" style={{ fontFamily: familias(T.rom.familia, "Nunito"), fontWeight: T.rom.peso, fontSize: 46, textShadow: outline }}>{next.rom}</div>
          </div>
        )}
      </div>

      {db && (
        <div data-check="dance" style={{ position: "absolute", top: 760, left: 70, right: 180, opacity: dbOpacity, transform: `scale(${pulso})`,
          transformOrigin: "left center", fontFamily: familias(T.rom.familia, "Nunito"), fontWeight: T.rom.peso, fontSize: 110, lineHeight: 1,
          letterSpacing: 4, color: T.cheio, textShadow: T.brilho ?? outline }}>
          DANCE<br />BREAK
        </div>
      )}

      <div style={{ position: "absolute", left: 70, right: 180, bottom: 470, height: 6, borderRadius: 3, background: "rgba(255,255,255,.25)" }}>
        <div style={{ width: `${(frame / durationInFrames) * 100}%`, height: "100%", borderRadius: 3, background: T.cheio }} />
      </div>
    </AbsoluteFill>
  );
};
