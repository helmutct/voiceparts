// You & Me (17/11/2026): a música do grupo vira um dueto. O PC (app/dueto.py) decide o lado de cada membro; aqui a
// música vira uma de duas "pessoas": VOICEPARTS (o membro dela) e YOU (a parceira), cada uma com a foto do membro escolhido.
// Quem canta uma frase, ou palavra: o lado dos cantores; "todos", ou cantores dos dois lados, é JUNTAS ("all").
import type { Membro } from "./Escalacao";
import type { Song } from "./Karaoke";
import type { Tema } from "./temas";
import { SUA_VEZ_S, partesDe, type Line } from "./timing";

export type Dueto = { voiceparts: string; you: string; lados: Record<string, "voiceparts" | "you"> };
export const LADOS = ["voiceparts", "you"] as const;
export const JUNTAS = "all";

export function ladoDe(quem: string[] | undefined, lados: Dueto["lados"]): string[] {
  if (!quem?.length) return [];
  if (quem.includes("all")) return [JUNTAS];
  const s = [...new Set(quem.map((q) => lados[q]).filter(Boolean))];
  return s.length > 1 ? [JUNTAS] : s;
}

export function virar(song: Song, d: Dueto, T: Tema): Song {
  const m = (id: string) => song.members?.find((x) => x.id === id);
  const pessoa = (id: string, nome: string, cor: string): Membro => ({ id: nome.toLowerCase(), name: nome, color: cor, photo: m(id)?.photo, sub: m(id)?.name });
  // por palavra: os dois lados na mesma palavra é JUNTAS. A frase com troca no meio (uma canta, a outra entra no fim)
  // fica com os dois nomes, como no karaokê de sempre; JUNTAS só quando cantam as mesmas palavras
  const lines: Line[] = song.lines.map((l) => {
    if (!l.singers) return l;
    if (!l.wordSingers) return { ...l, singers: ladoDe(l.singers, d.lados) };
    const ws = l.wordSingers.map((q) => ladoDe(q ?? l.singers, d.lados));
    const u = [...new Set(ws.flat())], sem = u.filter((x) => x !== JUNTAS);
    return { ...l, wordSingers: ws, singers: sem.length ? sem : u };
  });
  return { ...song, lines, members: [pessoa(d.voiceparts, "VOICEPARTS", T.cheio), pessoa(d.you, "YOU", T.par)] };
}

// a próxima vez de cada lado: o começo de cada parte que vem depois de SUA_VEZ_S ou mais sem aquele lado
export function vezes(lines: Line[]): { t: number; lado: string }[] {
  const out: { t: number; lado: string }[] = [];
  for (const lado of [...LADOS, JUNTAS]) {
    const p = partesDe(lines, lado);
    p.forEach((x, k) => { if (k === 0 || x[0] - p[k - 1][1] >= SUA_VEZ_S) out.push({ t: x[0], lado }); });
  }
  return out.sort((a, b) => a.t - b.t);
}

// o aviso que está na tela em `t`: o da próxima entrada que começa nos próximos SUA_VEZ_S
export const vezEm = (vs: { t: number; lado: string }[], t: number) => vs.find((v) => t >= v.t - SUA_VEZ_S && t < v.t);

// o cartão de abertura: na introdução sem voz, até ABERTURA_S, e some antes da primeira frase
export const ABERTURA_S = 4;
export const abertura = (lines: Line[], t: number) => t >= 0 && t < Math.min(ABERTURA_S, (lines[0]?.start ?? 0) - 0.3);
