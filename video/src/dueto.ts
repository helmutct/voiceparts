// You & Me (17/11/2026): a música do grupo vira um dueto. A divisão (o lado de cada membro) vem do pedido (app/dueto.py);
// o lado de cada palavra, com as trocas rápidas viradas em JUNTAS, é a conta de divisao.ts (a mesma do computador). Aqui a
// música vira uma de duas "pessoas": VOICEPARTS (o membro dela) e YOU (a parceira), cada uma com a foto do membro escolhido.
import type { Membro } from "./Escalacao";
import type { Song } from "./Karaoke";
import type { Tema } from "./temas";
import { palavras } from "./divisao";
import { SUA_VEZ_S, adlibs, partesDe, type Line } from "./timing";

export type Dueto = { voiceparts: string; you: string; lados: Record<string, "voiceparts" | "you"> };
export const LADOS = ["voiceparts", "you"] as const;
export const JUNTAS = "all";
const IDS = { voiceparts: ["voiceparts"], you: ["you"], juntas: [JUNTAS] } as const;

export function virar(song: Song, d: Dueto, T: Tema): Song {
  const m = (id: string) => song.members?.find((x) => x.id === id);
  const pessoa = (id: string, nome: string, cor: string): Membro => ({ id: nome.toLowerCase(), name: nome, color: cor, photo: m(id)?.photo, sub: m(id)?.name });
  // cada palavra com o lado dela. A frase com troca no meio (uma canta, a outra entra no fim) fica com os dois nomes,
  // como no karaokê de sempre; JUNTAS quando cantam as mesmas palavras (ou num pedacinho curto no meio da outra)
  const pl = palavras(song, d.lados);
  const lines: Line[] = song.lines.map((l, i) => {
    if (!l.singers) return l;
    const ws = pl[i].map((lado) => (lado ? [...IDS[lado]] : []));
    // o nome da frase vem da letra principal (o ad-lib entre parênteses não dá o nome): a principal toda JUNTAS com um
    // ad-lib da YOU é "★ JUNTAS", não "★ YOU"
    const ad = adlibs(l.text), principal = ws.filter((_, k) => !ad[k]).flat();
    const u = [...new Set(principal.length ? principal : ws.flat())], sem = u.filter((x) => x !== JUNTAS);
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
