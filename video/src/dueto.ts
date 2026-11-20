// You & Me (17/11/2026): a música do grupo vira um dueto. A divisão (o lado de cada membro) vem do pedido (app/dueto.py);
// o lado de cada palavra, com as trocas rápidas viradas em JUNTAS, é a conta de divisao.ts (a mesma do computador). Aqui a
// música vira uma de duas "pessoas".
// 18/11/2026: as pessoas são EU (as partes de quem grava) e VOCÊ (as da dupla), e as duas juntas são NÓS: num grupo de
// cinco dividido em dois, o nome de um membro não diz a ninguém quando é a sua vez. A foto de cada lado é a do membro
// recomendado daquele lado (o pedido traz qual), sem o nome dele. Por dentro, os lados continuam "voiceparts" e "you".
// 19/11/2026 (o vídeo branco): ME, YOU e ME & YOU, com os nomes fixos "Minji" (ME) e "Y/N" (YOU) junto da foto. A foto de
// cada lado pode ser a que ela escolheu (fotos.voiceparts / fotos.you: vale em todos os You & Me); senão, a do membro.
import type { Membro } from "./Escalacao";
import type { Song } from "./Karaoke";
import { BRANCO, type Tema } from "./temas";
import { VOZES, palavras, vozes } from "./divisao";
import { SUA_VEZ_S, adlibs, partesDe, showTime, type Line } from "./timing";

export type Dueto = { voiceparts: string; you: string; lados: Record<string, "voiceparts" | "you">; fotos?: { voiceparts?: string; you?: string } };
export const LADOS = ["voiceparts", "you"] as const;
export const JUNTAS = "all";
const IDS = { voiceparts: ["voiceparts"], you: ["you"], juntas: [JUNTAS] } as const;

// 20/11/2026: qualquer música. Sem os membros (solo, banda), as duas vozes das partes da letra (divisao.ts vozes): sem foto
// escolhida, o YOU mostra a capa (quem canta a música), e o ME o selo
export function virar(original: Song, d: Dueto, T: Tema): Song {
  const song = vozes(original) as Song;
  const m = (id: string) => song.members?.find((x) => x.id === id);
  const padrao = (id: string, lado: "voiceparts" | "you") => m(id)?.photo ?? ((VOZES as readonly string[]).includes(id) && lado === "you" ? "capa.jpg" : undefined);
  const pessoa = (lado: "voiceparts" | "you", id: string, nome: string, cor: string): Membro => ({ id: lado, name: nome, color: cor, photo: d.fotos?.[lado] ?? padrao(id, lado) });
  // cada palavra com o lado dela. A frase com troca no meio (uma canta, a outra entra no fim) fica com os dois lados,
  // como no karaokê de sempre; NÓS quando cantam as mesmas palavras (ou num pedacinho curto no meio da outra)
  const pl = palavras(song, d.lados);
  const lines: Line[] = song.lines.map((l, i) => {
    if (!l.singers) return l;
    const ws = pl[i].map((lado) => (lado ? [...IDS[lado]] : []));
    // o lado da frase vem da letra principal (o ad-lib entre parênteses não dá o lado): a principal toda NÓS com um
    // ad-lib de VOCÊ é NÓS, não VOCÊ
    const ad = adlibs(l.text), principal = ws.filter((_, k) => !ad[k]).flat();
    const u = [...new Set(principal.length ? principal : ws.flat())], sem = u.filter((x) => x !== JUNTAS);
    return { ...l, wordSingers: ws, singers: sem.length ? sem : u };
  });
  void T;
  return { ...song, lines, members: [pessoa("voiceparts", d.voiceparts, "ME", BRANCO.me), pessoa("you", d.you, "YOU", BRANCO.you)] };
}

// de que lado da tela a frase fica (como o "duet view" do Apple Music Sing): EU à esquerda, VOCÊ à direita, NÓS no meio
export type Alinhar = "left" | "right" | "center";
export const alinharDe = (l: Line | undefined): Alinhar =>
  !l?.singers?.length ? "left" : l.singers.includes(JUNTAS) ? "center" : l.singers[0] === "you" ? "right" : "left";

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

// a abertura (o cartão "EU 💞 VOCÊ"): na introdução, até a primeira frase aparecer
export const abertura = (lines: Line[], t: number) => lines.length > 0 && t >= 0 && t < showTime(lines, 0);
