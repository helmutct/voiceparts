// Teste visual (1.21): abre o componente real no Chrome sem janela, passa por todas as
// frases e confere área segura, no máximo 3 linhas e caracteres que existem nas fontes.
// 19/11/2026 (o vídeo branco): a letra fica no espaço dela (y de 720 a 1450, x de 70 a 1010), na ordem Hangul > como
// cantar > inglês, sem uma linha por cima da outra; o Hangul e o inglês do mesmo tamanho, menores que a linha do meio;
// e nenhum quadro (do começo, das frases e do fim) mostra "VOICEPARTS ON STAGE".
// Com --video <mp4> (uma música), confere também quadros do vídeo pronto contra a
// página: o que ela vê tem que ser o que foi conferido (1.34).
// Com --tema <id> (5.2), confere no tema em que o vídeo vai sair (as fontes mudam a largura das frases).
// Uso: node check/visual.mjs <song.json> [<song.json> ...] [--video <mp4>] [--tema <id>]   (depois de `npm run build:check`)
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

// o espaço da letra (19/11/2026): abaixo da faixa das fotos (720) e acima dos botões do player (1450), entre x=70 e 1010
const SAFE = { left: 70, right: 1010, top: 720, bottom: 1450 };

function chrome() {
  const base = "node_modules/.remotion/chrome-headless-shell";
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk(base).find((f) => f.endsWith("chrome-headless-shell.exe") || f.endsWith("chrome-headless-shell"));
}

const bundle = readFileSync("out/visual-page.js", "utf-8");
// 5.11: as fontes vêm do projeto, no CSS que o pacote gera ao lado do JS (sem ele, a medida usaria a fonte de reserva)
const fontes = readFileSync("out/visual-page.css", "utf-8");
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const video = opt("--video"), tema = opt("--tema");
const FPS = 30;

// o quadro do MP4 no instante do quadro `f` da página, como imagem
const videoFrame = (f) => "data:image/png;base64," + execFileSync("ffmpeg", ["-v", "error", "-ss", ((f + 0.5) / FPS).toFixed(3), "-i", video,
  "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 64 << 20 }).toString("base64");
// 20/11/2026: o Chrome desenha a letra como no render do Remotion (as mesmas opções dele): sem elas, no Linux da nuvem, a
// letra media ~1 px a mais, e a frase que cabia justa na largura (Mamonas Assassinas, "De quem é esse jegue?", 919 de
// 920 px) quebrava só na página: o vídeo certo era reprovado em "Vídeo (quadros)"
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox", "--font-render-hinting=none", "--force-color-profile=srgb"] });
let failed = false;
for (const file of args) {
  const song = JSON.parse(readFileSync(file, "utf-8"));
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920 });
  await page.setContent(`<html><head><style>${fontes}</style></head><body style="margin:0"><div id="app"></div><script>window.__SONG=${JSON.stringify(song)};window.__TEMA=${JSON.stringify(tema)}</script><script>${bundle}</script></body></html>`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__measure, { timeout: 60000 });
  const problems = [];
  // com o atraso da letra (2.8), cada frase aparece no vídeo esse tanto depois
  const off = song.lyrics_offset ?? 0;
  for (const [i, l] of song.lines.entries()) {
    const m = await page.evaluate((f) => window.__measure(f), Math.round((l.start + off + 0.3) * 30));
    if (!m.rom) { problems.push(`frase ${i}: a letra não aparece | ${l.rom.slice(0, 40)}`); continue; }
    for (const role of ["quem", "hangul", "rom", "en"]) {
      const r = m[role];
      if (!r) continue;
      if (role === "rom" && r.rows > 3) problems.push(`frase ${i} (${role}): ${r.rows} linhas | ${l.rom.slice(0, 40)}`);
      if (r.right > SAFE.right + 1 || r.left < SAFE.left - 1) problems.push(`frase ${i} (${role}): sai da área segura na horizontal (${Math.round(r.left)}–${Math.round(r.right)})`);
      if (r.bottom > SAFE.bottom + 1) problems.push(`frase ${i} (${role}): invade os botões do player (até y=${Math.round(r.bottom)})`);
      if (r.top < SAFE.top - 1) problems.push(`frase ${i} (${role}): invade a faixa das fotos (de y=${Math.round(r.top)})`);
    }
    // a ordem, sem sobrepor: a etiqueta, o Hangul, como cantar e o inglês, de cima para baixo
    const ordem = ["quem", "hangul", "rom", "en"].filter((r) => m[r]);
    for (let k = 1; k < ordem.length; k++) if (m[ordem[k]].top < m[ordem[k - 1]].bottom - 1) problems.push(`frase ${i}: "${ordem[k]}" por cima de "${ordem[k - 1]}"`);
    // os tamanhos: o Hangul e o inglês iguais, menores que a linha do meio
    for (const r of ["hangul", "en"]) if (m[r] && !(m[r].fontSize < m.rom.fontSize)) problems.push(`frase ${i}: ${r} (${m[r].fontSize}px) não é menor que a linha do meio (${m.rom.fontSize}px)`);
    if (m.hangul && m.en && Math.abs(m.hangul.fontSize - m.en.fontSize) > 0.5) problems.push(`frase ${i}: Hangul (${m.hangul.fontSize}px) e inglês (${m.en.fontSize}px) de tamanhos diferentes`);
    if (l.en && !m.en) problems.push(`frase ${i}: a tradução não aparece`);
  }
  // a marca: nenhum quadro mostra "VOICEPARTS ON STAGE" (o começo, umas frases e o fim)
  const ultimo = song.lines.at(-1);
  for (const f of [15, Math.round((song.lines[0]?.start ?? 1) * 15), Math.round(((ultimo?.sungEnd ?? ultimo?.end ?? 0) + off + 3) * FPS), Math.round(song.duration * FPS) - 2]) {
    await page.evaluate((x) => window.__measure(x), f);
    const txt = await page.evaluate(() => document.body.innerText);
    if (/voiceparts\s*on\s*stage/i.test(txt)) problems.push(`quadro ${f}: aparece "VOICEPARTS ON STAGE"`);
  }
  const text = song.lines.map((l) => l.text).join(" "), rom = song.lines.map((l) => l.rom + " " + (l.en ?? "")).join(" ");
  const missing = [...(await page.evaluate((t) => window.__glyphs(t, window.__temaFontes.hangul), text)), ...(await page.evaluate((t) => window.__glyphs(t, window.__temaFontes.rom), rom))];
  if (missing.length) problems.push(`caracteres sem fonte: ${[...new Set(missing)].join(" ")}`);
  if (video) {
    // 6 frases espalhadas e até 2 duvidosas: o quadro do vídeo bate com a página no mesmo instante, e não
    // com o de outra frase (de texto diferente: um refrão repetido é quase igual). Com música errada, cada
    // quadro ganha por acaso metade das vezes; todos juntos, ~1 vez em 100 (1.44)
    const doubtful = song.lines.flatMap((l, i) => (l.duvidosa ? [i] : [])).slice(0, 2);
    const pick = [...new Set([0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((q) => Math.floor(q * song.lines.length)).concat(doubtful))];
    const shot = async (f) => { await page.evaluate((x) => window.__measure(x), f);
      return "data:image/png;base64," + (await page.screenshot({ encoding: "base64", clip: { x: 0, y: 0, width: 1080, height: 1920 } })); };
    const diffs = [], late = [];
    for (const i of pick) {
      const l = song.lines[i], f = Math.round(((l.start + (l.sungEnd ?? l.end)) / 2 + off) * FPS), g = Math.round(((song.lines.slice(i + 1).concat(song.lines).find((o) => o.text !== l.text && o.rom !== l.rom) ?? l).start + off) * FPS + 9);
      const v = videoFrame(f), pagina = await shot(f), same = await page.evaluate((a, b) => window.__diff(a, b), v, pagina);
      // (20/11/2026: VP_QUADROS_DIR: os dois quadros de cada frase em PNG, para ver uma diferença que só a conta mostra)
      if (process.env.VP_QUADROS_DIR) for (const [nome, d] of [[`${i}-video`, v], [`${i}-pagina`, pagina]])
        writeFileSync(join(process.env.VP_QUADROS_DIR, `${nome}.png`), Buffer.from(d.split(",")[1], "base64"));
      const other = await page.evaluate((a, b) => window.__diff(a, b), v, await shot(g));
      // o tempo: o quadro bate mais com a página no mesmo instante do que 0,5 s antes ou depois
      const near = Math.min(await page.evaluate((a, b) => window.__diff(a, b), v, await shot(f - 15)),
                            await page.evaluate((a, b) => window.__diff(a, b), v, await shot(f + 15)));
      diffs.push(`${i}:${same.toFixed(1)}/${near.toFixed(1)}/${other.toFixed(1)}`);
      if (!(same <= other)) problems.push(`frase ${i}: o vídeo não bate com a página (diferença ${same.toFixed(1)}; com outra frase ${other.toFixed(1)})`);
      else if (!(same < near)) late.push(i);
    }
    // numa nota longa o quadro de ±0,5 s pode ser igual: o tempo reprova só com a maioria fora
    if (late.length >= Math.ceil((2 * pick.length) / 3)) problems.push(`o vídeo está fora de tempo: ${late.length}/${pick.length} quadros batem mais com a página 0,5 s antes ou depois`);
    console.log(`   vídeo × página (frase: mesma/±0,5 s/outra): ${diffs.join(" ")}`);
  }
  await page.close();
  failed ||= problems.length > 0;
  console.log(`${problems.length ? "FALHOU" : "PASSOU"} ${song.title}: ${song.lines.length} frases conferidas${problems.length ? ` | ${problems.length} problemas` : ""}`);
  problems.slice(0, 6).forEach((p) => console.log("   " + p));
}
await browser.close();
process.exit(failed ? 1 : 0);
