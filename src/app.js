const fs = require('fs');
const path = require('path');
const express = require('express');
const { FORMATS, QUALITY_LABELS, ROOT_DIR } = require('./config');
const ytDlpService = require('./ytDlpService');
const downloadManager = require('./downloadManager');

/**
 * Build an RFC 5987 safe Content-Disposition header for Unicode filenames.
 */
function buildContentDisposition(filename) {
  const safeAscii = filename
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\;\r\n]/g, '_');

  const fallback = safeAscii || 'download';
  const encoded = encodeURIComponent(filename).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Run async tasks with a fixed concurrency limit.
 */
async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

/**
 * Create the configured Express application for local or Netlify Server execution.
 */
function createApp({ serveStatic = true, getWaitUntil = null } = {}) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  if (serveStatic) {
    app.use(express.static(path.join(ROOT_DIR, 'public')));
  }

  function keepAliveForQueue() {
    if (typeof getWaitUntil !== 'function') return;
    const waitUntil = getWaitUntil();
    if (typeof waitUntil === 'function') {
      waitUntil(downloadManager.waitForIdle());
    }
  }

  app.get('/api/health', async (_req, res) => {
    const envInfo = await ytDlpService.getEnvironmentInfo();
    res.json({
      ok: envInfo.ytDlpAvailable && envInfo.ffmpegAvailable,
      ...envInfo,
      settings: downloadManager.getSettings(),
    });
  });

  app.get('/api/formats', (_req, res) => {
    res.json({
      formats: FORMATS,
      qualityLabels: QUALITY_LABELS,
    });
  });

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendEvent = (event, data) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('snapshot', {
      jobs: downloadManager.listJobs(),
      settings: downloadManager.getSettings(),
    });

    const onAdded = (job) => sendEvent('job:added', job);
    const onUpdated = (job) => sendEvent('job:updated', job);
    const onRemoved = (payload) => sendEvent('job:removed', payload);
    const onSettings = (settings) => sendEvent('settings:updated', settings);

    downloadManager.on('job:added', onAdded);
    downloadManager.on('job:updated', onUpdated);
    downloadManager.on('job:removed', onRemoved);
    downloadManager.on('settings:updated', onSettings);

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      downloadManager.off('job:added', onAdded);
      downloadManager.off('job:updated', onUpdated);
      downloadManager.off('job:removed', onRemoved);
      downloadManager.off('settings:updated', onSettings);
    });
  });

  app.post('/api/inspect', async (req, res) => {
    const { text = '', expandPlaylists = false } = req.body || {};
    const { valid, invalid } = ytDlpService.parseUrlsFromText(text);

    if (valid.length === 0) {
      return res.status(400).json({
        error: 'Nenhum link válido do YouTube encontrado.',
        invalid,
      });
    }

    const results = await mapWithConcurrency(valid, 3, async (url) => {
      try {
        const inspected = await ytDlpService.inspectUrl(url, {
          expandPlaylists: Boolean(expandPlaylists),
        });
        return { ok: true, sourceUrl: url, ...inspected };
      } catch (err) {
        return { ok: false, sourceUrl: url, error: err.message };
      }
    });

    const items = [];
    const errors = [];
    for (const result of results) {
      if (result.ok) {
        items.push(...result.items);
      } else {
        errors.push({ url: result.sourceUrl, error: result.error });
      }
    }

    res.json({
      items,
      errors,
      invalid,
    });
  });

  app.get('/api/jobs', (_req, res) => {
    res.json({
      jobs: downloadManager.listJobs(),
      settings: downloadManager.getSettings(),
    });
  });

  app.post('/api/jobs', (req, res) => {
    try {
      const { items, autoStart = true } = req.body || {};
      const jobs = downloadManager.addJobs(items, { autoStart: Boolean(autoStart) });
      if (autoStart) {
        keepAliveForQueue();
      }
      res.status(201).json({ jobs });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.patch('/api/jobs/:id', (req, res) => {
    try {
      const { format, quality } = req.body || {};
      const job = downloadManager.updateJob(req.params.id, { format, quality });
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/jobs/start-all', (_req, res) => {
    const started = downloadManager.startAllReady();
    if (started.length > 0) {
      keepAliveForQueue();
    }
    res.json({ started });
  });

  app.post('/api/jobs/:id/start', (req, res) => {
    try {
      const job = downloadManager.startJob(req.params.id);
      keepAliveForQueue();
      res.json({ job });
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/jobs/:id/cancel', (req, res) => {
    try {
      const job = downloadManager.cancelJob(req.params.id);
      res.json({ job });
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/jobs/:id/retry', (req, res) => {
    try {
      const job = downloadManager.retryJob(req.params.id);
      keepAliveForQueue();
      res.json({ job });
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
  });

  app.delete('/api/jobs/:id', (req, res) => {
    try {
      downloadManager.removeJob(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/jobs/clear', (req, res) => {
    const { scope = 'completed' } = req.body || {};
    const removedIds = downloadManager.clearJobs(scope);
    res.json({ removedIds });
  });

  app.patch('/api/settings', (req, res) => {
    try {
      const { concurrency } = req.body || {};
      const settings = downloadManager.setConcurrency(concurrency);
      res.json({ settings });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/jobs/:id/file', (req, res) => {
    const job = downloadManager.getRawJob(req.params.id);
    if (!job || job.status !== 'completed' || !job.filePath || !fs.existsSync(job.filePath)) {
      return res.status(404).json({ error: 'Arquivo não encontrado ou download não concluído.' });
    }

    const stat = fs.statSync(job.filePath);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Disposition', buildContentDisposition(job.fileName));

    const stream = fs.createReadStream(job.filePath);
    stream.on('error', (err) => {
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      } else {
        res.destroy(err);
      }
    });
    stream.pipe(res);
  });

  app.get('/api/downloads/zip', (req, res) => {
    const idsParam = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = idsParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const started = downloadManager.streamZip(res, ids.length > 0 ? ids : null);
    if (!started) {
      res.status(404).json({ error: 'Nenhum arquivo concluído disponível para compactar.' });
    }
  });

  return app;
}

module.exports = { createApp };
