-- 2.20: um ajuste dela no song.json (gravado na nuvem) vira um pedido para o PC refazer o vídeo
alter table pedidos add column tipo text not null default 'musica';
