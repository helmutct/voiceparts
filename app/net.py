"""Um único jeito de chamar serviços externos (1.32): tenta de novo e, se continuar falhando,
levanta `Unavailable`. Falha de rede nunca vira "não existe" nem "não achei".
"""
import re
import subprocess
import time
from collections import Counter

import requests

from . import config


# pedidos a cada serviço, por música: para medir o que o YouTube aceita, em vez de adivinhar (1.54)
calls = Counter()
BLOCKED = re.compile(r"not a bot|not a robot|HTTP Error 429|too many requests", re.I)


class Unavailable(Exception):
    """um serviço externo não respondeu direito: não dá para decidir agora (tentar depois)"""


class Blocked(Unavailable):
    """o serviço está recusando este computador ("confirme que não é um robô"): insistir só piora (1.54)"""


def get_json(service: str, url: str, params: dict | None = None, tries: int = 4, timeout: int = 60, method: str = "GET", data=None, session=None):
    """resposta JSON de um serviço, ou `Unavailable(service)`. Devolve (json, headers). Com `session`, os pedidos
    reaproveitam a mesma conexão (muitos pedidos seguidos ao mesmo serviço)."""
    last = None
    for attempt in range(tries):
        calls[service] += 1
        try:
            r = (session or requests).request(method, url, params=params, data=data, headers={"User-Agent": config.USER_AGENT}, timeout=timeout)
            if r.status_code == 200:
                body = r.json()
                if isinstance(body, (list, dict)):
                    return body, r.headers
            last = f"HTTP {r.status_code}"
        except (requests.RequestException, ValueError) as e:
            last = type(e).__name__
        if attempt + 1 < tries:
            time.sleep(3 * (attempt + 1))
    raise Unavailable(f"{service} indisponível ({last})")


def run(service: str, args: list[str], tries: int = 3, timeout: int = 300) -> subprocess.CompletedProcess:
    """um programa que fala com a rede (yt-dlp): tenta de novo; falha persistente vira `Unavailable`"""
    last = None
    for attempt in range(tries):
        calls[service] += 1
        try:
            p = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", timeout=timeout, creationflags=config.sem_janela())
            if p.returncode == 0:
                return p
            last = (p.stderr.strip().splitlines() or [f"saiu com {p.returncode}"])[-1][:160]
            if BLOCKED.search(p.stderr):
                raise Blocked(f"{service} pediu para confirmar que não é um robô")
        except subprocess.TimeoutExpired:
            last = "demorou demais"
        except FileNotFoundError:
            # o programa sumiu por um instante (09/11/2026, na bandeja, uma música deu erro inteira por isso): tenta de
            # novo e, se continuar, a música fica sem o que dependia dele, nunca "erro"
            last = f"{args[0]} não encontrado"
        if attempt + 1 < tries:
            time.sleep(5 * (attempt + 1))
    raise Unavailable(f"{service} indisponível ({last})")
