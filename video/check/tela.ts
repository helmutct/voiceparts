// Teste automático da tela: roda o mesmo timing.ts do player e confere, frase por
// frase, se ela está na tela e enchendo enquanto é cantada (início e fim do canto
// medidos no áudio). Uso: node tela.js <song.json> [<song.json> ...]
import { readFileSync } from "node:fs";
import { currentLine, lineProgress, showTime, wordProgress, LEAD, MIN_ON_SCREEN, type Line } from "../src/timing";

const STEP = 0.01;
let failed = false;
for (const file of process.argv.slice(2)) {
  const song = JSON.parse(readFileSync(file, "utf-8")) as { title: string; lines: Line[] };
  const lines = song.lines;
  const measured = lines.map((l, i) => ({ i, l })).filter(({ l }) => l.sungEnd !== undefined);
  let cut = 0, late = 0, early = 0;
  const worst: string[] = [];
  for (const { i, l } of measured) {
    // 1) a frase está na tela desde antes de o canto começar?
    if (currentLine(lines, l.start - LEAD + STEP) !== i) late++;
    // 2) ela fica na tela até o fim do canto, ou até a próxima frase começar a ser
    //    cantada, o que vier primeiro (vozes sobrepostas: a frase nova manda).
    //    A troca pode adiantar o LEAD, porque a próxima também é lida antes.
    const mustStay = Math.min(l.sungEnd!, lines[i + 1]?.start ?? Infinity) - LEAD;
    let leaves = Infinity;
    for (let t = l.start; t <= mustStay; t += STEP) {
      if (currentLine(lines, t) !== i) { leaves = t; break; }
    }
    if (leaves < mustStay - 0.05) { cut++; worst.push(`${l.start.toFixed(2)}s sai ${(mustStay - leaves).toFixed(2)}s antes | ${l.rom.slice(0, 40)}`); }
    // 3) o destaque não termina muito antes do canto
    let full = l.sungEnd!;
    for (let t = l.start - 1; t <= l.sungEnd!; t += STEP) if (lineProgress(l, t) >= 1) { full = t; break; }
    if (l.sungEnd! - full > LEAD + 0.1) early++;
  }
  // a frase duvidosa acende inteira: nunca uma parte cheia e outra não (1.44)
  const partial = lines.filter((l) => l.duvidosa).filter((l) => {
    for (let t = l.start - 1; t <= l.start + 1; t += STEP) {
      const p = wordProgress(l, t);
      if (p.some((x) => x !== p[0]) || (p[0] > 0 && p[0] < 1)) return true;
    }
    return false;
  }).length;
  // tempo para ler: a frase fica na tela até a próxima entrar (1.46)
  const short = lines.slice(0, -1).filter((_, i) => showTime(lines, i + 1) - showTime(lines, i) < MIN_ON_SCREEN - 0.001).length;
  const n = measured.length;
  const pct = (k: number) => `${((100 * k) / Math.max(n, 1)).toFixed(0)}%`;
  // sem nenhuma frase medida (todas duvidosas) não há o que cortar nem atrasar
  const ok = (!n || (cut / n <= 0.05 && late / n <= 0.05 && early / n <= 0.05)) && partial === 0 && short === 0;
  failed ||= !ok;
  console.log(`${ok ? "PASSOU" : "FALHOU"} ${song.title}: ${n} frases medidas | cortadas ${pct(cut)} | aparecem tarde ${pct(late)} | destaque termina cedo ${pct(early)}${partial ? ` | duvidosas enchendo por partes: ${partial}` : ""}${short ? ` | curtas demais para ler: ${short}` : ""}`);
  worst.slice(0, 3).forEach((w) => console.log("   " + w));
}
process.exit(failed ? 1 : 0);
