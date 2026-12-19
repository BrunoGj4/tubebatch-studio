# TubeBatch Studio

Aplicativo web local em português para baixar múltiplos links e playlists do YouTube em lote, com conversão automática para vários formatos de áudio e vídeo.

## Recursos

- **Inserção em lote**: cole dezenas de links do YouTube de uma só vez (um por linha, separados por espaço/vírgula ou arrastando arquivos `.txt`).
- **Expansão de playlists**: converta playlists inteiras em itens individuais na fila.
- **Formatos de áudio**:
  - **MP3** (`320k`, `256k`, `192k`, `128k`)
  - **WAV** (PCM sem perdas)
  - **FLAC** (sem perdas comprimido)
  - **M4A** (`320k`, `256k`, `192k`, `128k`)
  - **OPUS** (`192k`, `128k`, `96k`)
  - **OGG** (`256k`, `192k`, `128k`)
- **Formatos de vídeo**:
  - **MP4** (`best`, `2160p`, `1440p`, `1080p`, `720p`, `480p`, `360p`)
  - **MKV** (`best` até `360p`)
  - **WebM** (`best` até `360p`)
- **Personalização por item**: adicione os vídeos à lista e escolha formatos ou qualidades diferentes para cada link antes de iniciar.
- **Fila simultânea e tempo real**: acompanhe progresso, velocidade e tempo restante (1 a 4 downloads simultâneos).
- **Download individual ou em ZIP**: baixe cada arquivo diretamente pelo navegador ou todos os concluídos juntos em `.zip`.

## Como iniciar

1. Dê um duplo clique em **`iniciar.bat`** (ele usa o Node.js portátil em `.\bin\node\node.exe` e abre o navegador em `http://localhost:3000`).
2. Ou execute manualmente no terminal dentro da pasta do projeto:

```powershell
.\bin\node\node.exe server.js
```

Depois acesse `http://localhost:3000`.

## Estrutura do projeto

- `server.js` — servidor Express, streaming SSE e download de arquivos/ZIP
- `src/config.js` — caminhos dos binários e catálogo de formatos/qualidades
- `src/ytDlpService.js` — integração com `yt-dlp` e `ffmpeg`
- `src/downloadManager.js` — fila, controle de concorrência e cancelamento
- `public/` — interface web (`index.html`, `styles.css`, `app.js`)
- `bin/` — binários portáteis (`node`, `yt-dlp.exe`, `ffmpeg.exe`, `ffprobe.exe`)
- `downloads/` — arquivos temporários dos downloads gerados

## Como atualizar o `yt-dlp.exe`

Se o YouTube mudar sua API e algum download passar a falhar, atualize o `yt-dlp.exe` executando:

```powershell
.\bin\yt-dlp.exe -U
```

## Deploy no Netlify (Netlify Server)

O projeto já inclui [netlify.toml](netlify.toml), [scripts/netlify-build.mjs](scripts/netlify-build.mjs) e [netlify/server/index.mjs](netlify/server/index.mjs) para rodar o frontend estático (`public/`) junto com o backend Express via **Netlify Server (Early Access, Node.js 24+)** em `/api/*`.

### Como publicar

1. Acesse https://app.netlify.com/start e clique em **Import an existing project**.
2. Conecte ao GitHub e selecione **`BrunoGj4/tubebatch-studio`**.
3. O Netlify detectará automaticamente o `netlify.toml` (Node 24, build `node scripts/netlify-build.mjs`, diretório publicado `public` e Netlify Server em `/api/*`).
4. Clique em **Deploy site**.

Durante o build no Linux, o script copia `ffmpeg`/`ffprobe` (`ffmpeg-static`/`ffprobe-static`) e baixa o `yt-dlp_linux` para `netlify/server/bin/`.

### Limitações do plano Free no Netlify

- **Armazenamento temporário:** `/tmp` tem limite de **512 MB** (com limpeza automática de downloads concluídos antigos acima de `250 MB`).
- **Escala para zero:** após **5 minutos** sem uso, a instância é encerrada e a fila em memória/arquivos em `/tmp` são perdidos.
- **Bloqueio anti-bot do YouTube:** IPs de servidores em nuvem podem receber *"Sign in to confirm you're not a bot"*. Se acontecer, exporte seus cookies do YouTube no formato Netscape, converta para Base64 e cadastre a variável de ambiente **`YOUTUBE_COOKIES_B64`** no Netlify (**Site configuration → Environment variables**, marcada como secreta e com escopo **Functions**). Em seguida, faça um redeploy.
- Para uso contínuo sem limites de `/tmp` ou bloqueio de IP, o modo local (`iniciar.bat`) continua funcionando normalmente.
