-- 2.21: "tentar depois" volta para a fila com espera crescente; o PC só pega o pedido depois de tentar_em
alter table pedidos add column tentativas integer not null default 0;
alter table pedidos add column tentar_em text;
