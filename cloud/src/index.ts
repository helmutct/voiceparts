interface Env {
  ASSETS: Fetcher;
  FILES: R2Bucket;
  APP_ACCESS_KEY: string;
  APP_UPLOAD_SECRET: string;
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/upload/") && request.method === "PUT") {
      const key = fileKey(url.pathname, "/api/upload/");
      return key ? upload(request, env, key) : notFound();
    }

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

    if (url.pathname.startsWith("/files/") && (request.method === "GET" || request.method === "HEAD")) {
      const key = fileKey(url.pathname, "/files/");
      return key ? serveFile(request, env, key) : notFound();
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
