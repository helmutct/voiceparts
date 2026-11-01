"""Um único jeito de chamar serviços externos (1.32): tenta de novo e, se continuar falhando,
levanta `Unavailable`. Falha de rede nunca vira "não existe" nem "não achei".
"""
import subprocess
import time

import requests

from . import config


class Unavailable(Exception):
    """um serviço externo não respondeu direito: não dá para decidir agora (tentar depois)"""


def get_json(service: str, url: str, params: dict | None = None, tries: int = 4, timeout: int = 60, method: str = "GET", data=None):
    """resposta JSON de um serviço, ou `Unavailable(service)`. Devolve (json, headers)."""
    last = None
    for attempt in range(tries):
        try:
            r = requests.request(method, url, params=params, data=data, headers={"User-Agent": config.USER_AGENT}, timeout=timeout)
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
        try:
            p = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", timeout=timeout)
            if p.returncode == 0:
                return p
            last = (p.stderr.strip().splitlines() or [f"saiu com {p.returncode}"])[-1][:160]
        except subprocess.TimeoutExpired:
            last = "demorou demais"
        if attempt + 1 < tries:
            time.sleep(5 * (attempt + 1))
    raise Unavailable(f"{service} indisponível ({last})")
