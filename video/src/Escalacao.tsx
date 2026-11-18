// A escalação (3.7): todos os membros sempre na tela, em fila, na ordem do perfil do grupo: foto redonda, anel na cor
// do membro, nome embaixo. Quem canta acende (colorido, ~22% maior, anel brilhando, barrinhas de som) e o nome vira uma
// etiqueta cheia na cor dele; quem não canta fica apagado e quase em preto e branco. A troca leva TROCA_S. Em K-pop a voz
// muda a cada 1–3 s: a fila fica parada e só a luz anda.
// 18/11/2026 ("o palco"): fotos maiores (do tamanho que o grupo deixa), nomes sempre legíveis, a fila na largura toda.
import { measureText } from "@remotion/layout-utils";
import { Img } from "remotion";

import { legivel, luminancia } from "./cores";
import { cantando, cantandoAdlib, type Line } from "./timing";
import type { Tema } from "./temas";

export type Membro = { id: string; name: string; color: string; photo?: string };

export const TROCA_S = 0.18;
// a faixa do palco: de x=80 a x=1000, a partir de y=TOPO
export const PALCO = { topo: 372, esquerda: 80, largura: 920 };
const VAO = 14;

// a cor de cada membro como aparece no vídeo (3.5)
export const corDe = (membros: Membro[], fundo?: string) => Object.fromEntries(membros.map((m) => [m.id, legivel(m.color, fundo)]));
// o texto em cima de uma etiqueta da cor `c`: escuro nas cores claras, branco nas escuras
export const tintaSobre = (c: string) => (luminancia(c) > 0.35 ? "#120c1c" : "#ffffff");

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

// o tamanho das fotos: o maior que cabe na fila (um grupo grande tem fotos menores)
export const ladoFoto = (n: number) => Math.min(n <= 2 ? 176 : n <= 4 ? 150 : 132, Math.floor((PALCO.largura - VAO * (n - 1)) / n / 1.12));
// o centro de cada foto na fila (a luz do palco vai até quem canta)
export const centros = (n: number) => {
  const lado = ladoFoto(n), total = n * lado + (n - 1) * VAO, x0 = PALCO.esquerda + (PALCO.largura - total) / 2;
  return Array.from({ length: n }, (_, k) => x0 + k * (lado + VAO) + lado / 2);
};

// o nome cabe na largura do membro: diminui se não couber
function tamanhoNome(nome: string, largura: number, T: Tema, base: number): number {
  let size = base;
  while (size > 13 && measureText({ text: nome.toUpperCase(), fontFamily: `"${T.rom.familia}", "Nunito"`, fontSize: size, fontWeight: T.rom.peso, letterSpacing: "1px" }).width > largura) size--;
  return size;
}

export const Foto = ({ m, lado, pasta, cor, borda }: { m: Membro; lado: number; pasta: string; cor: string; borda?: number }) => (
  <div style={{ width: lado, height: lado, borderRadius: "50%", border: `${borda ?? Math.max(4, Math.round(lado / 24))}px solid ${cor}`, overflow: "hidden",
    background: m.color, boxSizing: "border-box" }}>
    {m.photo ? <Img src={/^(data:|https?:|\/)/.test(m.photo) ? m.photo : `${pasta}/${m.photo}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      : <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: lado * 0.45,
        fontFamily: "Outfit, Nunito", fontWeight: 800, color: "#fff", textShadow: "0 2px 6px rgba(0,0,0,.5)" }}>{m.name[0]?.toUpperCase()}</div>}
  </div>
);

export const Escalacao = ({ membros, lines, t, pasta, T, fundo }: { membros: Membro[]; lines: Line[]; t: number; pasta: string; T: Tema; fundo?: string }) => {
  const n = membros.length, lado = ladoFoto(n);
  const acesa = luz(lines, membros, t);
  return (
    <div data-check="escalacao" style={{ position: "absolute", top: PALCO.topo, left: PALCO.esquerda, width: PALCO.largura, display: "flex", justifyContent: "center", gap: VAO }}>
      {membros.map((m) => {
        const a = acesa[m.id], cor = legivel(m.color, fundo);
        const nomeTam = tamanhoNome(m.name, lado + VAO - 8, T, Math.max(18, Math.min(28, Math.round(lado / 4.4))));
        return (
          <div key={m.id} data-membro={m.id} data-luz={a.toFixed(2)} style={{ width: lado, display: "flex", flexDirection: "column", alignItems: "center" }}>
            <div style={{ transform: `scale(${1 + 0.22 * a})`, transformOrigin: "center bottom", opacity: 0.45 + 0.55 * a, filter: `grayscale(${0.85 * (1 - a)})`,
              borderRadius: "50%", boxShadow: a > 0 ? `0 0 ${Math.round(34 * a)}px ${cor}, 0 0 ${Math.round(8 * a)}px ${cor}` : "none" }}>
              <Foto m={m} lado={lado} pasta={pasta} cor={cor} />
            </div>
            {/* as barrinhas de som de quem canta */}
            <div style={{ display: "flex", gap: 4, alignItems: "flex-end", height: 18, marginTop: 8, opacity: a }}>
              {[0, 1, 2].map((k) => <div key={k} style={{ width: 6, borderRadius: 3, background: cor, height: 6 + 12 * Math.abs(Math.sin(t * 9 + k * 1.7)) }} />)}
            </div>
            {/* o nome: de quem canta, numa etiqueta cheia na cor dele; dos outros, claro e legível */}
            <div style={{ marginTop: 4, padding: a > 0.5 ? "3px 10px" : "3px 0", borderRadius: 999, background: a > 0.5 ? cor : "transparent",
              color: a > 0.5 ? tintaSobre(cor) : "rgba(255,255,255,.78)", whiteSpace: "nowrap", lineHeight: 1.1,
              fontFamily: `"${T.rom.familia}", "Nunito"`, fontWeight: T.rom.peso, fontSize: nomeTam, letterSpacing: 1,
              textShadow: a > 0.5 ? "none" : "0 0 2px #000, 0 2px 8px rgba(0,0,0,.7)" }}>
              {m.name.toUpperCase()}
            </div>
          </div>
        );
      })}
    </div>
  );
};
