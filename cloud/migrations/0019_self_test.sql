-- The self-test table was named after the single person who used that page.
-- Renamed together with its route and endpoint. Migrations are append-only, so
-- 0011 keeps its original filename and this one performs the rename.
alter table teste_papai rename to self_test;
