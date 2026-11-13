-- 12/11/2026: cada aviso no celular com o próprio texto e o próprio link (música pronta, vídeo de membro, cover
-- montado, "não deu certo"); o service worker mostra o último
create table if not exists avisos_enviados (
  id integer primary key autoincrement,
  titulo text not null,
  corpo text not null,
  url text not null,
  criado text not null
);
