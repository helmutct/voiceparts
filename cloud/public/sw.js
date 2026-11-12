// O aviso "ficou pronta" (2.18). O push chega sem conteúdo (nada a cifrar); aqui se pergunta à nuvem qual música
// ficou pronta, e o aviso abre o player dela. Funciona com o app fechado.
self.addEventListener("push", (e) => e.waitUntil((async () => {
  let m = {};
  try { m = await (await fetch("/api/avisos/ultimo", { cache: "no-store" })).json(); } catch {}
  // 12/11/2026: também o vídeo do "Seja um membro" (m.membro), que abre direto nesse vídeo
  const titulo = m.membro ? `⭐ Seu vídeo como ${m.membro} ficou pronto!` : m.titulo ? `${m.titulo} ficou pronta! 🎤` : "Uma música ficou pronta! 🎤";
  await self.registration.showNotification(titulo, {
    body: m.membro ? `${m.titulo} · toca pra cantar as partes de ${m.membro}` : m.artista ? `${m.artista} · toca pra cantar` : "Toca pra cantar", icon: "/icone-192.png", badge: "/icone-192.png",
    tag: m.membro ? "membro" : "pronta", data: { url: m.url || (m.slug ? `/video?musica=${encodeURIComponent(m.slug)}` : "/") },
  });
})()));

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = e.notification.data?.url || "/";
    for (const c of await self.clients.matchAll({ type: "window" })) if ("focus" in c) { await c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  })());
});
