-- The table was named after the one person who used the page. Renamed with the
-- route (/papai -> /owner) and the endpoint (/api/teste-papai -> /api/self-test).
-- Migrations are append-only, so 0011 keeps its original name and this renames
-- the table it created.
alter table teste_papai rename to self_test;
