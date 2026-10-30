# VOICEPARTS ON STAGE — Visual do vídeo

> Especificação do que aparece no vídeo de karaokê e como ele é montado.
> Protótipo animado: `prototipo/visual.html` (abra no navegador). Grupo, membros e letra do protótipo são fictícios.

## A ideia

A cada instante, o vídeo responde três perguntas, nesta ordem de importância:

1. **O que cantar:** a letra enchendo palavra por palavra.
2. **Quem canta:** a cor da letra, o nome e a foto que acende.
3. **O que vem depois:** a próxima linha, já com o nome de quem canta, e a contagem antes de voltar a cantar.

Todo o resto é decoração e nunca pode atrapalhar essas três.

## Camadas (de trás para a frente)

| # | Camada | O que é |
|---|---|---|
| 1 | Fundo | MV sincronizado, bem desfocado e escuro; sem MV, a capa com zoom lento |
| 2 | Luz | Um brilho suave na cor de quem está cantando, que muda em 0,6 s |
| 3 | Retrato grande | Foto grande do membro, só em partes longas (ver regras) |
| 4 | Escalação | Fotos redondas de todos os membros, sempre na tela; quem canta acende |
| 5 | Letra | Etiqueta com o nome, linha atual, ad-lib, próxima linha |
| 6 | Avisos | Contagem ●●●, "SUA VEZ!", "DANCE BREAK" |
| 7 | Moldura | Música · grupo, logo VOICEPARTS ON STAGE, barra de progresso |
| — | Abertura e final | Cartão de abertura com a legenda de cores; final com "Quem cantou mais?" |

## Quem está cantando

### Escalação: fotos paradas, luz que anda

Todos os membros ficam sempre na tela, em fila, na ordem oficial do grupo. Cada foto é redonda e tem um anel na cor do membro.

- **Quem canta:** foto colorida, cresce cerca de 20%, o anel brilha e aparecem barrinhas de som.
- **Quem não canta:** foto apagada (40%) e quase em preto e branco.
- **Troca:** em 0,15–0,2 s, rápida o suficiente para acompanhar o rap.

**Por que não uma foto grande que troca a cada linha:** em K-pop a voz muda a cada 1–3 segundos. Uma foto grande trocando nesse ritmo pisca e cansa. Com a fila parada, só a luz anda. E ainda dá para ver duetos e "todos" de uma vez.

### Retrato grande: só em partes longas

- Aparece quando a **mesma pessoa canta 4 s ou mais seguidos**. Entra com fade de 0,3 s e sai 0,5 s depois que ela para.
- Nunca troca de pessoa em menos de 2,5 s.
- **Vertical:** foto grande e suave atrás da letra (20–25% de opacidade). Não ocupa espaço.
- **Horizontal:** cartão grande à esquerda, com o nome.

### Regras por situação

| Situação | Letra | Escalação | Etiqueta |
|---|---|---|---|
| Um membro | Enche na cor dele | Só ele aceso | ● NOME |
| Troca no meio da linha | Cada palavra na cor de quem canta | A luz passa para o outro na palavra da troca | ● A ● B |
| Dueto ou harmonia (2–3) | Enche em degradê com as cores deles | Todos que cantam acesos | ● A ● B |
| Todos | Degradê com todas as cores | Todos acesos; luz dourada | TODOS |
| Ad-lib ou coro de fundo (texto entre parênteses) | Linha menor e separada, abaixo da principal, na cor de quem faz | Quem faz o ad-lib acende pela metade | — |
| Sem dados de membro | Cor do tema | A escalação não aparece | — |
| **Seja um membro** (parte dela) | Na cor dela, com moldura brilhante | Foto ou avatar dela no lugar do membro | ★ VOICEPARTS, com aviso "SUA VEZ!" 2 s antes |

A ideia da linha separada para ad-libs vem do Apple Music Sing, onde os vocais de fundo animam separados da letra principal.

## Letra

- **Linha atual:** romanização grande, Hangul menor embaixo, tradução em português ainda menor (opcional). Ela pode escolher mostrar só a romanização ou só o Hangul.
- **Efeito karaokê:** cada palavra enche da esquerda para a direita, no tempo exato, na cor de quem canta. A palavra que está sendo cantada sobe um pouquinho.
- **Legibilidade:**
  - texto branco com sombra e contorno escuros;
  - fundo escurecido para 35–45% de brilho;
  - cor de membro muito escura é clareada automaticamente até ter contraste suficiente.
- **Tempo na tela:**
  - a linha aparece ~0,9 s antes da primeira palavra;
  - em linhas coladas, a troca acontece logo depois que a anterior termina;
  - numa pausa de 4 s ou mais, a letra some 1 s depois da última palavra (nada de letra parada na tela).
- **Próxima linha:** fica sempre visível, menor e apagada (50%), já com a etiqueta de quem vai cantar.
- **Transição:** a linha atual sai e a próxima sobe para o lugar (0,25–0,3 s).
- **Linha longa:** quebra em no máximo 2 linhas e diminui a fonte até caber.

**Tamanhos no vertical** (1080 px de largura). No horizontal 2560×1440, multiplicar por ~1,3.

| Elemento | Tamanho |
|---|---|
| Romanização | 64–76 px |
| Hangul | 44–52 px |
| Tradução | 36–40 px |
| Etiqueta | 30–34 px |
| Foto da escalação | 110–120 px (acesa: ~145 px) |

**Fontes:** romanização numa fonte arredondada bem grossa (ex.: Nunito Black); Hangul numa fonte coreana divertida (ex.: Jua, Black Han Sans). Todas gratuitas, do Google Fonts. Cada tema troca as fontes.

## Avisos

- **Contagem ●●●:** antes da primeira linha e depois de pausas de 4 s ou mais. As bolinhas vêm na cor de quem vai cantar, e a foto dessa pessoa pulsa na escalação.
- **"SUA VEZ!"** (modo Seja um membro): 2 s antes de cada entrada dela.
- **"DANCE BREAK":** em pausas de 8 s ou mais no meio da música, comuns em K-pop.

## Abertura e final

- **Abertura:**
  - usa a introdução instrumental da própria música: até 2 s antes da primeira voz, com no máximo 6 s;
  - mostra a capa, o nome da música, o grupo e a legenda de cores (cada membro com nome e cor);
  - em cortes para redes, vira um gancho de 1,5 s ("Canta o refrão de … comigo! 🎤").
- **Final "Quem cantou mais?":**
  - barras animadas com foto, cor, segundos e porcentagem de cada membro (sem contar as partes de "todos");
  - dura 15–20 s;
  - no horizontal, deixa livre a área da tela final do YouTube (vídeo sugerido e botão de inscrição).

## Fundo

- O MV é pré-processado uma vez com o ffmpeg: baixa resolução, desfoque forte e escurecido. Fica leve para tocar no celular e para renderizar.
- Desfoque forte porque MV de K-pop é muito agitado; a letra precisa ganhar a disputa.
- Sem MV: capa do álbum com zoom lento e manchas de cor.

## Layouts

### Vertical 1080×1920: celular, TikTok, Reels, Shorts, Kwai

Se for um vídeo só, é este: serve para o celular e para todas as redes de vídeo curto.

```
┌──────────────────────────┐ 0
│   interface da rede      │  (nada importante aqui)
├──────────────────────────┤ 250
│ STARLIGHT · NOVA   logo  │ moldura
│ ▬▬▬▬▬▬▬▬▬ progresso      │
│  ◯   ◉   ◯   ◯           │ escalação (~400–580)
│ LUNA SORA HANA MIRA      │
│                       │▒│
│   ● SORA                │▒│ ← botões das redes
│   dasi hanbeon jump     │▒│   (curtir, comentar)
│   다시 한번 jump          │▒│
│    (oh yeah)            │▒│ ad-lib
│                         │▒│
│   ● LUNA ● MIRA         │▒│ próxima linha (apagada)
│   gachi binna forever   │▒│
├──────────────────────────┤ 1470
│ legenda, música e menu   │  (nada importante aqui)
│ da rede                  │
└──────────────────────────┘ 1920
```

- Conteúdo entre x = 70 e x = 900 (os 180 px da direita ficam para os botões das redes).
- A capa do Reels mostra só o centro 1080×1440 no perfil do Instagram; título e escalação ficam dentro dele.

### Horizontal 2560×1440: YouTube e TV

```
┌────────────────────────────────────────────────────────┐
│ STARLIGHT · NOVA                          VOICEPARTS ON STAGE│
│                                                        │
│  ┌──────────┐        ● LUNA                            │
│  │ retrato  │        byeolbit arae chumeul chwo        │
│  │ grande   │        별빛 아래 춤을 춰                     │
│  │  LUNA    │                                          │
│  └──────────┘        ● SORA   hey jigeum baro run      │
│                                                        │
│            ◉     ◯     ◯     ◯      escalação          │
│ ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬ progresso                        │
└────────────────────────────────────────────────────────┘
```

## Quanto é automático

| Item | Automático? | De onde vem |
|---|---|---|
| Letra, tempo de cada palavra, romanização | Sim | LRCLIB + alinhamento + romanização automática |
| Quem canta cada linha e cada palavra | Sim, quando a música está no colorcodedlyrics (a maioria do K-pop conhecido) | Cores das linhas do colorcodedlyrics |
| Duetos, "todos", troca no meio da linha | Sim | Cores por palavra |
| Ad-libs separados | Sim | Texto entre parênteses na letra |
| Cores dos membros | Sim (ela pode trocar) | Legenda do colorcodedlyrics → perfil do grupo |
| Fotos dos membros | Sim (ela pode trocar) | Wiki de K-pop + recorte centrado no rosto |
| Retrato grande, contagem, dance break, abertura, final | Sim | Calculados pelos tempos da letra |
| Contraste das cores | Sim | Ajuste automático |
| Fundo | Sim | MV pré-processado, ou capa |
| Música sem dados de membro | Não | Ela marca tocando nas linhas ou no modo ao vivo, ou o vídeo sai sem escalação |
| Gosto: tema, bias, avatar dela, Hangul/tradução | Ela escolhe uma vez | Fica salvo |

Para música conhecida, com dados na LRCLIB e no colorcodedlyrics, o vídeo sai pronto sem ela mexer.

## Motor: Remotion

As fotos acendendo, a luz mudando de cor, o retrato e as animações não cabem numa legenda ASS. Seria preciso fazer tudo duas vezes: no ffmpeg para o MP4 e no navegador para o player.

Por isso o visual é uma composição do [Remotion](https://www.remotion.dev) (vídeo feito em React):
- **No app:** a mesma composição toca no Remotion Player, com tudo ao vivo.
- **No MP4:** o Remotion renderiza a composição quadro a quadro.

O que ela vê no app é exatamente o que sai no vídeo.

- **Entrada:** o `song.json` (letra, tempos, membros), o perfil do grupo, o tema e o formato.
- **Saída:** MP4 H.264 (BT.709, `+faststart`) com o áudio já mixado e normalizado pelo ffmpeg.
- **Licença:** grátis para uso individual.
- **No desenvolvimento:** o protótipo `prototipo/visual.html` é a referência visual para montar a composição.
