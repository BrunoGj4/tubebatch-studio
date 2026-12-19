const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const BIN_DIR = path.join(ROOT_DIR, 'bin');
const DOWNLOADS_DIR = path.join(ROOT_DIR, 'downloads');
const PORT = Number(process.env.PORT) || 3000;

/**
 * Resolve an executable binary preferring local ./bin/ before falling back to PATH.
 */
function resolveBinary(names) {
  for (const name of names) {
    const localPath = path.join(BIN_DIR, name);
    if (fs.existsSync(localPath)) {
      return localPath;
    }
  }
  return names[0];
}

const YT_DLP_PATH = resolveBinary(['yt-dlp.exe', 'yt-dlp']);
const FFMPEG_PATH = resolveBinary(['ffmpeg.exe', 'ffmpeg']);
const FFPROBE_PATH = resolveBinary(['ffprobe.exe', 'ffprobe']);
const FFMPEG_DIR = path.isAbsolute(FFMPEG_PATH) ? path.dirname(FFMPEG_PATH) : null;
const NODE_PATH = process.execPath;

const FORMATS = {
  mp3: {
    id: 'mp3',
    label: 'MP3',
    category: 'audio',
    description: 'Áudio universal',
    ytDlpAudioFormat: 'mp3',
    ext: 'mp3',
    qualities: ['320k', '256k', '192k', '128k'],
    defaultQuality: '192k',
  },
  wav: {
    id: 'wav',
    label: 'WAV',
    category: 'audio',
    description: 'Sem perdas (PCM)',
    ytDlpAudioFormat: 'wav',
    ext: 'wav',
    qualities: ['lossless'],
    defaultQuality: 'lossless',
  },
  flac: {
    id: 'flac',
    label: 'FLAC',
    category: 'audio',
    description: 'Sem perdas comprimido',
    ytDlpAudioFormat: 'flac',
    ext: 'flac',
    qualities: ['lossless'],
    defaultQuality: 'lossless',
  },
  m4a: {
    id: 'm4a',
    label: 'M4A',
    category: 'audio',
    description: 'AAC / Apple',
    ytDlpAudioFormat: 'm4a',
    ext: 'm4a',
    qualities: ['320k', '256k', '192k', '128k'],
    defaultQuality: '192k',
  },
  opus: {
    id: 'opus',
    label: 'OPUS',
    category: 'audio',
    description: 'Alta eficiência',
    ytDlpAudioFormat: 'opus',
    ext: 'opus',
    qualities: ['192k', '128k', '96k'],
    defaultQuality: '128k',
  },
  ogg: {
    id: 'ogg',
    label: 'OGG',
    category: 'audio',
    description: 'Vorbis aberto',
    ytDlpAudioFormat: 'vorbis',
    ext: 'ogg',
    qualities: ['256k', '192k', '128k'],
    defaultQuality: '192k',
  },
  mp4: {
    id: 'mp4',
    label: 'MP4',
    category: 'video',
    description: 'Vídeo universal',
    ext: 'mp4',
    qualities: ['best', '2160', '1440', '1080', '720', '480', '360'],
    defaultQuality: '1080',
  },
  mkv: {
    id: 'mkv',
    label: 'MKV',
    category: 'video',
    description: 'Matroska (máxima fidelidade)',
    ext: 'mkv',
    qualities: ['best', '2160', '1440', '1080', '720', '480', '360'],
    defaultQuality: 'best',
  },
  webm: {
    id: 'webm',
    label: 'WebM',
    category: 'video',
    description: 'VP9 / Opus',
    ext: 'webm',
    qualities: ['best', '2160', '1440', '1080', '720', '480', '360'],
    defaultQuality: '1080',
  },
};

const QUALITY_LABELS = {
  '320k': '320 kbps (Alta)',
  '256k': '256 kbps',
  '192k': '192 kbps (Padrão)',
  '128k': '128 kbps',
  '96k': '96 kbps (Compacto)',
  lossless: 'Original sem perdas',
  best: 'Máxima disponível',
  '2160': '4K (2160p)',
  '1440': '2K (1440p)',
  '1080': 'Full HD (1080p)',
  '720': 'HD (720p)',
  '480': 'SD (480p)',
  '360': '360p (Leve)',
};

module.exports = {
  PORT,
  ROOT_DIR,
  BIN_DIR,
  DOWNLOADS_DIR,
  YT_DLP_PATH,
  FFMPEG_PATH,
  FFPROBE_PATH,
  FFMPEG_DIR,
  NODE_PATH,
  FORMATS,
  QUALITY_LABELS,
};
