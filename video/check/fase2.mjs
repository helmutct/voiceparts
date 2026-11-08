// Fechamento da fase 2 (2.27): roda as provas da fase no Chrome sem janela, em tamanho de iPhone e de Android, e
// resume. Aqui só as que não mudam nada de verdade (ou trocam a resposta da nuvem): as que gravam ajustes, pedidos e
// eventos de verdade (busca, lista, ajuste, ajustar, atraso, conferir, estranho, eventos) rodaram uma vez em cada
// task, com a limpeza depois, e estão anotadas no plano.
// Uso: node check/fase2.mjs <url> <slug de uma música pronta> <slug de uma quase pronta>
import { spawnSync } from "node:child_process";

const [BASE, PRONTA, QUASE] = process.argv.slice(2);
const provas = [
  ["2.3/2.5/2.7/2.11/2.17 telas", ["telas.mjs", `${BASE}/`, `${BASE}/#buscar`, `${BASE}/video?musica=${PRONTA}`, `${BASE}/ajustes?musica=${PRONTA}`,
    `${BASE}/ajustar?musica=${PRONTA}&frase=2`, `${BASE}/conferir?musica=${QUASE}`, `${BASE}/roteiro`], false],
  ["2.12 erros amigáveis", ["erros.mjs", BASE], true],
  ["2.6 estados", ["estados.mjs", BASE], true],
  ["2.7 player", ["player.mjs", BASE, PRONTA], false],
  ["2.9 voz guia", ["guia.mjs", BASE, PRONTA], true],
  ["2.10 salvar na galeria", ["salvar.mjs", BASE, PRONTA], true],
  ["2.15 ícone na tela inicial", ["instalar.mjs", BASE], false],
  ["2.22 muitas dúvidas", ["duvidas.mjs", BASE, QUASE], true],
  ["2.23 não dá e botões", ["botoes.mjs", BASE, PRONTA], true],
];
const linhas = [];
for (const [nome, args, porCelular] of provas) {
  for (const celular of porCelular ? ["iphone", "android"] : ["(os dois)"]) {
    const r = spawnSync("node", [`check/${args[0]}`, ...args.slice(1)], { encoding: "utf-8", env: { ...process.env, CELULAR: celular === "android" ? "android" : "" } });
    const out = (r.stdout || "") + (r.stderr || "");
    const oks = (out.match(/^(ok |PASSOU)/gm) || []).length, falhas = (out.match(/^(FALHOU)/gm) || []).length;
    const ok = r.status === 0;
    linhas.push(`${ok ? "ok    " : "FALHOU"} ${nome} [${celular}]: ${oks} conferências${falhas ? `, ${falhas} falharam` : ""}`);
    console.log(linhas.at(-1));
    if (!ok) console.log(out.split("\n").filter((l) => /FALHOU|Error|problema/.test(l)).slice(0, 5).map((l) => "       " + l).join("\n"));
  }
}
const falhou = linhas.filter((l) => l.startsWith("FALHOU")).length;
console.log(falhou ? `\n${falhou} prova(s) falharam` : "\ntodas as provas passaram");
process.exit(falhou ? 1 : 0);
