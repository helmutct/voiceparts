// You & Me (19/11/2026, o vídeo branco): a faixa do alto com as duas fotos coladas, na largura toda. ME (rosa) à esquerda e
// YOU (azul) à direita, com os nomes fixos "ME · Minji" e "YOU · Y/N". Quem canta se alarga e ganha a borda na cor do
// lado; as duas juntas (ME & YOU): do mesmo tamanho, com a borda dourada. Nos 2 s antes de cada entrada, a etiqueta do lado
// que vai entrar ganha o 🎤 e fica cheia (o aviso de vez).
import { Coluna, larguras, luz, type Membro } from "./Escalacao";
import { BRANCO, type Tema } from "./temas";
import type { Line } from "./timing";

export const NOME = { voiceparts: "ME", you: "YOU", all: "ME & YOU" } as const;
// o nome fixo junto de cada lado
export const QUEM = { voiceparts: "Minji", you: "Y/N" } as const;
export const COR = { voiceparts: BRANCO.me, you: BRANCO.you, all: BRANCO.juntos } as const;

export const Dupla = ({ membros, lines, t, pasta, T, vez }: {
  membros: Membro[]; lines: Line[]; t: number; pasta: string; T: Tema;
  vez?: { t: number; lado: string };   // a próxima entrada, quando está a menos de SUA_VEZ_S
}) => {
  const acesa = luz(lines, membros, t);
  const juntas = membros.length === 2 && membros.every((m) => acesa[m.id] > 0.5);
  const ws = larguras(2, membros.map((m) => (juntas ? 0 : acesa[m.id])));
  return (
    <div data-check="dupla" style={{ position: "absolute", top: 0, left: 0, width: 1080, height: 720, display: "flex", background: BRANCO.faixa }}>
      {membros.map((m, k) => {
        const lado = m.id as "voiceparts" | "you";
        const vezDele = !!vez && (vez.lado === lado || vez.lado === "all");
        const a = Math.max(acesa[m.id], vezDele ? 0.6 : 0);
        return (
          <div key={m.id} style={{ position: "relative", width: ws[k], height: "100%", flex: "none" }}>
            <Coluna m={m} largura={ws[k]} a={a} cor={COR[lado]} borda={juntas ? COR.all : COR[lado]} nome={`${NOME[lado]} · ${QUEM[lado]}${vezDele ? " 🎤" : ""}`}
              mostraNome pasta={pasta} T={T} />
            {vezDele && <div data-check="vez" data-lado={vez!.lado} style={{ display: "none" }}>{NOME[vez!.lado as "voiceparts" | "you" | "all"]}</div>}
          </div>
        );
      })}
    </div>
  );
};
