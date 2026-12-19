const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const {
  YT_DLP_PATH,
  FFMPEG_PATH,
  FFMPEG_DIR,
  NODE_PATH,
  FORMATS,
} = require('./config');

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const MAX_PLAYLIST_ENTRIES = 100;

let envCache = null;
let envPromise = null;
let cookiesPathCache;

/**
 * Materialize optional YouTube cookies from env vars into a temp file once per process.
 */
function getCookiesFilePath() {
  if (cookiesPathCache !== undefined) {
    return cookiesPathCache;
  }

  let raw = '';
  if (process.env.YOUTUBE_COOKIES_B64 && process.env.YOUTUBE_COOKIES_B64.trim()) {
    try {
      raw = Buffer.from(process.env.YOUTUBE_COOKIES_B64.trim(), 'base64').toString('utf8');
    } catch {
      raw = '';
    }
  } else if (process.env.YOUTUBE_COOKIES && process.env.YOUTUBE_COOKIES.trim()) {
    raw = process.env.YOUTUBE_COOKIES;
  }

  if (!raw.trim()) {
    cookiesPathCache = null;
    return null;
  }

  const filePath = path.join(os.tmpdir(), 'tubebatch-yt-cookies.txt');
  fs.writeFileSync(filePath, raw, { mode: 0o600 });
  cookiesPathCache = filePath;
  return filePath;
}

/**
 * Build child process environment ensuring UTF-8 output on Windows.
 */
function buildChildEnv() {
  return {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
}

/**
 * Execute a binary and capture stdout/stderr without throwing on non-zero exit if allowed.
 */
function execFileAsync(bin, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        windowsHide: true,
        maxBuffer: 25 * 1024 * 1024,
        env: buildChildEnv(),
        ...options,
      },
      (err, stdout, stderr) => {
        if (err) {
          err.stdout = stdout;
          err.stderr = stderr;
          return reject(err);
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

/**
 * Parse and deduplicate YouTube URLs from free-form text.
 */
function parseUrlsFromText(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { valid: [], invalid: [] };
  }

  const tokens = text
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const valid = [];
  const invalid = [];
  const seenValid = new Set();
  const seenInvalid = new Set();

  for (const token of tokens) {
    try {
      const parsed = new URL(token);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Protocolo inválido');
      }
      const host = parsed.hostname.toLowerCase();
      if (!YOUTUBE_HOSTS.has(host)) {
        throw new Error('Domínio não é do YouTube');
      }
      const normalized = parsed.toString();
      if (!seenValid.has(normalized)) {
        seenValid.add(normalized);
        valid.push(normalized);
      }
    } catch {
      if (!seenInvalid.has(token)) {
        seenInvalid.add(token);
        invalid.push(token);
      }
    }
  }

  return { valid, invalid };
}

/**
 * Probe yt-dlp and ffmpeg versions and whether yt-dlp supports --js-runtimes.
 */
async function getEnvironmentInfo(forceRefresh = false) {
  if (envCache && !forceRefresh) {
    return envCache;
  }
  if (envPromise && !forceRefresh) {
    return envPromise;
  }

  envPromise = (async () => {
    const info = {
      ytDlpAvailable: false,
      ytDlpVersion: null,
      ffmpegAvailable: false,
      ffmpegVersion: null,
      supportsJsRuntimes: false,
      nodeVersion: process.version,
    };

    try {
      const { stdout } = await execFileAsync(YT_DLP_PATH, ['--version'], { timeout: 10000 });
      info.ytDlpAvailable = true;
      info.ytDlpVersion = stdout.trim();
    } catch {
      info.ytDlpAvailable = false;
    }

    if (info.ytDlpAvailable) {
      try {
        const { stdout } = await execFileAsync(YT_DLP_PATH, ['--help'], { timeout: 10000 });
        info.supportsJsRuntimes = stdout.includes('--js-runtimes');
      } catch {
        info.supportsJsRuntimes = false;
      }
    }

    try {
      const { stdout } = await execFileAsync(FFMPEG_PATH, ['-version'], { timeout: 10000 });
      const firstLine = (stdout || '').split(/\r?\n/)[0] || '';
      const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
      info.ffmpegAvailable = true;
      info.ffmpegVersion = match ? match[1] : firstLine.trim();
    } catch {
      info.ffmpegAvailable = false;
    }

    envCache = info;
    envPromise = null;
    return info;
  })();

  return envPromise;
}

/**
 * Normalize a single yt-dlp JSON entry into metadata for the UI.
 */
function normalizeEntry(entry, fallbackUrl) {
  const videoId = entry.id || extractVideoId(entry.webpage_url || entry.url || fallbackUrl);
  let itemUrl = entry.webpage_url || entry.url || fallbackUrl;
  if (itemUrl && !/^https?:\/\//i.test(itemUrl) && videoId) {
    itemUrl = `https://www.youtube.com/watch?v=${videoId}`;
  }

  let thumbnail = entry.thumbnail || null;
  if (!thumbnail && Array.isArray(entry.thumbnails) && entry.thumbnails.length > 0) {
    const bestThumb = entry.thumbnails[entry.thumbnails.length - 1];
    thumbnail = bestThumb && bestThumb.url ? bestThumb.url : null;
  }
  if (!thumbnail && videoId) {
    thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }

  return {
    url: itemUrl,
    videoId: videoId || null,
    title: entry.title || entry.fulltitle || 'Vídeo do YouTube',
    channel: entry.channel || entry.uploader || entry.playlist_uploader || null,
    duration: typeof entry.duration === 'number' && Number.isFinite(entry.duration)
      ? Math.round(entry.duration)
      : null,
    thumbnail,
  };
}

function extractVideoId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes('youtu.be')) {
      return parsed.pathname.replace(/^\//, '').split('/')[0] || null;
    }
    if (parsed.searchParams.has('v')) {
      return parsed.searchParams.get('v');
    }
    const shortsMatch = parsed.pathname.match(/\/(?:shorts|embed|live)\/([^/?]+)/);
    return shortsMatch ? shortsMatch[1] : null;
  } catch {
    return null;
  }
}

/**
 * Translate raw yt-dlp stderr lines into helpful Portuguese error messages.
 */
function translateErrorMessage(rawError) {
  const msg = String(rawError || '').trim();
  const lower = msg.toLowerCase();

  if (!msg) {
    return 'Falha desconhecida ao processar o vídeo.';
  }
  if (lower.includes('private video')) {
    return 'Este vídeo é privado e não pode ser baixado.';
  }
  if (lower.includes('video unavailable') || lower.includes('this video is not available')) {
    return 'Vídeo indisponível ou removido do YouTube.';
  }
  if (
    lower.includes("sign in to confirm you're not a bot") ||
    lower.includes('sign in to confirm you\u2019re not a bot') ||
    lower.includes('not a bot')
  ) {
    return 'O YouTube bloqueou o IP do servidor em nuvem (verificação anti-bot). Configure a variável YOUTUBE_COOKIES_B64 no Netlify (escopo Functions) ou execute localmente via iniciar.bat.';
  }
  if (lower.includes('sign in to confirm your age') || lower.includes('age-restricted')) {
    return 'Vídeo com restrição de idade (requer login no YouTube).';
  }
  if (lower.includes('members-only') || lower.includes('join this channel')) {
    return 'Conteúdo exclusivo para membros do canal.';
  }
  if (lower.includes('copyright')) {
    return 'Vídeo bloqueado por direitos autorais.';
  }
  if (lower.includes('ffmpeg') && (lower.includes('not found') || lower.includes('not installed'))) {
    return 'FFmpeg não encontrado para conversão.';
  }
  if (lower.includes('timed out') || lower.includes('name or service not known') || lower.includes('unable to download')) {
    return 'Erro de rede ao acessar o YouTube. Tente novamente.';
  }

  const errorLine = msg
    .split(/\r?\n/)
    .find((line) => /error:/i.test(line));
  if (errorLine) {
    return errorLine.replace(/^.*error:\s*/i, '').trim();
  }
  return msg.split(/\r?\n/).slice(-1)[0].trim();
}

/**
 * Inspect a YouTube URL (or playlist) and return normalized items.
 */
async function inspectUrl(url, { expandPlaylists = false } = {}) {
  const envInfo = await getEnvironmentInfo();
  const parsed = new URL(url);
  const isPlaylist =
    parsed.pathname.startsWith('/playlist') ||
    (expandPlaylists && parsed.searchParams.has('list'));

  const args = isPlaylist
    ? ['--flat-playlist', '--dump-single-json', '--no-warnings', '--playlist-end', String(MAX_PLAYLIST_ENTRIES)]
    : ['--no-playlist', '--dump-single-json', '--no-warnings'];

  if (envInfo.supportsJsRuntimes && NODE_PATH) {
    args.push('--js-runtimes', `node:${NODE_PATH}`);
  }
  const cookiesPath = getCookiesFilePath();
  if (cookiesPath) {
    args.push('--cookies', cookiesPath);
  }
  args.push('--', url);

  try {
    const { stdout } = await execFileAsync(YT_DLP_PATH, args, { timeout: 60000 });
    const data = JSON.parse(stdout);

    if (isPlaylist && Array.isArray(data.entries)) {
      const items = data.entries
        .filter((e) => e && (e.id || e.url || e.webpage_url))
        .slice(0, MAX_PLAYLIST_ENTRIES)
        .map((e) => normalizeEntry(e, url));

      if (items.length === 0) {
        throw new Error('Nenhum vídeo encontrado na playlist.');
      }

      return {
        isPlaylist: true,
        playlistTitle: data.title || 'Playlist do YouTube',
        items,
      };
    }

    return {
      isPlaylist: false,
      items: [normalizeEntry(data, url)],
    };
  } catch (err) {
    const details = translateErrorMessage(err.stderr || err.message);
    const wrapped = new Error(details);
    wrapped.cause = err;
    throw wrapped;
  }
}

/**
 * Build yt-dlp CLI arguments for a download job.
 */
function buildDownloadArgs(job, outputDir, supportsJsRuntimes) {
  const formatSpec = FORMATS[job.format];
  if (!formatSpec) {
    throw new Error(`Formato não suportado: ${job.format}`);
  }

  const quality = formatSpec.qualities.includes(job.quality)
    ? job.quality
    : formatSpec.defaultQuality;

  const args = [
    '--no-playlist',
    '--newline',
    '--no-colors',
    '--windows-filenames',
    '--add-metadata',
    '--progress-template',
    'download:PROGRESS|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress._total_bytes_str)s',
    '--print',
    'after_move:FINAL_FILE:%(filepath)s',
    '-o',
    path.join(outputDir, '%(title).120B.%(ext)s'),
  ];

  if (FFMPEG_DIR && fs.existsSync(FFMPEG_DIR)) {
    args.push('--ffmpeg-location', FFMPEG_DIR);
  }

  if (supportsJsRuntimes && NODE_PATH) {
    args.push('--js-runtimes', `node:${NODE_PATH}`);
  }

  const cookiesPath = getCookiesFilePath();
  if (cookiesPath) {
    args.push('--cookies', cookiesPath);
  }

  if (formatSpec.category === 'audio') {
    args.push('-f', 'bestaudio/best', '-x', '--audio-format', formatSpec.ytDlpAudioFormat);
    if (quality !== 'lossless') {
      args.push('--audio-quality', quality.toUpperCase());
    }
  } else {
    const hFilter = quality === 'best' ? '' : `[height<=${quality}]`;
    if (formatSpec.id === 'mp4') {
      args.push(
        '-f',
        `bestvideo${hFilter}[ext=mp4]+bestaudio[ext=m4a]/bestvideo${hFilter}+bestaudio/best${hFilter}/best`,
        '--merge-output-format',
        'mp4'
      );
    } else if (formatSpec.id === 'mkv') {
      args.push(
        '-f',
        `bestvideo${hFilter}+bestaudio/best${hFilter}/best`,
        '--merge-output-format',
        'mkv'
      );
    } else if (formatSpec.id === 'webm') {
      args.push(
        '-f',
        `bestvideo${hFilter}[ext=webm]+bestaudio[ext=webm]/bestvideo${hFilter}+bestaudio/best${hFilter}/best`,
        '--merge-output-format',
        'webm'
      );
    }
  }

  args.push('--', job.url);
  return args;
}

/**
 * Find a completed output file inside outputDir when FINAL_FILE is absent.
 */
function findCompletedFileInDir(outputDir, expectedExt) {
  if (!fs.existsSync(outputDir)) {
    return null;
  }
  const entries = fs
    .readdirSync(outputDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        !entry.name.endsWith('.part') &&
        !entry.name.endsWith('.ytdl') &&
        !entry.name.endsWith('.temp')
    )
    .map((entry) => {
      const fullPath = path.join(outputDir, entry.name);
      const stat = fs.statSync(fullPath);
      return { name: entry.name, fullPath, size: stat.size, mtimeMs: stat.mtimeMs };
    })
    .filter((file) => file.size > 0);

  if (entries.length === 0) {
    return null;
  }

  const exactExt = entries.find((f) => f.name.toLowerCase().endsWith(`.${expectedExt}`));
  if (exactExt) {
    return exactExt.fullPath;
  }

  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return entries[0].fullPath;
}

/**
 * Terminate a spawned process and any child processes (like ffmpeg.exe on Windows).
 */
function killProcessTree(child) {
  if (!child || child.killed) {
    return;
  }
  if (process.platform === 'win32' && child.pid) {
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore already exited processes
    }
  }
}

/**
 * Start a yt-dlp download process and stream structured progress callbacks.
 */
async function startDownload(job, outputDir, callbacks = {}) {
  const envInfo = await getEnvironmentInfo();
  const args = buildDownloadArgs(job, outputDir, envInfo.supportsJsRuntimes);
  const formatSpec = FORMATS[job.format];

  const child = spawn(YT_DLP_PATH, args, {
    windowsHide: true,
    env: buildChildEnv(),
  });

  if (callbacks.onSpawn) {
    callbacks.onSpawn(child);
  }

  let stdoutBuffer = '';
  let stderrBuffer = '';
  const errorLines = [];
  let finalFilePath = null;
  let cancelled = false;

  function handleLine(rawLine, isStderr) {
    const line = rawLine.trim();
    if (!line) return;

    if (line.startsWith('PROGRESS|')) {
      const parts = line.split('|');
      const percentStr = (parts[1] || '').replace('%', '').trim();
      const percentNum = parseFloat(percentStr);
      const speed = (parts[2] || '').trim();
      const eta = (parts[3] || '').trim();
      const totalSize = (parts[4] || '').trim();

      if (callbacks.onProgress) {
        callbacks.onProgress({
          progress: Number.isFinite(percentNum) ? Math.min(100, Math.max(0, percentNum)) : null,
          speed: speed && speed !== 'N/A' ? speed : null,
          eta: eta && eta !== 'N/A' ? eta : null,
          totalSize: totalSize && totalSize !== 'N/A' ? totalSize : null,
        });
      }
      return;
    }

    if (line.startsWith('FINAL_FILE:')) {
      const candidate = line.slice('FINAL_FILE:'.length).trim();
      if (candidate) {
        finalFilePath = candidate;
      }
      return;
    }

    if (
      line.startsWith('[ExtractAudio]') ||
      line.startsWith('[Merger]') ||
      line.startsWith('[VideoRemuxer]') ||
      line.startsWith('[Fixup') ||
      line.startsWith('[Metadata]')
    ) {
      if (callbacks.onStage) {
        callbacks.onStage('converting');
      }
      return;
    }

    if (isStderr || /error:/i.test(line)) {
      errorLines.push(line);
      if (errorLines.length > 30) {
        errorLines.shift();
      }
    }
  }

  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString('utf8');
    const lines = stdoutBuffer.split(/\r?\n|\r/);
    stdoutBuffer = lines.pop() || '';
    for (const line of lines) {
      handleLine(line, false);
    }
  });

  child.stderr.on('data', (chunk) => {
    stderrBuffer += chunk.toString('utf8');
    const lines = stderrBuffer.split(/\r?\n|\r/);
    stderrBuffer = lines.pop() || '';
    for (const line of lines) {
      handleLine(line, true);
    }
  });

  child.on('error', (err) => {
    if (callbacks.onError) {
      callbacks.onError(translateErrorMessage(err.message));
    }
  });

  child.on('close', (code) => {
    if (stdoutBuffer) handleLine(stdoutBuffer, false);
    if (stderrBuffer) handleLine(stderrBuffer, true);

    if (cancelled) {
      return;
    }

    if (code === 0) {
      let resolvedPath = finalFilePath;
      if (!resolvedPath || !fs.existsSync(resolvedPath)) {
        resolvedPath = findCompletedFileInDir(outputDir, formatSpec.ext);
      }

      if (resolvedPath && fs.existsSync(resolvedPath)) {
        const stat = fs.statSync(resolvedPath);
        if (callbacks.onComplete) {
          callbacks.onComplete({
            filePath: resolvedPath,
            fileName: path.basename(resolvedPath),
            fileSize: stat.size,
          });
        }
      } else if (callbacks.onError) {
        callbacks.onError('Download concluído, mas o arquivo final não foi encontrado.');
      }
    } else if (callbacks.onError) {
      callbacks.onError(translateErrorMessage(errorLines.join('\n')));
    }
  });

  return {
    child,
    cancel: () => {
      cancelled = true;
      killProcessTree(child);
    },
  };
}

module.exports = {
  parseUrlsFromText,
  getEnvironmentInfo,
  inspectUrl,
  buildDownloadArgs,
  startDownload,
  killProcessTree,
};
