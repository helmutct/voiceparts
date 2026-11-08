-- 2.24: tudo que ela faz vira dado (só sobre músicas e tempos; nada sobre ela, sem voz, sem conta); o PC traz para o histórico
create table eventos (
  id integer primary key autoincrement,
  tipo text not null,
  slug text not null,
  frase integer,
  dado text,
  versao text,
  criado text not null,
  trazido integer not null default 0
);
