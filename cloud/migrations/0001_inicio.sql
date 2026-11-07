-- 2.2: a nuvem guarda os pedidos, a biblioteca e o último sinal do PC; os arquivos ficam no R2

-- as músicas que ela pode cantar (os arquivos em musicas/<slug>/ no R2)
create table musicas (
  slug text primary key,
  titulo text not null,
  artista text not null,
  itunes_id integer,
  situacao text not null,          -- "pronta" ou "quase pronta"
  atualizada text not null
);

-- o que ela pediu; o PC pega um de cada vez
create table pedidos (
  id integer primary key autoincrement,
  itunes_id integer not null,
  titulo text not null,
  artista text not null,
  estado text not null default 'esperando',  -- esperando, preparando, pronta, quase pronta, não dá, tentar depois, erro
  etapa text,
  slug text,
  motivo text,
  criado text not null,
  atualizado text not null
);
create index pedidos_estado on pedidos(estado, id);

-- uma linha só: quando o PC deu sinal de vida pela última vez
create table pc (
  id integer primary key check (id = 1),
  ultimo_sinal text not null
);
