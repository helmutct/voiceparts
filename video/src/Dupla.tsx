// You & Me (18/11/2026): o palco do dueto. Duas fotos (os membros recomendados de cada lado: não o nome deles, que não
// importa num grupo dividido em dois), com EU e VOCÊ embaixo, e NÓS no meio quando as duas cantam. Quem canta acende.
// Nos 2 s antes de cada entrada, o lado que vai entrar ganha um anel que se fecha (a contagem) e a etiqueta "🎤".
import { corDe, Foto, luz, tintaSobre, type Membro } from "./Escalacao";
import type { Tema } from "./temas";
import { OURO } from "./temas";
import { SUA_VEZ_S, type Line } from "./timing";

export const LADO_FOTO = 176;
// o centro de cada lado na tela (a luz do palco vai até ele)
export const CENTRO = { voiceparts: 250, you: 830, all: 540 } as const;
export const NOME = { voiceparts: "EU", you: "VOCÊ", all: "NÓS" } as const;

const Anel = ({ progresso, cor, lado }: { progresso: number; cor: string; lado: number }) => {
  const r = lado / 2 + 12, c = 2 * Math.PI * r;
  return (
    <svg width={2 * r + 12} height={2 * r + 12} style={{ position: "absolute", left: -18, top: -18, overflow: "visible" }}>
      <circle cx={r + 6} cy={r + 6} r={r} fill="none" stroke="rgba(255,255,255,.2)" strokeWidth={8} />
      <circle cx={r + 6} cy={r + 6} r={r} fill="none" stroke={cor} strokeWidth={8} strokeLinecap="round" strokeDasharray={`${c * progresso} ${c}`}
        transform={`rotate(-90 ${r + 6} ${r + 6})`} style={{ filter: `drop-shadow(0 0 8px ${cor})` }} />
    </svg>
  );
};

const Etiqueta = ({ texto, cor, T, vez }: { texto: string; cor: string; T: Tema; vez?: boolean }) => (
  <div style={{ marginTop: 14, padding: "6px 22px", borderRadius: 999, background: cor, color: tintaSobre(cor), fontFamily: `"${T.rom.familia}", "Nunito"`,
    fontWeight: T.rom.peso, fontSize: 38, letterSpacing: 2, lineHeight: 1.1, whiteSpace: "nowrap", boxShadow: vez ? `0 0 26px ${cor}` : "none" }}>{texto}</div>
);

export const Dupla = ({ membros, lines, t, pasta, T, fundo, vez, topo }: {
  membros: Membro[]; lines: Line[]; t: number; pasta: string; T: Tema; fundo?: string; topo: number;
  vez?: { t: number; lado: string };   // a próxima entrada, quando está a menos de SUA_VEZ_S
}) => {
  const acesa = luz(lines, membros, t), cor = corDe(membros, fundo);
  const juntas = membros.length === 2 && membros.every((m) => acesa[m.id] > 0.5);
  const progresso = vez ? Math.max(0, Math.min(1, 1 - (vez.t - t) / SUA_VEZ_S)) : 0;
  const lado = (m: Membro) => {
    const a = acesa[m.id], c = cor[m.id], vezDele = vez && (vez.lado === m.id || vez.lado === "all");
    return (
      <div key={m.id} data-membro={m.id} data-luz={a.toFixed(2)} style={{ position: "absolute", left: CENTRO[m.id as "voiceparts" | "you"] - LADO_FOTO / 2, top: 0, width: LADO_FOTO,
        display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div style={{ position: "relative", transform: `scale(${1 + 0.15 * a})`, transformOrigin: "center bottom", opacity: 0.5 + 0.5 * a, filter: `grayscale(${0.8 * (1 - a)})`,
          borderRadius: "50%", boxShadow: a > 0 ? `0 0 ${Math.round(40 * a)}px ${c}` : "none" }}>
          <Foto m={m} lado={LADO_FOTO} pasta={pasta} cor={c} borda={7} />
          {vezDele && <Anel progresso={progresso} cor={vez!.lado === "all" ? OURO : c} lado={LADO_FOTO} />}
        </div>
        {vezDele && vez!.lado !== "all"
          ? <div data-check="vez" data-lado={vez!.lado}><Etiqueta texto={`${NOME[m.id as "voiceparts" | "you"]} 🎤`} cor={c} T={T} vez /></div>
          : <Etiqueta texto={NOME[m.id as "voiceparts" | "you"]} cor={a > 0.5 ? c : "rgba(255,255,255,.18)"} T={T} />}
      </div>
    );
  };
  return (
    <div data-check="dupla" style={{ position: "absolute", top: topo, left: 0, width: 1080, height: 300 }}>
      {membros.map(lado)}
      {/* o meio: o coração, e NÓS quando as duas cantam (ou vão cantar) juntas */}
      <div style={{ position: "absolute", left: CENTRO.all - 160, width: 320, top: 40, display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div style={{ fontSize: 64, lineHeight: 1, transform: `scale(${juntas ? 1.2 : 1})` }}>💞</div>
        {vez?.lado === "all"
          ? <div data-check="vez" data-lado="all"><Etiqueta texto="NÓS 🎤" cor={OURO} T={T} vez /></div>
          : juntas ? <Etiqueta texto="NÓS" cor={OURO} T={T} /> : null}
      </div>
    </div>
  );
};
