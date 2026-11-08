-- 8.1: a limpeza semanal: quando o vídeo foi salvo na galeria (só esses saem da nuvem, 30 dias depois), e quando
-- os vídeos da música saíram (a música continua na lista; tocar nela pede ao PC para refazer)
alter table musicas add column salva text;
alter table musicas add column limpa text;
