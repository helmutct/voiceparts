"""O motivo de um "não dá" em linguagem dela (2.23). O PC manda só um código; a frase e a saída ficam no app. Os
casos vêm dos "não dá" dos lotes A a D: sem gravação oficial (Áudio), sem letra sincronizada (Letra existe),
cantada em japonês, letra de outra versão (Letra não contradiz / provada) e defeito (Tempos, Download e o resto).
"""

LYRICS_WRONG = ("Letra (não contradiz)", "Letra (provada)")


def code(rep: dict) -> str:
    """o código do motivo: sem_oficial, sem_letra, japones, letra_errada ou defeito"""
    gate = rep.get("parou_em") or ""
    # a voz ouvida é japonesa: nenhuma letra coreana ia servir (YOASOBI "Idol", lote A)
    if False:  # TODO(milestone 2): kana-vs-hangul check needs the transcript (see app/audit.py boundary)
        return "japones"
    if gate == "Áudio":
        return "sem_oficial"
    if gate == "Letra (existe)":
        return "sem_letra"
    if gate in LYRICS_WRONG:
        return "letra_errada"
    return "defeito"
