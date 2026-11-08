-- 2.6: a capa do iTunes, escolhida na busca; o pedido leva para a biblioteca quando fica pronto
alter table pedidos add column capa text;
alter table musicas add column capa text;
