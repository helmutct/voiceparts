// Aviso "ficou pronta" (2.18): Web Push sem conteúdo, assinado com a chave VAPID do app (sem conta nenhuma). Sem
// conteúdo, não é preciso cifrar nada: o service worker recebe o sinal e pergunta à nuvem qual música ficou pronta.

const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const texto = (s: string) => b64u(new TextEncoder().encode(s));

// o JWT da VAPID (ES256): o serviço de push confere que o aviso vem de quem fez a inscrição
async function vapid(privateJwk: string, audience: string): Promise<string> {
  const jwk = JSON.parse(privateJwk) as JsonWebKey;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const corpo = `${texto(JSON.stringify({ typ: "JWT", alg: "ES256" }))}.${texto(JSON.stringify({
    aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://github.com/helmutct/voiceparts-on-stage" }))}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(corpo));
  return `${corpo}.${b64u(sig)}`;
}

// manda o sinal a cada inscrição; a que o serviço diz que não existe mais (404/410) sai da lista
export async function avisar(db: D1Database, publicKey: string, privateJwk: string): Promise<{ enviados: number; removidos: number; falhas: string[] }> {
  const { results } = await db.prepare("select endpoint from avisos").all<{ endpoint: string }>();
  const out = { enviados: 0, removidos: 0, falhas: [] as string[] };
  for (const { endpoint } of results) {
    try {
      const jwt = await vapid(privateJwk, new URL(endpoint).origin);
      const r = await fetch(endpoint, { method: "POST", headers: { TTL: String(24 * 3600), Urgency: "normal", Authorization: `vapid t=${jwt}, k=${publicKey}`, "Content-Length": "0" } });
      if (r.status === 404 || r.status === 410) {
        await db.prepare("delete from avisos where endpoint = ?").bind(endpoint).run();
        out.removidos++;
      } else if (r.ok) out.enviados++;
      else out.falhas.push(`${new URL(endpoint).host}: ${r.status} ${(await r.text()).slice(0, 120)}`);
    } catch (e) {
      out.falhas.push(`${endpoint.slice(0, 40)}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}
