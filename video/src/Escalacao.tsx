// A escalação (3.7): todos os membros sempre na tela, em fila, na ordem do perfil do grupo: foto redonda, anel na cor
// do membro, nome embaixo. Quem canta acende (colorido, ~20% maior, anel brilhando, barrinhas de som); quem não canta
// fica apagado e quase em preto e branco. A troca leva TROCA_S. Em K-pop a voz muda a cada 1–3 s: a fila fica parada
// e só a luz anda.
import { measureText } from "@remotion/layout-utils";
import { Img } from "remotion";

import { legivel } from "./cores";
import { cantando, cantandoAdlib, type Line } from "./timing";
import type { Tema } from "./temas";

// sub: You & Me, o nome do membro embaixo de "VOICEPARTS" e "YOU"
export type Membro = { id: string; name: string; color: string; photo?: string; sub?: string };

export const TROCA_S = 0.18;
const TOPO = 420, LARGURA = 830, VAO = 14, MAX = 116, MAX_DUPLA = 180;

// o quanto cada membro está aceso em `t` (0 a 1): a fração do último TROCA_S em que ele cantava, o que dá a troca suave
// a cor de cada membro como aparece no vídeo (3.5)
export const corDe = (membros: Membro[], fundo?: string) => Object.fromEntries(membros.map((m) => [m.id, legivel(m.color, fundo)]));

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

// o nome cabe na largura do membro: quebra entre as palavras ("BANG / CHAN") e diminui se uma palavra não couber
function tamanhoNome(nome: string, lado: number, T: Tema): number {
  let size = Math.max(16, Math.round(lado / 4.6));
  const maior = nome.toUpperCase().split(/\s+/).reduce((a, b) => (a.length >= b.length ? a : b), "");
  while (size > 12 && measureText({ text: maior, fontFamily: `"${T.rom.familia}", "Nunito"`, fontSize: size, fontWeight: T.rom.peso, letterSpacing: "1px" }).width > lado + VAO - 6) size--;
  return size;
}

// dupla (You & Me): as duas fotos grandes, uma em cada ponta, e o aviso de vez no meio
export const Escalacao = ({ membros, lines, t, pasta, T, fundo, dupla }: { membros: Membro[]; lines: Line[]; t: number; pasta: string; T: Tema; fundo?: string; dupla?: boolean }) => {
  const lado = dupla ? MAX_DUPLA : Math.min(MAX, Math.floor((LARGURA - VAO * (membros.length - 1)) / membros.length / 1.1));
  const acesa = luz(lines, membros, t);
  return (
    <div data-check={dupla ? "dupla" : "escalacao"} style={{ position: "absolute", top: TOPO, left: 70, width: LARGURA, display: "flex", justifyContent: dupla ? "space-between" : "center", gap: VAO }}>
      {membros.map((m) => {
        const a = acesa[m.id], cor = legivel(m.color, fundo);
        return (
          <div key={m.id} data-membro={m.id} data-luz={a.toFixed(2)} style={{ width: lado, display: "flex", flexDirection: "column", alignItems: "center",
            opacity: 0.4 + 0.6 * a, filter: `grayscale(${0.85 * (1 - a)})` }}>
            <div style={{ position: "relative", width: lado, height: lado, transform: `scale(${1 + 0.2 * a})`, transformOrigin: "center bottom", borderRadius: "50%", border: `${Math.max(3, Math.round(lado / 22))}px solid ${cor}`,
              boxShadow: a > 0 ? `0 0 ${Math.round(24 * a)}px ${cor}` : "none", overflow: "hidden", background: m.color, boxSizing: "border-box" }}>
              {m.photo ? <Img src={/^(data:|https?:|\/)/.test(m.photo) ? m.photo : `${pasta}/${m.photo}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                : <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: lado * 0.45,
                  fontFamily: "Nunito", fontWeight: 900, color: "#fff", textShadow: "0 2px 6px rgba(0,0,0,.5)" }}>{m.name[0]?.toUpperCase()}</div>}
            </div>
            {/* as barrinhas de som de quem canta */}
            <div style={{ display: "flex", gap: 4, alignItems: "flex-end", height: 18, marginTop: 6, opacity: a }}>
              {[0, 1, 2].map((k) => (
                <div key={k} style={{ width: 6, borderRadius: 3, background: cor, height: 6 + 12 * Math.abs(Math.sin(t * 9 + k * 1.7)) }} />
              ))}
            </div>
            <div style={{ marginTop: 2, width: lado + VAO, textAlign: "center", lineHeight: 1.05, fontFamily: `"${T.rom.familia}", "Nunito"`, fontWeight: T.rom.peso,
              fontSize: tamanhoNome(m.name, lado, T), letterSpacing: 1, color: a > 0.5 ? cor : T.texto, textShadow: "0 0 2px #000, 0 2px 8px rgba(0,0,0,.7)" }}>
              {m.name.toUpperCase()}
            </div>
            {m.sub && <div data-check="sub" style={{ fontFamily: `"${T.rom.familia}", "Nunito"`, fontWeight: T.rom.peso, fontSize: 24, opacity: 0.8, textShadow: "0 0 2px #000, 0 2px 8px rgba(0,0,0,.7)" }}>{m.sub}</div>}
          </div>
        );
      })}
    </div>
  );
};
