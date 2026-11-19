// A faixa do alto (19/11/2026, o vídeo branco aprovado no protótipo): de y=0 a FAIXA.altura, na largura toda, as fotos
// retangulares coladas, uma coluna por membro, na ordem do perfil do grupo. Quem canta se alarga (a coluna cresce, com
// mola) e ganha a borda grossa na cor dele e o nome numa etiqueta cheia; quem não canta fica um pouco apagado. Sem foto,
// a coluna mostra a inicial sobre a cor do membro, clarinha. Em K-pop a voz muda a cada 1–3 s: a troca leva TROCA_S.
// (3.7 era a fila de fotos redondas; o "palco" de 18/11 a deixou maior; esta a troca pela faixa.)
import { Img } from "remotion";

import { escuro, luminancia } from "./cores";
import { cantando, cantandoAdlib, type Line } from "./timing";
import { BRANCO, type Tema } from "./temas";

export type Membro = { id: string; name: string; color: string; photo?: string };

export const TROCA_S = 0.18;
export const FAIXA = { altura: 720, largura: 1080 };

// a cor de cada membro como aparece no vídeo branco: o texto e as etiquetas com 4,5:1 sobre o branco
export const corDe = (membros: Membro[], _fundo?: string) => Object.fromEntries(membros.map((m) => [m.id, escuro(m.color)]));
// o texto em cima de uma etiqueta da cor `c`: escuro nas cores claras, branco nas escuras
export const tintaSobre = (c: string) => (luminancia(c) > 0.35 ? BRANCO.tinta : "#ffffff");

// o quanto cada membro está aceso em `t` (0 a 1): a fração do último TROCA_S em que ele cantava, o que dá a troca suave
export function luz(lines: Line[], membros: Membro[], t: number): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(membros.map((m) => [m.id, 0]));
  const N = 6;
  for (let k = 0; k < N; k++) {
    const tk = t - (TROCA_S * k) / (N - 1);
    const quem = cantando(lines, tk) ?? [], peso = cantandoAdlib(lines, tk) ? 0.5 : 1;   // 3.8: ad-lib acende pela metade
    for (const m of membros) if (quem.includes("all") || quem.includes(m.id)) out[m.id] += peso / N;
  }
  return out;
}

// quanto a coluna de quem canta cresce: num grupo grande, mais (a coluna parada fica estreita)
export const crescer = (n: number) => (n <= 2 ? 0.65 : n <= 5 ? 0.9 : 1.6);
// a largura de cada coluna, pelas luzes (soma = largura da tela)
export function larguras(n: number, acesas: number[]): number[] {
  const g = acesas.map((a) => 1 + crescer(n) * a), soma = g.reduce((x, y) => x + y, 0);
  return g.map((x) => (FAIXA.largura * x) / soma);
}

const src = (photo: string, pasta: string) => (/^(data:|https?:|blob:|\/)/.test(photo) ? photo : `${pasta}/${photo}`);

// a etiqueta do nome, embaixo à esquerda da coluna: cheia na cor de quem canta, branca nas outras
export const Nome = ({ texto, cor, cheia, T }: { texto: string; cor: string; cheia: boolean; T: Tema }) => (
  <div data-check="nome" style={{ position: "absolute", left: 22, bottom: 24, maxWidth: "calc(100% - 44px)", padding: "6px 20px", borderRadius: 999,
    background: cheia ? cor : "#ffffff", color: cheia ? tintaSobre(cor) : BRANCO.tinta, fontFamily: `"${T.rom.familia}", "Nunito"`, fontWeight: T.rom.peso,
    fontSize: 32, lineHeight: 1.25, letterSpacing: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", boxShadow: "0 2px 10px rgba(0,0,0,.18)" }}>{texto}</div>
);

// uma coluna: a foto (ou a inicial), a borda na cor de quem canta e o nome
export const Coluna = ({ m, largura, a, cor, borda, nome, mostraNome, pasta, T }: { m: Membro; largura: number; a: number; cor: string; borda: string; nome: string;
  mostraNome: boolean; pasta: string; T: Tema }) => (
  <div data-membro={m.id} data-luz={a.toFixed(2)} data-largura={largura.toFixed(0)} style={{ position: "relative", width: largura, height: "100%", overflow: "hidden", flex: "none",
    filter: `saturate(${0.55 + 0.45 * a}) brightness(${0.97 + 0.03 * a})` }}>
    {m.photo ? <Img src={src(m.photo, pasta)} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "50% 30%" }} />
      : <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: `${m.color}33`,
        fontFamily: `"${T.rom.familia}", "Nunito"`, fontWeight: 800, fontSize: 120, color: cor }}>{m.name[0]?.toUpperCase()}</div>}
    <div style={{ position: "absolute", inset: 0, boxShadow: `inset 0 0 0 ${Math.round(18 * a)}px ${borda}` }} />
    {mostraNome && <Nome texto={nome} cor={cor} cheia={a > 0.5} T={T} />}
  </div>
);

export const Escalacao = ({ membros, lines, t, pasta, T }: { membros: Membro[]; lines: Line[]; t: number; pasta: string; T: Tema; fundo?: string }) => {
  const acesa = luz(lines, membros, t);
  const ws = larguras(membros.length, membros.map((m) => acesa[m.id]));
  const todos = membros.length > 1 && membros.every((m) => acesa[m.id] > 0.5);
  return (
    <div data-check="escalacao" style={{ position: "absolute", top: 0, left: 0, width: FAIXA.largura, height: FAIXA.altura, display: "flex", background: BRANCO.faixa }}>
      {membros.map((m, k) => {
        const a = acesa[m.id], cor = escuro(m.color);
        return <Coluna key={m.id} m={m} largura={ws[k]} a={a} cor={cor} borda={todos ? BRANCO.juntos : escuro(m.color, 3)} nome={m.name}
          mostraNome={a > 0.5 && !todos} pasta={pasta} T={T} />;
      })}
    </div>
  );
};
