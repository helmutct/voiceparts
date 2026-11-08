"""Histórico de execuções (1.47): uma linha por rodada, nunca apagada; o relatório de cada música
guarda só a última. É a base do /ama-erro e de todo aprendizado (fase 8).

uso: uv run python -m app.history [--importar]
"""
import datetime as dt
import json
import sqlite3
import sys

from . import config

SCHEMA = """create table if not exists execucoes (
    id integer primary key,
    quando text not null,
    pedido text, slug text, titulo text, artista text,
    situacao text, parou_em text, indisponivel text, erro text,
    total_s real, commit_ text,
    relatorio text not null
);
create index if not exists execucoes_quando on execucoes(quando);
create index if not exists execucoes_slug on execucoes(slug);
-- 2.19: "Tá estranho": o ponto que ela marcou no player (id da nuvem), com a frase daquele momento
create table if not exists marcas (
    id integer primary key,
    slug text not null, instante real not null, frase integer, texto text, versao text, criada text not null
);
-- 2.24: tudo que ela faz vira dado (respostas, frases corrigidas, ajustes, sinais fracos), com a versão da música
create table if not exists eventos (
    id integer primary key,
    tipo text not null, slug text not null, frase integer, dado text, versao text, criado text not null
);"""


def connect() -> sqlite3.Connection:
    db = sqlite3.connect(config.HISTORY, timeout=30)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    return db


def record(rep: dict, when: str | None = None) -> None:
    """guarda uma rodada. O histórico nunca derruba o preparo de uma música: se falhar, avisa e segue"""
    m = rep.get("musica") or {}
    erro = (rep.get("erro") or {}).get("tipo")
    row = (when or dt.datetime.now().isoformat(timespec="seconds"), rep.get("pedido"), rep.get("slug"), m.get("title"), m.get("artist"),
           rep.get("situacao"), rep.get("parou_em"), rep.get("indisponivel"), erro, rep.get("total_s"),
           (rep.get("versao") or {}).get("commit"), json.dumps(rep, ensure_ascii=False))
    try:
        with connect() as db:
            db.execute("insert into execucoes (quando, pedido, slug, titulo, artista, situacao, parou_em, indisponivel, erro, total_s, commit_, relatorio)"
                       " values (?,?,?,?,?,?,?,?,?,?,?,?)", row)
    except sqlite3.Error as e:
        print(f"histórico não gravado: {e}", file=sys.stderr)


def record_marks(marks: list[dict]) -> list[int]:
    """guarda as marcas trazidas da nuvem; devolve os ids guardados (marca repetida não duplica)"""
    with connect() as db:
        db.executemany("insert or ignore into marcas (id, slug, instante, frase, texto, versao, criada) values (?,?,?,?,?,?,?)",
                       [(m["id"], m["slug"], m["instante"], m.get("frase"), m.get("texto"), m.get("versao"), m["criada"]) for m in marks])
    return [m["id"] for m in marks]


def record_events(events: list[dict]) -> list[int]:
    """guarda os eventos trazidos da nuvem; devolve os ids guardados (repetido não duplica)"""
    with connect() as db:
        db.executemany("insert or ignore into eventos (id, tipo, slug, frase, dado, versao, criado) values (?,?,?,?,?,?,?)",
                       [(e["id"], e["tipo"], e["slug"], e.get("frase"), e.get("dado"), e.get("versao"), e["criado"]) for e in events])
    return [e["id"] for e in events]


def import_reports() -> int:
    """os relatórios de antes do histórico, com a data do arquivo; pode rodar de novo sem duplicar"""
    n = 0
    with connect() as db:
        seen = {(r["slug"], r["quando"]) for r in db.execute("select slug, quando from execucoes")}
    for f in sorted(config.SONGS.glob("*/relatorio.json"), key=lambda p: p.stat().st_mtime):
        rep = json.loads(f.read_text(encoding="utf-8"))
        when = dt.datetime.fromtimestamp(f.stat().st_mtime).isoformat(timespec="seconds")
        if (rep.get("slug"), when) not in seen:
            record(rep, when); n += 1
    return n


def main():
    if "--importar" in sys.argv:
        print(f"{import_reports()} relatórios importados")
    with connect() as db:
        rows = db.execute("select quando, coalesce(slug, pedido) nome, situacao, coalesce(parou_em, erro, indisponivel, '') motivo from execucoes order by quando desc, id desc limit 15").fetchall()
        total = db.execute("select count(*) from execucoes").fetchone()[0]
    print(f"{total} execuções; as últimas:")
    for r in rows:
        print(f"{r['quando']}  {r['nome'][:36]:36} {r['situacao']:13} {r['motivo'][:40]}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
