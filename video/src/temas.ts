// Os temas do vídeo (5.2): fonte, cores e brilho. O mesmo arquivo serve ao render no PC e à prévia no celular (2.20).
// A escolha fica salva na nuvem (/api/tema); o PC usa a escolha de agora no próximo vídeo que faz.
// O "véu" é a camada escura sobre a capa ou o MV: o brilho do tema. Atrás da letra ele é sempre forte o bastante para
// a letra ler com 4,5:1 (conferido em check/cores.test.mjs contra o véu sobre uma capa de brilho médio).
import "@fontsource/black-han-sans/400.css";
import "@fontsource/do-hyeon/400.css";
import "@fontsource/fredoka/600.css";
import "@fontsource/jua/400.css";
import "@fontsource/nunito/900.css";
import "@fontsource/righteous/400.css";

export type Tema = {
  nome: string;
  rom: { familia: string; peso: string };   // a romanização, o título e a próxima frase
  hangul: string;                             // o Hangul (o que ela não tem vem da fonte da romanização)
  texto: string;                              // a letra antes de ser cantada
  cheio: string;                              // a letra cantada, o "VOICEPARTS ON STAGE" e a barra
  par: string;                                // You & Me: a cor da YOU (a VOICEPARTS é o cheio)
  brilho?: string;                            // brilho em volta da letra cantada
  base: string;                               // a cor por baixo de tudo
  veu: { cor: string; capa: [number, number, number]; mv: [number, number, number] };   // [em cima, atrás da letra, embaixo]
};

export const TEMAS: Record<string, Tema> = {
  classico: { nome: "Clássico", rom: { familia: "Nunito", peso: "900" }, hangul: "Jua", texto: "#ffffff", cheio: "#ff5fa8", par: "#43d6ff",
    base: "#120c1c", veu: { cor: "10,6,18", capa: [0.55, 0.72, 0.55], mv: [0.2, 0.6, 0.2] } },
  neon: { nome: "Neon", rom: { familia: "Righteous", peso: "400" }, hangul: "Black Han Sans", texto: "#e8f7ff", cheio: "#2ef2ff", par: "#ff5fd2",
    brilho: "0 0 10px rgba(46,242,255,.85), 0 0 26px rgba(46,242,255,.45)",
    base: "#04050f", veu: { cor: "3,4,16", capa: [0.7, 0.8, 0.7], mv: [0.35, 0.7, 0.35] } },
  pastel: { nome: "Pastel", rom: { familia: "Fredoka", peso: "600" }, hangul: "Do Hyeon", texto: "#fff8f0", cheio: "#ad96ff", par: "#6fe3b4",
    base: "#2a1f33", veu: { cor: "34,22,44", capa: [0.4, 0.72, 0.4], mv: [0.15, 0.62, 0.15] } },
};

export const TEMA_PADRAO = "classico";
export const tema = (id?: string): Tema => TEMAS[id ?? ""] ?? TEMAS[TEMA_PADRAO];
