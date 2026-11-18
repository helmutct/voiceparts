// Conferência do cover (7.2), de ponta a ponta, no app no ar: duas gravações de teste deslocadas de propósito (feitas
// pelo teste do cover a partir da voz e do instrumental da música) entram pela página "Gravar meu cover"; o preparador
// do PC monta; os covers aparecem na página, tocam, e o ponto achado bate com o deslocamento feito de propósito.
// No fim, as gravações de teste são apagadas.
// Uso: node check/cover.mjs <url> <slug> <celular.mp4> <certo s> <fone.webm> <início anotado s> <certo s>
// (as gravações e os pontos certos: uv run python -m app.cover --teste data/songs/<slug> <pasta>)
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const [BASE, SLUG, CELULAR, CERTO_CEL, FONE, INICIO_FONE, CERTO_FONE] = process.argv.slice(2);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));
await page.goto(`${BASE}/gravar?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#voz");

// 1) o vídeo da câmera do celular (17/11/2026: o botão "Enviar um vídeo" saiu da tela; a rota continua aceitando)
const cel = await page.evaluate(async (b64, slug) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return (await fetch(`/api/gravacoes?musica=${slug}&tipo=video`, { method: "POST", headers: { "Content-Type": "video/mp4" }, body: bytes })).json();
}, readFileSync(CELULAR).toString("base64"), SLUG);
// 2) a gravação com fone, como a página manda depois de gravar (tipo microfone, com o ponto anotado do karaokê)
const fone = await page.evaluate(async (b64, slug, inicio) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const r = await fetch(`/api/gravacoes?musica=${slug}&tipo=microfone&inicio=${inicio}`, { method: "POST", headers: { "Content-Type": "audio/webm" }, body: bytes });
  return r.json();
}, readFileSync(FONE).toString("base64"), SLUG, INICIO_FONE);
check(cel.id && fone.id, `as duas gravações chegaram (${cel.id}: vídeo; ${fone.id}: microfone)`);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForFunction((id) => document.querySelector(`[data-cover="${id}"]`), { timeout: 20000 }, cel.id);
check((await page.$eval(`[data-cover="${cel.id}"]`, (e) => e.innerText)).includes("Montando"), "a página mostra \"Montando o seu cover…\"");

// o preparador do PC monta (o mesmo passo do laço dele)
// (sem travar o Node: o Chrome continua conversando enquanto o PC monta)
const { stdout: saida } = await promisify(execFile)("uv", ["run", "python", "-c", "from app import preparador; print('montados:', preparador.make_covers())"],
  { cwd: "..", encoding: "utf-8", env: { ...process.env, PYTHONIOENCODING: "utf-8" }, maxBuffer: 64 << 20 });
const achados = Object.fromEntries([...saida.matchAll(/cover montado: \S+ (\{.*\})/g)].map((m) => JSON.parse(m[1])).map((r, i) => [i, r]));
console.log("   " + saida.trim().split("\n").join("\n   "));
const pontos = Object.values(achados).map((r) => r.inicio_na_musica_s);
const perto = (x, certo) => pontos.some((p) => Math.abs(p - Number(certo)) < 0.03);
check(perto(0, CERTO_CEL), `o vídeo do celular: começa em ${CERTO_CEL} s da música, achado ${pontos.find((p) => Math.abs(p - CERTO_CEL) < 1)?.toFixed(3)} s`);
check(perto(0, CERTO_FONE), `a gravação com fone: começa em ${CERTO_FONE} s da música (o app anotou ${INICIO_FONE} s), achado ${pontos.find((p) => Math.abs(p - CERTO_FONE) < 1)?.toFixed(3)} s`);

// na página: os covers aparecem e tocam
await page.reload({ waitUntil: "domcontentloaded" });
for (const g of [cel, fone]) {
  const ok = await page.waitForFunction((id) => { const v = document.querySelector(`video[data-cover="${id}"]`); return v && v.readyState >= 1 && v.duration; }, { timeout: 30000 }, g.id).then(() => true, () => false);
  const dur = ok ? await page.$eval(`video[data-cover="${g.id}"]`, (v) => v.duration) : 0;
  check(ok && dur > 100, `o cover ${g.id} aparece na página e abre (${dur.toFixed(1)} s)`);
}

for (const id of [cel.id, fone.id]) await page.evaluate(async (i) => fetch(`/api/gravacoes/${i}`, { method: "DELETE" }), id);
const sobrou = (await page.evaluate(async (s) => (await (await fetch(`/api/gravacoes?musica=${s}`, { cache: "no-store" })).json()).gravacoes, SLUG)).filter((x) => [cel.id, fone.id].includes(x.id));
check(sobrou.length === 0, "as gravações e os covers de teste foram apagados");
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
