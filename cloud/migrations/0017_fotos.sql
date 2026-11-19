-- 19/11/2026: as fotos do vídeo de um pedido: o que dá para escolher antes do vídeo (as fotos do grupo, ou a capa da
-- música sem membros) e quando o computador leu as escolhas dela (depois disso, uma troca vale no próximo vídeo).
-- JSON: {"modo": "grupo" | "capa" | "nenhum", "grupo": "<perfil>", "slug": "<música>", "lidas": "<quando>"}
alter table pedidos add column fotos text;
