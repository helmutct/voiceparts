// Conferência da tela do grupo (3.10), de ponta a ponta, no app no ar, num Chrome sem janela em tamanho de celular:
// o filtro do grupo no início abre a tela; trocar a cor e a foto de um membro e marcar a bias salva na nuvem; a prévia
// dos ajustes de uma música do grupo mostra a cor e a foto novas na hora; o PC traz a mudança (`bring_groups`), recorta
// a foto no rosto, e o próximo vídeo (o pipeline) sai com ela. No fim, tudo volta como estava.
// Uso: node check/grupo.mjs <url> <grupo> <música do grupo> <membro> <foto.png>   (CELULAR=android para o Android)
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import puppeteer from "puppeteer-core";
import { legivel } from "../out/cores.mjs";

const [BASE, GRUPO, SLUG, MEMBRO, FOTO] = process.argv.slice(2);
// a última linha da saída (o que vem antes são avisos)
const py = async (code) => (await promisify(execFile)("uv", ["run", "python", "-c", code], { cwd: "..", encoding: "utf-8", env: { ...process.env, PYTHONIOENCODING: "utf-8" }, maxBuffer: 1 << 24 })).stdout.trim().split("\n").at(-1);
const chrome = () => {
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk("node_modules/.remotion/chrome-headless-shell").find((f) => /chrome-headless-shell(\.exe)?$/.test(f));
};
const COR = "#00ffcc";
const browser = await puppeteer.launch({ executablePath: chrome(), args: ["--no-sandbox"] });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const page = await browser.newPage();
const android = process.env.CELULAR === "android";
await page.setViewport(android ? { width: 412, height: 915, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } : { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
page.on("pageerror", (e) => fails.push(`erro na página: ${e.message}`));

// o que estava antes, para voltar no fim (o perfil da nuvem e o do PC, com as fotos)
// (num arquivo: com as fotos, não cabe na linha de comando)
const SALVO = "data/tmp/grupo-antes.json";
await py(`from app import preparador, grupo, config; import json, base64
s = grupo.slug(${JSON.stringify(GRUPO)}); p = grupo.load(${JSON.stringify(GRUPO)}); (config.DATA / "tmp").mkdir(exist_ok=True)
open(${JSON.stringify(SALVO)}, "w", encoding="utf-8").write(json.dumps({"slug": s, "nuvem": preparador._get_file(f"grupos/{s}.json").text, "pc": p,
  "fotos": {m["id"]: base64.b64encode((grupo.folder() / m["photo"]).read_bytes()).decode() for m in p["members"] if m.get("photo")}}))`);
const antes = JSON.parse(readFileSync(`../${SALVO}`, "utf-8")), slug = antes.slug;
const hash = (b64) => createHash("sha1").update(Buffer.from(b64, "base64")).digest("hex").slice(0, 10);

try {
  // 1) o filtro do grupo no início abre a tela do grupo (tocando de novo no grupo escolhido)
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(`#grupos [data-grupo="${GRUPO}"]`, { timeout: 30000 });
  await page.tap(`#grupos [data-grupo="${GRUPO}"]`);
  check(!(await page.$eval("#ver-grupo", (a) => a.hidden)), "escolhido o grupo, aparece \"👥 Ver o grupo\"");
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.tap(`#grupos [data-grupo="${GRUPO}"]`)]);
  check(page.url().includes(`/grupo?nome=`), `tocar de novo no grupo abre a tela do grupo (${new URL(page.url()).pathname})`);
  await page.waitForSelector(`[data-membro="${MEMBRO}"]`, { timeout: 30000 });
  const ordem = await page.$$eval("[data-membro]", (els) => els.map((e) => e.dataset.membro));
  check(ordem.join() === antes.pc.members.map((m) => m.id).join(), `os membros na ordem do grupo: ${ordem.join(", ")}`);
  const semRolar = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  check(semRolar, "a tela cabe na largura do celular");

  // 2) trocar a cor, a foto e marcar a bias
  const salvou = (pred) => page.waitForResponse((r) => r.url().includes(`/api/grupos/${slug}`) && pred(r), { timeout: 30000 });
  let r = salvou((x) => x.request().method() === "PUT");
  await page.$eval(`[data-cor="${MEMBRO}"]`, (el, c) => { el.value = c; el.dispatchEvent(new Event("change", { bubbles: true })); }, COR);
  check((await r).status() === 200, `a cor nova (${COR}) foi salva na nuvem`);
  r = salvou((x) => x.url().endsWith("/foto"));
  const input = await page.$(`[data-foto="${MEMBRO}"]`);
  await input.uploadFile(FOTO);
  check((await r).status() === 200, "a foto nova foi para a nuvem");
  r = salvou((x) => x.request().method() === "PUT");
  await page.tap(`[data-bias="${MEMBRO}"]`);
  await r;
  const nuvem = await page.evaluate(async (s) => (await fetch(`/api/grupos/${s}`, { cache: "no-store" })).json(), slug);
  const m = nuvem.members.find((x) => x.id === MEMBRO);
  check(m.color === COR && m.foto_nova && nuvem.bias === MEMBRO, `na nuvem: cor ${m.color}, foto nova ${m.foto_nova ? "sim" : "não"}, bias ${nuvem.bias}`);

  // 3) a prévia dos ajustes de uma música do grupo mostra na hora
  await page.goto(`${BASE}/ajustes?musica=${SLUG}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(`#previa [data-membro="${MEMBRO}"]`, { timeout: 60000 });
  await page.waitForFunction((id, f) => [...document.querySelectorAll(`#previa [data-membro="${id}"] img`)].some((i) => i.src.includes(f)), { timeout: 30000 }, MEMBRO, m.foto_nova).catch(() => {});
  const prev = await page.$eval(`#previa [data-membro="${MEMBRO}"]`, (el) => ({ borda: el.firstElementChild.style.border, foto: el.querySelector("img")?.src ?? "" }));
  const rgb = (h) => `rgb(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ")})`;
  check(prev.foto.includes(m.foto_nova), `a prévia mostra a foto nova (${prev.foto.split("/").pop()})`);
  const leg = legivel(COR);
  check(prev.borda.includes(rgb(leg)) || prev.borda.includes(leg), `a prévia mostra a cor nova no anel (${prev.borda})`);

  // 4) o PC traz a mudança e o próximo vídeo sai com ela
  const pc = JSON.parse(await py(`from app import preparador, grupo; import json, hashlib
mud = preparador.bring_groups(); p = grupo.load(${JSON.stringify(GRUPO)}); m = grupo.member(p, ${JSON.stringify(MEMBRO)})
print(json.dumps({"mudou": mud, "cor": m["color"], "fonte": m.get("photo_fonte"), "bias": p.get("bias"), "foto": hashlib.sha1((grupo.folder() / m["photo"]).read_bytes()).hexdigest()[:10]}))`));
  check(pc.mudou.includes(slug) && pc.cor === COR && pc.bias === MEMBRO && pc.fonte === "escolhida no app" && pc.foto !== hash(antes.fotos[MEMBRO]),
    `o PC trouxe: cor ${pc.cor}, bias ${pc.bias}, foto recortada nova (${pc.foto})`);
  const depois = await page.evaluate(async (s) => (await fetch(`/api/grupos/${s}`, { cache: "no-store" })).json(), slug);
  check(!depois.members.find((x) => x.id === MEMBRO).foto_nova, "a foto recortada voltou para a nuvem e virou a foto do membro");
  const video = JSON.parse(await py(`import subprocess, json, hashlib, sys
p = subprocess.run([sys.executable, "-m", "app.pipeline", ${JSON.stringify(SLUG.replace(/-/g, " "))}, "--refazer"], capture_output=True, text=True, encoding="utf-8")
s = json.load(open("video/public/musicas/${SLUG}/song.json", encoding="utf-8")); m = [x for x in s["members"] if x["id"] == ${JSON.stringify(MEMBRO)}][0]
print(json.dumps({"situacao": json.loads(p.stdout.strip().splitlines()[-1])["situacao"], "cor": m["color"], "foto": hashlib.sha1(open("video/public/musicas/${SLUG}/" + m["photo"], "rb").read()).hexdigest()[:10]}))`));
  check(video.cor === COR && video.foto === pc.foto, `o próximo vídeo sai com a cor e a foto novas (${video.situacao}; cor ${video.cor}, foto ${video.foto})`);
} catch (e) {
  check(false, `a conferência parou: ${e.message.split("\n")[0]}`);
} finally {
  // 5) tudo volta como estava: o perfil e as fotos, no PC e na nuvem, e a música
  await py(`from app import preparador, grupo; import json, base64, subprocess, sys
a = json.load(open(${JSON.stringify(SALVO)}, encoding="utf-8"))
# uma foto nova que ficou pendente (a conferência parou antes de o PC recortar) sai da nuvem
for m in preparador._get_file(f"grupos/{a['slug']}.json").json()["members"]:
    if m.get("foto_nova"): preparador._post(f"/api/pc/grupos/{a['slug']}/membros/{m['id']}/foto-pronta", {"foto_nova": m["foto_nova"]})
for id_, b64 in a["fotos"].items():
    m = grupo.member(a["pc"], id_); (grupo.folder() / m["photo"]).write_bytes(base64.b64decode(b64))
    with open(grupo.folder() / m["photo"], "rb") as fh: preparador._put(f"grupos/{m['photo']}", fh)
grupo.save(a["pc"]); preparador._put(f"grupos/{a['slug']}.json", a["nuvem"].encode("utf-8"))
subprocess.run([sys.executable, "-m", "app.pipeline", ${JSON.stringify(SLUG.replace(/-/g, " "))}, "--refazer"], capture_output=True)`);
  const volta = JSON.parse(await py(`from app import preparador, grupo; import json
print(json.dumps({"nuvem": preparador._get_file("grupos/${slug}.json").json(), "pc": grupo.load(${JSON.stringify(GRUPO)})}))`));
  check(JSON.stringify(volta.nuvem) === antes.nuvem.trim() || JSON.stringify(volta.nuvem) === JSON.stringify(JSON.parse(antes.nuvem)), "a nuvem voltou como estava");
  check(JSON.stringify(volta.pc) === JSON.stringify(antes.pc), "o perfil do PC voltou como estava");
  await browser.close();
}
console.log(fails.length ? `\n${fails.length} problema(s): ${fails.join(" | ")}` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
