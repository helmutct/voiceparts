// Busca de músicas (2.5): roda no navegador do celular, sem o PC. Do Worker, o iTunes respondia 429 (os IPs de
// saída da Cloudflare são de muita gente); do celular, cada aparelho tem o próprio limite. O iTunes não precisa de chave; um link do YouTube vira nome
// pelo oEmbed (também sem chave). A busca de músicas do iTunes às vezes não traz a faixa mesmo ela existindo
// (08/11/2026: 6 de 48 faixas sorteadas das listas de 8 artistas, 4 delas do Bad Bunny): quando o pedido cita um
// artista, a lista de músicas dele também é consultada e filtrada pelo título.

// sem acento, sem pontuação, minúsculo: "Soliá" e "solia", "Taylor's" e "taylors" são iguais
export const norm = (s) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’`´]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function itunes(path, params) {
  const r = await fetch(`https://itunes.apple.com/${path}?${new URLSearchParams({ ...params, country: "US" })}`);
  if (!r.ok) throw new Error(`iTunes ${r.status}`);
  return (await r.json()).results;
}

const songs = (fs) => fs.filter((f) => f.kind === "song" && f.trackId);

export function youtubeId(q) {
  const m = q.trim().match(/^(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/i);
  return m ? m[1] : null;
}

// o título de um vídeo, sem o que não é nome da música: "ILLIT (아일릿) 'Magnetic' Official MV" → "ILLIT Magnetic"
export function cleanVideoTitle(t) {
  return t
    .replace(/[\[(【][^\])】]*(m\/?v|official|video|lyric|audio|performance|teaser|visualizer|color coded|eng|han|rom)[^\])】]*[\])】]/gi, " ")
    .replace(/\b(official\s+)?(m\/?v|music video|video oficial|lyric video|audio|visualizer)\b/gi, " ")
    .replace(/\([^)]*[ㄱ-힝぀-ヿ一-鿿][^)]*\)/g, " ")
    .replace(/["“”'‘’「」『』]/g, " ")
    .replace(/[|•·–—-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function oembed(id) {
  const r = await fetch(`https://www.youtube.com/oembed?${new URLSearchParams({ url: `https://www.youtube.com/watch?v=${id}`, format: "json" })}`);
  if (!r.ok) return null;
  const j = await r.json();
  return j.title ? { titulo: j.title, autor: j.author_name ?? "" } : null;
}

// quanto o resultado combina com o pedido: título igual ao resto do pedido (sem o artista) vale mais
// `canal`: num link, o canal do vídeo ("ILLIT - Topic"), que desempata músicas de mesmo nome
function score(f, q, canal = "") {
  const t = norm(f.trackName), a = norm(f.artistName);
  const rest = a && q.includes(a) ? q.replace(a, " ").replace(/\s+/g, " ").trim() : q;
  const bare = t.replace(/\s*(feat|with|prod)\b.*$/, "").trim();
  let s = 0;
  if (rest && (t === rest || bare === rest)) s += 4;
  else if (rest && (t.includes(rest) || rest.includes(bare))) s += 2;
  if (a && q.includes(a)) s += 1;
  // 18/11/2026: o pedido é só o nome deste artista ("newjeans"): as músicas dele antes das que só têm esse nome no título
  if (a && a === q) s += 5;
  if (a && canal && (canal.includes(a) || a.includes(canal))) s += 2;
  // remix, ao vivo, instrumental: outra gravação, fica embaixo (a não ser que o pedido peça)
  if (/\b(remix|live|ao vivo|instrumental|inst|sped up|slowed|acoustic|ver|version)\b/.test(t) && !/\b(remix|live|instrumental|version|ver)\b/.test(q)) s -= 2;
  return s;
}

// 12/11/2026: uma versão que pode não dar (o pipeline só aceita a gravação oficial, em coreano): o aviso aparece antes de
// ela pedir, em vez de ela esperar 20 minutos e receber um "não dá". Só um aviso: ela pode pedir assim mesmo
export function risco(titulo, album = "") {
  // (13/11/2026: os mesmos padrões que o computador recusa, app/identity.py OTHER_VERSION, e o porquê)
  // 20/11/2026: o computador olha só o nome da faixa; o do álbum só conta para o japonês (um single japonês tem as faixas
  // sem marca, e a voz em japonês o computador recusa). Antes, "God's Menu" do álbum "GO LIVE" (Stray Kids, de estúdio)
  // aparecia como "versão ao vivo"
  const porque = "eu preciso da gravação oficial do álbum";
  if (/[぀-ヿ]/.test(titulo) || /\b(japanese|japan|jp)\b/i.test(`${titulo} ${album}`)) return `Parece a versão em japonês, e ${porque}`;
  if (/\b(english|chinese|eng)\b\s*(ver|version)?/i.test(titulo) || /\bver\.|\bversion\b|versi[oó]n|vers[aã]o/i.test(titulo)) return `Parece outra versão da música, e ${porque}`;
  if (/\b(live|ao vivo|en vivo|concert)\b/i.test(titulo)) return `Parece uma versão ao vivo, e ${porque}`;
  if (/\b(remix(es)?|sped up|slowed|acoustic|ac[uú]stico|instrumental|inst|karaoke|cover|playback|mr)\b/i.test(titulo)) return `Parece outra gravação (remix, instrumental, karaokê ou cover), e ${porque}`;
  return null;
}

// 20/11/2026: o app se vira sozinho: a mesma música do mesmo artista em outra versão (japonês, remix, ao vivo) não fica
// na frente da original quando a original está na lista; ela desce para logo depois da original. Sem a original, a
// versão fica onde estava (com o aviso)
const semVersao = (t) => norm(t.replace(/\s*[([][^)\]]*[)\]]\s*/g, " ").replace(/\s+-\s+.*$/, ""));
export function preferirOriginal(resultados) {
  const out = [...resultados];
  for (let i = 0; i < out.length; i++) {
    if (!out[i].aviso) continue;
    const k = `${semVersao(out[i].titulo)}|${norm(out[i].artista)}`;
    const j = out.findIndex((x, n) => n > i && !x.aviso && `${semVersao(x.titulo)}|${norm(x.artista)}` === k);
    if (j > i) out.splice(i, 0, out.splice(j, 1)[0]);
  }
  return out;
}

// a lista de músicas de um artista, filtrada pelo título que o pedido tem
async function fromArtist(artistId, artistName, q) {
  const rest = q.replace(norm(artistName), " ").replace(/\s+/g, " ").trim();
  if (!rest) return [];
  const list = songs(await itunes("lookup", { id: String(artistId), entity: "song", limit: "200" }));
  return list.filter((f) => { const t = norm(f.trackName); return t.includes(rest) || rest.includes(t.replace(/\s*(feat|with)\b.*$/, "").trim()); });
}

export async function buscar(pedido) {
  let term = pedido.trim(), via = "busca", link = null;
  const vid = youtubeId(term);
  if (vid) {
    link = await oembed(vid);
    if (!link) return { resultados: [], via: "link", link: null };
    term = cleanVideoTitle(link.titulo);
    via = "link";
  }
  const q = norm(term);
  let found = songs(await itunes("search", { term, entity: "song", limit: "25" }));
  // o artista que o pedido cita: dos resultados ou, se nenhum resultado for dele, procurado tirando palavras do fim
  let artists = [...new Map(found.filter((f) => f.artistId && norm(f.artistName) && q.includes(norm(f.artistName)))
    .map((f) => [f.artistId, f.artistName])).entries()].slice(0, 2);
  if (!artists.length) {
    const words = q.split(" ");
    for (let n = words.length - 1; n >= 1 && !artists.length; n--) {
      const a = (await itunes("search", { term: words.slice(0, n).join(" "), entity: "musicArtist", limit: "3" }))
        .find((x) => x.artistId && norm(x.artistName) === words.slice(0, n).join(" "));
      if (a) artists = [[a.artistId, a.artistName]];
    }
  }
  for (const [id, name] of artists) {
    const extra = await fromArtist(id, name, q);
    if (extra.length) via = via === "link" ? "link" : found.some((f) => extra.some((e) => e.trackId === f.trackId)) ? via : "artista";
    found = [...extra, ...found];
  }
  // ainda nada e veio de um link: o canal costuma ser o artista
  if (!found.length && link?.autor) found = songs(await itunes("search", { term: `${link.autor} ${term}`, entity: "song", limit: "25" }));
  // a mesma gravação em dois lançamentos (o single e o álbum): mesmo título, mesmo artista e quase a mesma duração (até
  // 3 s) aparece uma vez só; com outra duração é outra versão, e fica
  const seen = new Set(), vistas = [];
  const repetida = (f) => vistas.some((v) => norm(v.trackName) === norm(f.trackName) && norm(v.artistName) === norm(f.artistName)
    && v.trackTimeMillis && f.trackTimeMillis && Math.abs(v.trackTimeMillis - f.trackTimeMillis) <= 3000) || !vistas.push(f);
  const canal = link ? norm(link.autor.replace(/\s*-\s*topic$/i, "").replace(/vevo$/i, "").replace(/\bofficial\b/gi, "")) : "";
  const ranked = found.map((f, i) => ({ f, s: score(f, q, canal), i })).sort((a, b) => b.s - a.s || a.i - b.i)
    .filter(({ f }) => !seen.has(f.trackId) && seen.add(f.trackId) && !repetida(f)).slice(0, 12);
  // o pedido é só o nome de um artista: não há "a" música dele para destacar (a tela mostra a lista dele)
  const soArtista = !link ? found.find((f) => f.artistName && norm(f.artistName) === q)?.artistName ?? null : null;
  return {
    via, link, artista: soArtista,
    resultados: preferirOriginal(ranked.map(({ f }) => ({
      itunes_id: f.trackId, titulo: f.trackName, artista: f.artistName, album: f.collectionName ?? null,
      ano: f.releaseDate ? Number(f.releaseDate.slice(0, 4)) : null,
      capa: f.artworkUrl100 ? f.artworkUrl100.replace(/100x100bb/, "600x600bb") : null,
      aviso: risco(f.trackName, f.collectionName ?? ""),
      // 13/11/2026: a duração separa versões de mesmo nome (o single, o álbum, a versão estendida)
      duracao: f.trackTimeMillis ? Math.round(f.trackTimeMillis / 1000) : null,
    }))),
  };
}
