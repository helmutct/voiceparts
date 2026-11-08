-- 5.2: as escolhas que valem para o app inteiro (hoje, o tema do vídeo)
create table config (
  chave text primary key,
  valor text not null,
  atualizado text not null
);
