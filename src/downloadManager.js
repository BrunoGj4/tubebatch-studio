const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');
const archiver = require('archiver');
const { DOWNLOADS_DIR, FORMATS, IS_NETLIFY, DEFAULT_CONCURRENCY } = require('./config');
const ytDlpService = require('./ytDlpService');

const ACTIVE_STATUSES = new Set(['queued', 'downloading', 'converting']);
const NETLIFY_MAX_COMPLETED_BYTES = 250 * 1024 * 1024;

class DownloadManager extends EventEmitter {
  constructor() {
    super();
    this.jobs = new Map();
    this.processes = new Map();
    this.concurrency = DEFAULT_CONCURRENCY;
    this.pumpScheduled = false;
    this.idleWaiters = [];

    fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
  }

  hasActiveJobs() {
    for (const job of this.jobs.values()) {
      if (ACTIVE_STATUSES.has(job.status)) {
        return true;
      }
    }
    return false;
  }

  waitForIdle() {
    if (!this.hasActiveJobs()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  notifyIdleIfDone() {
    if (!this.hasActiveJobs() && this.idleWaiters.length > 0) {
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      for (const resolve of waiters) {
        resolve();
      }
    }
  }

  pruneOldCompletedFiles() {
    if (!IS_NETLIFY) return;
    const completed = Array.from(this.jobs.values())
      .filter((job) => job.status === 'completed' && job.filePath && fs.existsSync(job.filePath))
      .sort((a, b) => a.updatedAt - b.updatedAt);

    let totalBytes = completed.reduce((sum, job) => sum + (job.fileSize || 0), 0);
    for (const job of completed) {
      if (totalBytes <= NETLIFY_MAX_COMPLETED_BYTES) break;
      totalBytes -= job.fileSize || 0;
      this.cleanupJobDir(job.id);
      job.filePath = null;
      job.fileName = null;
      job.fileSize = null;
      job.status = 'cancelled';
      job.error = 'Arquivo removido automaticamente para liberar espaço temporário (/tmp) no Netlify.';
      job.updatedAt = Date.now();
      this.emit('job:updated', this.serializeJob(job));
    }
  }

  /**
   * Return serialized array of jobs ordered newest-last (insertion order).
   */
  listJobs() {
    return Array.from(this.jobs.values()).map((job) => this.serializeJob(job));
  }

  getJob(id) {
    const job = this.jobs.get(id);
    return job ? this.serializeJob(job) : null;
  }

  getRawJob(id) {
    return this.jobs.get(id) || null;
  }

  getSettings() {
    return {
      concurrency: this.concurrency,
    };
  }

  setConcurrency(n) {
    const parsed = Number(n);
    if (!Number.isFinite(parsed)) {
      throw new Error('Concorrência inválida.');
    }
    this.concurrency = Math.min(4, Math.max(1, Math.round(parsed)));
    this.emit('settings:updated', this.getSettings());
    this.schedulePump();
    return this.getSettings();
  }

  serializeJob(job) {
    return {
      id: job.id,
      url: job.url,
      videoId: job.videoId,
      title: job.title,
      channel: job.channel,
      duration: job.duration,
      thumbnail: job.thumbnail,
      format: job.format,
      quality: job.quality,
      status: job.status,
      progress: job.progress,
      speed: job.speed,
      eta: job.eta,
      totalSize: job.totalSize,
      fileName: job.fileName,
      fileSize: job.fileSize,
      error: job.error,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }

  validateFormatAndQuality(format, quality) {
    const formatKey = String(format || '').toLowerCase();
    const spec = FORMATS[formatKey];
    if (!spec) {
      throw new Error(`Formato inválido: ${format}`);
    }
    const chosenQuality =
      quality && spec.qualities.includes(String(quality))
        ? String(quality)
        : spec.defaultQuality;
    return { format: spec.id, quality: chosenQuality };
  }

  /**
   * Add one or more jobs to the queue or as ready cards.
   */
  addJobs(items, { autoStart = true } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('Nenhum item fornecido.');
    }

    const created = [];
    const now = Date.now();

    for (const item of items) {
      if (!item || !item.url) continue;
      const { valid } = ytDlpService.parseUrlsFromText(item.url);
      if (valid.length === 0) {
        throw new Error(`URL inválida do YouTube: ${item.url}`);
      }

      const { format, quality } = this.validateFormatAndQuality(
        item.format || 'mp3',
        item.quality
      );

      const id = crypto.randomUUID().slice(0, 12);
      const job = {
        id,
        url: valid[0],
        videoId: item.videoId || null,
        title: item.title || 'Carregando informações do vídeo...',
        channel: item.channel || null,
        duration: typeof item.duration === 'number' ? item.duration : null,
        thumbnail: item.thumbnail || null,
        format,
        quality,
        status: autoStart ? 'queued' : 'ready',
        progress: 0,
        speed: null,
        eta: null,
        totalSize: null,
        filePath: null,
        fileName: null,
        fileSize: null,
        error: null,
        createdAt: now,
        updatedAt: now,
      };

      this.jobs.set(id, job);
      const serialized = this.serializeJob(job);
      created.push(serialized);
      this.emit('job:added', serialized);

      if (!item.title || !item.thumbnail) {
        this.enrichJobMetadata(id);
      }
    }

    if (autoStart) {
      this.schedulePump();
    }

    return created;
  }

  /**
   * Fetch metadata asynchronously for jobs added directly without pre-inspection.
   */
  async enrichJobMetadata(id) {
    const job = this.jobs.get(id);
    if (!job) return;

    try {
      const result = await ytDlpService.inspectUrl(job.url, { expandPlaylists: false });
      const current = this.jobs.get(id);
      if (!current || !result.items || !result.items[0]) return;

      const meta = result.items[0];
      current.videoId = current.videoId || meta.videoId;
      if (current.title === 'Carregando informações do vídeo...' || !current.title) {
        current.title = meta.title;
      }
      current.channel = current.channel || meta.channel;
      current.duration = current.duration ?? meta.duration;
      current.thumbnail = current.thumbnail || meta.thumbnail;
      current.updatedAt = Date.now();
      this.emit('job:updated', this.serializeJob(current));
    } catch {
      const current = this.jobs.get(id);
      if (current && current.title === 'Carregando informações do vídeo...') {
        current.title = current.url;
        current.updatedAt = Date.now();
        this.emit('job:updated', this.serializeJob(current));
      }
    }
  }

  updateJob(id, { format, quality }) {
    const job = this.jobs.get(id);
    if (!job) {
      throw new Error('Download não encontrado.');
    }
    if (job.status === 'downloading' || job.status === 'converting') {
      throw new Error('Não é possível alterar o formato enquanto o download está ativo.');
    }

    const validated = this.validateFormatAndQuality(
      format || job.format,
      quality || (format && format !== job.format ? undefined : job.quality)
    );

    const changed = validated.format !== job.format || validated.quality !== job.quality;
    job.format = validated.format;
    job.quality = validated.quality;

    if (changed && job.status === 'completed') {
      this.cleanupJobDir(job.id);
      job.status = 'ready';
      job.progress = 0;
      job.speed = null;
      job.eta = null;
      job.totalSize = null;
      job.filePath = null;
      job.fileName = null;
      job.fileSize = null;
      job.error = null;
    }

    job.updatedAt = Date.now();
    const serialized = this.serializeJob(job);
    this.emit('job:updated', serialized);
    return serialized;
  }

  startJob(id) {
    const job = this.jobs.get(id);
    if (!job) {
      throw new Error('Download não encontrado.');
    }
    if (ACTIVE_STATUSES.has(job.status)) {
      return this.serializeJob(job);
    }

    this.cleanupJobDir(job.id);
    job.status = 'queued';
    job.progress = 0;
    job.speed = null;
    job.eta = null;
    job.totalSize = null;
    job.filePath = null;
    job.fileName = null;
    job.fileSize = null;
    job.error = null;
    job.updatedAt = Date.now();

    const serialized = this.serializeJob(job);
    this.emit('job:updated', serialized);
    this.schedulePump();
    this.notifyIdleIfDone();
    return serialized;
  }

  startAllReady() {
    const started = [];
    for (const job of this.jobs.values()) {
      if (job.status === 'ready') {
        job.status = 'queued';
        job.error = null;
        job.updatedAt = Date.now();
        const serialized = this.serializeJob(job);
        started.push(serialized);
        this.emit('job:updated', serialized);
      }
    }
    this.schedulePump();
    return started;
  }

  cancelJob(id) {
    const job = this.jobs.get(id);
    if (!job) {
      throw new Error('Download não encontrado.');
    }

    const proc = this.processes.get(id);
    if (proc) {
      proc.cancel();
      this.processes.delete(id);
    }

    this.cleanupJobDir(id);
    job.status = 'cancelled';
    job.speed = null;
    job.eta = null;
    job.updatedAt = Date.now();

    const serialized = this.serializeJob(job);
    this.emit('job:updated', serialized);
    this.schedulePump();
    this.notifyIdleIfDone();
    return serialized;
  }

  retryJob(id) {
    return this.startJob(id);
  }

  removeJob(id) {
    const job = this.jobs.get(id);
    if (!job) {
      throw new Error('Download não encontrado.');
    }

    const proc = this.processes.get(id);
    if (proc) {
      proc.cancel();
      this.processes.delete(id);
    }

    this.cleanupJobDir(id);
    this.jobs.delete(id);
    this.emit('job:removed', { id });
    this.schedulePump();
    this.notifyIdleIfDone();
  }

  clearJobs(scope = 'completed') {
    const removedIds = [];
    for (const [id, job] of Array.from(this.jobs.entries())) {
      const shouldRemove =
        scope === 'all' ||
        (scope === 'completed' &&
          (job.status === 'completed' || job.status === 'cancelled' || job.status === 'error'));

      if (shouldRemove) {
        const proc = this.processes.get(id);
        if (proc) {
          proc.cancel();
          this.processes.delete(id);
        }
        this.cleanupJobDir(id);
        this.jobs.delete(id);
        removedIds.push(id);
        this.emit('job:removed', { id });
      }
    }
    this.schedulePump();
    this.notifyIdleIfDone();
    return removedIds;
  }

  cleanupJobDir(id) {
    const dir = path.join(DOWNLOADS_DIR, id);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on locked temporary files
    }
  }

  schedulePump() {
    if (this.pumpScheduled) return;
    this.pumpScheduled = true;
    setImmediate(() => {
      this.pumpScheduled = false;
      this.pumpQueue();
    });
  }

  pumpQueue() {
    let runningCount = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'downloading' || job.status === 'converting') {
        runningCount++;
      }
    }

    for (const job of this.jobs.values()) {
      if (runningCount >= this.concurrency) break;
      if (job.status === 'queued') {
        runningCount++;
        this.runJob(job);
      }
    }
  }

  async runJob(job) {
    const outputDir = path.join(DOWNLOADS_DIR, job.id);
    fs.mkdirSync(outputDir, { recursive: true });

    job.status = 'downloading';
    job.progress = 0;
    job.error = null;
    job.updatedAt = Date.now();
    this.emit('job:updated', this.serializeJob(job));

    try {
      const handle = await ytDlpService.startDownload(job, outputDir, {
        onProgress: ({ progress, speed, eta, totalSize }) => {
          const current = this.jobs.get(job.id);
          if (!current || current.status === 'cancelled') return;
          if (progress !== null) current.progress = progress;
          if (speed !== null) current.speed = speed;
          if (eta !== null) current.eta = eta;
          if (totalSize !== null) current.totalSize = totalSize;
          current.updatedAt = Date.now();
          this.emit('job:updated', this.serializeJob(current));
        },
        onStage: (stage) => {
          const current = this.jobs.get(job.id);
          if (!current || current.status === 'cancelled') return;
          if (stage === 'converting' && current.status !== 'converting') {
            current.status = 'converting';
            current.progress = 100;
            current.speed = null;
            current.eta = null;
            current.updatedAt = Date.now();
            this.emit('job:updated', this.serializeJob(current));
          }
        },
        onComplete: ({ filePath, fileName, fileSize }) => {
          this.processes.delete(job.id);
          const current = this.jobs.get(job.id);
          if (!current || current.status === 'cancelled') return;
          current.status = 'completed';
          current.progress = 100;
          current.speed = null;
          current.eta = null;
          current.filePath = filePath;
          current.fileName = fileName;
          current.fileSize = fileSize;
          current.updatedAt = Date.now();
          this.emit('job:updated', this.serializeJob(current));
          this.pruneOldCompletedFiles();
          this.schedulePump();
          this.notifyIdleIfDone();
        },
        onError: (errorMsg) => {
          this.processes.delete(job.id);
          const current = this.jobs.get(job.id);
          if (!current || current.status === 'cancelled') return;
          current.status = 'error';
          current.speed = null;
          current.eta = null;
          current.error = errorMsg;
          current.updatedAt = Date.now();
          this.emit('job:updated', this.serializeJob(current));
          this.schedulePump();
          this.notifyIdleIfDone();
        },
      });

      if (!this.jobs.has(job.id) || job.status === 'cancelled') {
        handle.cancel();
        return;
      }

      this.processes.set(job.id, handle);
    } catch (err) {
      this.processes.delete(job.id);
      const current = this.jobs.get(job.id);
      if (current && current.status !== 'cancelled') {
        current.status = 'error';
        current.error = err.message || 'Erro ao iniciar download.';
        current.updatedAt = Date.now();
        this.emit('job:updated', this.serializeJob(current));
      }
      this.schedulePump();
      this.notifyIdleIfDone();
    }
  }

  /**
   * Stream a ZIP archive of completed files directly to the HTTP response.
   */
  streamZip(res, jobIds) {
    let targets = Array.from(this.jobs.values()).filter(
      (job) => job.status === 'completed' && job.filePath && fs.existsSync(job.filePath)
    );

    if (Array.isArray(jobIds) && jobIds.length > 0) {
      const idSet = new Set(jobIds);
      targets = targets.filter((job) => idSet.has(job.id));
    }

    if (targets.length === 0) {
      return false;
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="tubebatch-downloads.zip"; filename*=UTF-8\'\'tubebatch-downloads.zip'
    );

    const archive = archiver('zip', { store: true });
    archive.on('error', (err) => {
      if (!res.headersSent) {
        res.status(500).json({ error: `Erro ao gerar ZIP: ${err.message}` });
      } else {
        res.destroy(err);
      }
    });

    archive.pipe(res);

    const usedNames = new Set();
    for (const job of targets) {
      const ext = path.extname(job.fileName);
      const base = path.basename(job.fileName, ext);
      let entryName = job.fileName;
      let counter = 2;
      while (usedNames.has(entryName.toLowerCase())) {
        entryName = `${base} (${counter})${ext}`;
        counter++;
      }
      usedNames.add(entryName.toLowerCase());
      archive.file(job.filePath, { name: entryName });
    }

    archive.finalize();
    return true;
  }

  shutdown() {
    for (const proc of this.processes.values()) {
      proc.cancel();
    }
    this.processes.clear();
  }
}

module.exports = new DownloadManager();
