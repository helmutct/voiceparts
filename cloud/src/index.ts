import { avisar } from "./aviso";
import { problemas } from "./song";

interface Env {
  ASSETS: Fetcher;
  FILES: R2Bucket;
  DB: D1Database;
  APP_ACCESS_KEY: string;
  APP_UPLOAD_SECRET: string;
  // 2.18: a chave VAPID do aviso "ficou pronta" (segredos do Worker; sem elas, o app só não avisa)
  VAPID_PUBLIC?: string;
  VAPID_PRIVATE_JWK?: string;
  // 20/11/2026: onde as músicas são preparadas ("nuvem" ou "pc", do .env do papai) e o endereço que acorda a nuvem (Modal)
  PREPARO?: string;
  MODAL_URL?: string;
  // a chave do AcoustID, que o baixador usa para conferir a gravação pelo som
  ACOUSTID_API_KEY?: string;
}

const COOKIE = "aos";
// limite que o Chrome aceita para a validade de um cookie
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

const notFound = () => new Response("Not found", { status: 404 });

function sameSecret(a: string | null | undefined, b: string): boolean {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  return crypto.subtle.timingSafeEqual(x, y);
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

// a chave do R2 vem do caminho da URL, sem barra inicial e sem ".."
function fileKey(path: string, prefix: string): string | null {
  const key = decodeURIComponent(path.slice(prefix.length));
  if (!key || key.split("/").some((p) => p === "" || p === "." || p === "..")) return null;
  return key;
}

async function upload(request: Request, env: Env, key: string): Promise<Response> {
  const auth = request.headers.get("Authorization")?.replace(/^Bearer /, "");
  if (!sameSecret(auth, env.APP_UPLOAD_SECRET)) return notFound();
  const contentType = request.headers.get("Content-Type") ?? "application/octet-stream";
  const object = await env.FILES.put(key, request.body, { httpMetadata: { contentType } });
  return Response.json({ key, size: object?.size });
}

// serve um arquivo do R2 com suporte a Range, para o player pular para qualquer ponto
async function serveFile(request: Request, env: Env, key: string): Promise<Response> {
  const object = await env.FILES.get(key, { range: request.headers, onlyIf: request.headers });
  if (!object) return notFound();

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  // sempre pergunta (ETag): um vídeo refeito no mesmo endereço não pode continuar tocando a cópia velha
  headers.set("Cache-Control", "private, no-cache");

  if (!("body" in object)) return new Response(null, { status: 304, headers });

  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (range && request.headers.has("Range")) {
    const offset = range.suffix !== undefined ? object.size - range.suffix : (range.offset ?? 0);
    const length = range.suffix ?? range.length ?? object.size - offset;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

const now = () => new Date().toISOString();
// sem sinal há mais que isto, o PC está desligado: "Fica pronta quando o computador ligar"
const PC_OFF_MS = 2 * 60 * 1000;
// pedido "preparando" sem notícia há mais que isto: o PC desligou no meio e ele volta para a fila
const STUCK_MS = 20 * 60 * 1000;
// "esperando" devolve o pedido à fila (bloqueio do YouTube, 2.4)
// "baixar no pc" (20/11/2026): com o preparo na nuvem, o YouTube não deixa a nuvem baixar; a música nova espera o PC baixar o
// áudio, e a nuvem faz o resto
// "escolher" (20/11/2026): a música nova está preparada até o vídeo, que espera o "Fazer o vídeo" dela; "descartado": ela
// desistiu antes do vídeo (os dados são apagados)
const STATES = ["esperando", "preparando", "pronta", "quase pronta", "não dá", "tentar depois", "erro", "baixar no pc", "escolher"];
// as vozes do You & Me de uma música sem membros (solo, banda): a divisão por partes da letra (app/dueto.py vozes)
const VOZES = ["parte-a", "parte-b"];

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json();
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const text = (v: unknown, max = 200) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const bad = (why: string) => Response.json({ erro: why }, { status: 400 });

// 2.24: um evento do que ela fez, com a versão do song.json daquele momento (a do pipeline e a do ajuste)
const TIPOS_DELA = ["ab", "tempo", "letra", "frase", "tocou_ate_fim", "de_novo", "saiu_no_meio"];
async function registrar(env: Env, tipo: string, slug: string, frase: number | null, dado: unknown): Promise<void> {
  const obj = await env.FILES.get(`musicas/${slug}/song.json`);
  const song = obj ? ((await obj.json()) as { versao?: string; ajustada_em?: string }) : {};
  const versao = [song.versao, song.ajustada_em && `ajustada ${song.ajustada_em}`].filter(Boolean).join("; ") || null;
  await env.DB.prepare("insert into eventos (tipo, slug, frase, dado, versao, criado) values (?, ?, ?, ?, ?, ?)")
    .bind(tipo, slug, frase, dado === undefined ? null : JSON.stringify(dado).slice(0, 2000), versao, now()).run();
}

// um pedido para o PC refazer o vídeo de uma música ajustada (2.20); um só esperando por música
async function refazer(env: Env, slug: string, m: { titulo: string; artista: string; itunes_id: number | null; capa: string | null }, tipo = "ajuste"): Promise<number | undefined> {
  const aberto = await env.DB.prepare("select id from pedidos where tipo = ? and slug = ? and estado = 'esperando'").bind(tipo, slug).first<{ id: number }>();
  return aberto?.id ?? (await env.DB.prepare(`insert into pedidos (itunes_id, titulo, artista, slug, tipo, capa, criado, atualizado)
    values (?, ?, ?, ?, ?, ?, ?, ?) returning id`).bind(m.itunes_id ?? 0, m.titulo, m.artista, slug, tipo, m.capa, now(), now()).first<{ id: number }>())?.id;
}

// 20/11/2026: o You & Me que ela escolheu ao pedir a música: sai logo depois do karaokê (uma vez só). Os membros que ela
// escolheu precisam cantar nesta música (o song.json do karaokê diz quem canta)
async function duetoDepois(env: Env, id: number): Promise<number | undefined> {
  const p = await env.DB.prepare("select titulo, artista, itunes_id, capa, slug, tipo, fotos from pedidos where id = ?").bind(id)
    .first<{ titulo: string; artista: string; itunes_id: number | null; capa: string | null; slug: string | null; tipo: string | null; fotos: string | null }>();
  const f = JSON.parse(p?.fotos ?? "null") as { dueto?: { voiceparts: string; you: string }; dueto_pedido?: number } | null;
  if (!p?.slug || !f?.dueto || f.dueto_pedido || !["musica", "colar"].includes(p.tipo ?? "")) return undefined;
  const s = await env.FILES.get(`musicas/${p.slug}/song.json`);
  const song = s ? ((await s.json()) as { members?: { id: string }[] }) : null;
  const canta = (x: string) => ((song?.members?.length ?? 0) >= 2 ? !!song?.members?.some((y) => y.id === x) : !!song && VOZES.includes(x));
  let novo: number | undefined;
  if (canta(f.dueto.voiceparts) && canta(f.dueto.you)) novo = await refazer(env, p.slug, p, `dueto:${f.dueto.voiceparts}:${f.dueto.you}`);
  else await avisarCom(env, { titulo: `O You & Me de ${p.titulo} não deu 😢`, corpo: "Quem você escolheu não canta nesta música. Toca pra escolher de novo", url: `/pedir?musica=${encodeURIComponent(p.slug)}&modo=dueto` });
  await env.DB.prepare("update pedidos set fotos = ? where id = ?").bind(JSON.stringify({ ...f, dueto_pedido: novo ?? 0 }), id).run();
  if (novo) await acordarNuvem(env);
  return novo;
}

// 4.6: a letra colada: texto de gente (de qualquer lugar), com pelo menos 2 frases; o PC alinha na voz e ainda prova no áudio
function letraColada(b: Record<string, unknown> | null): string | null {
  const t = typeof b?.texto === "string" ? b.texto.replace(/\r/g, "").trim() : "";
  const frases = t.split("\n").filter((x) => x.trim()).length;
  return t && t.length <= 20000 && frases >= 2 ? t : null;
}

// 2.17: as perguntas do "Me ajuda a conferir?": as frases duvidosas, as que ela marcou na "Letra errada" e a letra a confirmar
type SongPerguntas = { confirmar_letra?: boolean; lines: { duvidosa?: boolean; marcada?: boolean }[] };
const contarPerguntas = (song: SongPerguntas) => song.lines.filter((l) => l.duvidosa || l.marcada).length + (song.confirmar_letra ? 1 : 0);

// marca (ou desmarca) uma frase como pergunta no song.json da nuvem, sem refazer o vídeo (nada muda no que ela vê), e
// acerta a situação da música: com pergunta, "quase pronta"; sem nenhuma, "pronta"
async function marcarFrase(env: Env, slug: string, frase: number, marcar: boolean): Promise<void> {
  const obj = await env.FILES.get(`musicas/${slug}/song.json`);
  if (!obj) return;
  const song = (await obj.json()) as SongPerguntas & Record<string, unknown>;
  const l = song.lines[frase];
  if (!l || !!l.marcada === marcar) return;
  if (marcar) l.marcada = true; else delete l.marcada;
  await env.FILES.put(`musicas/${slug}/song.json`, JSON.stringify(song), { httpMetadata: { contentType: "application/json" } });
  if (contarPerguntas(song)) await env.DB.prepare("update musicas set situacao = 'quase pronta' where slug = ? and situacao = 'pronta'").bind(slug).run();
  else await env.DB.prepare("update musicas set situacao = 'pronta' where slug = ? and situacao = 'quase pronta'").bind(slug).run();
}

// 12/11/2026: cada aviso no celular grava o próprio texto e o próprio link (antes, o celular perguntava "o que mudou
// por último" e adivinhava). Com o texto gravado, dá para avisar coisas diferentes: música pronta, vídeo de membro,
// cover montado e "não deu certo"
async function avisarCom(env: Env, aviso: { titulo: string; corpo: string; url: string }) {
  // (sem a tabela ainda, migração 0016 não aplicada: o aviso sai do mesmo jeito, com o texto do jeito antigo)
  await env.DB.prepare("insert into avisos_enviados (titulo, corpo, url, criado) values (?, ?, ?, ?)").bind(aviso.titulo, aviso.corpo, aviso.url, now()).run()
    .catch((e) => console.error("avisos_enviados:", e));
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE_JWK) return null;
  const r = await avisar(env.DB, env.VAPID_PUBLIC, env.VAPID_PRIVATE_JWK);
  if (r.falhas.length) console.error("aviso:", r.falhas.join(" | "));
  return r;
}

// o sinal de vida de quem prepara: o PC (tabela pc) ou a nuvem (que manda o cabeçalho X-Preparo: nuvem; fica no config,
// em "nuvem_sinal")
const daNuvem = (request?: Request) => request?.headers.get("X-Preparo") === "nuvem";
async function signal(env: Env, request?: Request): Promise<void> {
  if (daNuvem(request)) {
    await env.DB.prepare("insert into config (chave, valor, atualizado) values ('nuvem_sinal', ?, ?) on conflict(chave) do update set valor = excluded.valor, atualizado = excluded.atualizado")
      .bind(now(), now()).run();
    return;
  }
  await env.DB.prepare("insert into pc (id, ultimo_sinal) values (1, ?) on conflict(id) do update set ultimo_sinal = excluded.ultimo_sinal")
    .bind(now()).run();
}
async function sinalDaNuvem(env: Env): Promise<number> {
  const r = await env.DB.prepare("select valor from config where chave = 'nuvem_sinal'").first<{ valor: string }>();
  return r ? Date.parse(r.valor) : 0;
}

// 20/11/2026: o preparo na nuvem (Modal). Nada fica ligado lá: a cada pedido (e a cada 5 min, se ficou trabalho parado),
// o Worker chama o endereço que acorda a fila, e ela sai quando a fila esvazia
const naNuvem = (env: Env) => env.PREPARO === "nuvem" && !!env.MODAL_URL;
// sem notícia da nuvem há mais que isto, com trabalho esperando: o Worker acorda de novo
const NUVEM_QUIETA_MS = 5 * 60 * 1000;
// acordar não deu certo e o trabalho espera há mais que isto: provavelmente o limite do mês (spend limit) acabou
const NUVEM_PARADA_MS = 15 * 60 * 1000;
const MOTIVO_NUVEM = "A nuvem não respondeu (o limite do mês pode ter acabado). Tento de novo sozinho.";
async function trabalhoDaNuvem(env: Env): Promise<{ desde: number } | null> {
  const p = await env.DB.prepare("select min(atualizado) as desde from pedidos where estado = 'esperando' and (tentar_em is null or tentar_em <= ?)")
    .bind(now()).first<{ desde: string | null }>();
  const g = await env.DB.prepare("select min(criado) as desde from gravacoes where montada is null").first<{ desde: string | null }>().catch(() => null);
  const f = await env.DB.prepare(`select min(atualizado) as desde from pedidos where estado in ('esperando', 'baixar no pc') and fotos is null
    and tipo in ('musica', 'colar')`).first<{ desde: string | null }>().catch(() => null);
  // 20/11/2026: uma música descartada com a pasta ainda no volume (a fila apaga)
  const d = await env.DB.prepare(`select min(atualizado) as desde from pedidos where estado = 'descartado'
    and coalesce(slug, json_extract(fotos, '$.slug')) is not null`).first<{ desde: string | null }>().catch(() => null);
  const ds = [p?.desde, g?.desde, f?.desde, d?.desde].filter((x): x is string => !!x).map((x) => Date.parse(x));
  return ds.length ? { desde: Math.min(...ds) } : null;
}
async function acordarNuvem(env: Env, forcar = false): Promise<boolean> {
  if (!naNuvem(env)) return false;
  if (!forcar && !(await trabalhoDaNuvem(env))) return false;
  try {
    const r = await fetch(env.MODAL_URL!, { method: "POST", headers: { Authorization: `Bearer ${env.APP_UPLOAD_SECRET}` }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) console.error("nuvem: acordar respondeu", r.status, (await r.text()).slice(0, 300));
    return r.ok;
  } catch (e) {
    console.error("nuvem: acordar falhou", e instanceof Error ? e.message : String(e));
    return false;
  }
}
// 20/11/2026: um computador pega uma música nova para baixar, só ele: com dois ligados (o PC e um baixador), os dois não
// baixam a mesma. Um que parou no meio (sem notícia há PEGO_MS) solta a música para outro
const PEGO_MS = 10 * 60 * 1000;
async function pegarParaBaixar(env: Env, id: number): Promise<boolean> {
  const r = await env.DB.prepare(`update pedidos set etapa = 'Baixando a música…', atualizado = ? where id = ? and estado = 'baixar no pc'
    and (etapa is null or atualizado < ?)`).bind(now(), id, new Date(Date.now() - PEGO_MS).toISOString()).run();
  return r.meta.changes > 0;
}
const livresParaBaixar = (env: Env) => env.DB.prepare(`select id, itunes_id, titulo, artista, tipo from pedidos where estado = 'baixar no pc'
  and (etapa is null or atualizado < ?) order by id limit 5`).bind(new Date(Date.now() - PEGO_MS).toISOString()).all();

// o áudio de uma música nova já está em pedidos/<id>/audio/ (mandado pelo PC ou por um baixador): o pedido volta para a
// fila, e a nuvem acorda
async function audioBaixado(env: Env, id: number, slug: string | null): Promise<Response> {
  if (!(await env.FILES.head(`pedidos/${id}/audio/audio.m4a`))) return bad("falta o áudio");
  const r = await env.DB.prepare("update pedidos set estado = 'esperando', etapa = null, progresso = null, slug = coalesce(?, slug), atualizado = ? where id = ? and estado = 'baixar no pc'")
    .bind(slug, now(), id).run();
  if (r.meta.changes) await acordarNuvem(env);
  return r.meta.changes ? Response.json({ ok: true }) : notFound();
}

// 20/11/2026: o baixador, em qualquer computador (Windows ou Mac). A chave dele só permite isto: ver as músicas novas que
// esperam o áudio, mandar o áudio delas (só os três arquivos, só para um pedido que espera) e dizer que não achou
const ARQUIVOS_DO_BAIXADOR: Record<string, string> = { "audio.m4a": "audio/mp4", "escolha.json": "application/json", "capa.jpg": "image/jpeg" };
const BAIXADOR_MAX = 40 * 1024 * 1024;
async function hashDaChave(chave: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(chave));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function baixadorDaChave(env: Env, request: Request): Promise<{ id: number } | null> {
  const chave = request.headers.get("Authorization")?.replace(/^Bearer /, "");
  if (!chave || chave.length < 20) return null;
  return env.DB.prepare("select id from baixadores where chave_hash = ? and revogado is null").bind(await hashDaChave(chave)).first<{ id: number }>();
}
async function baixadorApi(request: Request, env: Env, path: string, b: { id: number }): Promise<Response> {
  await env.DB.prepare("update baixadores set ultimo_sinal = ? where id = ?").bind(now(), b.id).run();
  if (path === "/api/baixador/config" && request.method === "GET") {
    const codigo = await env.FILES.head("baixador/codigo.zip");
    return Response.json({ acoustid: env.ACOUSTID_API_KEY ?? null, codigo: codigo?.etag ?? null });
  }
  if (path === "/api/baixador/codigo" && request.method === "GET") {
    const o = await env.FILES.get("baixador/codigo.zip");
    return o ? new Response(o.body, { headers: { "Content-Type": "application/zip", ETag: o.etag } }) : notFound();
  }
  if (path === "/api/baixador/pedidos" && request.method === "GET") {
    return Response.json({ pedidos: (await livresParaBaixar(env)).results });
  }
  const m = path.match(/^\/api\/baixador\/pedido\/(\d+)\/([a-z0-9.-]+)$/);
  if (!m) return notFound();
  const id = Number(m[1]), acao = m[2];
  const esperando = await env.DB.prepare("select 1 from pedidos where id = ? and estado = 'baixar no pc'").bind(id).first();
  if (!esperando) return notFound();
  if (request.method === "PUT" && ARQUIVOS_DO_BAIXADOR[acao]) {
    if (Number(request.headers.get("Content-Length") ?? 0) > BAIXADOR_MAX) return Response.json({ erro: "grande demais" }, { status: 413 });
    const o = await env.FILES.put(`pedidos/${id}/audio/${acao}`, request.body, { httpMetadata: { contentType: ARQUIVOS_DO_BAIXADOR[acao] } });
    return Response.json({ ok: true, tamanho: o?.size ?? 0 });
  }
  if (request.method !== "POST") return notFound();
  const corpo = await body(request);
  if (acao === "pegar") return Response.json({ ok: await pegarParaBaixar(env, id) });
  if (acao === "nao-da") {
    await env.DB.prepare("update pedidos set estado = 'não dá', codigo = 'sem_oficial', motivo = ?, etapa = null, atualizado = ? where id = ?")
      .bind(text(corpo?.motivo, 500), now(), id).run();
    const p = await env.DB.prepare("select titulo from pedidos where id = ?").bind(id).first<{ titulo: string }>();
    if (p) await avisarCom(env, { titulo: `Não deu certo 😢 ${p.titulo}`, corpo: "Toca pra ver o motivo e o que dá pra fazer", url: "/" });
    return Response.json({ ok: true });
  }
  if (acao === "pronto") return audioBaixado(env, id, text(corpo?.slug, 120));
  return notFound();
}
// algum computador que baixa (o PC do preparador ou um baixador) deu sinal há pouco
async function computadorLigado(env: Env): Promise<boolean> {
  const limite = new Date(Date.now() - PC_OFF_MS).toISOString();
  const pc = await env.DB.prepare("select 1 from pc where id = 1 and ultimo_sinal > ?").bind(limite).first();
  const b = await env.DB.prepare("select 1 from baixadores where revogado is null and ultimo_sinal > ?").bind(limite).first().catch(() => null);
  return !!(pc || b);
}

// a cada 5 min (cron): trabalho esperando e a nuvem quieta, acorda; se nem assim ela responde há 15 min, o pedido mostra o
// motivo (e continua na fila: volta sozinho quando a nuvem responder)
async function vigiarNuvem(env: Env, agora = Date.now()): Promise<void> {
  if (!naNuvem(env)) return;
  const t = await trabalhoDaNuvem(env);
  if (!t || agora - (await sinalDaNuvem(env)) < NUVEM_QUIETA_MS) return;
  const ok = await acordarNuvem(env, true);
  if (!ok && agora - t.desde > NUVEM_PARADA_MS) {
    await env.DB.prepare("update pedidos set motivo = ? where estado = 'esperando' and motivo is null").bind(MOTIVO_NUVEM).run();
  }
}

// rotas do PC: só com o segredo de envio
// 7.1: as gravações para o cover: a voz gravada no app, ou um vídeo da câmera do celular. O limite fica abaixo dos
// 100 MB que o Worker aceita num pedido (3 min de câmera a 2,5 Mbit/s dão ~56 MB)
const GRAVACAO_TIPOS = ["microfone", "camera", "video"];
const GRAVACAO_MAX = 95 * 1024 * 1024;

// 3.10: o perfil de cada grupo, copiado pelo PC (grupos/<grupo>.json no R2, as fotos em grupos/<grupo>/<id>.png). A tela
// do grupo troca a cor, a foto e a bias aqui; o PC traz a mudança e usa no próximo vídeo
const FOTO_MAX = 15 * 1024 * 1024;
// 19/11/2026: a foto que ela trocou guarda a do app em photo_padrao (o arquivo; "" quando o app não tinha foto), para o
// "Voltar à padrão"; voltou_padrao diz ao PC que ela voltou (o PC volta a dele)
type Perfil = { group: string; bias?: string; editado?: string; members: { id: string; name: string; color: string; photo?: string; foto_nova?: string;
  photo_padrao?: string; voltou_padrao?: string }[] };
async function perfil(env: Env, slug: string): Promise<Perfil | null> {
  const o = await env.FILES.get(`grupos/${slug}.json`);
  return o ? (await o.json()) as Perfil : null;
}
const gravarPerfil = (env: Env, slug: string, p: Perfil) =>
  env.FILES.put(`grupos/${slug}.json`, JSON.stringify(p), { httpMetadata: { contentType: "application/json" } });
// uma cópia dentro do R2 (a foto do app guardada antes da troca, e de volta no "Voltar à padrão")
async function copiar(env: Env, de: string, para: string): Promise<boolean> {
  const o = await env.FILES.get(de);
  if (!o) return false;
  await env.FILES.put(para, o.body, { httpMetadata: o.httpMetadata });
  return true;
}

// 19/11/2026: as fotos do vídeo que ela troca antes do vídeo sair. Uma foto mandada pelo celular: o formato e o tamanho
// conferidos (as mesmas regras da foto de um membro); devolve o tipo, ou a resposta de erro
const FOTO_TIPOS = /^image\/(jpeg|png|webp|heic|heif)$/;
function fotoDoPedido(request: Request): { formato: string } | Response {
  const formato = (request.headers.get("Content-Type") ?? "").split(";")[0].trim();
  if (!FOTO_TIPOS.test(formato)) return bad("não é uma foto");
  if (Number(request.headers.get("Content-Length") ?? 0) > FOTO_MAX) return Response.json({ erro: "grande demais" }, { status: 413 });
  return { formato };
}
async function gravarFoto(env: Env, request: Request, chave: string, formato: string): Promise<boolean> {
  const obj = await env.FILES.put(chave, request.body, { httpMetadata: { contentType: formato } });
  if (!obj || obj.size === 0) { await env.FILES.delete(chave); return false; }
  return true;
}
// You & Me: a foto do ME e a do YOU que ela escolheu (valem em todos os You & Me); sem escolha, a do membro
const LADOS_DUETO = ["me", "you"] as const;
async function fotosDoDueto(env: Env): Promise<Record<string, { chave: string; url: string; quando: string } | null>> {
  const { results } = await env.DB.prepare("select chave, valor from config where chave in ('dueto_me', 'dueto_you')").all<{ chave: string; valor: string }>();
  const out: Record<string, { chave: string; url: string; quando: string } | null> = { me: null, you: null };
  for (const r of results) {
    const lado = r.chave.slice(6), v = JSON.parse(r.valor) as { quando: string };
    out[lado] = { chave: `dueto/${lado}.jpg`, url: `/files/dueto/${lado}.jpg?v=${encodeURIComponent(v.quando)}`, quando: v.quando };
  }
  return out;
}
// a capa de uma música sem membros: a que ela escolheu (musicas/<slug>/capa-nova.<ext>, só desta música) e a do app
async function capaDaMusica(env: Env, slug: string) {
  const nova = (await env.FILES.list({ prefix: `musicas/${slug}/capa-nova.` })).objects[0];
  const padrao = (await env.FILES.head(`musicas/${slug}/capa-padrao.jpg`)) ? "capa-padrao.jpg" : (await env.FILES.head(`musicas/${slug}/capa.jpg`)) ? "capa.jpg" : null;
  return {
    nova: nova ? { chave: nova.key, url: `/files/${nova.key}?v=${nova.uploaded.getTime()}`, quando: nova.uploaded.toISOString() } : null,
    padrao: padrao ? `/files/musicas/${slug}/${padrao}` : null,
  };
}
// a música existe (na biblioteca, ou num pedido que o PC já reconheceu: a pré-análise dá o nome da pasta)
async function musicaOuPedido(env: Env, slug: string): Promise<boolean> {
  if (await env.DB.prepare("select 1 from musicas where slug = ?").bind(slug).first()) return true;
  return !!(await env.DB.prepare("select 1 from pedidos where json_extract(fotos, '$.slug') = ? and estado in ('esperando', 'preparando', 'tentar depois', 'baixar no pc', 'escolher')")
    .bind(slug).first().catch(() => null));
}
// o artista principal de um crédito, como o PC (pipeline.primary_artist): "LE SSERAFIM & Nile Rodgers" → LE SSERAFIM
export const artistaPrincipal = (credito: string) => credito.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bwith\b)\s*/i)[0].trim();
// o nome do perfil do grupo, igual ao do PC (grupo.slug)
export const grupoSlug = (nome: string) => nome.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "grupo";

// tudo sob um prefixo do R2 (de 1000 em 1000, o máximo de uma listagem)
async function apagarPrefixo(env: Env, prefix: string): Promise<number> {
  let n = 0;
  for (;;) {
    const l = await env.FILES.list({ prefix, limit: 1000 });
    if (!l.objects.length) return n;
    await env.FILES.delete(l.objects.map((o) => o.key));
    n += l.objects.length;
  }
}
// You & Me: os vídeos de dueto de uma música (video-dueto-<voiceparts>_<you>.mp4)
async function apagarDuetos(env: Env, slug: string): Promise<void> {
  // 19/11/2026: e a voz guia de cada um (video-comvoz-dueto-<voiceparts>_<you>.mp4)
  for (const prefix of [`musicas/${slug}/video-dueto-`, `musicas/${slug}/video-comvoz-dueto-`]) {
    const l = await env.FILES.list({ prefix }).catch(() => null);
    if (l?.objects.length) await env.FILES.delete(l.objects.map((o) => o.key));
  }
}
// o aviso do You & Me pronto e o link do vídeo (sem nome de membro: no You & Me, as pessoas são ME e YOU)
async function avisoDueto(_env: Env, slug: string, titulo: string, tipo: string): Promise<{ titulo: string; corpo: string; url: string }> {
  const [, voiceparts, you] = tipo.split(":");
  return { titulo: `💞 O seu You & Me ficou pronto!`, corpo: `${titulo} · toca pra cantar a dois`,
    url: `/video?musica=${encodeURIComponent(slug)}&v=dueto-${encodeURIComponent(voiceparts)}_${encodeURIComponent(you)}` };
}

// 8.1: os vídeos de uma música (o que a limpeza tira da nuvem) e depois de quantos dias
const VIDEOS = ["video-karaoke.mp4", "video-comvoz.mp4"];
const LIMPAR_DIAS = 30;
const LIMITE_R2 = 10 * 1024 ** 3;

// 5.2: os temas do vídeo (os mesmos de video/src/temas.ts; o teste confere)
export const TEMAS = ["classico", "neon", "pastel"];
async function temaAtual(env: Env): Promise<string> {
  const r = await env.DB.prepare("select valor from config where chave = 'tema'").first<{ valor: string }>();
  return r && TEMAS.includes(r.valor) ? r.valor : "classico";
}

async function pcApi(request: Request, env: Env, path: string): Promise<Response> {
  if (path === "/api/pc/sinal" && request.method === "POST") {
    await signal(env, request);
    return Response.json({ ok: true });
  }
  // o PC acabou de ligar: o que ele estava preparando quando desligou volta para a fila na hora (2.4)
  if (path === "/api/pc/retomar" && request.method === "POST") {
    await signal(env, request);
    const r = await env.DB.prepare("update pedidos set estado = 'esperando', etapa = null, progresso = null where estado = 'preparando'").run();
    return Response.json({ retomados: r.meta.changes });
  }
  // 2.24: os eventos que o PC ainda não trouxe; depois de gravar no histórico, ele avisa
  if (path === "/api/pc/eventos" && request.method === "GET") {
    const { results } = await env.DB.prepare("select * from eventos where trazido = 0 order by id limit 200").all();
    return Response.json({ eventos: results });
  }
  if (path === "/api/pc/eventos/trazidos" && request.method === "POST") {
    const ids = ((await body(request))?.ids as unknown[] | undefined ?? []).filter((x): x is number => Number.isInteger(x)).slice(0, 200);
    if (ids.length) await env.DB.prepare(`update eventos set trazido = 1 where id in (${ids.map(() => "?").join(",")})`).bind(...ids).run();
    return Response.json({ ok: true, trazidos: ids.length });
  }
  // 2.19: as marcas do "Tá estranho" que o PC ainda não trouxe; depois de gravar no histórico, ele avisa
  // 7.2: as gravações que o PC ainda não montou, e o cover (ou o erro) que ele devolve
  if (path === "/api/pc/gravacoes" && request.method === "GET") {
    const { results } = await env.DB.prepare("select id, slug, chave, tipo, formato, inicio_s from gravacoes where montada is null order by id").all();
    return Response.json({ gravacoes: results });
  }
  const montada = path.match(/^\/api\/pc\/gravacoes\/(\d+)\/montada$/);
  if (montada && request.method === "POST") {
    const b = await body(request);
    const cover = text(b?.cover, 300), erro = text(b?.erro, 300);
    if (!cover && !erro) return bad("sem cover e sem erro");
    if (cover && !cover.startsWith("gravacoes/")) return bad("cover fora das gravações");
    const r = await env.DB.prepare("update gravacoes set montada = ?, cover = ?, erro = ? where id = ?").bind(now(), cover, erro, Number(montada[1])).run();
    // 12/11/2026: o cover montado (ou que não deu) avisa o celular; antes, só aparecia com a tela do Gravar aberta
    const g = await env.DB.prepare("select g.slug, g.chave, m.titulo from gravacoes g left join musicas m on m.slug = g.slug where g.id = ?").bind(Number(montada[1])).first<{ slug: string; chave: string; titulo: string | null }>();
    const dueto = g?.chave.match(/~(dueto-[a-z0-9-]+_[a-z0-9-]+)\./)?.[1];   // gravada por cima de um You & Me
    if (r.meta.changes && g) await avisarCom(env, cover
      ? dueto ? { titulo: `💞 O seu You & Me de ${g.titulo ?? g.slug} está pronto pra mandar!`, corpo: "Toca pra ver, salvar ou mandar", url: `/gravar?musica=${encodeURIComponent(g.slug)}&v=${dueto}` }
        : { titulo: `🎬 Seu cover de ${g.titulo ?? g.slug} ficou pronto!`, corpo: "Toca pra ver e salvar no celular", url: `/gravar?musica=${encodeURIComponent(g.slug)}` }
      : { titulo: `Não deu pra montar o seu cover de ${g.titulo ?? g.slug} 😢`, corpo: "Toca pra gravar de novo", url: `/gravar?musica=${encodeURIComponent(g.slug)}` });
    return r.meta.changes ? Response.json({ ok: true }) : notFound();
  }
  // 8.1: a limpeza semanal da nuvem: os vídeos das músicas salvas na galeria, enviados há mais de `dias` (30) e salvos
  // depois de enviados, saem do R2; ficam o song.json, os áudios e a capa. A música continua na lista, como "limpa"
  if (path === "/api/pc/limpar" && request.method === "POST") {
    const dias = Number((await body(request))?.dias ?? LIMPAR_DIAS);
    const { results } = await env.DB.prepare("select slug, salva from musicas where salva is not null and limpa is null").all<{ slug: string; salva: string }>();
    const limpas: string[] = [];
    for (const m of results) {
      const v = await env.FILES.head(`musicas/${m.slug}/video-karaoke.mp4`);
      if (!v || Date.now() - v.uploaded.getTime() < dias * 86400000 || Date.parse(m.salva) < v.uploaded.getTime()) continue;
      await env.FILES.delete(VIDEOS.map((f) => `musicas/${m.slug}/${f}`));
      await apagarDuetos(env, m.slug);
      await env.DB.prepare("update musicas set limpa = ? where slug = ?").bind(now(), m.slug).run();
      limpas.push(m.slug);
    }
    return Response.json({ limpas });
  }
  // 5.2: o tema escolhido, para o próximo vídeo
  if (path === "/api/pc/tema" && request.method === "GET") return Response.json({ tema: await temaAtual(env) });
  // 3.10: os grupos mudados na tela do grupo (o PC compara o "editado" com o dele)
  if (path === "/api/pc/grupos" && request.method === "GET") {
    const l = await env.FILES.list({ prefix: "grupos/", limit: 1000 });
    const grupos = [];
    for (const o of l.objects.filter((x) => /^grupos\/[^/]+\.json$/.test(x.key))) {
      const p = await perfil(env, o.key.slice(7, -5));
      if (p?.editado) grupos.push({ slug: o.key.slice(7, -5), editado: p.editado });
    }
    return Response.json({ grupos });
  }
  // 3.10: a foto nova já recortada pelo PC: sai do "foto_nova" e vira a foto do membro
  const fotoPronta = path.match(/^\/api\/pc\/grupos\/([a-z0-9-]+)\/membros\/([a-z0-9-]+)\/foto-pronta$/);
  if (fotoPronta && request.method === "POST") {
    const p = await perfil(env, fotoPronta[1]);
    const m = p?.members.find((x) => x.id === fotoPronta[2]);
    if (!p || !m) return notFound();
    const b = await body(request);
    // 19/11/2026: o recorte vem num arquivo à parte e só vira a foto do membro se a foto nova ainda é a mesma: ela
    // pode ter escolhido outra, ou voltado à padrão, enquanto o PC recortava (antes, o PC gravava por cima da foto e
    // um "Voltar à padrão" no meio ficava com a foto trocada). `valeu` diz ao PC se ele usa o recorte também
    const recorte = text(b?.recorte, 200);
    if (recorte) {
      if (!recorte.startsWith(`grupos/${fotoPronta[1]}/`)) return bad("recorte fora do grupo");
      const valeu = !!m.foto_nova && m.foto_nova === b?.foto_nova;
      if (valeu) {
        const foto = `${fotoPronta[1]}/${m.id}.png`;
        await copiar(env, recorte, `grupos/${foto}`);
        await env.FILES.delete(m.foto_nova!);
        delete m.foto_nova;
        m.photo = foto;
        await gravarPerfil(env, fotoPronta[1], p);
      }
      await env.FILES.delete(recorte);
      return Response.json({ ok: true, valeu });
    }
    if (m.foto_nova && m.foto_nova === b?.foto_nova) {   // outra foto escolhida enquanto o PC recortava: essa fica para a próxima vez
      await env.FILES.delete(m.foto_nova);
      delete m.foto_nova;
    }
    m.photo = text(b?.photo, 200) ?? m.photo;
    await gravarPerfil(env, fotoPronta[1], p);
    return Response.json({ ok: true });
  }
  // 19/11/2026: a pré-análise: os pedidos de música nova sem as fotos do vídeo ainda (o PC acha o grupo, as fotos, ou a
  // capa, em ~1 min, à parte da música); e o que ele achou, ou que ele já leu as escolhas dela (perto do vídeo)
  if (path === "/api/pc/pre-analise" && request.method === "GET") {
    const { results } = await env.DB.prepare(`select id, itunes_id, titulo, artista, tipo, estado from pedidos where estado in ('esperando', 'preparando', 'tentar depois', 'baixar no pc')
      and fotos is null and tipo in ('musica', 'colar') order by id limit 10`).all();
    return Response.json({ pedidos: results });
  }
  const fotosPedido = path.match(/^\/api\/pc\/pedido\/(\d+)\/fotos$/);
  // 20/11/2026: o pipeline, perto do vídeo, confere se ela já tocou em "Pronto" (as escolhas do começo)
  if (fotosPedido && request.method === "GET") {
    const r = await env.DB.prepare("select estado, fotos from pedidos where id = ?").bind(Number(fotosPedido[1])).first<{ estado: string; fotos: string | null }>();
    return r ? Response.json({ estado: r.estado, fotos: JSON.parse(r.fotos ?? "null") }) : notFound();
  }
  if (fotosPedido && request.method === "POST") {
    const b = await body(request);
    const r = await env.DB.prepare("select fotos from pedidos where id = ?").bind(Number(fotosPedido[1])).first<{ fotos: string | null }>();
    if (!b || !r) return notFound();
    const f = JSON.parse(r.fotos ?? "{}") as Record<string, string>;
    if (b.modo !== undefined) {
      if (!["grupo", "capa", "nenhum"].includes(String(b.modo))) return bad("modo inválido");
      f.modo = String(b.modo);
    }
    for (const k of ["grupo", "slug"]) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== "string" || !/^[a-z0-9-]{1,120}$/.test(b[k] as string)) return bad(`${k} inválido`);
      f[k] = b[k] as string;
    }
    if (b.lidas === true) f.lidas = now();
    await env.DB.prepare("update pedidos set fotos = ? where id = ?").bind(JSON.stringify(f), Number(fotosPedido[1])).run();
    return Response.json({ ok: true, fotos: f });
  }
  // 20/11/2026: as músicas descartadas, para a fila apagar a pasta (só as que não estão na biblioteca); e o "limpei"
  if (path === "/api/pc/descartados" && request.method === "GET") {
    const { results } = await env.DB.prepare(`select id, coalesce(slug, json_extract(fotos, '$.slug')) as slug from pedidos where estado = 'descartado'
      and coalesce(slug, json_extract(fotos, '$.slug')) is not null and coalesce(slug, json_extract(fotos, '$.slug')) not in (select slug from musicas) order by id limit 50`).all();
    return Response.json({ pedidos: results });
  }
  const limpo = path.match(/^\/api\/pc\/descartados\/(\d+)\/limpo$/);
  if (limpo && request.method === "POST") {
    await env.DB.prepare("update pedidos set estado = 'tirado', atualizado = ? where id = ? and estado = 'descartado'").bind(now(), Number(limpo[1])).run();
    return Response.json({ ok: true });
  }
  if (path === "/api/pc/marcas" && request.method === "GET") {
    const { results } = await env.DB.prepare("select * from marcas where trazida = 0 order by id limit 100").all();
    return Response.json({ marcas: results });
  }
  if (path === "/api/pc/marcas/trazidas" && request.method === "POST") {
    const ids = ((await body(request))?.ids as unknown[] | undefined ?? []).filter((x): x is number => Number.isInteger(x)).slice(0, 100);
    if (ids.length) await env.DB.prepare(`update marcas set trazida = 1 where id in (${ids.map(() => "?").join(",")})`).bind(...ids).run();
    return Response.json({ ok: true, trazidas: ids.length });
  }
  // dá sinal de vida e pega o pedido mais antigo da fila
  if (path === "/api/pc/proximo" && request.method === "POST") {
    await signal(env, request);
    // com o preparo na nuvem, o PC só baixa o áudio das músicas novas (/api/pc/baixar)
    if (naNuvem(env) && !daNuvem(request)) return Response.json({ pedido: null });
    // a nuvem respondeu: o aviso de "não respondeu" sai dos pedidos
    if (daNuvem(request)) await env.DB.prepare("update pedidos set motivo = null where motivo = ?").bind(MOTIVO_NUVEM).run();
    const stuck = new Date(Date.now() - STUCK_MS).toISOString();
    await env.DB.prepare("update pedidos set estado = 'esperando', etapa = null where estado = 'preparando' and atualizado < ?").bind(stuck).run();
    const p = await env.DB.prepare(`update pedidos set estado = 'preparando', atualizado = ?
      where id = (select id from pedidos where estado = 'esperando' and (tentar_em is null or tentar_em <= ?) order by id limit 1)
      returning *`).bind(now(), now()).first();
    return Response.json({ pedido: p ?? null });
  }
  // 20/11/2026: as músicas novas que esperam o PC baixar o áudio (com o preparo na nuvem)
  if (path === "/api/pc/baixar" && request.method === "GET") {
    await signal(env, request);
    return Response.json({ pedidos: (await livresParaBaixar(env)).results });
  }
  const pegar = path.match(/^\/api\/pc\/pedido\/(\d+)\/pegar$/);
  if (pegar && request.method === "POST") return Response.json({ ok: await pegarParaBaixar(env, Number(pegar[1])) });
  // o áudio que o PC baixou já está em pedidos/<id>/audio/: o pedido volta para a fila, e a nuvem acorda
  const audioPronto = path.match(/^\/api\/pc\/pedido\/(\d+)\/audio$/);
  if (audioPronto && request.method === "POST") return audioBaixado(env, Number(audioPronto[1]), text((await body(request))?.slug, 120));
  const m = path.match(/^\/api\/pc\/pedido\/(\d+)$/);
  if (m && request.method === "POST") {
    const b = await body(request);
    const estado = text(b?.estado, 40);
    if (!b || !estado || !STATES.includes(estado)) return bad("estado inválido");
    const progresso = typeof b.progresso === "number" && b.progresso >= 0 && b.progresso <= 1 ? b.progresso : null;
    // 2.23: o motivo de um "não dá", em código (a frase dela e a saída ficam no app)
    // (18/11/2026: o aviso da etapa vem sem a música; antes ele apagava o slug do pedido de You & Me, e a tela, que
    // procura o pedido pela música, achava que tinha acabado)
    const codigo = ["sem_oficial", "sem_letra", "japones", "letra_errada", "defeito"].includes(String(b.codigo)) ? String(b.codigo) : null;
    const r = await env.DB.prepare("update pedidos set estado = ?, etapa = ?, progresso = ?, slug = coalesce(?, slug), motivo = ?, codigo = ?, atualizado = ? where id = ? and estado != 'descartado'")
      .bind(estado, text(b.etapa), progresso, text(b.slug), text(b.motivo, 500), codigo, now(), Number(m[1])).run();
    // 2.21: serviço fora do ar; o pedido volta para a fila e só é pego de novo depois da espera
    if (r.meta.changes && typeof b.tentar_em_s === "number" && b.tentar_em_s >= 0 && b.tentar_em_s <= 24 * 3600) {
      await env.DB.prepare("update pedidos set tentativas = tentativas + 1, tentar_em = ? where id = ?")
        .bind(new Date(Date.now() + b.tentar_em_s * 1000).toISOString(), Number(m[1])).run();
    }
    await signal(env, request);
    if (r.meta.changes && ["pronta", "quase pronta"].includes(estado)) await duetoDepois(env, Number(m[1]));
    // 20/11/2026: a música está preparada e espera ela dizer como vai ser o vídeo
    if (r.meta.changes && estado === "escolher") {
      const p = await env.DB.prepare("select titulo from pedidos where id = ?").bind(Number(m[1])).first<{ titulo: string }>();
      if (p) await avisarCom(env, { titulo: `${p.titulo} está quase pronta ✨`, corpo: "Falta você escolher como vai ser o vídeo", url: `/pedir?pedido=${m[1]}` });
    }
    // o You & Me ficou pronto, ou um pedido não deu certo: avisa os celulares
    if (r.meta.changes && ["pronta", "não dá", "erro"].includes(estado)) {
      const p = await env.DB.prepare("select tipo, titulo, artista, slug from pedidos where id = ?").bind(Number(m[1]))
        .first<{ tipo: string | null; titulo: string; artista: string; slug: string | null }>();
      if (p && estado === "pronta" && p.tipo?.startsWith("dueto:") && p.slug) {
        await avisarCom(env, await avisoDueto(env, p.slug, p.titulo, p.tipo));
      } else if (p && estado !== "pronta" && p.tipo?.startsWith("dueto:") && p.slug) {
        await avisarCom(env, { titulo: `O You & Me de ${p.titulo} não saiu 😢`, corpo: "Toca pra tentar de novo", url: `/pedir?musica=${encodeURIComponent(p.slug)}&modo=dueto` });
      } else if (p && estado !== "pronta" && !["ajuste", "refazer"].includes(p.tipo ?? "")) {
        await avisarCom(env, { titulo: `Não deu certo 😢 ${p.titulo}`, corpo: "Toca pra ver o motivo e o que dá pra fazer", url: "/" });
      }
    }
    return r.meta.changes ? Response.json({ ok: true }) : notFound();
  }
  // uma música pronta entra na biblioteca (os arquivos já foram enviados para musicas/<slug>/)
  if (path === "/api/pc/musica" && request.method === "POST") {
    const b = await body(request);
    const slug = text(b?.slug, 120), titulo = text(b?.titulo), artista = text(b?.artista);
    let situacao = text(b?.situacao, 40);
    if (!b || !slug || !titulo || !artista || !situacao || !/^[a-z0-9-]+$/.test(slug)) return bad("música incompleta");
    for (const f of ["song.json", "video-karaoke.mp4"]) {
      if (!(await env.FILES.head(`musicas/${slug}/${f}`))) return bad(`falta ${f}`);
    }
    // 12/11/2026: uma frase que ela marcou na "Letra errada" e ainda não conferiu é pergunta: a música fica "quase pronta"
    // (o PC calcula a situação pelas dúvidas dele, e não sabe das marcas dela)
    if (situacao === "pronta") {
      const sj = await (await env.FILES.get(`musicas/${slug}/song.json`))?.json<SongPerguntas>().catch(() => null);
      if (sj && contarPerguntas(sj)) situacao = "quase pronta";
    }
    // uma versão nova da música (ajuste, refazer, colar): os You & Me antigos ficam com a letra velha, e saem
    await apagarDuetos(env, slug);
    // a capa vem do pedido da mesma faixa (2.6)
    const itunes = Number.isInteger(b.itunes_id) ? b.itunes_id : null;
    const capa = itunes ? (await env.DB.prepare("select capa from pedidos where itunes_id = ? and capa is not null order by id desc limit 1").bind(itunes).first<{ capa: string }>())?.capa ?? null : null;
    await env.DB.prepare(`insert into musicas (slug, titulo, artista, itunes_id, situacao, atualizada, capa) values (?, ?, ?, ?, ?, ?, ?)
      on conflict(slug) do update set titulo = excluded.titulo, artista = excluded.artista, itunes_id = excluded.itunes_id,
      situacao = excluded.situacao, atualizada = excluded.atualizada, capa = coalesce(excluded.capa, musicas.capa), limpa = null`)
      .bind(slug, titulo, artista, itunes, situacao, now(), capa).run();
    // 2.18: ficou pronta: avisa os celulares inscritos. 13/11/2026: um ajuste dela refeito diz que é o ajuste (antes, todo
    // ajuste refeito avisava "X ficou pronta!", como se fosse uma música nova)
    const refeita = await env.DB.prepare("select tipo from pedidos where slug = ? and estado in ('esperando', 'preparando') and tipo in ('ajuste', 'refazer', 'colar') limit 1")
      .bind(slug).first<{ tipo: string }>();
    const avisos = await avisarCom(env, refeita
      ? { titulo: refeita.tipo === "refazer" ? `${titulo} voltou! 🎤` : `✨ O vídeo com o seu ajuste de ${titulo} ficou pronto`, corpo: "Toca pra cantar com ele", url: `/video?musica=${encodeURIComponent(slug)}` }
      : { titulo: `${titulo} ficou pronta! 🎤`, corpo: `${artista} · toca pra cantar`, url: `/video?musica=${encodeURIComponent(slug)}` });
    return Response.json({ ok: true, avisos });
  }
  return notFound();
}

// rotas do celular: só com o cookie do link secreto
async function appApi(request: Request, env: Env, path: string): Promise<Response> {
  if (path === "/api/musicas" && request.method === "GET") {
    const { results: musicas } = await env.DB.prepare("select slug, titulo, artista, situacao, atualizada, capa, tocada, limpa from musicas order by coalesce(tocada, atualizada) desc").all();
    // (19/11/2026: com as fotos do vídeo de cada pedido; sem a coluna ainda, migração 0017 não aplicada, a lista sai sem elas)
    const consulta = (fotos: string) => env.DB.prepare(
      `select id, slug, titulo, artista, estado, etapa, progresso, tentativas, capa, tipo, codigo, motivo${fotos} from pedidos where estado in ('esperando', 'preparando', 'não dá', 'tentar depois', 'erro', 'baixar no pc', 'escolher') order by id desc limit 30`).all();
    const { results: pedidos } = await consulta(", fotos").catch(() => consulta(""));
    const pc = await env.DB.prepare("select ultimo_sinal from pc where id = 1").first<{ ultimo_sinal: string }>();
    const computador = (!!pc && Date.now() - Date.parse(pc.ultimo_sinal) < PC_OFF_MS) || (await computadorLigado(env));
    // 20/11/2026: com o preparo na nuvem, quem prepara está sempre disponível (o computador só baixa o áudio das novas)
    const nuvem = naNuvem(env), ligado = nuvem || computador;
    // os You & Me prontos de cada música (pelos arquivos), para o Início mostrar e abrir. Numa listagem só da pasta das
    // músicas (mil arquivos por consulta), em vez de uma consulta por música a cada atualização da tela (18/11/2026: com
    // a biblioteca crescendo, passaria do limite grátis do R2)
    const duetos = new Map<string, { voiceparts: string; you: string }[]>();
    let cursor: string | undefined;
    for (let k = 0; k < 20; k++) {
      const l = await env.FILES.list({ prefix: "musicas/", cursor }).catch(() => null);
      for (const o of l?.objects ?? []) {
        const d = o.key.match(/^musicas\/([^/]+)\/video-dueto-([a-z0-9-]+)_([a-z0-9-]+)\.mp4$/);
        if (d) duetos.set(d[1], [...(duetos.get(d[1]) ?? []), { voiceparts: d[2], you: d[3] }]);
      }
      if (!l?.truncated) break;
      cursor = l.cursor;
    }
    for (const m of musicas) m.duetos_prontos = duetos.get(m.slug as string) ?? [];
    return Response.json({ musicas, pedidos, preparo: nuvem ? "nuvem" : "pc", pc: { ligado, computador, ultimo_sinal: pc?.ultimo_sinal ?? null } });
  }
  // 2.18: o aviso "ficou pronta": a chave pública para a inscrição, guardar a inscrição, e qual música ficou pronta
  if (path === "/api/avisos/chave" && request.method === "GET") return Response.json({ chave: env.VAPID_PUBLIC ?? null });
  if (path === "/api/avisos" && request.method === "POST") {
    const endpoint = text((await body(request))?.endpoint, 1000);
    if (!endpoint || !/^https:\/\//.test(endpoint)) return bad("inscrição inválida");
    await env.DB.prepare("insert into avisos (endpoint, criado) values (?, ?) on conflict(endpoint) do nothing").bind(endpoint, now()).run();
    return Response.json({ ok: true });
  }
  if (path === "/api/avisos/ultimo" && request.method === "GET") {
    const a = await env.DB.prepare("select titulo, corpo, url, id from avisos_enviados order by id desc limit 1").first<{ titulo: string; corpo: string; url: string; id: number }>().catch(() => null);
    if (a) return Response.json({ aviso: a }, { headers: { "Cache-Control": "no-store" } });
    const m = await env.DB.prepare("select slug, titulo, artista, atualizada from musicas order by atualizada desc limit 1").first<{ slug: string; titulo: string; artista: string; atualizada: string }>();
    // o que ficou pronto por último pode ser um You & Me: o aviso diz qual, e abre esse vídeo
    const s = await env.DB.prepare(`select p.slug, p.tipo, p.atualizado, m.titulo, m.artista from pedidos p join musicas m on m.slug = p.slug
      where p.tipo like 'dueto:%' and p.estado = 'pronta' order by p.atualizado desc limit 1`).first<{ slug: string; tipo: string; atualizado: string; titulo: string; artista: string }>();
    if (s && (!m || s.atualizado > m.atualizada)) {
      const a = await avisoDueto(env, s.slug, s.titulo, s.tipo);
      return Response.json({ slug: s.slug, titulo: s.titulo, artista: s.artista, url: a.url }, { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json(m ? { slug: m.slug, titulo: m.titulo, artista: m.artista } : {}, { headers: { "Cache-Control": "no-store" } });
  }
  // 2.20: a nuvem é a dona do song.json: um ajuste dela é conferido e gravado aqui (a versão anterior vai para o
  // histórico, o "Desfazer"), e vira um pedido para o PC refazer o vídeo; até lá, o vídeo anterior continua valendo
  const ajuste = path.match(/^\/api\/musicas\/([a-z0-9-]+)\/song$/);
  if (ajuste && request.method === "PUT") {
    const slug = ajuste[1];
    const m = await env.DB.prepare("select titulo, artista, itunes_id, capa from musicas where slug = ?").bind(slug)
      .first<{ titulo: string; artista: string; itunes_id: number | null; capa: string | null }>();
    if (!m) return notFound();
    const song = await body(request);
    const errado = problemas(song);
    if (errado.length) return bad(errado.slice(0, 3).join("; "));
    song!.ajustada_em = now();
    const atual = await env.FILES.get(`musicas/${slug}/song.json`);
    if (atual) await env.FILES.put(`musicas/${slug}/history/${Date.now()}.json`, await atual.text(), { httpMetadata: { contentType: "application/json" } });
    await env.FILES.put(`musicas/${slug}/song.json`, JSON.stringify(song), { httpMetadata: { contentType: "application/json" } });
    const pedido = await refazer(env, slug, m);
    // 2.24: o ajuste vira dado: o atraso e as frases dela
    await registrar(env, "ajuste", slug, null, { atraso: song!.lyrics_offset ?? 0, frases_dela: (song!.lines as { por_ela?: boolean }[]).flatMap((l, i) => (l.por_ela ? [i] : [])) });
    // 2.17: sem pergunta sobrando (nenhuma frase duvidosa, a letra confirmada), o 👀 some: a música fica pronta
    const perguntas = contarPerguntas(song as SongPerguntas);
    if (!perguntas) await env.DB.prepare("update musicas set situacao = 'pronta' where slug = ? and situacao = 'quase pronta'").bind(slug).run();
    return Response.json({ ok: true, pedido, perguntas });
  }
  // 2.19: "Tá estranho": o ponto que ela marcou, com a frase daquele momento (do song.json da nuvem) e a versão
  // do pipeline que fez a música; funciona com o PC desligado, e o PC traz para o histórico quando ligar
  if (path === "/api/marcas" && request.method === "POST") {
    const b = await body(request);
    const slug = text(b?.slug, 120), t = typeof b?.instante === "number" && Number.isFinite(b.instante) && b.instante >= 0 ? b.instante : null;
    if (!slug || t === null) return bad("marca incompleta");
    const obj = await env.FILES.get(`musicas/${slug}/song.json`);
    if (!obj) return notFound();
    const song = (await obj.json()) as { versao?: string; ajustada_em?: string; lyrics_offset?: number; lines: { start: number; end: number; text: string }[] };
    // a frase na tela naquele instante (a letra anda com o atraso, 2.8); entre frases, a última que passou
    const lt = t - (song.lyrics_offset ?? 0);
    let frase = song.lines.findIndex((l) => lt >= l.start - 0.3 && lt <= l.end + 0.5);
    if (frase < 0) frase = song.lines.reduce((k, l, i) => (l.start <= lt ? i : k), -1);
    const versao = [song.versao, song.ajustada_em && `ajustada ${song.ajustada_em}`].filter(Boolean).join("; ") || null;
    const r = await env.DB.prepare("insert into marcas (slug, instante, frase, texto, versao, criada) values (?, ?, ?, ?, ?, ?) returning id")
      .bind(slug, t, frase >= 0 ? frase : null, frase >= 0 ? song.lines[frase].text : null, versao, now()).first<{ id: number }>();
    // 12/11/2026: a marca vira pergunta. A frase fica `marcada` no song.json (não `duvidosa`: a duvidosa acende inteira no
    // vídeo, e uma marca sem querer pioraria o vídeo), e a música volta a "quase pronta": o 👀 do Início e o fim da
    // música oferecem o "Me ajuda a conferir?" com essa frase. Antes, a marca ficava guardada e ninguém olhava
    // (a marca do "Não é" do conferir é sobre a letra ser de outra música, não sobre o tempo: não vira pergunta de tempo)
    if (frase >= 0 && b?.tipo !== "letra") await marcarFrase(env, slug, frase, true);
    return Response.json({ ok: true, id: r?.id, frase: frase >= 0 ? frase : null });
  }
  // a marca feita sem querer (e a limpeza da conferência automática): a frase deixa de ser pergunta
  const semMarca = path.match(/^\/api\/marcas\/(\d+)\/desfazer$/);
  if (semMarca && request.method === "POST") {
    const m = await env.DB.prepare("select slug, frase from marcas where id = ?").bind(Number(semMarca[1])).first<{ slug: string; frase: number | null }>();
    if (!m) return notFound();
    await env.DB.prepare("delete from marcas where id = ?").bind(Number(semMarca[1])).run();
    if (m.frase !== null) await marcarFrase(env, m.slug, m.frase, false);
    return Response.json({ ok: true });
  }
  // 2.8: "Desfazer": a versão anterior do song.json volta (a última do histórico), e o PC refaz o vídeo
  const desfazer = path.match(/^\/api\/musicas\/([a-z0-9-]+)\/desfazer$/);
  if (desfazer && request.method === "POST") {
    const slug = desfazer[1];
    const m = await env.DB.prepare("select titulo, artista, itunes_id, capa from musicas where slug = ?").bind(slug)
      .first<{ titulo: string; artista: string; itunes_id: number | null; capa: string | null }>();
    if (!m) return notFound();
    const { objects } = await env.FILES.list({ prefix: `musicas/${slug}/history/` });
    const ultima = objects.sort((x, y) => x.key.localeCompare(y.key, undefined, { numeric: true })).pop();
    if (!ultima) return Response.json({ ok: false, motivo: "nada para desfazer" });
    const antes = await env.FILES.get(ultima.key);
    await env.FILES.put(`musicas/${slug}/song.json`, await antes!.text(), { httpMetadata: { contentType: "application/json" } });
    await env.FILES.delete(ultima.key);
    await registrar(env, "desfazer", slug, null, { restantes: objects.length });   // o pop já tirou a desfeita
    return Response.json({ ok: true, pedido: await refazer(env, slug, m), restantes: objects.length });
  }
  // 2.17: "Voltar ao começo": a versão mais antiga do histórico (a do PC, antes de qualquer ajuste) volta, e o
  // histórico fica vazio; a música volta à situação em que o PC a deixou
  const comeco = path.match(/^\/api\/musicas\/([a-z0-9-]+)\/comeco$/);
  if (comeco && request.method === "POST") {
    const slug = comeco[1];
    const m = await env.DB.prepare("select titulo, artista, itunes_id, capa from musicas where slug = ?").bind(slug)
      .first<{ titulo: string; artista: string; itunes_id: number | null; capa: string | null }>();
    if (!m) return notFound();
    const { objects } = await env.FILES.list({ prefix: `musicas/${slug}/history/` });
    const primeira = objects.sort((x, y) => x.key.localeCompare(y.key, undefined, { numeric: true }))[0];
    if (!primeira) return Response.json({ ok: false, motivo: "nada para desfazer" });
    const original = await (await env.FILES.get(primeira.key))!.text();
    await env.FILES.put(`musicas/${slug}/song.json`, original, { httpMetadata: { contentType: "application/json" } });
    await env.FILES.delete(objects.map((o) => o.key));
    const s = JSON.parse(original) as { confirmar_letra?: boolean; lines: { duvidosa?: boolean }[] };
    if (s.lines.some((l) => l.duvidosa) || s.confirmar_letra) await env.DB.prepare("update musicas set situacao = 'quase pronta' where slug = ?").bind(slug).run();
    await registrar(env, "comeco", slug, null, { desfeitos: objects.length });
    return Response.json({ ok: true, pedido: await refazer(env, slug, m), desfeitos: objects.length });
  }
  // 4.6: colar a letra de uma música da biblioteca (nos Ajustes): o PC refaz com ela
  const colar = path.match(/^\/api\/musicas\/([a-z0-9-]+)\/colar$/);
  if (colar && request.method === "POST") {
    const slug = colar[1];
    const m = await env.DB.prepare("select titulo, artista, itunes_id, capa from musicas where slug = ?").bind(slug)
      .first<{ titulo: string; artista: string; itunes_id: number | null; capa: string | null }>();
    if (!m) return notFound();
    const texto = letraColada(await body(request));
    if (!texto) return bad("letra vazia ou curta demais");
    await env.FILES.put(`musicas/${slug}/letra_colada.txt`, texto, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
    return Response.json({ ok: true, pedido: await refazer(env, slug, m, "colar") });
  }
  // 4.6: "Não achei a letra dessa 😢 — quer colar?": o pedido volta para a fila com a letra dela
  const colarPedido = path.match(/^\/api\/pedidos\/(\d+)\/colar$/);
  if (colarPedido && request.method === "POST") {
    const texto = letraColada(await body(request));
    if (!texto) return bad("letra vazia ou curta demais");
    const id = Number(colarPedido[1]);
    const r = await env.DB.prepare(`update pedidos set estado = 'esperando', tipo = 'colar', codigo = null, motivo = null, tentativas = 0, tentar_em = null,
      atualizado = ? where id = ? and estado in ('não dá', 'erro')`).bind(now(), id).run();
    if (!r.meta.changes) return notFound();
    await env.FILES.put(`pedidos/${id}/letra_colada.txt`, texto, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
    return Response.json({ ok: true, pedido: id });
  }
  // 2.11: ela tocou uma música (a lista mostra as cantadas por último primeiro)
  if (path === "/api/tocou" && request.method === "POST") {
    const slug = text((await body(request))?.slug, 120);
    if (!slug) return bad("sem música");
    const r = await env.DB.prepare("update musicas set tocada = ? where slug = ?").bind(now(), slug).run();
    return r.meta.changes ? Response.json({ ok: true }) : notFound();
  }
  // 2.11: apagar uma música: sai da biblioteca e os arquivos dela saem da nuvem; dá para pedir de novo depois
  const apagar = path.match(/^\/api\/musicas\/([a-z0-9-]+)$/);
  if (apagar && request.method === "DELETE") {
    const r = await env.DB.prepare("delete from musicas where slug = ?").bind(apagar[1]).run();
    if (!r.meta.changes) return notFound();
    const { objects } = await env.FILES.list({ prefix: `musicas/${apagar[1]}/` });
    if (objects.length) await env.FILES.delete(objects.map((o) => o.key));
    return Response.json({ ok: true, arquivos: objects.length });
  }
  // 2.5: a busca roda no celular (busca.js); aqui, só o que ela já tem e o que já está a caminho, pelos ids do iTunes
  if (path === "/api/marcas" && request.method === "GET") {
    const ids = (new URL(request.url).searchParams.get("ids") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 50);
    if (!ids.length) return Response.json({ ja_tem: {}, a_caminho: {} });
    const marks = `(${ids.map(() => "?").join(",")})`;
    const { results: tem } = await env.DB.prepare(`select itunes_id, slug from musicas where itunes_id in ${marks}`).bind(...ids).all<{ itunes_id: number; slug: string }>();
    const { results: vem } = await env.DB.prepare(`select itunes_id, id from pedidos where estado in ('esperando', 'preparando', 'tentar depois', 'baixar no pc', 'escolher') and itunes_id in ${marks}`)
      .bind(...ids).all<{ itunes_id: number; id: number }>();
    return Response.json({ ja_tem: Object.fromEntries(tem.map((x) => [x.itunes_id, x.slug])), a_caminho: Object.fromEntries(vem.map((x) => [x.itunes_id, x.id])) });
  }
  // 2.23: "Tirar da lista": um pedido que não deu sai da faixa (o PC já terminou com ele)
  const tirar = path.match(/^\/api\/pedidos\/(\d+)\/tirar$/);
  if (tirar && request.method === "POST") {
    const r = await env.DB.prepare("update pedidos set estado = 'tirado', atualizado = ? where id = ? and estado in ('não dá', 'erro')").bind(now(), Number(tirar[1])).run();
    return r.meta.changes ? Response.json({ ok: true }) : notFound();
  }
  // 20/11/2026: o "🎬 Fazer o vídeo" da tela Montar o vídeo: as escolhas (o You & Me junto, ou não) e a aprovação. O vídeo só
  // sai com ela; a música que já parou esperando ("escolher") volta para a fila, e a nuvem faz só o vídeo
  const escolhas = path.match(/^\/api\/pedidos\/(\d+)\/escolhas$/);
  if (escolhas && request.method === "POST") {
    const b = await body(request);
    const p = await env.DB.prepare("select artista, estado, fotos from pedidos where id = ? and tipo in ('musica', 'colar') and estado in ('baixar no pc', 'esperando', 'preparando', 'tentar depois', 'escolher')")
      .bind(Number(escolhas[1])).first<{ artista: string; estado: string; fotos: string | null }>();
    if (!b || !p) return notFound();
    const f = JSON.parse(p.fotos ?? "{}") as Record<string, unknown>;
    const d = b.dueto as Record<string, unknown> | null | undefined;
    if (d) {
      const voiceparts = text(d.voiceparts, 60), you = text(d.you, 60);
      const g = f.modo === "grupo" ? await perfil(env, typeof f.grupo === "string" ? f.grupo : grupoSlug(artistaPrincipal(p.artista))) : null;
      // de um grupo: os membros; sem grupo (solo, banda): as duas partes da letra
      const membro = (x: string | null) => !!x && (g && (g.members?.length ?? 0) >= 2 ? g.members.some((m) => m.id === x) : VOZES.includes(x));
      if (!membro(voiceparts) || !membro(you)) return bad("não é um membro do grupo");
      if (voiceparts === you) return bad("escolha dois membros diferentes");
      f.dueto = { voiceparts, you };
    } else delete f.dueto;
    f.confirmado = now();
    await env.DB.prepare("update pedidos set fotos = ?, estado = case when estado = 'escolher' then 'esperando' else estado end, atualizado = ? where id = ?")
      .bind(JSON.stringify(f), now(), Number(escolhas[1])).run();
    return Response.json({ ok: true, fotos: f });
  }
  // 20/11/2026: "Descartar": ela desistiu da música antes do vídeo. O pedido sai, e o que já foi feito é apagado (aqui, o
  // áudio e a pasta da música, se ela não estiver na biblioteca; na nuvem do Modal, a pasta, no próximo ciclo da fila)
  const descartar = path.match(/^\/api\/pedidos\/(\d+)\/descartar$/);
  if (descartar && request.method === "POST") {
    const id = Number(descartar[1]);
    const p = await env.DB.prepare("select slug, fotos from pedidos where id = ? and tipo in ('musica', 'colar') and estado in ('baixar no pc', 'esperando', 'preparando', 'tentar depois', 'escolher')")
      .bind(id).first<{ slug: string | null; fotos: string | null }>();
    if (!p) return notFound();
    const slug = p.slug ?? (JSON.parse(p.fotos ?? "{}") as { slug?: string }).slug ?? null;
    // (a pasta só é apagada de música fora da biblioteca; sem pasta para apagar, o pedido já sai de vez: "tirado")
    const apagar = !!slug && /^[a-z0-9-]+$/.test(slug) && !(await env.DB.prepare("select 1 from musicas where slug = ?").bind(slug).first());
    await env.DB.prepare("update pedidos set estado = ?, etapa = null, progresso = null, atualizado = ? where id = ?").bind(apagar ? "descartado" : "tirado", now(), id).run();
    await apagarPrefixo(env, `pedidos/${id}/`);
    if (apagar) await apagarPrefixo(env, `musicas/${slug}/`);
    return Response.json({ ok: true });
  }
  // 3.10: a tela do grupo: os membros (na ordem do perfil), a cor, a foto e a bias
  const grupo = path.match(/^\/api\/grupos\/([a-z0-9-]+)$/);
  if (grupo && request.method === "GET") {
    const p = await perfil(env, grupo[1]);
    return p ? Response.json(p) : notFound();
  }
  if (grupo && request.method === "PUT") {
    const p = await perfil(env, grupo[1]);
    if (!p) return notFound();
    const b = await body(request);
    for (const [id, c] of Object.entries((b?.cores ?? {}) as Record<string, unknown>)) {
      const m = p.members.find((x) => x.id === id);
      if (!m || typeof c !== "string" || !/^#[0-9a-f]{6}$/i.test(c)) return bad("cor inválida");
      m.color = c.toLowerCase();
    }
    if (b && "bias" in b) {
      if (b.bias === null) delete p.bias;
      else if (typeof b.bias === "string" && p.members.some((x) => x.id === b.bias)) p.bias = b.bias;
      else return bad("bias não é um membro");
    }
    p.editado = now();
    await gravarPerfil(env, grupo[1], p);
    return Response.json(p);
  }
  const fotoMembro = path.match(/^\/api\/grupos\/([a-z0-9-]+)\/membros\/([a-z0-9-]+)\/foto$/);
  if (fotoMembro && request.method === "POST") {
    const p = await perfil(env, fotoMembro[1]);
    const m = p?.members.find((x) => x.id === fotoMembro[2]);
    if (!p || !m) return notFound();
    const formato = (request.headers.get("Content-Type") ?? "").split(";")[0].trim();
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(formato)) return bad("não é uma foto");
    if (Number(request.headers.get("Content-Length") ?? 0) > FOTO_MAX) return Response.json({ erro: "grande demais" }, { status: 413 });
    const chave = `grupos/${fotoMembro[1]}/${m.id}-nova-${Date.now()}.${formato.split("/")[1]}`;
    const obj = await env.FILES.put(chave, request.body, { httpMetadata: { contentType: formato } });
    if (!obj || obj.size === 0) { await env.FILES.delete(chave); return bad("foto vazia"); }
    if (m.foto_nova) await env.FILES.delete(m.foto_nova);
    // 19/11/2026: na primeira troca, a foto do app fica guardada (o "Voltar à padrão" volta para ela)
    if (m.photo_padrao === undefined) {
      const padrao = `${fotoMembro[1]}/${m.id}-padrao.png`;
      m.photo_padrao = m.photo && (await copiar(env, `grupos/${m.photo}`, `grupos/${padrao}`)) ? padrao : "";
    }
    delete m.voltou_padrao;
    m.foto_nova = chave;
    p.editado = now();
    await gravarPerfil(env, fotoMembro[1], p);
    return Response.json(p);
  }
  // 19/11/2026: "Voltar à padrão": a foto do app volta na hora (na tela e na prévia), e o PC volta a dele quando trouxer
  if (fotoMembro && request.method === "DELETE") {
    const p = await perfil(env, fotoMembro[1]);
    const m = p?.members.find((x) => x.id === fotoMembro[2]);
    if (!p || !m) return notFound();
    if (m.foto_nova) { await env.FILES.delete(m.foto_nova); delete m.foto_nova; }
    if (m.photo_padrao !== undefined) {
      const foto = `${fotoMembro[1]}/${m.id}.png`;
      if (m.photo_padrao && (await copiar(env, `grupos/${m.photo_padrao}`, `grupos/${foto}`))) {
        m.photo = foto;
        await env.FILES.delete(`grupos/${m.photo_padrao}`);
      } else if (!m.photo_padrao) {
        // o app não tinha foto desse membro: volta a inicial
        if (m.photo) await env.FILES.delete(`grupos/${m.photo}`);
        delete m.photo;
      }
      delete m.photo_padrao;
      m.voltou_padrao = now();
    }
    p.editado = now();
    await gravarPerfil(env, fotoMembro[1], p);
    return Response.json(p);
  }
  // 19/11/2026: You & Me: a foto do ME e a do YOU (dueto/me.jpg e dueto/you.jpg no R2; quando, na config); valem em
  // todos os You & Me. Sem escolha, o vídeo usa a foto do membro daquele lado
  if (path === "/api/dueto/fotos" && request.method === "GET") return Response.json(await fotosDoDueto(env), { headers: { "Cache-Control": "no-store" } });
  const fotoDueto = path.match(/^\/api\/dueto\/foto\/(me|you)$/);
  if (fotoDueto && request.method === "POST") {
    const f = fotoDoPedido(request);
    if (f instanceof Response) return f;
    if (!(await gravarFoto(env, request, `dueto/${fotoDueto[1]}.jpg`, f.formato))) return bad("foto vazia");
    await env.DB.prepare("insert into config (chave, valor, atualizado) values (?, ?, ?) on conflict(chave) do update set valor = excluded.valor, atualizado = excluded.atualizado")
      .bind(`dueto_${fotoDueto[1]}`, JSON.stringify({ quando: now(), tipo: f.formato }), now()).run();
    return Response.json(await fotosDoDueto(env));
  }
  if (fotoDueto && request.method === "DELETE") {
    await env.FILES.delete(`dueto/${fotoDueto[1]}.jpg`);
    await env.DB.prepare("delete from config where chave = ?").bind(`dueto_${fotoDueto[1]}`).run();
    return Response.json(await fotosDoDueto(env));
  }
  // 19/11/2026: a capa de uma música sem membros (só desta música): a escolhida e a do app
  const capa = path.match(/^\/api\/musicas\/([a-z0-9-]+)\/capa$/);
  if (capa && request.method === "GET") return Response.json(await capaDaMusica(env, capa[1]), { headers: { "Cache-Control": "no-store" } });
  if (capa && request.method === "POST") {
    if (!(await musicaOuPedido(env, capa[1]))) return notFound();
    const f = fotoDoPedido(request);
    if (f instanceof Response) return f;
    const antes = (await env.FILES.list({ prefix: `musicas/${capa[1]}/capa-nova.` })).objects.map((o) => o.key);
    const chave = `musicas/${capa[1]}/capa-nova.${f.formato.split("/")[1]}`;
    if (!(await gravarFoto(env, request, chave, f.formato))) return bad("foto vazia");
    const velhas = antes.filter((k) => k !== chave);
    if (velhas.length) await env.FILES.delete(velhas);
    return Response.json(await capaDaMusica(env, capa[1]));
  }
  if (capa && request.method === "DELETE") {
    const l = (await env.FILES.list({ prefix: `musicas/${capa[1]}/capa-nova.` })).objects.map((o) => o.key);
    if (l.length) await env.FILES.delete(l);
    return Response.json(await capaDaMusica(env, capa[1]));
  }
  // 5.2: o tema do vídeo: a prévia mostra na hora, e o PC usa no próximo vídeo
  if (path === "/api/tema" && request.method === "GET") return Response.json({ tema: await temaAtual(env), temas: TEMAS });
  if (path === "/api/tema" && request.method === "PUT") {
    const t = text((await body(request))?.tema, 20);
    if (!t || !TEMAS.includes(t)) return bad("tema desconhecido");
    await env.DB.prepare("insert into config (chave, valor, atualizado) values ('tema', ?, ?) on conflict(chave) do update set valor = excluded.valor, atualizado = excluded.atualizado")
      .bind(t, now()).run();
    return Response.json({ ok: true, tema: t });
  }
  // 7.1: as gravações para o cover. O corpo é o próprio arquivo (a voz gravada no app, ou um vídeo do celular)
  if (path === "/api/gravacoes" && request.method === "POST") {
    const q = new URL(request.url).searchParams;
    const slug = text(q.get("musica"), 120), tipo = q.get("tipo"), inicio = q.get("inicio");
    // You & Me: a gravação por cima de um dueto; o nome do arquivo guarda qual (o PC monta o cover em cima dele)
    const dueto = /^dueto-[a-z0-9-]+_[a-z0-9-]+$/.test(q.get("v") ?? "") ? q.get("v") : null;
    const formato = (request.headers.get("Content-Type") ?? "").split(";")[0].trim();
    if (!slug || !tipo || !GRAVACAO_TIPOS.includes(tipo)) return bad("gravação sem música ou sem tipo");
    if (!/^(audio|video)\/[\w.+-]+$/.test(formato)) return bad("não é áudio nem vídeo");
    const tamanho = Number(request.headers.get("Content-Length") ?? 0);
    if (tamanho > GRAVACAO_MAX) return Response.json({ erro: "grande demais" }, { status: 413 });
    if (!(await env.FILES.head(`musicas/${slug}/song.json`))) return notFound();
    const ext = { "audio/webm": "webm", "video/webm": "webm", "audio/mp4": "m4a", "video/mp4": "mp4", "video/quicktime": "mov", "audio/ogg": "ogg", "audio/wav": "wav" }[formato] ?? "bin";
    const chave = `gravacoes/${slug}/${Date.now()}-${tipo}${dueto ? `~${dueto}` : ""}.${ext}`;
    const obj = await env.FILES.put(chave, request.body, { httpMetadata: { contentType: formato } });
    if (!obj || obj.size === 0) { await env.FILES.delete(chave); return bad("gravação vazia"); }
    const r = await env.DB.prepare("insert into gravacoes (slug, chave, tipo, formato, tamanho, inicio_s, criado) values (?, ?, ?, ?, ?, ?, ?)")
      .bind(slug, chave, tipo, formato, obj.size, inicio !== null && Number.isFinite(Number(inicio)) ? Number(inicio) : null, now()).run();
    return Response.json({ ok: true, id: r.meta.last_row_id, chave, tamanho: obj.size });
  }
  if (path === "/api/gravacoes" && request.method === "GET") {
    const slug = text(new URL(request.url).searchParams.get("musica"), 120);
    const { results } = await env.DB.prepare("select id, slug, chave, tipo, formato, tamanho, inicio_s, criado, montada, cover, erro from gravacoes where ? is null or slug = ? order by id desc")
      .bind(slug, slug).all();
    return Response.json({ gravacoes: results });
  }
  const gravacao = path.match(/^\/api\/gravacoes\/(\d+)$/);
  if (gravacao && request.method === "DELETE") {
    const g = await env.DB.prepare("select chave, cover from gravacoes where id = ?").bind(Number(gravacao[1])).first<{ chave: string; cover: string | null }>();
    if (!g) return notFound();
    await env.FILES.delete(g.cover ? [g.chave, g.cover] : g.chave);
    await env.DB.prepare("delete from gravacoes where id = ?").bind(Number(gravacao[1])).run();
    return Response.json({ ok: true });
  }
  // 8.1: salvou na galeria (só o que ela salvou sai da nuvem na limpeza); tocar numa música limpa pede ao PC para refazer
  if (path === "/api/salvou" && request.method === "POST") {
    const slug = text((await body(request))?.slug, 120);
    if (!slug) return bad("sem música");
    const r = await env.DB.prepare("update musicas set salva = ? where slug = ?").bind(now(), slug).run();
    return r.meta.changes ? Response.json({ ok: true }) : notFound();
  }
  const trazer = path.match(/^\/api\/musicas\/([a-z0-9-]+)\/trazer$/);
  if (trazer && request.method === "POST") {
    const m = await env.DB.prepare("select titulo, artista, itunes_id, capa, limpa from musicas where slug = ?").bind(trazer[1])
      .first<{ titulo: string; artista: string; itunes_id: number | null; capa: string | null; limpa: string | null }>();
    if (!m) return notFound();
    if (!m.limpa) return Response.json({ ok: true, pronta: true });
    return Response.json({ ok: true, pedido: await refazer(env, trazer[1], m, "refazer") });
  }
  // 13/11/2026: refazer o vídeo de uma música com o que é de agora (tema, cores, fotos, membros que chegaram depois)
  const refazerVideo = path.match(/^\/api\/musicas\/([a-z0-9-]+)\/refazer$/);
  if (refazerVideo && request.method === "POST") {
    const m = await env.DB.prepare("select titulo, artista, itunes_id, capa from musicas where slug = ?").bind(refazerVideo[1])
      .first<{ titulo: string; artista: string; itunes_id: number | null; capa: string | null }>();
    if (!m) return notFound();
    return Response.json({ ok: true, pedido: await refazer(env, refazerVideo[1], m, "ajuste") });
  }
  // You & Me: a foto de cada lado (ME e YOU) e a divisão; o PC faz o vídeo do dueto
  const dueto = path.match(/^\/api\/musicas\/([a-z0-9-]+)\/dueto$/);
  if (dueto && request.method === "POST") {
    const b = await body(request);
    const voiceparts = text(b?.voiceparts, 60), you = text(b?.you, 60);
    const m = await env.DB.prepare("select titulo, artista, itunes_id, capa from musicas where slug = ?").bind(dueto[1])
      .first<{ titulo: string; artista: string; itunes_id: number | null; capa: string | null }>();
    const s = await env.FILES.get(`musicas/${dueto[1]}/song.json`);
    if (!m || !s) return notFound();
    const song = (await s.json()) as { members?: { id: string }[] };
    const ids = (song.members?.length ?? 0) >= 2 ? song.members!.map((y) => y.id) : VOZES;
    const membro = (x: string | null) => !!x && /^[a-z0-9-]+$/.test(x) && ids.includes(x);
    if (!membro(voiceparts) || !membro(you)) return bad("não é um membro desta música");
    if (voiceparts === you) return bad("escolha dois membros diferentes");
    // 18/11/2026: a divisão que ela escolheu (os outros membros que ela quis do lado dela); sem ela, a equilibrada
    const com = b?.comVoiceparts;
    if (com !== undefined && (!Array.isArray(com) || com.some((x) => typeof x !== "string" || !membro(x) || x === voiceparts || x === you))) return bad("divisão com quem não é dos outros membros");
    const tipo = `dueto:${voiceparts}:${you}${Array.isArray(com) ? `:${[...new Set(com as string[])].join(",")}` : ""}`;
    return Response.json({ ok: true, pedido: await refazer(env, dueto[1], m, tipo) });
  }
  // 8.1: quanto da nuvem grátis (10 GB do R2) está em uso
  if (path === "/api/espaco" && request.method === "GET") {
    let usado = 0, arquivos = 0, cursor: string | undefined;
    do {
      const l = await env.FILES.list({ cursor, limit: 1000 });
      for (const o of l.objects) { usado += o.size; arquivos++; }
      cursor = l.truncated ? l.cursor : undefined;
    } while (cursor);
    return Response.json({ usado, arquivos, limite: LIMITE_R2 });
  }
  // o Teste do papai (página /papai): o resultado de cada passo, por aparelho (computador, iPhone, Android); e o que já foi marcado
  if (path === "/api/teste-papai" && request.method === "POST") {
    const b = await body(request);
    const aparelho = text(b?.aparelho, 20), passo = text(b?.passo, 40), resultado = text(b?.resultado, 10);
    if (!aparelho || !passo || !resultado || !["ok", "nao"].includes(resultado)) return bad("resultado incompleto");
    await env.DB.prepare("insert into teste_papai (aparelho, passo, resultado, nota, criado) values (?, ?, ?, ?, ?)")
      .bind(aparelho, passo, resultado, text(b!.nota, 1000), now()).run();
    return Response.json({ ok: true });
  }
  if (path === "/api/teste-papai" && request.method === "GET") {
    const { results } = await env.DB.prepare("select aparelho, passo, resultado, nota, criado from teste_papai order by id").all();
    return Response.json({ resultados: results });
  }
  // 2.24: o que ela fez no celular (as telas mandam; os ajustes a própria nuvem registra)
  if (path === "/api/eventos" && request.method === "POST") {
    const b = await body(request);
    const tipo = text(b?.tipo, 30), slug = text(b?.slug, 120);
    if (!tipo || !slug || !TIPOS_DELA.includes(tipo)) return bad("evento inválido");
    await registrar(env, tipo, slug, Number.isInteger(b!.frase) ? (b!.frase as number) : null, b!.dado);
    return Response.json({ ok: true });
  }
  // diagnóstico de uma tela que se comporta diferente no aparelho de verdade e no Chrome sem janela (10/11/2026: a barra
  // do player que não sumia no Chrome do papai): a tela manda o que viu; fica no R2, longe dos eventos dela (2.24)
  const diag = path.match(/^\/api\/diag\/([a-z0-9-]{1,40})$/);
  if (diag && request.method === "POST") {
    const corpo = await request.text();
    if (corpo.length > 16000) return bad("grande demais");
    await env.FILES.put(`diag/${diag[1]}/${new Date().toISOString()}.json`, corpo, { httpMetadata: { contentType: "application/json" } });
    return Response.json({ ok: true });
  }
  if (diag && request.method === "GET") {
    const lista = await env.FILES.list({ prefix: `diag/${diag[1]}/` });
    const ultimos = lista.objects.map((o) => o.key).sort().slice(-3);
    return Response.json({ diag: await Promise.all(ultimos.map(async (k) => ({ quando: k.split("/").pop(), ...(await (await env.FILES.get(k))!.json<object>()) }))) });
  }
  // 2.12: o que deu errado na tela dela vai para o registro do Worker; ela só vê a frase amigável
  if (path === "/api/registro" && request.method === "POST") {
    const b = await body(request);
    console.error("app:", JSON.stringify(b).slice(0, 2000));
    return Response.json({ ok: true });
  }
  // 20/11/2026: os computadores que baixam o áudio das músicas novas. A chave aparece uma vez só, no comando de instalar
  if (path === "/api/baixadores" && request.method === "GET") {
    const { results } = await env.DB.prepare("select id, nome, criado, ultimo_sinal from baixadores where revogado is null order by id").all();
    const limite = Date.now() - PC_OFF_MS;
    return Response.json({ baixadores: results.map((r) => ({ ...r, ligado: !!r.ultimo_sinal && Date.parse(String(r.ultimo_sinal)) > limite })) });
  }
  if (path === "/api/baixadores" && request.method === "POST") {
    const nome = text((await body(request))?.nome, 60) ?? "Computador";
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const chave = [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
    const r = await env.DB.prepare("insert into baixadores (nome, chave_hash, criado) values (?, ?, ?) returning id").bind(nome, await hashDaChave(chave), now()).first<{ id: number }>();
    return Response.json({ id: r?.id, nome, chave });
  }
  const baixador = path.match(/^\/api\/baixadores\/(\d+)$/);
  if (baixador && request.method === "DELETE") {
    const r = await env.DB.prepare("update baixadores set revogado = ? where id = ? and revogado is null").bind(now(), Number(baixador[1])).run();
    return r.meta.changes ? Response.json({ ok: true }) : notFound();
  }
  if (path === "/api/pedidos" && request.method === "POST") {
    const b = await body(request);
    const titulo = text(b?.titulo), artista = text(b?.artista);
    if (!b || !Number.isInteger(b.itunes_id) || !titulo || !artista) return bad("pedido incompleto");
    // já tem ou já pediu: não pede de novo
    const tem = await env.DB.prepare("select slug from musicas where itunes_id = ?").bind(b.itunes_id).first();
    if (tem) return Response.json({ ja_tem: tem.slug });
    const aberto = await env.DB.prepare("select id from pedidos where itunes_id = ? and estado in ('esperando', 'preparando', 'baixar no pc', 'escolher')").bind(b.itunes_id).first();
    if (aberto) return Response.json({ id: aberto.id });
    // a capa só do servidor de imagens da Apple (vem da busca do iTunes)
    const capa = text(b.capa, 300);
    // 20/11/2026: com o preparo na nuvem, a música nova começa esperando o PC baixar o áudio
    const r = await env.DB.prepare("insert into pedidos (itunes_id, titulo, artista, capa, estado, criado, atualizado) values (?, ?, ?, ?, ?, ?, ?) returning id")
      .bind(b.itunes_id, titulo, artista, capa && /^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(capa) ? capa : null, naNuvem(env) ? "baixar no pc" : "esperando", now(), now()).first();
    // 19/11/2026: um grupo que o app já conhece: as fotos do vídeo dá para escolher na hora, sem esperar o computador
    const g = grupoSlug(artistaPrincipal(artista));
    if (r?.id && (await env.FILES.head(`grupos/${g}.json`))) {
      await env.DB.prepare("update pedidos set fotos = ? where id = ?").bind(JSON.stringify({ modo: "grupo", grupo: g }), r.id).run().catch(() => {});
    }
    return Response.json({ id: r?.id });
  }
  return notFound();
}

// 2.12: uma falha da API vira só "não deu" para a tela (que mostra a frase dela); o detalhe fica no registro do Worker
async function guarded(path: string, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (e) {
    console.error(`${path}:`, e instanceof Error ? e.stack || e.message : String(e));
    return Response.json({ erro: "falhou" }, { status: 500 });
  }
}

export default {
  // 20/11/2026: a cada 5 min, a nuvem com trabalho parado é acordada de novo
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(vigiarNuvem(env));
  },
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/upload/") && request.method === "PUT") {
      const key = fileKey(url.pathname, "/api/upload/");
      return key ? upload(request, env, key) : notFound();
    }
    if (url.pathname.startsWith("/api/pc/")) {
      const auth = request.headers.get("Authorization")?.replace(/^Bearer /, "");
      return sameSecret(auth, env.APP_UPLOAD_SECRET) ? guarded(url.pathname, () => pcApi(request, env, url.pathname)) : notFound();
    }

    // 20/11/2026: o baixador, com a chave dele (só as rotas de baixar músicas novas)
    if (url.pathname.startsWith("/api/baixador/")) {
      const b = await baixadorDaChave(env, request);
      return b ? guarded(url.pathname, () => baixadorApi(request, env, url.pathname, b)) : notFound();
    }
    // 2.15: os ícones são públicos: no Android, quem baixa o ícone do app é o servidor do Google, sem o cookie. 20/11/2026:
    // e o programa do baixador (o `uv run` de qualquer computador o pega pelo endereço; a chave vai à parte)
    if (/^\/icone-(180|192|512)\.png$/.test(url.pathname) || url.pathname === "/baixador.py") return env.ASSETS.fetch(request);

    // link secreto: grava o cookie e volta para a página sem a chave na URL
    const k = url.searchParams.get("k");
    if (k !== null) {
      if (!sameSecret(k, env.APP_ACCESS_KEY)) return notFound();
      url.searchParams.delete("k");
      return new Response(null, {
        status: 302,
        headers: {
          Location: url.pathname + url.search,
          "Set-Cookie": `${COOKIE}=${k}; Max-Age=${COOKIE_MAX_AGE}; Path=/; Secure; HttpOnly; SameSite=Lax`,
        },
      });
    }

    if (!sameSecret(cookieValue(request, COOKIE), env.APP_ACCESS_KEY)) return notFound();

    // 2.15: o app na tela inicial. No iPhone, o app da tela inicial não tem os cookies do Safari: ele abre o
    // start_url, que leva a chave e grava o cookie dele. Por isso o manifest só sai para quem já tem o cookie
    if (url.pathname === "/manifest.webmanifest") {
      return new Response(JSON.stringify({
        id: "/", name: "VOICEPARTS ON STAGE", short_name: "Voiceparts On Stage", lang: "pt-BR",
        description: "O karaokê da Voiceparts, de K-pop e outras músicas: a letra no tempo certo (romanizada nas em coreano), You & Me (a música do grupo vira um dueto) e gravar a sua voz.",
        start_url: `/?k=${encodeURIComponent(env.APP_ACCESS_KEY)}`, scope: "/", display: "standalone",
        background_color: "#100b1f", theme_color: "#100b1f",
        icons: [{ src: "/icone-192.png", sizes: "192x192", type: "image/png" }, { src: "/icone-512.png", sizes: "512x512", type: "image/png" }],
      }), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "private, no-store" } });
    }
    if (url.pathname.startsWith("/api/")) {
      // um pedido, um dueto, um ajuste ou uma gravação dela: com o preparo na nuvem, acorda a nuvem (se houver trabalho)
      // (depois da resposta: o pedido já está gravado quando a nuvem procura trabalho)
      const resposta = await guarded(url.pathname, () => appApi(request, env, url.pathname));
      if (request.method !== "GET" && naNuvem(env)) ctx.waitUntil(acordarNuvem(env).catch(() => false));
      return resposta;
    }

    if (url.pathname.startsWith("/files/") && (request.method === "GET" || request.method === "HEAD")) {
      const key = fileKey(url.pathname, "/files/");
      return key ? serveFile(request, env, key) : notFound();
    }

    // 17/11/2026: as telas que saíram (Ser um membro, o jogo, o conferir): um link antigo (de um aviso, por exemplo) abre
    // o You & Me ou o player da mesma música
    const saiu = url.pathname.match(/^\/(seja|jogo|conferir)(\.html)?$/);
    if (saiu) {
      const m = url.searchParams.get("musica");
      return Response.redirect(new URL(m ? (saiu[1] === "seja" ? `/pedir?musica=${encodeURIComponent(m)}&modo=dueto` : `/video?musica=${encodeURIComponent(m)}`) : "/", url).toString(), 302);
    }
    // 20/11/2026: as fotos e o You & Me viraram a tela Montar o vídeo (/pedir): um link antigo (de um aviso) abre nela
    if (/^\/(fotos|dueto)(\.html)?$/.test(url.pathname)) {
      const q = new URLSearchParams(url.search);
      if (url.pathname.startsWith("/dueto")) q.set("modo", "dueto");
      return Response.redirect(new URL(`/pedir?${q}`, url).toString(), 302);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
