"""O preparador sem janela (2.13): um ícone perto do relógio, com Abrir o app, o QR code do link secreto, Atualizar o
app (8.2, só para o papai) e Sair.
Roda com `pythonw` (sem janela preta); o registro vai para data/logs/preparador.log.

uso: uv run pythonw -m app.bandeja
     uv run python -m app.bandeja --instalar   (inicia junto com o Windows: tarefa agendada no login)
"""
import os
import subprocess
import sys
import threading
import webbrowser

from . import atualizar, config, preparador

TASK = "VOICEPARTS ON STAGE"
LOG = config.DATA / "logs" / "preparador.log"
# fora do Git (data/tmp está no .gitignore): o QR leva a chave de acesso
QR = config.DATA / "tmp" / "qr-link-secreto.png"


def secret_link() -> str:
    return f"{preparador.BASE}/?k={os.environ['APP_ACCESS_KEY']}"


def make_qr() -> str:
    import segno
    QR.parent.mkdir(parents=True, exist_ok=True)
    segno.make(secret_link(), error="m").save(QR, scale=12, border=2)
    return str(QR)


def install() -> None:
    # tarefa do próprio usuário, no login dele; o pythonw do projeto (sem janela), na pasta do projeto (o -m precisa dela)
    ps = (f"$a = New-ScheduledTaskAction -Execute '{os.path.join(os.path.dirname(sys.executable), 'pythonw.exe')}' "
          f"-Argument '-m app.bandeja' -WorkingDirectory '{config.ROOT}';"
          f"$t = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME;"
          f"$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0;"
          f"Register-ScheduledTask -TaskName '{TASK}' -Action $a -Trigger $t -Settings $s -Force | Out-Null")
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True)


def _image():
    from PIL import Image
    return Image.open(config.ROOT / "cloud" / "public" / "icone-192.png")


def main():
    if sys.argv[1:] == ["--instalar"]:
        install()
        print(f"instalado: a tarefa '{TASK}' abre o preparador no login")
        return
    # um preparador só: o atalho aberto com a tarefa do login já rodando não abre outro
    import ctypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _mutex = k32.CreateMutexW(None, False, "Local\\voiceparts-on-stage-preparador")
    if ctypes.get_last_error() == 183:   # ERROR_ALREADY_EXISTS
        return
    LOG.parent.mkdir(parents=True, exist_ok=True)
    # sem janela não há onde escrever: tudo vai para o registro
    sys.stdout = sys.stderr = open(LOG, "a", encoding="utf-8", buffering=1)
    import pystray
    stop = threading.Event()
    threading.Thread(target=preparador.loop, args=(stop,), daemon=True).start()

    def quit_(icon, _):
        stop.set()
        icon.stop()

    def update(icon, _):
        # 8.2: traz o que mudou no GitHub; com algo novo, recomeça pela tarefa do login (a música que estava no meio
        # volta para a fila ao recomeçar, 2.4)
        def work():
            try:
                r = atualizar.update()
            except Exception as e:
                print(f"atualizar o app: não deu ({e}); veja {atualizar.LOG}", flush=True)
                icon.notify(f"Não deu para atualizar: veja {atualizar.LOG.name}", "VOICEPARTS ON STAGE")
                return
            if not r["novos"]:
                icon.notify("O app já está na versão mais nova", "VOICEPARTS ON STAGE")
                return
            print(f"atualizado: {r['novos']} mudança(s); recomeçando", flush=True)
            subprocess.Popen(["powershell", "-NoProfile", "-Command", f"Start-Sleep 5; Start-ScheduledTask -TaskName '{TASK}'"],
                             creationflags=subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS)
            quit_(icon, None)
        threading.Thread(target=work, daemon=True).start()

    menu = pystray.Menu(pystray.MenuItem("Abrir o app", lambda *_: webbrowser.open(secret_link()), default=True),
                        pystray.MenuItem("Mostrar o QR code do link secreto", lambda *_: os.startfile(make_qr())),
                        pystray.MenuItem("Atualizar o app", update),
                        pystray.MenuItem("Sair", quit_))
    def ready(icon):
        icon.visible = True
        # o "já avisei o papai" do app passa a ser verdade: uma música que não deu aparece aqui
        preparador.AVISO_PAPAI = lambda texto: icon.notify(texto, "VOICEPARTS ON STAGE")
        print(f"ícone perto do relógio (processo {os.getpid()}, {os.path.basename(sys.executable)})", flush=True)

    pystray.Icon("voiceparts-on-stage", _image(), "VOICEPARTS ON STAGE", menu).run(setup=ready)


if __name__ == "__main__":
    main()
