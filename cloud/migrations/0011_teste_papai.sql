-- 2.27: the self-test on two real phones: each step of the script, its result and the note.
-- Renamed from teste_papai when the project was split out; the filename keeps the
-- original spelling because applied migrations are not renamed.
create table self_test (
  id integer primary key autoincrement,
  aparelho text not null,
  passo text not null,
  resultado text not null,
  nota text,
  criado text not null
);
