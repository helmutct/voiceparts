// Conferência da divisão do You & Me (18/11/2026): a conta do celular e do vídeo (src/divisao.ts, no pacote que vai para
// o celular, cloud/public/divisao.js) e a do computador (app/dueto.py, que o cover usa) dão o mesmo, em todas as duplas
// de todas as músicas de grupo: o lado de cada membro, o lado de cada palavra (com as trocas rápidas em JUNTAS) e os
// segundos de cada lado. E a divisão escolhida por ela (um membro trocado de lado) também.
// Uso: node check/divisao.mjs   (depois de `npm run build:divisao`)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { divisaoPadrao, lados, palavras, segundosLados } from "../../cloud/public/divisao.js";

const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const PUB = "public/musicas";
let musicas = 0;
for (const slug of readdirSync(PUB)) {
  const f = join(PUB, slug, "song.json");
  if (!existsSync(f)) continue;
  const song = JSON.parse(readFileSync(f, "utf-8"));
  // (20/11/2026: todas as músicas: as sem membros pelas vozes das partes da letra)
  if (!song.lines?.length) continue;
  musicas++;
  const py = JSON.parse(execFileSync("uv", ["run", "python", "-m", "app.dueto", join("video", PUB, slug), "--todas"], { cwd: "..", encoding: "utf-8", maxBuffer: 256 << 20 }));
  let iguais = 0, total = 0, juntasRapidas = 0;
  const ruins = [];
  // a divisão recomendada: sem bias e com cada membro como bias
  const { _padrao: padrao, ...pares } = py;
  let pIguais = 0;
  for (const [pref, esperado] of Object.entries(padrao)) {
    const d = divisaoPadrao(song, pref || null);
    pIguais += d.voiceparts === esperado.voiceparts && d.you === esperado.you && JSON.stringify(d.lados) === JSON.stringify(esperado.lados);
  }
  check(pIguais === Object.keys(padrao).length, `${slug}: a divisão recomendada é a mesma no celular e no computador (${pIguais} de ${Object.keys(padrao).length})`);
  for (const [par, esperado] of Object.entries(pares)) {
    const [a, y] = par.split("_");
    total++;
    const ls = lados(song, a, y), pl = palavras(song, ls), sg = segundosLados(song, ls);
    const ok = JSON.stringify(ls) === JSON.stringify(Object.fromEntries(Object.keys(ls).map((k) => [k, esperado.lados[k]])))
      && Object.keys(ls).length === Object.keys(esperado.lados).length
      && JSON.stringify(pl) === JSON.stringify(esperado.palavras)
      && ["voiceparts", "you", "juntas"].every((k) => Math.abs(sg[k] - esperado.segundos[k]) < 0.02);
    iguais += ok;
    if (!ok && ruins.length < 2) ruins.push(par);
    juntasRapidas = Math.max(juntasRapidas, pl.flat().filter((x) => x === "juntas").length);
  }
  check(iguais === total, `${slug}: o celular e o computador dividem igual em ${iguais} de ${total} duplas${ruins.length ? ` (diferem: ${ruins.join(", ")})` : ""}`);
}
// a divisão escolhida por ela: o primeiro dos outros membros trocado de lado
const ive = JSON.parse(readFileSync(join(PUB, "ive-kitsch", "song.json"), "utf-8"));
const padrao = lados(ive, "wonyoung", "yujin");
const comVoiceparts = Object.keys(padrao).filter((m) => !["wonyoung", "yujin"].includes(m) && padrao[m] === "voiceparts");
const outro = Object.keys(padrao).find((m) => !["wonyoung", "yujin"].includes(m) && padrao[m] === "you");
const escolhida = lados(ive, "wonyoung", "yujin", [...comVoiceparts, outro]);
const py = JSON.parse(execFileSync("uv", ["run", "python", "-m", "app.dueto", join("video", PUB, "ive-kitsch"), "wonyoung", "yujin", "--com-voiceparts", [...comVoiceparts, outro].join(",")],
  { cwd: "..", encoding: "utf-8" }).split("\n")[0]);
check(JSON.stringify(Object.entries(escolhida).sort()) === JSON.stringify(Object.entries(py.lados).sort()) && escolhida[outro] === "voiceparts",
  `a divisão escolhida (${outro} trocado para o lado dela) é a mesma no celular e no computador`);
check(musicas >= 3, `${musicas} músicas de grupo conferidas`);
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
