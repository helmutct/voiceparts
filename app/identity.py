"""Nome da música e do artista: uma só forma de limpar e comparar (1.2)."""
import hashlib
import html
import json
import re
import unicodedata
from pathlib import Path

HANGUL = re.compile(r"[가-힣]")
KANA = re.compile(r"[぀-ヿ]")
# versões que não são a gravação principal
# versões que não são a gravação principal, também em português e espanhol (1.29)
OTHER_VERSION = re.compile(r"japanese|english ver|chinese|\bver\.|version|versi[oó]n|vers[aã]o|remix|inst\b|instrumental|sped|slowed"
                           r"|\blive\b|ao vivo|en vivo|acoustic|ac[uú]stico|karaoke|cover|playback", re.I)


def nfc(s: str) -> str:
    # NFKD separa o Hangul em letras soltas; sempre recompor
    return unicodedata.normalize("NFC", html.unescape(s or ""))


# letras de outros alfabetos idênticas às latinas, que aparecem em letras copiadas da internet
# (ex.: o "е" cirílico no lugar do "e"); a fonte da letra não as tem (1.21)
CONFUSABLES = str.maketrans("АВЕКМНОРСТХаеорсухіјѕԁ", "ABEKMHOPCTXaeopcyxijsd")


def latinize(s: str) -> str:
    return s.translate(CONFUSABLES)


def scripts(s: str) -> set[str]:
    """as escritas de um texto: "아주 NICE" → {"HANGUL", "LATIN"}"""
    return {unicodedata.name(c, "?").split()[0] for c in nfc(s) if c.isalpha()}


def key(s: str) -> str:
    """só letras e números (de qualquer alfabeto), minúsculas e sem acento, para comparar textos.
    Kanji e kana contam (antes viravam "", e dois títulos japoneses quaisquer ficavam iguais, 1.33);
    "Pokémon" = "Pokemon"; "ＯＭＧ" = "OMG"."""
    t = unicodedata.normalize("NFKD", nfc(s).lower())
    # tira só os acentos latinos (U+0300–036F); o dakuten do kana (U+3099) muda a palavra e fica
    t = unicodedata.normalize("NFC", "".join(c for c in t if not "\u0300" <= c <= "\u036f"))
    return "".join(c for c in t if c.isalnum())


def clean_title(title: str) -> str:
    t = nfc(title)
    # o nome entre aspas ("aespa 'Supernova' MV"): aspa que abre depois de espaço e fecha antes de
    # espaço ou pontuação; o apóstrofo de "Don't … It's" não é aspa (1.33)
    quoted = re.search(r"(?:^|(?<=\s))['‘\"“]([^'‘’\"“”]{2,})['’\"”](?=\s|$|[^\w])", t)
    if quoted:
        t = quoted.group(1)
    t = t.split("|")[0]
    t = re.sub(r"\[[^\]]*\]|\([^)]*\b(feat|prod|with)\b[^)]*\)", "", t, flags=re.I)
    t = re.sub(r"\b(official|m/?v|mv|audio|video|lyric[s]?|eng sub|hd|4k)\b", "", t, flags=re.I)
    return re.sub(r"\s+", " ", t).strip(" -–")


def clean_artist(artist: str) -> str:
    a = nfc(artist).split(",")[0]
    a = re.sub(r"\s*-\s*topic$|vevo$|\bofficial\b", "", a, flags=re.I)
    return re.sub(r"\([^)]*\)", "", a).strip()


def artist_parts(artist: str) -> list[str]:
    """os artistas de um crédito: "LE SSERAFIM & Nile Rodgers" → ["lesserafim", "nilerodgers"]"""
    # sem separar no "x": "TOMORROW X TOGETHER" é um grupo só (1.28); "A x B" ainda bate pelo nome inteiro
    parts = re.split(r"\s*(?:,|&|\bfeat\.?|\bft\.?|\bwith\b|\band\b)\s*", nfc(artist), flags=re.I)
    return [key(clean_artist(p)) for p in parts if key(clean_artist(p))]


def same_artist(itunes_artist: str, youtube_artists: list[str]) -> bool:
    """o artista principal do iTunes aparece entre os artistas do YouTube Music (canal ou lista de artistas)"""
    want = artist_parts(itunes_artist)
    got = {p for a in youtube_artists if a for p in artist_parts(a)}
    return bool(want) and want[0] in got


def words(s: str) -> str:
    """o nome limpo como palavras comparáveis: " supernova " """
    return " " + " ".join(k for k in (key(w) for w in clean_title(s).split()) if k) + " "


def same_title(a: str, b: str) -> bool:
    """o mesmo nome de música; nome vazio (só símbolos) nunca é igual a nada (1.33)"""
    ka = key(clean_title(a))
    return bool(ka) and ka == key(clean_title(b))


def title_in(title: str, name: str) -> bool:
    """o nome da música aparece inteiro, palavra por palavra, em `name` ("ETA" não está em "Beta")"""
    w = words(title)
    return w.strip() != "" and w in words(name)


BRACKETS = r"\([^)]*\)|\[[^\]]*\]|「[^」]*」|<[^>]*>"


def same_song_name(name: str, title: str) -> bool:
    """o nome de uma letra da LRCLIB é desta música? Tolera o lixo dos arquivos ("01. aespa - Supernova",
    "UNFORGIVEN ft. Nile Rodgers", "IDOL 「アイドル」"), mas não outra música ("Feel So Fine" não é
    "Fine") nem outra versão ("Perfect Duet") (1.33)"""
    whole = n = unicodedata.normalize("NFKC", nfc(name))
    n = re.sub(r"^\s*\d{1,4}\s*[.\-_)]*\s*", "", n)  # número da faixa
    n = re.sub(r"\([^)]*$", "", n)  # parêntese que não fecha: "UNFORGIVEN (feat"
    n = re.sub(r"\s+(feat\.?|ft\.?)\s.*$", "", n, flags=re.I)
    names = [whole]  # "3D", "2002", "7 rings": o número é o nome
    for p in [n, *re.split(r"\s+[-–|]\s+", n)]:  # "aespa - Spicy", "C | Cookie", "アイドル - Idol"
        names += [p, re.sub(BRACKETS, " ", p), *(x.strip("()[]「」<>") for x in re.findall(BRACKETS, p))]
    return any(same_title(x, title) for x in names)


def is_other_version(name: str, wanted: str = "") -> bool:
    """versão japonesa, remix, ao vivo… que não foi pedida"""
    return bool(OTHER_VERSION.search(name)) and not OTHER_VERSION.search(wanted)


# 20/11/2026: os nomes da pasta da música, aqui (leve) e não no pipeline: o baixador de qualquer computador usa sem
# carregar os modelos
def slugify(s: str) -> str:
    # sem acento: "Marília Mendonça" → "marilia-mendonca" (1.29)
    import unicodedata
    plain = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", plain.lower())).strip("-") or key(s)


def folder_name(artist: str, title: str) -> str:
    """a pasta da música. O nome legível só guarda letras latinas: "PSY 챔피언" e "PSY 낙원" cairiam ambas em
    `psy`, e a segunda usaria o áudio guardado da primeira (1.52). Com outra escrita, entra uma marca do nome inteiro."""
    slug = slugify(f"{artist}-{title}")
    whole = f"{key(artist)}|{key(title)}"
    return f"{slug}-{hashlib.sha1(whole.encode('utf-8')).hexdigest()[:8]}" if re.search(r"[^a-z0-9|]", whole) else slug


def primary_artist(credit: str) -> str:
    """o artista principal de um crédito: "LE SSERAFIM & Nile Rodgers" → "LE SSERAFIM" """
    return clean_artist(re.split(r"\s*(?:,|&|\bfeat\.?|\bft\.?|\bwith\b)\s*", credit, flags=re.I)[0])


# a mesma gravação tem a mesma duração; a folga é a dos metadados (segundos arredondados, silêncio nas pontas)
SAME_RECORDING_S = 3


def same_song_in_folder(folder: Path, meta: dict) -> bool:
    """a pasta guarda esta música? O mesmo artista e título podem ser músicas diferentes ("Intro" de dois
    álbuns): com outro id do iTunes e outra duração, é outra"""
    f = Path(folder) / "relatorio.json"
    if not f.exists():
        return True
    old = json.loads(f.read_text(encoding="utf-8")).get("musica") or {}
    if not old.get("itunes_id") or not meta.get("itunes_id") or old["itunes_id"] == meta["itunes_id"]:
        return True
    return abs(float(old.get("duration") or 0) - float(meta.get("duration") or 0)) <= SAME_RECORDING_S


def pasta_da_musica(songs: Path, meta: dict) -> str:
    """o nome da pasta da música (20/11/2026: o pipeline e a nuvem, que põe ali o áudio baixado em outro computador,
    usam a mesma regra; antes, uma "Intro" nova podia ter o áudio posto na pasta de outra "Intro")"""
    slug = folder_name(primary_artist(meta["artist"]), clean_title(meta["title"]))
    return slug if same_song_in_folder(Path(songs) / slug, meta) else f"{slug}-{meta['itunes_id']}"
