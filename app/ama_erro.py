"""O que aconteceu com uma música, em linguagem de gente (1.50): sem IA, a partir do histórico.
Sem música, pega o último erro: de cada música vale só a última rodada, e uma música já corrigida não conta.

uso: uv run python -m app.ama_erro [música]
"""
import json
import re
import sys

from . import config, history
from .audit import sung_japanese  # noqa: F401  (moved: it reads the supplied transcript)
from .identity import HANGUL, KANA, key

ERRORS = ("erro", "não dá", "tentar depois")

# verificação → (o que aconteceu, o que ela pode fazer, o que você pode fazer)
CHECKS = {
    "Áudio": ("Não achei a gravação oficial desta música.",
              "Procurar a música de novo e escolher outro card; ou pedir outra.",
              "Conferir se a faixa certa existe no iTunes; a busca por texto não acha nomes traduzidos."),
    "Refazer": ("Pediram para refazer com as mesmas fontes, mas a última rodada não as guardou.",
                "Nada.", "Rodar de novo sem `--refazer`."),
    "Download": ("O áudio baixou incompleto.", "Esperar: o app tenta de novo.", "Rodar de novo; se repetir, atualizar o yt-dlp."),
    "Letra (existe)": ("Ninguém publicou a letra sincronizada desta música na LRCLIB.",
                       "Colar a letra, quando essa opção existir; ou pedir outra música.",
                       "Conferir o nome da música na LRCLIB; pode estar escrita de outro jeito."),
    "Letra (não contradiz)": ("A letra encontrada parece de outra música: outro post do mesmo artista é mais parecido com ela.",
                              "Dizer se a letra está certa, ou pedir outra versão.", "Comparar a letra com o post indicado nos detalhes."),
    "Separação (vazamento)": ("Sobrou voz no instrumental: dá para ouvir o cantor no karaokê.",
                              "Cantar assim mesmo: a letra não é afetada.", "Ouvir o karaokê. Não há conserto simples, só um separador melhor."),
    "Tempos": ("As letras disponíveis não encaixam neste áudio: foram sincronizadas em outra versão ou em outra edição da música.",
               "Tentar outra versão, quando essa opção existir; ou pedir outra música.", "Ver o deslocamento nos detalhes; só outra sincronização resolve."),
    "Sincronia": ("Estas frases não têm duas provas de quando começam. Podem estar certas, mas não deu para provar; elas aparecem inteiras, sem encher palavra por palavra.",
                  "Cantar assim mesmo e, quando quiser, responder as perguntas A ou B.", "Ouvir só as frases listadas nos detalhes."),
    "Letra (provada)": ("As máquinas não conseguiram provar que esta letra é cantada neste áudio.",
                        "Confirmar: \"É essa a letra?\".", "Ouvir um trecho com a letra na frente."),
    "Palavras": ("O preenchimento palavra por palavra não ficou melhor do que encher por igual.",
                 "Cantar assim mesmo: as frases estão no tempo.", "Ouvir um trecho; se a voz for difícil, é o limite das máquinas."),
    "Áudio do vídeo": ("O som preparado para o vídeo não é o áudio medido. É defeito do programa, não da música.",
                       "Esperar: o app refaz.", "Rodar de novo; se repetir, investigar com o `/ama-erro`."),
    "Visual": ("Alguma frase saiu da tela ou tem letra que a fonte não tem.", "Esperar: é defeito do programa.", "Ver a frase nos detalhes; é defeito a corrigir."),
    "Tela": ("Alguma frase aparece tarde, é cortada antes do fim ou passa rápido demais.", "Esperar: é defeito do programa.", "Ver as porcentagens nos detalhes; é defeito a corrigir."),
    "Arquivo": ("O vídeo saiu com o arquivo errado: som e imagem não batem.", "Esperar: o app refaz.", "Rodar de novo com `--video`."),
    "Vídeo (quadros)": ("O vídeo pronto não bate com o que foi conferido.", "Esperar: o app refaz.", "Rodar de novo com `--video`; se repetir, é defeito a corrigir."),
    "Volume e formato": ("O som desta música ficou um pouco mais baixo ou mais alto que o das outras. Dá para cantar normalmente.",
                         "Cantar assim mesmo; se estiver baixo, subir o volume do celular.", "Ver o volume e o pico nos detalhes."),
    "Volume e formato do vídeo": ("O vídeo ficou com o volume, o pico ou a marca de cor fora do padrão. Dá para cantar normalmente.",
                                  "Cantar assim mesmo.", "Ver os detalhes; se o pico passar de −1 dB, pode distorcer."),
}
# regra de caso (pipeline.CASE_RULES) → o que dizer na verificação "Prova forte"
RULES = {
    "so_o_whisper_provou_a_letra": "As máquinas não acompanharam bem esta voz, mas o Whisper reconheceu a letra. Provavelmente está certa; vale ouvir uma vez.",
    "audio_so_pelos_nomes": "O áudio foi escolhido só pelo nome, porque a impressão digital não conhece esta gravação, e a letra não teve as duas provas.",
    "audio_contra_o_som": "A impressão digital aponta outra gravação, mas o nome, o artista e a duração batem, e a letra venceu no áudio. Pode ser só um rótulo errado; vale ouvir uma vez.",
    "letra_movida_mais_de_1s": "As pessoas sincronizaram outro envio da música, e a letra inteira foi movida para encaixar. Vale ouvir o começo.",
    "letra_termina_antes_do_fim": "Nenhuma letra disponível chega perto do fim da música. Pode ser só um solo longo; vale ouvir o final.",
    "titulo_em_outra_lingua": "A gravação tem outro título, em outra língua.",
}
CHECKS["Prova forte"] = ("Esta música só passou por regras que ainda estão em teste.", "Confirmar: \"É essa a letra?\".", "Ouvir uma vez, com a letra na frente.")


def latest_runs() -> list:
    """a última rodada de cada música, da mais recente para a mais antiga"""
    with history.connect() as db:
        rows = db.execute("select * from execucoes order by quando desc, id desc").fetchall()
    seen, out = set(), []
    for r in rows:
        k = r["slug"] or key(r["pedido"] or "")
        if k not in seen:
            seen.add(k); out.append(r)
    return out


def last_error():
    runs = latest_runs()
    return next((r for r in runs if r["situacao"] in ERRORS), None) or next((r for r in runs if r["situacao"] == "quase pronta"), None)


def find(name: str) -> list:
    """as músicas com esse nome: o pedido, o título, o artista e o título juntos, ou a pasta"""
    k = key(name)
    if not k:
        return []
    def names(r):
        return [key(x or "") for x in (r["pedido"], r["titulo"], f"{r['artista'] or ''} {r['titulo'] or ''}", r["slug"])]
    runs = latest_runs()
    exact = [r for r in runs if k in names(r)]
    return exact or [r for r in runs if any(k in n for n in names(r))]



def _first_line(text: str) -> str:
    lines = [x for x in text.strip().splitlines() if x.strip()]
    return lines[-1].strip() if lines else ""


def explain(row) -> str:
    rep = json.loads(row["relatorio"])
    what, her, you = [], [], []
    failed = {k: v for k, v in rep.get("verificacoes", {}).items() if not v["passou"]}
    # a música parou numa verificação: é ela que importa; as outras falhas só ficam nos detalhes
    # (no HENRY, "podem estar certas" sobre as frases confundia ao lado de "a letra não tem prova")
    stopped = rep.get("parou_em")
    for name in [stopped] if stopped in failed else failed:
        a, b, c = CHECKS.get(name, (f"A verificação \"{name}\" não passou.", "Esperar.", "Ver os detalhes."))
        if name == "Letra (provada)" and stopped:  # a música não saiu: não há o que confirmar
            a = "As máquinas não conseguiram provar que esta letra é cantada neste áudio. As letras disponíveis podem ser de outra versão."
            b, c = "Pedir outra música, ou colar a letra quando essa opção existir.", "Ouvir um trecho com a letra na frente. Nada precisa ser corrigido se a letra for mesmo de outra versão."
        if name == "Prova forte":
            a = " ".join(RULES.get(u, u) for u in rep.get("regras_usadas") or [] if u != "titulo_em_outra_lingua") or a
        if name == "Sincronia":
            a = failed[name]["detalhe"].split(",")[0].rstrip() + ". " + a
        what.append(a); her.append(b); you.append(c)
    # japonês: o alinhador não acompanha, e o problema não é a versão da música
    if failed and sung_japanese(row["slug"]):
        what = ["Esta música é em japonês, e as máquinas ainda não acompanham japonês." ]
        her = ["Pedir outra música: japonês ainda não dá."]; you = ["Nada a fazer por enquanto: é um limite conhecido do alinhador."]
    if rep.get("erro"):
        what = [f"O programa quebrou: é defeito nosso, não da música ({rep['erro']['tipo']}: {_first_line(rep['erro']['detalhe'])[:120]})."]
        her = ["Pedir de novo mais tarde."]; you = ["Rodar de novo; se repetir, investigar: o erro completo está nos detalhes."]
    elif "robô" in (rep.get("indisponivel") or ""):
        what = ["O YouTube desconfiou de tantos pedidos seguidos e pediu para confirmar que não é um robô. Nada foi decidido sobre a música."]
        her = ["Esperar: o app tenta de novo sozinho."]; you = ["Esperar algumas horas; não precisa de login nem de conserto."]
    elif "sem folga" in (rep.get("indisponivel") or "") or "sem memória" in (rep.get("indisponivel") or ""):
        what = [f"O computador estava sem folga para preparar a música: {rep['indisponivel']}. Nada foi decidido sobre ela."]
        her = ["Esperar: o app tenta de novo sozinho."]; you = ["Fechar programas pesados."]
    elif rep.get("indisponivel"):
        what = [f"Um serviço de fora não respondeu: {rep['indisponivel']}. Nada foi decidido."]
        her = ["Esperar: o app tenta de novo sozinho."]; you = ["Ver se o serviço voltou; nada precisa ser corrigido."]
    elif not what:
        what = ["Passou em todas as verificações."]; her = ["Cantar."]; you = ["Nada."]
    title = " — ".join(x for x in (row["artista"], row["titulo"]) if x) or row["pedido"]
    head = [f"{title}"] + ([f"Pedido: {row['pedido']}"] if row["pedido"] and key(row["pedido"]) != key(f"{row['artista'] or ''} {row['titulo'] or ''}") else []) + [f"Situação: {row['situacao']} (rodou em {row['quando'].replace('T', ' ')}; versão {row['commit_'] or '?'})"]
    body = ["", "O que aconteceu:"] + [f"- {x}" for x in dict.fromkeys(what)]
    body += ["", "O que ela pode fazer:"] + [f"- {x}" for x in dict.fromkeys(her)]
    body += ["", "O que você pode fazer:"] + [f"- {x}" for x in dict.fromkeys(you)]
    tech = [f"- {k}: {v['detalhe'][:300]}" for k, v in failed.items()]
    if rep.get("letra_no_audio"):
        lk = rep["letra_no_audio"]
        tech.append(f"- Letra no áudio: alinhador {lk['posicao']}º de {lk['de']}, Whisper {lk['ouvida_posicao']}º de {lk['de']}")
    if rep.get("sincronia"):
        tech.append(f"- Deslocamento geral da letra: {rep['sincronia']['versao_s']:+.2f} s")
    if rep.get("regras_usadas"):
        tech.append("- Regras de caso usadas: " + ", ".join(rep["regras_usadas"]))
    duvidas = (rep.get("sincronia") or {}).get("duvidas") or []
    if duvidas:
        tech.append("- Frases duvidosas: " + " | ".join(re.sub(r"\s+", " ", d["texto"])[:40] for d in duvidas[:8]))
    if rep.get("erro"):
        tech.append(rep["erro"]["detalhe"])
    return "\n".join(head + body + (["", "Detalhes técnicos:"] + tech if tech else []))


def main():
    name = " ".join(sys.argv[1:]).strip()
    if name:
        rows = find(name)
        if not rows:
            print(f"Nada no histórico com \"{name}\". Rode a música antes, ou confira o nome.")
            return
        if len(rows) > 1:
            print(f"Mais de uma música com \"{name}\". Qual delas?")
            for r in rows[:10]:
                print(f"- {r['artista'] or ''} {r['titulo'] or r['pedido']} ({r['situacao']})")
            return
        print(explain(rows[0]))
        return
    row = last_error()
    print(explain(row) if row else "Nenhum erro no histórico.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
