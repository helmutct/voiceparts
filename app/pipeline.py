"""Uma música de ponta a ponta, com as verificações automáticas do topo do PLANO.md.

uso: uv run python -m app.pipeline "aespa Supernova" [--video]
"""
import argparse
import hashlib
import json
import pathlib
import re
import sys
import traceback
import shutil
import subprocess
import time

from rapidfuzz import fuzz

from . import ajustes, audit, ccl, config, fingerprint, fotos, grupo, history, lrclib, lyric_check, media_check, membros, net, official, palco, tema, resources, separate, separation_check, sync, traducao
from . import align, escolhas, placa, render
from .align import Aligner, load_voice
from .identity import HANGUL, KANA, clean_artist, clean_title, key
from .song import save as save_song


# Regras nascidas de um caso (1.48): podem estar erradas para as outras músicas, então cada uma fica
# anotada, e as marcadas com True não deixam a música pronta sozinhas: ela confirma com uma pergunta.
# Toda regra nova criada depois de ver uma música entra aqui. Só sai com evidência do uso real (8.8).
CASE_RULES = {
    "so_o_whisper_provou_a_letra": True,  # Whee In: o alinhador não venceu; só o que o Whisper ouviu
    "audio_so_pelos_nomes": True,  # sem dados no AcoustID, e a letra sem as duas provas no áudio
    "audio_contra_o_som": True,  # RAIN: o som recusou todos, talvez por um rótulo errado com poucos envios
    "letra_movida_mais_de_1s": True,  # Lee Hi: as pessoas sincronizaram outro envio
    "letra_termina_antes_do_fim": True,  # Children of Bodom: nenhuma letra chega perto do fim
    "titulo_em_outra_lingua": False,  # o som não tem nome para comparar; a letra já precisa de prova
}
MOVED_S = 1.0  # um erro de 1 s já é muito (decisão do papai)


def case_rules(letter: dict, identity: str | None, moved: float, ended_early: bool, translated: bool) -> list[str]:
    """as regras de caso que esta música precisou usar"""
    used = []
    if letter["posicao"] != 1 and letter["ouvida_posicao"] == 1:
        used.append("so_o_whisper_provou_a_letra")
    if identity == "nomes_contra_som":
        used.append("audio_contra_o_som")
    elif identity != "som" and not (letter["posicao"] == 1 and letter["ouvida_posicao"] == 1):
        used.append("audio_so_pelos_nomes")
    if abs(moved) > MOVED_S:
        used.append("letra_movida_mais_de_1s")
    if ended_early:
        used.append("letra_termina_antes_do_fim")
    if translated:
        used.append("titulo_em_outra_lingua")
    return used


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


def same_song_in_folder(folder, meta: dict) -> bool:
    """a pasta guarda esta música? O mesmo artista e título podem ser músicas diferentes ("Intro" de dois
    álbuns): com outro id do iTunes e outra duração, é outra"""
    f = folder / "relatorio.json"
    if not f.exists():
        return True
    old = json.loads(f.read_text(encoding="utf-8")).get("musica") or {}
    if not old.get("itunes_id") or not meta.get("itunes_id") or old["itunes_id"] == meta["itunes_id"]:
        return True
    return abs(float(old.get("duration") or 0) - float(meta.get("duration") or 0)) <= fingerprint.SAME_RECORDING_S


def render_key(pub, audio: str, theme: str = "classico") -> dict:
    """o que define o vídeo: a letra, o áudio do vídeo, o código do vídeo e o tema; igual, o vídeo pronto vale"""
    h = lambda data: hashlib.sha1(data).hexdigest()
    code = b"".join(f.read_bytes() for f in sorted((config.VIDEO / "src").rglob("*")) if f.is_file())
    key = {"song": h((pub / "song.json").read_bytes()), "audio": h((pub / f"{audio}.m4a").read_bytes()), "code": h(code), "tema": theme}
    fotos_ = sorted(pub.glob("membro-*.png"))   # 3.7: as fotos da escalação
    if fotos_:
        key["fotos"] = h(b"".join(f.name.encode() + f.read_bytes() for f in fotos_))
    if (pub / "capa.jpg").exists():   # 19/11/2026: a capa (ela pode trocar) também define o vídeo
        key["capa"] = h((pub / "capa.jpg").read_bytes())
    return key


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], check=True)


def primary_artist(credit: str) -> str:
    """o artista principal de um crédito: "LE SSERAFIM & Nile Rodgers" → "LE SSERAFIM" """
    return clean_artist(re.split(r"\s*(?:,|&|\bfeat\.?|\bft\.?|\bwith\b)\s*", credit, flags=re.I)[0])


class Stop(Exception):
    """uma verificação bloqueante falhou: a linha para aqui (1.22)"""


def audio_seconds(path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)], capture_output=True, text=True)
    return float(out.stdout.strip() or 0)


def provenance() -> dict:
    """versão do código e dos modelos, para refazer igual e investigar (1.23)"""
    import importlib.metadata as md
    git = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=config.ROOT, capture_output=True, text=True).stdout.strip()
    dirty = bool(subprocess.run(["git", "status", "--porcelain", "app", "video/src"], cwd=config.ROOT, capture_output=True, text=True).stdout.strip())
    pkgs = {p: md.version(p) for p in ("torch", "transformers", "audio-separator", "yt-dlp")}
    return {"commit": git + ("+alterado" if dirty else ""), "pacotes": pkgs,
            "modelos": {"separacao": config.SEPARATION_MODEL, "alinhamento": config.ALIGN_MODEL, "juiz": config.WHISPER_MODEL},
            "banco_lrclib": config.LRCLIB_DB.name}


def run(query: str, video: bool, itunes_id: int | None = None, redo: bool = False, pasted: str | None = None) -> dict:
    t0 = time.time()
    rep = {"pedido": query, "verificacoes": {}, "etapas_s": {}, "versao": provenance()}
    box = {}
    net.calls.clear()
    # para descobrir se a memória comprometida sobe a cada música, sem depender de medição à mão (1.56)
    rep["memoria_comprometida_gb"] = {"inicio": round(resources.commit_used_gb(), 1)}
    try:
        resources.check()
        _run(rep, query, video, itunes_id, box, redo, pasted)
    except Stop as e:
        rep["parou_em"] = str(e)
    except net.Unavailable as e:
        # um serviço de fora não respondeu: nada foi decidido, a música volta para a fila (1.32)
        rep["indisponivel"] = str(e)
    except Exception as e:
        if resources.out_of_memory(e):
            # falta de memória: é do computador naquele momento, nada foi decidido sobre a música (1.53)
            rep["indisponivel"] = f"o computador ficou sem memória ({str(e).splitlines()[0][:80] if str(e) else type(e).__name__})"
        else:
            # defeito do programa: a música não sai, mas o erro completo fica guardado para investigar (1.47)
            rep["erro"] = {"tipo": type(e).__name__, "detalhe": (traceback.format_exc() + str(getattr(e, "stderr", "") or ""))[-6000:]}
    failed = [k for k, v in rep["verificacoes"].items() if not v["passou"]]
    # erro: defeito do programa; tentar depois: serviço fora do ar; não dá: parou numa bloqueante;
    # quase pronta: só falhas de qualidade, que ela confere (2.17)
    rep["situacao"] = ("erro" if rep.get("erro") else "tentar depois" if rep.get("indisponivel") else "não dá" if rep.get("parou_em")
                       else "quase pronta" if failed else "pronta")
    rep["passou_tudo"] = not failed
    rep["total_s"] = round(time.time() - t0, 1)
    rep["memoria_comprometida_gb"]["fim"] = round(resources.commit_used_gb(), 1)
    rep["pedidos"] = dict(net.calls)
    # sempre há relatório: sem a pasta da música (não achou no iTunes, erro cedo), numa pasta do pedido
    folder = box.get("folder") or config.SONGS / "_sem_musica" / (slugify(query) or "pedido")
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "relatorio.json").write_text(json.dumps(rep, ensure_ascii=False, indent=1), encoding="utf-8")
    history.record(rep)
    return rep


def _run(rep: dict, query: str, video: bool, itunes_id, box: dict, redo: bool = False, pasted: str | None = None):
    def gate(name, ok, detail, blocking=True):
        rep["verificacoes"][name] = {"passou": bool(ok), "detalhe": detail, "bloqueante": blocking}
        if blocking and not ok:
            raise Stop(name)

    def done(step, t):
        rep["etapas_s"][step] = round(time.time() - t, 1)
        # o preparador lê esta linha enquanto a música roda e mostra a etapa no app (2.4)
        print(f"ETAPA {step}", flush=True)

    # 1) a gravação oficial: a faixa que ela escolheu (ou a busca), e o áudio que o som confirma (1.16b)
    t = time.time()
    meta = official.itunes_track(itunes_id) if itunes_id else official.itunes(query)
    if not meta:
        gate("Áudio", False, "não achei a música no iTunes")
    artist = primary_artist(meta["artist"]); title = clean_title(meta["title"])
    slug = folder_name(artist, title)
    if not same_song_in_folder(config.SONGS / slug, meta):
        slug = f"{slug}-{meta['itunes_id']}"
    folder = config.SONGS / slug
    folder.mkdir(parents=True, exist_ok=True); box["folder"] = folder; rep["slug"] = slug
    # refazer: as mesmas fontes da última vez (1.23)
    old_src = {}
    if redo:
        old_src = json.loads((folder / "relatorio.json").read_text(encoding="utf-8")).get("fontes", {})
        if not old_src:
            gate("Refazer", False, "a última rodada não guardou as fontes")
    saved = folder / "escolha.json"
    if saved.exists() and (folder / "audio.m4a").exists():
        chosen, log = json.loads(saved.read_text(encoding="utf-8")), ["escolha guardada"]
    else:
        old = json.loads((folder / "relatorio.json").read_text(encoding="utf-8")).get("musica", {}) if (folder / "relatorio.json").exists() else {}
        old_id = (old.get("audio") or old.get("topic") or {}).get("id")
        chosen, log = official.choose(meta, folder)
        if chosen:
            saved.write_text(json.dumps(chosen, ensure_ascii=False), encoding="utf-8")
            # áudio trocado: o que foi feito a partir do antigo não vale mais
            if old_id and old_id != chosen["id"]:
                for f in ("audio.wav", "vocals.flac", "instrumental.flac", "whisper.json", "song.json", "separacao.json", "alinhador.npz"):
                    (folder / f).unlink(missing_ok=True)
                log.append(f"áudio trocado ({old_id} → {chosen['id']}): separação e Whisper refeitos")
    rep["musica"] = {**meta, "audio": chosen, "candidatos": log}
    gate("Áudio", chosen, (f"{chosen['id']} ({chosen.get('channel')}, {chosen['duration']}s × iTunes {meta['duration']:.1f}s), "
                           f"identidade por {chosen['identidade']}") if chosen else "nenhum áudio oficial confirmado")
    duration = float(chosen["duration"])
    got = audio_seconds(folder / "audio.m4a")
    gate("Download", abs(got - duration) <= 1, f"arquivo com {got:.1f}s × {duration:.0f}s esperados")
    done("áudio", t)

    # 2) a letra: banco local da LRCLIB + confirmação do colorcodedlyrics
    t = time.time()
    # os nomes que o som revelou (1.45): o iTunes diz "If", a gravação e as letras dizem "만약에"
    if "titulos" not in chosen and chosen.get("identidade") == "som":
        chosen["aliases"], chosen["titulos"] = fingerprint.recording_names(folder / "audio.m4a", meta["artist"])
        saved.write_text(json.dumps(chosen, ensure_ascii=False), encoding="utf-8")
    aliases = chosen.get("aliases") or []
    other_titles = [t for t in (clean_title(x) for x in chosen.get("titulos") or []) if key(t) != key(title)]
    ents, info = lrclib.entries(artist, title, duration, old_src.get("lrclib_ids"))
    # nada com o nome do iTunes: os outros nomes, primeiro os do artista e depois os da música
    for a, n in [(x, title) for x in aliases] + [(x, n) for n in other_titles for x in [artist, *aliases]]:
        if ents:
            break
        ents, other = lrclib.entries(a, n, duration, old_src.get("lrclib_ids"))
        # sem nada pelos outros nomes, o relatório continua com o motivo do nome principal
        info = other if ents else info
    rep["lrclib"] = info
    # 4.6: a letra que ela colou (escrita por pessoas) vale acima da LRCLIB, agora e nos próximos refazeres
    colada = folder / "letra_colada.txt"
    if pasted:
        colada.write_text(pathlib.Path(pasted).read_text(encoding="utf-8"), encoding="utf-8")
    pasted_lines = [x.strip() for x in colada.read_text(encoding="utf-8").splitlines() if x.strip() and not lrclib.SECTION.match(x)] if colada.exists() else []
    # 4.4: nenhuma sincronizada: a letra sem tempo, se houver; os tempos virão do alinhamento na voz isolada
    plain = []
    if pasted_lines:
        ents, plain = [], [(0, pasted_lines)]
        rep["lrclib"] = {**info, "colada": len(pasted_lines)}
    if not ents and not plain:
        for a, n in [(artist, title)] + [(x, title) for x in aliases] + [(x, n) for n in other_titles for x in [artist, *aliases]]:
            plain = lrclib.plain_entries(a, n, duration)
            if plain:
                break
        rep["lrclib"]["sem_tempo"] = len(plain)
    gate("Letra (existe)", len(ents) > 0 or len(plain) > 0,
         f"a letra que ela colou ({len(pasted_lines)} frases; os tempos vêm do alinhamento)" if pasted_lines else
         f"{len(ents)} letras sincronizadas aproveitáveis" + (f"; {len(plain)} sem tempo (os tempos vêm do alinhamento)" if plain else ""))
    if plain:
        # a letra sem tempo mais comum (a que mais se parece com as outras)
        keys = [key(" ".join(x)) for _, x in plain]
        best = max(range(len(plain)), key=lambda i: sum(fuzz.ratio(keys[i], k) for k in keys))
        cons = {"ref_id": plain[best][0], "ref": [(None, x) for x in plain[best][1]], "versions_kept": 0, "copies": 0, "same_text": 100.0, "sem_tempo": True}
    else:
        cons = lrclib.consensus(ents)
    texts = [x for _, x in cons["ref"]]
    # só a letra usada de referência decide o que aparece na tela
    rep["linhas_sem_tempo"] = info.get("linhas_sem_tempo", {}).get(cons["ref_id"], [])
    rep["fontes"] = {"audio_id": chosen["id"], "itunes_id": meta.get("itunes_id"), "lrclib_ids": sorted(lid for lid, _ in ents),
                     "lrclib_referencia": cons["ref_id"]}
    try:
        pid = old_src.get("colorcodedlyrics_post")
        # refazer usa o post da última vez; sem post guardado (o site estava fora do ar, ou ainda não tinha a música),
        # busca de novo: senão, uma música feita com o site fora do ar nunca ganharia membros (09/11/2026)
        if not redo or not pid:
            for n in [title, *other_titles]:
                pid = pid or ccl.find_post(artist, n, aliases)
        b = ccl.blocks(pid) if pid else {}
        # post achado sem nenhum bloco de letra lido: dizer, em vez de só "post" (1.38)
        ccl_state = f"post {pid} sem letra legível" if pid else "sem post"
        duel = ccl.contest(texts, pid, b, title) if b else None
        # 4.2: a letra mais comum é recusada (o colorcodedlyrics é de outra letra): as outras letras candidatas, sozinho
        if duel is not None and duel["posicao"] != 1:
            for alt in lrclib.other_texts(ents, cons["ref_id"]):
                alt_texts = [x for _, x in alt["ref"]]
                d2 = ccl.contest(alt_texts, pid, b, title)
                if d2 is not None and d2["posicao"] == 1:
                    rep["letra_trocada"] = {"por": "colorcodedlyrics", "de": cons["ref_id"], "para": alt["ref_id"]}
                    cons, texts, duel = alt, alt_texts, d2
                    rep["fontes"]["lrclib_referencia"] = cons["ref_id"]
                    rep["linhas_sem_tempo"] = info.get("linhas_sem_tempo", {}).get(cons["ref_id"], [])
                    break
    except ccl.Unavailable as e:
        # não sabemos se existe: a letra fica sem confirmação, com o motivo certo (1.25)
        pid, b, duel, ccl_state = None, {}, None, str(e)
    rep["fontes"]["colorcodedlyrics_post"] = pid
    rom_words, fan = ccl.fan_romanization(texts, b) if b else ([[w for w in x.split()] for x in texts], 0.0)
    if not b:  # sem post: romanização automática
        from korean_romanizer.romanizer import Romanizer
        rom_words = [[Romanizer(w).romanize() if HANGUL.search(w) else w for w in x.split()] for x in texts]
    detail = (f"{cons['versions_kept']} sincronizações independentes da mesma versão ({cons['copies']} cópias descartadas), texto igual {cons['same_text']:.0f}%; colorcodedlyrics "
              + ((f"post {pid}, {duel['posicao']}º de {duel['de']} posts (semelhança {duel['semelhanca']:.2f}; melhor outro {duel['melhor_outro']:.2f})" if duel else f"post {pid} sem bloco de letra comparável")
                 + f", romanização dos fãs em {fan * 100:.0f}% das palavras" if b else ccl_state))
    # a segunda fonte, por comparação (1.41): outro post mais parecido que o da música = a letra é de
    # outra música (bloqueia); em 1º, confirma. A prova pelo áudio vem depois da sincronia (1.40)
    gate("Letra (não contradiz)", duel is None or duel["posicao"] == 1, detail)
    ccl_ok, ccl_detail = duel is not None and duel["posicao"] == 1, detail
    # 3.2: quem canta cada trecho, pelo post que confirmou a letra (a 3.6 casa com as frases); falhar aqui não para a música
    if ccl_ok:
        try:
            imp = membros.import_post(pid)
            (folder / "membros.json").write_text(json.dumps(imp, ensure_ascii=False, indent=1), encoding="utf-8")
            # 3.3: grupo sem perfil ganha um pela legenda; com perfil, valem as cores dele
            if imp["legenda"]:
                _, criado = grupo.ensure(artist, imp["legenda"])
                rep["grupo"] = {"perfil": grupo.slug(artist), "criado": criado}
                # 3.4: a foto de quem ainda não tem (com todas, não pede nada à rede)
                try:
                    rep["grupo"]["fotos"] = fotos.fetch(artist)
                except Exception as e:   # sem foto, o vídeo usa a inicial; nunca para a música
                    rep["grupo"]["fotos"] = f"{type(e).__name__}: {e}"[:200]
        except (ccl.Unavailable, OSError, ValueError) as e:
            rep["membros_erro"] = str(e)
    done("letra", t)

    # 3) voz isolada
    t = time.time()
    # 20/11/2026: o tempo de cada passo, no relatório (para saber onde a música demora)
    passos, ultimo = rep.setdefault("passos_s", {}), [time.time()]

    def passo(nome):
        agora = time.time(); passos[nome] = round(agora - ultimo[0], 1); ultimo[0] = agora
    lang = "korean" if any(HANGUL.search(x) for x in texts) else "japanese" if any(KANA.search(x) for x in texts) else None
    # na nuvem, tudo o que precisa de placa (separar, o vazamento, o Whisper, o alinhador) numa chamada só
    if placa.remoto() and placa.preparar_voz(folder, lang):
        passo("separação: placa (separar, vazamento, Whisper e alinhador)")
    vocals, inst = separate.separate(folder)
    # contrato da separação (1.19): voz que vazou no instrumental, guardado por música
    sep_cache = folder / "separacao.json"
    if sep_cache.exists():
        leak = json.loads(sep_cache.read_text(encoding="utf-8"))["vazamento_db"]
    else:
        leak = separation_check.leakage_db(inst, vocals)
        sep_cache.write_text(json.dumps({"vazamento_db": leak}), encoding="utf-8")
    # voz que ela ouviria no karaokê, medida contra a voz da própria música. Não impede a música: os
    # juízes que dependem da separação agora comparam, e reprovam sozinhos se ela for ruim (1.42)
    gate("Separação (vazamento)", leak <= -13, f"voz que o separador ainda acha no instrumental: {leak:.1f} dB (limite −13 dB)", blocking=False)
    passo("separação: resto")
    done("separação", t)
    # 20/11/2026: os áudios do vídeo só dependem do áudio e da voz separada: começam já, ao mesmo tempo que a sincronia
    # (eram feitos depois dela, na tela: 31 s esperando à toa)
    pub = config.VIDEO / "public" / "musicas" / slug; pub.mkdir(parents=True, exist_ok=True)
    made, recipe = pub / "fonte.json", {"audio_id": chosen["id"], "volume": media_check.NORMALIZE_VERSION, "guia": media_check.GUIDE_VOICE}
    audios = []
    if not made.exists() or json.loads(made.read_text(encoding="utf-8")) != recipe:
        from concurrent.futures import ThreadPoolExecutor
        ex_audios = ThreadPoolExecutor(3)
        audios = [ex_audios.submit(media_check.normalize, inst, pub / "instrumental.m4a"),
                  ex_audios.submit(media_check.normalize, folder / "audio.wav", pub / "original.m4a"),
                  ex_audios.submit(media_check.guide_mix, inst, folder / "vocals.flac", pub / "guia.m4a")]
        ex_audios.shutdown(wait=False)

    # 4) sincronia (frases e palavras) com o Whisper como juiz
    t = time.time()
    voice = load_voice(vocals)
    passo("sincronia: voz")
    cache = folder / "whisper.json"
    if cache.exists():
        heard = [tuple(x) for x in json.loads(cache.read_text(encoding="utf-8"))]
    else:
        heard = audit.heard_words(voice, lang)
        cache.write_text(json.dumps(heard, ensure_ascii=False), encoding="utf-8")
    passo("sincronia: Whisper")
    # 20/11/2026: o alinhador só depende da voz separada: calculado uma vez por música (um ajuste não carrega o modelo)
    g = align.guardado(folder)
    al = Aligner(voice, *(g or (None, None)))
    if g is None or g[1] is None:
        align.guardar_logp(folder, al.logp, al.vocab)
    passo("sincronia: alinhador")
    if cons.get("sem_tempo"):
        cons = sync.plain_consensus(texts, al, cons["ref_id"], duration)
    lines, m = sync.build(cons, voice, duration, rom_words, heard, al)
    passo("sincronia: frases")
    lk = lyric_check.check(al, lines, heard)
    passo("sincronia: letra provada")
    # 4.2: a letra mais comum não é a deste áudio: as outras letras candidatas, sozinho (a primeira que o áudio prova)
    if not (lk["posicao"] == 1 or lk["ouvida_posicao"] == 1) and "letra_trocada" not in rep:
        for alt in lrclib.other_texts(ents, cons["ref_id"]):
            alt_texts = [x for _, x in alt["ref"]]
            if b:
                alt_rom, _ = ccl.fan_romanization(alt_texts, b)
            else:
                from korean_romanizer.romanizer import Romanizer
                alt_rom = [[Romanizer(w).romanize() if HANGUL.search(w) else w for w in x.split()] for x in alt_texts]
            alt_lines, alt_m = sync.build(alt, voice, duration, alt_rom, heard, al)
            alt_lk = lyric_check.check(al, alt_lines, heard)
            if alt_lk["posicao"] == 1 or alt_lk["ouvida_posicao"] == 1:
                rep["letra_trocada"] = {"por": "áudio", "de": cons["ref_id"], "para": alt["ref_id"]}
                cons, texts, lines, m, lk = alt, alt_texts, alt_lines, alt_m, alt_lk
                rep["fontes"]["lrclib_referencia"] = cons["ref_id"]
                rep["linhas_sem_tempo"] = info.get("linhas_sem_tempo", {}).get(cons["ref_id"], [])
                break
    rep["sincronia"] = m
    # anotados, sem decidir (1.43): separação ruim ou outra versão de verdade reprovam na prova da letra
    # no áudio e nos votos de cada frase
    rep["presenca_voz"] = round(separation_check.presence(voice, lines), 3)
    probs = sync.time_problems(lines, duration)
    gate("Tempos", not probs, "; ".join(probs[:3]) or "em ordem e dentro do áudio")
    # pronta = nenhuma frase duvidosa (decisão do papai, 1.44); com alguma, já dá para cantar em versão simples
    gate("Sincronia", m["frases_duvidosas"] == 0, f"{m['frases_duvidosas']}/{m['frases']} frases duvidosas ({m['pct_duvidosas']}%), sem duas provas entre pessoas, "
                                              f"alinhamento e Whisper; desvio geral da letra {m['versao_s']:+.2f}s", blocking=False)
    # a letra é desta gravação (1.40): no mesmo áudio e nos mesmos tempos, ela tem que vencer as letras
    # de 99 outras músicas. Texto escrito por pessoas + prova pelo áudio = duas provas (princípio 1),
    # com ou sem colorcodedlyrics. Sem a prova pelo áudio, a segunda fonte sozinha deixa "quase
    # pronta" (ela confirma "É essa a letra?"); sem nenhuma das duas, não dá. Áudio escolhido só pelos
    # nomes (sem dados no AcoustID) não tem outra prova de que é esta gravação: precisa desta (1.44).
    rep["letra_no_audio"] = lk
    audio_ok = lk["posicao"] == 1 or lk["ouvida_posicao"] == 1
    del al
    gate("Letra (provada)", audio_ok,
         f"no áudio: alinhador {lk['posicao']}º de {lk['de']} (nota {lk['nota']}; melhor outra letra {lk['alternativa_max']}), Whisper {lk['ouvida_posicao']}º (ouviu {lk['ouvida'] * 100:.0f}%; melhor outra {lk['ouvida_alternativa_max'] * 100:.0f}%); "
         f"segunda fonte: {'confirma' if ccl_ok else 'não confirma'} — {ccl_detail}", blocking=not ccl_ok or chosen.get("identidade") != "som")
    rep["regras_usadas"] = case_rules(lk, chosen.get("identidade"), m["versao_s"], info.get("terminam_antes_do_fim", False), bool(other_titles))
    weak = [r for r in rep["regras_usadas"] if CASE_RULES[r]]
    gate("Prova forte", not weak, "só por regras nascidas de um caso: " + ", ".join(weak) if weak else "sem depender de regra nascida de um caso", blocking=False)
    # as palavras medidas não podem seguir o cantor pior do que encher por igual (1.43); empate é falta de evidência
    gate("Palavras", m["palavras_le_025s"] >= m["palavras_uniforme_le_025s"],
         f"{m['palavras_le_025s']}% a até 0,25 s do Whisper (uniforme: {m['palavras_uniforme_le_025s']}%), {m['palavras_conferidas']} conferidas", blocking=False)
    done("sincronia", t)

    # 5) arquivos do vídeo e o teste da tela
    t = time.time()
    passo("sincronia: resto")
    # o vídeo dura o arquivo de áudio medido, não a duração arredondada do YouTube (que cortava o fim, 1.34)
    song = {"artist": artist, "title": meta["title"], "duration": round(got, 3), "lines": lines, "versao": rep["versao"]["commit"],
            # 4.2: a nota da letra: as provas que ela teve (só humanas e do áudio)
            "letra": {"lrclib": cons["ref_id"], "pessoas": cons["versions_kept"], **({"sem_tempo": True} if cons.get("so_maquina") else {}),
                      **({"colada": True} if pasted_lines else {}), "colorcodedlyrics": "confirma" if ccl_ok else "não confirma",
                      "audio_posicao": lk["posicao"], "ouvida_posicao": lk["ouvida_posicao"], "de": lk["de"],
                      **({"trocada_por": rep["letra_trocada"]["por"]} if "letra_trocada" in rep else {})}}
    # a letra só passou por regras ainda em teste, ou só a segunda fonte a confirmou (o áudio não a provou, 4.5):
    # o "Me ajuda a conferir?" pergunta "É essa a letra?" (2.17)
    if not rep["verificacoes"].get("Prova forte", {}).get("passou", True) or not rep["verificacoes"].get("Letra (provada)", {}).get("passou", True):
        song["confirmar_letra"] = True
    # os ajustes dela (2.20) vão por cima do que foi calculado de novo: refazer a música nunca os apaga
    song, adj = ajustes.apply(folder, song)
    if adj:
        rep["ajustes"] = adj; lines = song["lines"]
        # o que ela conferiu no "Me ajuda a conferir?" (2.17) resolve a dúvida das máquinas
        for name, resolved in (("Sincronia", not any(l.get("duvidosa") for l in song["lines"])), ("Prova forte", not song.get("confirmar_letra"))):
            v = rep["verificacoes"].get(name)
            if v and not v["passou"] and resolved:
                v["passou"] = True; v["detalhe"] += " — conferida por ela no celular"

    # 3.6: quem canta cada frase e palavra, pelo post da 3.2 (depois dos ajustes dela, que podem mudar o texto)
    for l in song["lines"]:
        if not l.get("quem_por_ela"):   # 3.11: o que ela escolheu fica
            l.pop("singers", None); l.pop("wordSingers", None)
    song.pop("members", None)
    pub = config.VIDEO / "public" / "musicas" / slug; pub.mkdir(parents=True, exist_ok=True)
    # 19/11/2026: as fotos que ela escolheu (dos membros, a capa), lidas agora, perto do vídeo (só pelo preparador)
    passo("tela: letra e ajustes")
    rep["escolhas"] = escolhas.antes_do_video(slug)
    passo("tela: escolhas dela")
    for f in pub.glob("membro-*.png"):
        f.unlink()
    perfil = grupo.load(artist)
    if ccl_ok and (folder / "membros.json").exists():
        imp = json.loads((folder / "membros.json").read_text(encoding="utf-8"))
        rep["membros"] = membros.attach(song["lines"], imp, perfil)
    # a tradução em inglês de cada frase (embaixo da letra), pelo post que confirmou a letra; depois dos ajustes dela,
    # que podem trazer um `en` velho. Falhar aqui nunca para a música
    for l in song["lines"]:
        l.pop("en", None)
    if ccl_ok and b.get("Hangul") and b.get("Translation"):
        try:
            rep["traducao"] = traducao.aplicar(song["lines"], b)
        except Exception as e:
            rep["traducao_erro"] = f"{type(e).__name__}: {e}"[:200]
    # 3.7: a escalação do vídeo: os membros na ordem do perfil, com a foto ao lado do song.json; vale também para o que
    # ela marcou à mão (3.11) ou no jogo (3.12), numa música sem os dados do colorcodedlyrics
    if perfil and any(l.get("singers") for l in song["lines"]):
        song["members"] = []
        for m in perfil["members"]:
            item = {"id": m["id"], "name": m["name"], "color": m["color"]}
            if m.get("photo") and (grupo.folder() / m["photo"]).exists():
                shutil.copy(grupo.folder() / m["photo"], pub / f"membro-{m['id']}.png")
                item["photo"] = f"membro-{m['id']}.png"
            song["members"].append(item)
    theme = tema.current()   # 5.2: o tema escolhido agora vale para este vídeo
    # 5.5: as pausas longas em que ninguém canta viram "DANCE BREAK" no vídeo
    for l in song["lines"]:
        l.pop("dance_break", None)
    passo("tela: membros e tradução")
    for i in media_check.dance_breaks(song["lines"], folder / "vocals.flac"):
        song["lines"][i]["dance_break"] = True
    passo("tela: pausas")
    # 19/11/2026: o vídeo é branco, sem o MV nem a capa desfocada de fundo (5.1): sai das músicas de antes
    song.pop("fundo", None); song.pop("mv_offset", None)
    save_song(folder / "song.json", song)
    shutil.copy(folder / "song.json", pub / "song.json")
    # os áudios do vídeo são refeitos sempre que o áudio escolhido muda; antes, um áudio trocado
    # deixava o vídeo com o áudio velho e os tempos do novo (1.34)
    # a forma de normalizar entra na marca: mudou (1.8, duas passadas), os áudios são refeitos
    # a voz guia (2.9) também: o vídeo "com voz" é o instrumental com ~20% da voz, não a música original
    if audios:   # (começados depois da separação)
        for f in audios:
            f.result()
        made.write_text(json.dumps(recipe), encoding="utf-8")
    passo("tela: áudios do vídeo")
    # 18/11/2026 (o palco do vídeo): a capa quadrada (o palco das músicas sem membros), as cores dela e os graves por
    # quadro (a luz pulsa com eles)
    escolhas.capa_do_video(folder, pub)   # 19/11/2026: a capa que ela escolheu (a paleta sai da capa do vídeo)
    if palco.preparar(folder, pub, song):
        save_song(folder / "song.json", song)
        shutil.copy(folder / "song.json", pub / "song.json")
    # 3.8 (até 19/11/2026): o fundo medido atrás da letra; o vídeo é branco e as cores são escurecidas para ele
    if song.pop("fundo_letra", None):
        save_song(folder / "song.json", song)
        shutil.copy(folder / "song.json", pub / "song.json")
    passo("tela: capa e palco")
    ok_o, d_o = media_check.same_audio(pub / "original.m4a", folder / "audio.wav", inst)
    ok_i, d_i = media_check.same_audio(pub / "instrumental.m4a", inst, folder / "audio.wav")
    # a voz guia, medida: quanto da voz separada ela tem para cada parte de instrumental (2.9)
    g = media_check.voice_ratio(pub / "guia.m4a", inst, folder / "vocals.flac")
    ok_g = media_check.GUIDE_RANGE[0] <= g <= media_check.GUIDE_RANGE[1]
    gate("Áudio do vídeo", ok_o and ok_i and ok_g, f"original: {d_o}; sem voz: {d_i}; voz guia: {g:.2f} da voz")
    # volume e formato não seguram a música (degradar em vez de bloquear): ficam no relatório, contados (1.8)
    vol = {n: media_check.loudness(pub / f"{n}.m4a") for n in ("guia", "instrumental")}
    gate("Volume e formato", all(media_check.loudness_ok(*v) for v in vol.values()),
         "; ".join(f"{n} {i:.1f} LUFS, pico {pk:+.1f} dB" for n, (i, pk) in vol.items()), blocking=False)
    passo("tela: conferência dos áudios")
    # contrato visual (1.21): o componente real, frase por frase: área segura, 2 linhas, fontes.
    # Frase que não cabe em 2 linhas nem com a fonte menor vira duas, e confere de novo (1.45)
    for _ in range(10):
        vis = subprocess.run(["node", "check/visual.mjs", str(pub / "song.json"), "--tema", theme], cwd=config.VIDEO, capture_output=True, text=True, encoding="utf-8")
        long_lines = sorted({int(x) for x in re.findall(r"frase (\d+) \(\w+\): \d+ linhas", vis.stdout)}, reverse=True)
        if not long_lines:
            break
        for i in long_lines:
            lines = sync.split_line(lines, i)
        song["lines"] = lines
        save_song(folder / "song.json", song)
        shutil.copy(folder / "song.json", pub / "song.json")
    gate("Visual", vis.returncode == 0, " | ".join(vis.stdout.strip().splitlines()[:3]) if vis.stdout else vis.stderr[-200:])
    passo("tela: visual")
    tela = subprocess.run(["node", str(config.VIDEO / "out" / "tela.cjs"), str(pub / "song.json")], capture_output=True, text=True, encoding="utf-8")
    gate("Tela", tela.returncode == 0, tela.stdout.strip().splitlines()[0] if tela.stdout else tela.stderr[-200:])
    passo("tela: tela")
    done("tela", t)

    # 6) vídeo
    if video:
        t = time.time()
        for audio, name in (("instrumental", "video-karaoke.mp4"), ("guia", "video-comvoz.mp4")):
            out = folder / name
            # o mesmo vídeo não é renderizado de novo: a letra, o áudio e o código do vídeo iguais (2.4, retomar)
            mark, wanted = folder / f"{name}.fonte.json", render_key(pub, audio, theme)
            if out.exists() and mark.exists() and json.loads(mark.read_text(encoding="utf-8")) == wanted:
                continue
            karaoke = folder / "video-karaoke.mp4"
            if name == "video-comvoz.mp4" and karaoke.exists():
                # 20/11/2026: os quadros são os mesmos do karaokê (só o som muda): o vídeo com voz é o do karaokê com o
                # áudio guia, sem render de novo (segundos, em vez de outro render inteiro)
                ffmpeg("-i", str(karaoke), "-i", str(pub / f"{audio}.m4a"), "-map", "0:v", "-map", "1:a", "-c", "copy", "-shortest",
                       "-movflags", "+faststart", str(out))
            else:
                # (na nuvem, em pedaços ao mesmo tempo: app/render.py)
                render.remotion(out, {"folder": f"musicas/{slug}", "audio": audio, "tema": theme})
            mark.write_text(json.dumps(wanted), encoding="utf-8")
        passo("vídeo: render")
        ok, details, form_ok, form = True, [], True, []
        for name, right, wrong, voice in (("video-karaoke.mp4", "instrumental", "original", (-1.0, media_check.NO_VOICE_MAX)),
                                          ("video-comvoz.mp4", "guia", "original", media_check.GUIDE_RANGE)):
            probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,start_time,duration", "-of", "csv=p=0",
                                    str(folder / name)], capture_output=True, text=True).stdout.split()
            starts = [float(x.split(",")[1]) for x in probe]; durs = [float(x.split(",")[2]) for x in probe]
            # o som de dentro do MP4 conferido contra o áudio certo, não só a duração (1.34)
            same, d = media_check.same_audio(folder / name, pub / f"{right}.m4a", pub / f"{wrong}.m4a")
            # e quanto de voz ele tem: nenhuma no karaokê, ~20% no com voz (2.9). 20/11/2026: o som do com voz é o guia.m4a
            # copiado, sem recodificar, e a tela já mediu a voz e o volume dele: não mede de novo
            copia = name == "video-comvoz.mp4"
            share = g if copia else media_check.voice_ratio(folder / name, inst, folder / "vocals.flac")
            ok &= all(s == 0 for s in starts) and max(durs) - min(durs) < 0.2 and same and voice[0] <= share <= voice[1]
            details.append(f"{name}: {' '.join(probe)}; {d}; voz {share:.2f}")
            # o render recodifica o som (1.8) e define o índice e a cor (1.11): conferidos de novo, sem bloquear
            i, pk = vol["guia"] if copia else media_check.loudness(folder / name)
            fit, layout = media_check.mp4_ok(folder / name)
            form_ok &= media_check.loudness_ok(i, pk) and fit
            form.append(f"{name}: {i:.1f} LUFS, pico {pk:+.1f} dB; {layout}")
        gate("Arquivo", ok, " | ".join(details))
        gate("Volume e formato do vídeo", form_ok, " | ".join(form), blocking=False)
        passo("vídeo: conferência do arquivo")
        # o vídeo pronto, quadro a quadro, contra a página que o Visual conferiu (1.34). 20/11/2026: só o do karaokê; o com voz
        # tem os mesmos quadros (é o do karaokê com outro áudio, copiado sem recodificar), e o arquivo dele já foi conferido acima
        frames = [subprocess.run(["node", "check/visual.mjs", str(pub / "song.json"), "--video", str(folder / name), "--tema", theme],
                                 cwd=config.VIDEO, capture_output=True, text=True, encoding="utf-8") for name in ("video-karaoke.mp4",)]
        gate("Vídeo (quadros)", all(f.returncode == 0 for f in frames),
             " | ".join(" ".join(f.stdout.strip().splitlines()[:2]) if f.stdout else f.stderr[-200:] for f in frames))
        passo("vídeo: quadros")
        done("vídeo", t)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pedido"); ap.add_argument("--video", action="store_true")
    ap.add_argument("--itunes-id", type=int, help="a faixa exata escolhida no card 'É essa?'")
    ap.add_argument("--refazer", action="store_true", help="refazer com as mesmas fontes da última rodada")
    ap.add_argument("--letra-colada", help="arquivo com a letra que ela colou no app (4.6)")
    a = ap.parse_args()
    rep = run(a.pedido, a.video, a.itunes_id, a.refazer, a.letra_colada)
    for name, v in rep["verificacoes"].items():
        print(f"{'✅' if v['passou'] else '❌'} {name}: {v['detalhe']}")
    print(json.dumps({k: rep.get(k) for k in ("slug", "situacao", "parou_em", "indisponivel", "total_s", "etapas_s")}, ensure_ascii=False))
    if rep.get("erro"):
        print(rep["erro"]["detalhe"], file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
