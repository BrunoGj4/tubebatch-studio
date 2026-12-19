import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const OUT_BIN_DIR = path.join(ROOT_DIR, 'netlify', 'server', 'bin');
const YT_DLP_LINUX_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';

async function downloadFile(url, destPath) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`Falha ao baixar ${url}: HTTP ${res.status}`);
  }
  const arrayBuffer = await res.arrayBuffer();
  fs.writeFileSync(destPath, Buffer.from(arrayBuffer));
}

async function main() {
  if (process.platform !== 'linux') {
    console.log(`[netlify-build] Plataforma ${process.platform} detectada; pulando instalação de binários Linux.`);
    return;
  }

  fs.mkdirSync(OUT_BIN_DIR, { recursive: true });

  const ffmpegStaticPath = require('ffmpeg-static');
  if (!ffmpegStaticPath || !fs.existsSync(ffmpegStaticPath)) {
    throw new Error('Binário ffmpeg-static não encontrado.');
  }
  const ffmpegDest = path.join(OUT_BIN_DIR, 'ffmpeg');
  fs.copyFileSync(ffmpegStaticPath, ffmpegDest);
  fs.chmodSync(ffmpegDest, 0o755);

  const ffprobeStatic = require('ffprobe-static');
  if (!ffprobeStatic || !ffprobeStatic.path || !fs.existsSync(ffprobeStatic.path)) {
    throw new Error('Binário ffprobe-static não encontrado.');
  }
  const ffprobeDest = path.join(OUT_BIN_DIR, 'ffprobe');
  fs.copyFileSync(ffprobeStatic.path, ffprobeDest);
  fs.chmodSync(ffprobeDest, 0o755);

  const ytDlpDest = path.join(OUT_BIN_DIR, 'yt-dlp');
  console.log('[netlify-build] Baixando yt-dlp_linux...');
  await downloadFile(YT_DLP_LINUX_URL, ytDlpDest);
  fs.chmodSync(ytDlpDest, 0o755);

  const ytDlpVersion = execFileSync(ytDlpDest, ['--version'], { encoding: 'utf8' }).trim();
  const ffmpegFirstLine = execFileSync(ffmpegDest, ['-version'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
  console.log(`[netlify-build] yt-dlp pronto: ${ytDlpVersion}`);
  console.log(`[netlify-build] ffmpeg pronto: ${ffmpegFirstLine}`);
}

main().catch((err) => {
  console.error('[netlify-build] Erro:', err);
  process.exit(1);
});
