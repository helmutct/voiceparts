-- 20/11/2026: os computadores que baixam o áudio das músicas novas (o baixador, em qualquer Windows ou Mac). A chave de
-- cada um fica só como hash; ela só permite baixar músicas novas, e o papai pode desligar um computador na /papai
create table baixadores (
  id integer primary key,
  nome text not null,
  chave_hash text not null unique,
  criado text not null,
  ultimo_sinal text,
  revogado text
);
