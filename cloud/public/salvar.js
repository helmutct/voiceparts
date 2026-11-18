// Salvar na galeria (2.10): o menu de compartilhar do celular com o próprio MP4 (achado na 0.9: no iPhone, "Salvar
// vídeo"; no Android, a galeria). O vídeo é baixado inteiro antes; se o celular recusar abrir o menu porque o download
// demorou depois do toque (o iPhone faz isso), o segundo toque abre na hora, com o arquivo já baixado. Usado pelo
// player e pelo início (2.11).

async function baixar(url, nome, progresso) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const total = +r.headers.get("Content-Length") || 0, partes = [], leitor = r.body.getReader();
  for (let feito = 0; ;) {
    const { done, value } = await leitor.read();
    if (done) break;
    partes.push(value); feito += value.length;
    if (total) progresso(`Preparando… ${Math.round((feito / total) * 100)}%`);
  }
  return new File(partes, nome, { type: "video/mp4" });
}

// `rotulo(texto | null)`: o texto dos botões (null volta ao normal); `ocupado(sim)`: desliga os botões enquanto baixa;
// `aviso(texto)`: uma frase dela quando não deu
export function salvador({ rotulo, ocupado, aviso }) {
  let pronto = null;
  // `texto`: a mensagem que vai junto quando ela manda (You & Me: "Canta comigo!"); nem todo app usa
  return async function salvar(url, nome, texto) {
    try {
      if (!pronto || pronto.url !== url) { ocupado(true); pronto = { url, file: await baixar(url, nome, rotulo) }; }
      ocupado(false);
      if (navigator.canShare && navigator.canShare({ files: [pronto.file] })) {
        await navigator.share(texto ? { files: [pronto.file], text: texto } : { files: [pronto.file] });
      } else {
        // sem o menu (computador): o download comum
        const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(pronto.file), download: nome });
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      }
      rotulo(null);
      // 8.1: salvo na galeria: depois de 30 dias, o vídeo pode sair da nuvem (a música continua e volta quando ela tocar)
      const slug = decodeURIComponent((url.match(/\/files\/musicas\/([^/]+)\//) || [])[1] || "");
      if (slug) fetch("/api/salvou", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug }) }).catch(() => {});
    } catch (e) {
      ocupado(false);
      if (e.name === "AbortError") return rotulo(null);               // ela fechou o menu
      if (e.name === "NotAllowedError" && pronto) return rotulo("Toca de novo para salvar 📲");
      console.warn("salvar não deu:", e); rotulo(null);
      aviso(navigator.onLine ? "Não consegui salvar agora 😢 — tenta de novo" : "Sem internet 📶");
    }
  };
}

export const nomeDoArquivo = (titulo, artista) => `${titulo} - ${artista}.mp4`.replace(/[\\/:*?"<>|]/g, "");
