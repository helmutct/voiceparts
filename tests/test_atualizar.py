import subprocess

from app import atualizar


def git(cwd, *a):
    return subprocess.run(["git", *a], cwd=cwd, check=True, capture_output=True, text=True).stdout


def test_uma_mudanca_no_github_chega_e_fica_no_registro(tmp_path, monkeypatch):
    # o "GitHub": um repositório local; o PC é um clone dele; a mudança é enviada de outro clone
    git(tmp_path, "init", "--bare", "-b", "main", "origin.git")
    git(tmp_path, "clone", "origin.git", "dev")
    for k, v in (("user.email", "t@t"), ("user.name", "t")):
        git(tmp_path / "dev", "config", k, v)
    (tmp_path / "dev" / "cloud").mkdir()
    (tmp_path / "dev" / "cloud" / "a.ts").write_text("1")
    git(tmp_path / "dev", "add", "."); git(tmp_path / "dev", "commit", "-m", "um"); git(tmp_path / "dev", "push", "origin", "main")
    git(tmp_path, "clone", "origin.git", "pc")
    monkeypatch.setattr(atualizar.config, "ROOT", tmp_path / "pc")
    monkeypatch.setattr(atualizar, "LOG", tmp_path / "atualizar.log")
    feitos, real = [], atualizar._run
    # o git roda de verdade; instalar, compilar e publicar só ficam anotados
    monkeypatch.setattr(atualizar, "_run", lambda step, args, cwd=None, **kw: real(step, args, cwd, **kw)
                        if isinstance(args, list) and args[0] == "git" else feitos.append(step) or "")
    assert atualizar.update() == {"novos": 0}

    (tmp_path / "dev" / "cloud" / "a.ts").write_text("2")
    git(tmp_path / "dev", "commit", "-am", "muda a nuvem"); git(tmp_path / "dev", "push", "origin", "main")
    r = atualizar.update()
    assert r["novos"] == 1 and r["publicada"] and (tmp_path / "pc" / "cloud" / "a.ts").read_text() == "2"
    assert feitos == ["instalar o Python (uv sync)", "migrações da nuvem", "publicar a nuvem"]
    log = (tmp_path / "atualizar.log").read_text(encoding="utf-8")
    assert "chegou:" in log and "muda a nuvem" in log and "FIM 1 mudança(s)" in log and "nuvem publicada" in log
