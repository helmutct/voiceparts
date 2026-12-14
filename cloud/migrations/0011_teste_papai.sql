-- 2.27: o Teste do dono nos dois celulares de verdade: cada passo do roteiro, o resultado e a nota dele
create table self_test (
  id integer primary key autoincrement,
  aparelho text not null,
  passo text not null,
  resultado text not null,
  nota text,
  criado text not null
);
