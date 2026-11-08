-- 2.19: "Tá estranho": o ponto que ela marcou no player, com a frase daquele momento; o PC traz para o histórico
create table marcas (
  id integer primary key autoincrement,
  slug text not null,
  instante real not null,
  frase integer,
  texto text,
  versao text,
  criada text not null,
  trazida integer not null default 0
);
