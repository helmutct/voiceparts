-- 7.1: as gravações dela para o cover (a voz pelo microfone, ou um vídeo feito com a câmera do celular), no R2;
-- inicio_s é onde o karaokê estava quando a gravação começou (o PC alinha a partir daí, 7.2)
create table gravacoes (
  id integer primary key autoincrement,
  slug text not null,
  chave text not null,
  tipo text not null,
  formato text not null,
  tamanho integer not null,
  inicio_s real,
  criado text not null,
  montada text
);
