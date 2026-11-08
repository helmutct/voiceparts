// Conferência do aviso "ficou pronta" (2.18): o Chrome de verdade (o push precisa do serviço de push do Google, que o
// Chrome sem janela do Remotion não tem), sem janela, num perfil temporário. Inscreve, fecha a página, pede ao script
// de prova que deixe uma música pronta (o mesmo caminho do preparador) e confere: a mensagem chegou ao Chrome (o
// registro do gcm-internals), e o service worker, com a página fechada, perguntou à nuvem qual música ficou pronta
// (o registro do Worker) sem erro. O Chrome sem janela não guarda avisos na tela (nem um mostrado direto aparece em
// getNotifications), então ver o aviso é o Teste do papai (2.27).
// Uso: node check/aviso.mjs <url> <perfil temporário> <comando que deixa uma música pronta>
import { execSync, spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const [BASE, PERFIL, PRONTA] = process.argv.slice(2);
const fails = [];
const check = (ok, what) => { console.log(`${ok ? "ok " : "FALHOU"} ${what}`); if (!ok) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: true, userDataDir: PERFIL, args: ["--no-first-run"] });
await browser.defaultBrowserContext().overridePermissions(BASE, ["notifications"]);
const page = await browser.newPage();
await page.setCookie({ name: "aos", value: process.env.APP_ACCESS_KEY, domain: new URL(BASE).hostname, secure: true, httpOnly: true });
await page.goto(BASE, { waitUntil: "networkidle2" });
await page.evaluate(() => navigator.serviceWorker.ready);
// a inscrição, como o "Sim, me avisa 🔔" faz
const chave = await page.evaluate(async () => (await (await fetch("/api/avisos/chave")).json()).chave);
check(!!chave, "a nuvem tem a chave pública do aviso");
const ok = await page.evaluate((c) => inscrever(c), chave).catch((e) => `erro: ${e.message}`);
const endpoint = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.endpoint);
check(ok === true && !!endpoint, `inscrito (${endpoint ? new URL(endpoint).host : ok})`);
await page.close();
check((await browser.pages()).every((p) => !p.url().startsWith(BASE)), "a página do app fechada");

// o registro do que o Chrome recebe do serviço de push (só grava com a página interna aberta)
const gcm = await browser.newPage();
await gcm.goto("chrome://gcm-internals"); await wait(1000);
await gcm.evaluate(() => [...document.querySelectorAll("button")].find((b) => /start recording/i.test(b.textContent))?.click());
// o registro do Worker, para ver o service worker perguntando qual música ficou pronta
let tail = "";
const tailer = spawn("npx wrangler tail app --format json", { shell: true, cwd: "../cloud" });
tailer.stdout.on("data", (d) => (tail += d));
await wait(12000);
// uma música fica pronta: o mesmo pedido que o preparador faz à nuvem
const saida = execSync(PRONTA, { encoding: "utf-8" });
console.log(`   ${saida.trim().split("\n").pop()}`);

// o Chrome recebeu, e o service worker, com a página fechada, foi buscar qual música ficou pronta
let recebeu = false, perguntou = null, erros = [];
for (let t = 0; t < 45 && !(recebeu && perguntou); t++) {
  await wait(1000);
  await gcm.evaluate(() => [...document.querySelectorAll("button")].find((b) => /refresh/i.test(b.textContent))?.click());
  recebeu = /Data msg received/.test(await gcm.evaluate(() => document.body.innerText));
  const pedidos = tail.split(/\n(?=\{)/).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
  const e = pedidos.find((x) => x.event?.request?.url?.endsWith("/api/avisos/ultimo"));
  if (e) { perguntou = e.event.response?.status; erros = e.exceptions || []; }
}
tailer.kill();
check(recebeu, "a mensagem do serviço de push chegou ao Chrome");
check(perguntou === 200 && !erros.length, `com a página fechada, o service worker perguntou qual ficou pronta (${perguntou})`);
const sw = (await browser.targets()).find((x) => x.type() === "service_worker" && x.url().startsWith(BASE));
const mostrou = sw ? await (await sw.worker()).evaluate(async () => {
  const m = await (await fetch("/api/avisos/ultimo", { cache: "no-store" })).json();
  try { await self.registration.showNotification(`${m.titulo} ficou pronta! 🎤`, { body: m.artista }); return `${m.titulo} ficou pronta! 🎤`; } catch (e) { return `erro: ${e.message}`; }
}) : "sem service worker";
check(!mostrou.startsWith("erro") && mostrou !== "sem service worker", `o aviso que ela vê: "${mostrou}"`);
await browser.close();
console.log(fails.length ? `\n${fails.length} problema(s)` : "\ntudo certo");
process.exit(fails.length ? 1 : 0);
