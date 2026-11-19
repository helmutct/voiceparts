// Os temas do vídeo (5.2): fonte, cores e brilho. O mesmo arquivo serve ao render no PC e à prévia no celular (2.20).
// A escolha fica salva na nuvem (/api/tema); o PC usa a escolha de agora no próximo vídeo que faz.
// O "véu" é a camada escura sobre a capa ou o MV: o brilho do tema. Atrás da letra ele é sempre forte o bastante para
// a letra ler com 4,5:1 (conferido em check/cores.test.mjs contra o véu sobre uma capa de brilho médio).
// 18/11/2026 ("o palco"): o Clássico com letra moderna (Outfit e Noto Sans KR); o desenho é o mesmo em todos os temas.
import "@fontsource/black-han-sans/400.css";
import "@fontsource/do-hyeon/400.css";
import "@fontsource/fredoka/600.css";
import "@fontsource/jua/400.css";
import "@fontsource/noto-sans-kr/500.css";
import "@fontsource/nunito/900.css";
import "@fontsource/outfit/500.css";
import "@fontsource/outfit/600.css";
import "@fontsource/outfit/800.css";
import "@fontsource/righteous/400.css";

export type Tema = {
  nome: string;
  rom: { familia: string; peso: string };   // a romanização, o título, as etiquetas e a próxima frase
  hangul: string;                             // o Hangul (o que ela não tem vem da fonte da romanização)
  hangulPeso: string;
  texto: string;                              // a letra antes de ser cantada
  cheio: string;                              // a letra cantada, o "VOICEPARTS ON STAGE" e a barra; no You & Me, o EU
  par: string;                                // You & Me: a cor do VOCÊ
  brilho?: string;                            // brilho em volta da letra cantada
  base: string;                               // a cor por baixo de tudo (o palco)
  veu: { cor: string; capa: [number, number, number]; mv: [number, number, number] };   // [em cima, atrás da letra, embaixo]
};

export const TEMAS: Record<string, Tema> = {
  classico: { nome: "Clássico", rom: { familia: "Outfit", peso: "800" }, hangul: "Noto Sans KR", hangulPeso: "500", texto: "#ffffff", cheio: "#ff5fa8", par: "#43d6ff",
    base: "#0d0a14", veu: { cor: "10,6,18", capa: [0.55, 0.72, 0.55], mv: [0.2, 0.6, 0.2] } },
  neon: { nome: "Neon", rom: { familia: "Righteous", peso: "400" }, hangul: "Black Han Sans", hangulPeso: "400", texto: "#e8f7ff", cheio: "#2ef2ff", par: "#ff5fd2",
    brilho: "0 0 10px rgba(46,242,255,.85), 0 0 26px rgba(46,242,255,.45)",
    base: "#04050f", veu: { cor: "3,4,16", capa: [0.7, 0.8, 0.7], mv: [0.35, 0.7, 0.35] } },
  pastel: { nome: "Pastel", rom: { familia: "Fredoka", peso: "600" }, hangul: "Do Hyeon", hangulPeso: "400", texto: "#fff8f0", cheio: "#ad96ff", par: "#6fe3b4",
    base: "#2a1f33", veu: { cor: "34,22,44", capa: [0.4, 0.72, 0.4], mv: [0.15, 0.62, 0.15] } },
};

// 19/11/2026: o vídeo branco (aprovado no protótipo). O fundo é branco em todos os temas (o tema muda as fontes); a letra
// escura, o Hangul e a tradução em cinza; ME rosa, YOU azul e ME & YOU (ou TODOS) dourado, escurecidos para ler no branco;
// sem membros, a letra enche em violeta (não se confunde com o ME)
export const BRANCO = { fundo: "#ffffff", faixa: "#f3f1f6", tinta: "#15111c", han: "#5b5566", en: "#6e6878", apagada: "#d9d5df",
  me: "#d6247a", you: "#087aa3", juntos: "#8f5f00", solo: "#6a3fd0" } as const;

// NÓS (no You & Me) e TODOS (no karaokê): as duas, ou o grupo inteiro
export const OURO = "#ffd166";
export const TEMA_PADRAO = "classico";
export const tema = (id?: string): Tema => TEMAS[id ?? ""] ?? TEMAS[TEMA_PADRAO];
