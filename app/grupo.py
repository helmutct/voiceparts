"""O perfil de cada grupo (3.1): os membros na ordem oficial, com o nome, os outros jeitos de escrever o nome, a cor
e a foto. Um arquivo por grupo em data/groups/<grupo>.json; só este módulo lê e grava, conferindo o formato.

Formato:
  group (texto), bias (o id de um membro, opcional), members (lista, na ordem oficial)
  cada membro: id (minúsculas, letras/números/hífen, único), name (como aparece na tela), aliases (lista de outros
    jeitos de escrever: "Rose", "로제"), color ("#rrggbb"), photo (arquivo, opcional, 3.4)
"""
import json
import os
import re
import unicodedata
from pathlib import Path

from . import config

ID = re.compile(r"^[a-z0-9][a-z0-9-]*$")
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


def folder() -> Path:
    return config.DATA / "groups"


def slug(name: str) -> str:
    """o nome do arquivo do grupo: "LE SSERAFIM" → le-sserafim, "(G)I-DLE" → g-i-dle"""
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-") or "grupo"


def key(name: str) -> str:
    """um nome comparável: sem acento, sem pontuação, minúsculo; o Hangul fica ("Rosé" = "rose", "로제" = "로제")"""
    s = unicodedata.normalize("NFKD", name)
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFC", s).lower())


def problems(profile: dict) -> list[str]:
    out = []
    if not isinstance(profile.get("group"), str) or not profile["group"].strip():
        out.append("falta group")
    members = profile.get("members")
    if not isinstance(members, list) or not members:
        return out + ["sem membros"]
    ids, names = set(), {}
    for k, m in enumerate(members):
        if not isinstance(m, dict) or not isinstance(m.get("id"), str) or not ID.match(m["id"]):
            out.append(f"membro {k}: id inválido"); continue
        if m["id"] in ids:
            out.append(f"membro {k}: id repetido ({m['id']})")
        ids.add(m["id"])
        if not isinstance(m.get("name"), str) or not m["name"].strip():
            out.append(f"membro {m['id']}: falta name")
        if not isinstance(m.get("color"), str) or not COLOR.match(m["color"]):
            out.append(f"membro {m['id']}: cor inválida ({m.get('color')})")
        aliases = m.get("aliases", [])
        if not isinstance(aliases, list) or not all(isinstance(a, str) and a.strip() for a in aliases):
            out.append(f"membro {m['id']}: aliases precisa ser uma lista de nomes")
            aliases = []
        # dois membros não podem atender pelo mesmo nome
        for n in [m.get("name", ""), m["id"], *aliases]:
            k_ = key(n)
            if k_ and names.get(k_, m["id"]) != m["id"]:
                out.append(f"o nome {n!r} serve para {names[k_]} e {m['id']}")
            names.setdefault(k_, m["id"])
        if "photo" in m and not (isinstance(m["photo"], str) and m["photo"]):
            out.append(f"membro {m['id']}: photo inválida")
    if "bias" in profile and profile["bias"] not in ids:
        out.append(f"bias {profile['bias']!r} não é um membro")
    return out


def path_for(group: str) -> Path:
    return folder() / f"{slug(group)}.json"


def load(group: str) -> dict | None:
    """o perfil do grupo, ou None se ainda não existe"""
    p = path_for(group)
    if not p.exists():
        return None
    profile = json.loads(p.read_text(encoding="utf-8"))
    bad = problems(profile)
    if bad:
        raise ValueError(f"{p}: " + "; ".join(bad[:5]))
    return profile


def save(profile: dict) -> Path:
    bad = problems(profile)
    if bad:
        raise ValueError("; ".join(bad[:5]))
    p = path_for(profile["group"])
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(profile, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, p)   # nunca um perfil pela metade
    return p


def member(profile: dict, name: str) -> dict | None:
    """o membro com esse nome, escrito de qualquer jeito conhecido (id, name, aliases)"""
    k = key(name)
    for m in profile["members"]:
        if k in {key(m["id"]), key(m["name"]), *(key(a) for a in m.get("aliases", []))}:
            return m
    return None


def from_legend(group: str, legend: dict[str, str]) -> dict:
    """o perfil de um grupo novo, pela legenda do colorcodedlyrics (3.3): os membros na ordem da legenda (a do site
    segue a oficial), com a cor do site; a foto vem depois (3.4)"""
    members, used = [], set()
    for name, color in legend.items():
        mid = slug(name)
        while mid in used:
            mid += "-2"
        used.add(mid)
        members.append({"id": mid, "name": name, "aliases": [], "color": color.lower()})
    return {"group": group, "members": members}


def ensure(group: str, legend: dict[str, str]) -> tuple[dict, bool]:
    """o perfil do grupo, criado pela legenda se ainda não existe (3.3); com perfil, valem as cores do perfil, não as
    do site. Devolve (perfil, criado agora)"""
    profile = load(group)
    if profile:
        return profile, False
    profile = from_legend(group, legend)
    save(profile)
    return profile, True


def colors_for(profile: dict, legend: dict[str, str]) -> dict[str, str]:
    """a cor de cada nome da legenda do site, pelo perfil (o membro achado por qualquer jeito de escrever o nome)"""
    out = {}
    for name, color in legend.items():
        m = member(profile, name)
        out[name] = m["color"] if m else color
    return out
