# VOICEPARTS ON STAGE

O karaokê da Voiceparts: K-pop e outras músicas, com a letra no tempo certo (romanizada nas em coreano), o You & Me (a
música do grupo vira um dueto) e covers gravados com a voz dela.

## Como funciona

- **O app** é uma página web (PWA) aberta pelo link secreto, no celular ou no computador. Ela busca uma música, toca em
  "Pedir", escolhe como vai ser o vídeo (Karaokê ou Karaokê + You & Me, e as fotos) e toca em "Pronto ✨". A música
  fica pronta em alguns minutos.
- **A nuvem** faz todo o resto:
  - o Worker da Cloudflare (`cloud/`) guarda os pedidos (D1) e os arquivos (R2);
  - o Modal (`nuvem/modal_app.py`) prepara a música: separa a voz, sincroniza a letra e faz os vídeos.
- **Um computador de casa** só baixa o áudio das músicas novas, porque o YouTube não deixa a nuvem baixar. Ele manda o
  áudio para a nuvem e apaga; nada fica no computador.

## Ligar um computador para baixar

Na página `/papai` do app, em "Computadores que baixam as músicas novas", toque em "➕ Conectar um computador". A página
mostra o comando para colar no PowerShell (Windows) ou no Terminal (Mac). Ele instala o `uv`, guarda a chave do
computador e liga o baixador junto com o computador. Para desligar um computador, use a mesma página.

## Para quem mexe no código

- **`.env`** (fora do git) guarda as chaves da Cloudflare, do app, do AcoustID e do Modal, e `PREPARO`:
  - `PREPARO=nuvem`: a nuvem prepara tudo, e o PC do papai, se ligado, só baixa o áudio;
  - `PREPARO=pc`: o PC prepara tudo, como antes. Precisa da placa de vídeo e do banco da LRCLIB.
- **Configurar a nuvem**, depois de mudar o `.env` ou o código: `uv run python -m app.nuvem configurar`. Isso publica o
  app do Modal e os segredos, leva `PREPARO` para o Worker e publica o código do baixador.
- **Publicar o app** (o Worker e as páginas): `cd cloud && npx wrangler deploy`. Se houver migração nova do banco, rode
  antes `npx wrangler d1 migrations apply voiceparts-on-stage --remote`.
- **Testes:** `uv run pytest` (Python) e `cd cloud && node --test test/*.test.mjs` (Worker e páginas).
- **Mais contexto:** `PLANO.md` (o que foi decidido e por quê), `HISTORICO.md` (o que mudou) e `OPEN-SOURCE.md` (os
  modelos e as bibliotecas usados).
