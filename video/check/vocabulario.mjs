// Conferência do vocabulário (12/11/2026): um nome para cada coisa, em todas as telas dela, nos avisos do celular e nas
// peças comuns. Procura no que aparece para ela (o texto da página e os textos entre aspas do código, fora dos
// comentários) os nomes antigos ou internos, que confundem: a mesma coisa com dois nomes, ou um termo de dentro do
// sistema. Uso: node check/vocabulario.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PUB = join(import.meta.dirname, "..", "..", "cloud", "public");
// as telas dela (as do papai e as de teste ficam de fora), o aviso do celular e as peças comuns
const ARQS = ["index.html", "video.html", "dueto.html", "ajustar.html", "ajustes.html", "grupo.html", "gravar.html", "fotos.html", "fotos-demo.js", "sw.js", "ui.js", "salvar.js"];
// [proibido, o nome certo]
const PROIBIDOS = [
  [/Seja um membro/i, "Ser um membro"],
  [/Tá estranho/i, "Letra errada"],
  [/Salvar vídeo/i, "Salvar no celular"],
  [/Salvar na galeria/i, "Salvar no celular"],
  [/Ajustar uma frase/i, "Acertar o tempo de uma frase"],
  [/quase pronta/i, "tem partes pra conferir"],
  [/\bfila\b/i, "(palavra de sistema: diga o que acontece)"],
  // 13/11/2026: promessas que não são verdade, e nomes que confundem
  [/em instantes/i, "o tempo medido (um ajuste leva uns 10 minutos)"],
  [/ficam prontas agora/i, "uma música nova fica pronta em uns 20 minutos"],
  [/troca sozinho/i, "o player te oferece trocar"],
  [/escalação/i, "quem canta cada parte"],
  [/Letra errada/, "Fora do tempo (o botão é sobre o tempo da letra)"],
  [/Quero cantar!/, "Pedir essa música (ela não fica pronta na hora)"],
  // (13/11/2026: frases que soavam estranhas, achadas lendo uma por uma)
  [/refeit/i, "\"mudam quando você faz algum ajuste nelas\" (refazer é palavra do sistema)"],
  [/nuvem/i, "\"guardado pra economizar espaço\" (nuvem é palavra técnica)"],
  [/só anda/i, "\"o computador precisa estar ligado\" (música não anda)"],
  [/fica mudo/i, "\"a voz dele some nas partes que ele canta sozinho\""],
  [/da cantora/i, "\"a voz original\" (há vocalista homem, e banda)"],
  [/karaokê de K-pop/i, "\"o seu karaokê: K-pop e outras músicas\""],
  [/outra música d(o grupo|ele)/i, "(pedir outra música não traz membros para quem não é grupo)"],
  [/recorto no rosto/i, "\"ajusto a foto em volta do rosto\""],
  // 17/11/2026: o app simplificado: dois jeitos de cantar (Karaokê e You & Me); o que saiu não aparece mais
  [/Ser um membro|Seja um membro/i, "You & Me (o modo de grupo agora é o dueto)"],
  [/Adivinha quem canta/i, "(o jogo saiu: música sem quem canta cada parte é karaokê)"],
  [/Me ajuda a conferir|👀 conferir/i, "(o conferir saiu: Fora do tempo e os Ajustes)"],
  [/Tema dos vídeos|Escolher o tema/i, "(o tema saiu da tela: os vídeos ficam no Clássico)"],
  [/Com a câmera|Enviar um vídeo/i, "Gravar (só a voz: o rosto dela não vai nos vídeos)"],
  [/Gravar meu cover/i, "Gravar"],
  // 18/11/2026: no You & Me, o nome de um membro não diz a ninguém quando é a vez. 19/11/2026 (o vídeo branco): as
  // pessoas são ME e YOU, e as duas juntas ME & YOU (os nomes de antes, EU, VOCÊ e NÓS, saíram)
  [/(?<!\p{L})(EU|VOCÊ|NÓS)(?!\p{L})|VOICEPARTS \(|\bJUNTAS\b|Outra dupla|Quem você vai ser/u, "ME, YOU e ME & YOU (You & Me)"],
];
// o que aparece para ela. Textos entre aspas que são só códigos de estado (comparados no código, nunca mostrados) não contam
const CODIGOS = new Set(['"quase pronta"', "'quase pronta'"]);
const brancos = (m) => m.replace(/[^\n]/g, " ");
function visivel(fonte, html) {
  const s = fonte.replace(/<!--[\s\S]*?-->/g, brancos).replace(/\/\*[\s\S]*?\*\//g, brancos)
    .replace(/(^|[^:"'`\\])(\/\/.*)$/gm, (m, p, c) => p + brancos(c));
  const out = [];
  for (const m of s.matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g)) if (!CODIGOS.has(m[0])) out.push([m.index, m[0]]);
  if (html) {
    const semScript = s.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, brancos);
    for (const m of semScript.matchAll(/>([^<]+)</g)) out.push([m.index, m[1]]);
  }
  return out.map(([i, t]) => [s.slice(0, i).split("\n").length, t]);
}
let falhas = 0;
for (const a of ARQS) {
  for (const [linha, t] of visivel(readFileSync(join(PUB, a), "utf-8"), a.endsWith(".html"))) {
    for (const [re, certo] of PROIBIDOS) if (re.test(t)) { falhas++; console.log(`FALHOU ${a}:${linha}: "${t.match(re)[0]}" → ${certo}`); }
  }
}
console.log(falhas ? `\n${falhas} problema(s)` : "tudo certo");
process.exit(falhas ? 1 : 0);
