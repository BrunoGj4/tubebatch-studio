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
