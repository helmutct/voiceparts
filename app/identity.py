"""Nome da música e do artista: uma só forma de limpar e comparar (1.2)."""
import html
import re
import unicodedata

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


def key(s: str) -> str:
    """só letras e números, minúsculas, para comparar textos"""
    return re.sub(r"[^0-9a-z가-힣]", "", nfc(s).lower())


def clean_title(title: str) -> str:
    t = nfc(title)
    quoted = re.search(r"['‘’\"“”]([^'‘’\"“”]+)['‘’\"“”]", t)
    if quoted:
        t = quoted.group(1)
    t = t.split("|")[0]
    t = re.sub(r"\[[^\]]*\]|\([^)]*(feat|prod|with)[^)]*\)", "", t, flags=re.I)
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


def is_other_version(name: str, wanted: str = "") -> bool:
    """versão japonesa, remix, ao vivo… que não foi pedida"""
    return bool(OTHER_VERSION.search(name)) and not OTHER_VERSION.search(wanted)
