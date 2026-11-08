from app import lrclib


def entry(lid, starts, text="a b c"):
    return (lid, [(t, f"{text} {i}") for i, t in enumerate(starts)])


def test_copias_contam_uma_vez():
    base = [1.0, 5.0, 9.0, 13.0]
    ents = [entry(i, base) for i in range(10)] + [entry(100, [1.3, 5.3, 9.3, 13.3]), entry(101, [1.2, 5.2, 9.2, 13.2])]
    assert len(lrclib.independent(ents)) == 3


def test_consenso_nao_e_dominado_por_copias():
    # 10 cópias de uma sincronização atrasada 0,4 s e 2 versões independentes no tempo certo:
    # contando cópias, a mediana seria a da cópia; contando versões, fica entre as três
    ents = [entry(i, [1.4, 5.4, 9.4, 13.4]) for i in range(10)] + [entry(100, [1.0, 5.0, 9.0, 13.0]), entry(101, [1.05, 5.05, 9.05, 13.05])]
    c = lrclib.consensus(ents)
    assert c["copies"] == 9 and c["count"][0] == 3
    assert abs(c["cons"][0] - 1.05) < 1e-6


def test_varios_tempos_na_mesma_linha_sao_o_mesmo_refrao_varias_vezes():
    # 1.58: 60 frases em 28 de 79 músicas mostravam "[00:13.84] jeo meolri" na tela
    out = lrclib.parse("[00:50.00] depois\n[00:20.00][01:20.00] refrão\n[00:30.00] meio")
    assert out == [(20.0, "refrão"), (30.0, "meio"), (50.0, "depois"), (80.0, "refrão")]


def test_tempo_repetido_igual_e_uma_frase_so():
    assert lrclib.parse("[00:13.84] [00:13.84] jeo meolri") == [(13.84, "jeo meolri")]


def test_tempo_por_palavra_nao_aparece_na_letra():
    assert lrclib.parse("[00:30.00]<00:30.00> palavra <00:30.50> por <00:31.00> palavra") == [(30.0, "palavra  por  palavra")]


def test_linha_sem_tempo_e_vazia_ficam_de_fora():
    assert lrclib.parse("[ar: artista]\n[length: 03:00]\n[00:10.00]\ntexto solto\n[00:12.00] certo") == [(12.0, "certo")]


def test_outras_formas_de_escrever_o_tempo_nao_perdem_a_frase():
    out = lrclib.parse("[00:13:84] dois pontos\n[00:15,50] vírgula\n[0:17.25] curto\n[00:19] sem fração\n[00:21.125] milésimos")
    assert out == [(13.84, "dois pontos"), (15.5, "vírgula"), (17.25, "curto"), (19.0, "sem fração"), (21.125, "milésimos")]


def test_marca_invisivel_no_comeco_nao_perde_a_primeira_frase():
    assert lrclib.parse("\ufeff[00:01.00] primeira\n[00:02.00] segunda") == [(1.0, "primeira"), (2.0, "segunda")]


def test_linha_que_parece_frase_sem_tempo_e_contada():
    lrc = "\ufeff[ar: artista]\n[Refrão]\n\n[00:10.00]\n[00:12.00] certo\nfrase sem tempo\n[00:14,00] outra certa"
    assert lrclib.lost_lines(lrc) == ["frase sem tempo"]


def test_simbolo_musical_nao_vira_frase():
    # 1.59: "♪" sozinho reprovava a música inteira na tela, porque a fonte não tem o símbolo
    assert lrclib.parse("[00:10.00] canta\n[00:20.00] ♪\n[00:30.00] ♪ volta ♪\n[00:40.00] ...") == [(10.0, "canta"), (30.0, "volta")]


def test_nome_procurado_como_o_dump_guarda():
    assert lrclib.searchable("A World I'm Ready") == "a world im ready"
    assert lrclib.searchable("Nàng Thơ Xứ Huế") == "nang tho xu hue"
    assert lrclib.searchable("The Fox’s Den") == "the foxs den"
    assert lrclib.searchable("CONTROL Resonant, Costee & Frida Amundsen") == "control resonant costee frida amundsen"
    assert lrclib.searchable("다비치 거북이") == "다비치 거북이"
    assert lrclib.searchable('Say "Hi"') == "say hi"



def _db(tmp_path, monkeypatch, songs):
    """um banco minúsculo com a estrutura do dump: faixas, letras e a busca de texto (FTS5)"""
    import sqlite3
    from app import config
    path = tmp_path / "lrclib.sqlite3"
    db = sqlite3.connect(path)
    db.executescript("""create table tracks (id integer primary key, name text, artist_name text);
        create table lyrics (id integer primary key, track_id integer, synced_lyrics text, has_synced_lyrics integer);
        create virtual table tracks_fts using fts5(name_lower, album_name_lower, artist_name_lower);""")
    for i, (artist, name, lrc) in enumerate(songs, 1):
        db.execute("insert into tracks values (?, ?, ?)", (i, name, artist))
        db.execute("insert into tracks_fts (rowid, name_lower, album_name_lower, artist_name_lower) values (?, ?, '', ?)",
                   (i, lrclib.searchable(name), lrclib.searchable(artist)))
        db.execute("insert into lyrics values (?, ?, ?, 1)", (i, i, lrc))
    db.commit(); db.close()
    monkeypatch.setattr(config, "LRCLIB_DB", path)


def _lrc(last):
    return "\n".join(f"[{int(t // 60):02d}:{t % 60:05.2f}] linha {k}" for k, t in enumerate([10.0, 60.0, last]))


def test_letra_escolhida_pela_duracao_do_audio(tmp_path, monkeypatch):
    # 1.13: entra a letra que termina perto do fim do áudio (até 30 s antes); a que termina muito antes é de
    # outra versão ou está cortada, e só vale quando nenhuma chega ao fim (Children of Bodom, 1.45)
    _db(tmp_path, monkeypatch, [("Grupo", "Musica", _lrc(170.0)), ("Grupo", "Musica", _lrc(100.0)), ("Grupo", "Musica", _lrc(185.0))])
    out, info = lrclib.entries("Grupo", "Musica", 179.0)
    assert [lid for lid, _ in out] == [1] and info["terminam_antes_do_fim"] is False


def test_sem_letra_que_chegue_ao_fim_valem_as_que_terminam_antes(tmp_path, monkeypatch):
    _db(tmp_path, monkeypatch, [("Grupo", "Musica", _lrc(100.0))])
    out, info = lrclib.entries("Grupo", "Musica", 179.0)
    assert [lid for lid, _ in out] == [1] and info["terminam_antes_do_fim"] is True


def test_outras_letras_candidatas_de_texto_diferente():
    # 4.2: a letra mais comum pode ser de outra música; as outras, de texto diferente, ficam como candidatas
    certa = lambda d: [(10.0 + d, "eu canto essa letra"), (60.0 + d, "a letra certa da musica"), (170.0 + d, "fim da musica certa")]
    falsa = lambda d: [(10.0 + d, "outra cancao qualquer aqui"), (60.0 + d, "nada a ver com essa"), (170.0 + d, "termina diferente")]
    ents = [(i, falsa(0.05 * i)) for i in range(1, 5)] + [(10 + i, certa(0.05 * i)) for i in range(1, 3)]
    c = lrclib.consensus(ents)
    assert c["ref_id"] < 10                              # a maioria é a falsa
    outras = lrclib.other_texts(ents, c["ref_id"])
    assert len(outras) == 1 and outras[0]["ref_id"] >= 10 and outras[0]["ref"][0][1] == "eu canto essa letra"
    assert lrclib.other_texts([e for e in ents if e[0] < 10], c["ref_id"]) == []   # sem outro texto: nada
