const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const STATUS_LABELS = {
  ready: 'Pronto',
  queued: 'Na fila',
  downloading: 'Baixando',
  converting: 'Convertendo',
  completed: 'Concluído',
  error: 'Erro',
  cancelled: 'Cancelado',
};

const state = {
  formats: {},
  qualityLabels: {},
  selectedCategory: 'audio',
  selectedFormat: 'mp3',
  selectedQuality: '192k',
  filter: 'all',
  jobs: new Map(),
  busyComposer: false,
};

const els = {
  envBadge: document.getElementById('envBadge'),
  envBadgeText: document.getElementById('envBadgeText'),
  concurrencySelect: document.getElementById('concurrencySelect'),
  urlsInput: document.getElementById('urlsInput'),
  dropZone: document.getElementById('dropZone'),
  pasteBtn: document.getElementById('pasteBtn'),
  clearInputBtn: document.getElementById('clearInputBtn'),
  validUrlCount: document.getElementById('validUrlCount'),
  invalidUrlCount: document.getElementById('invalidUrlCount'),
  expandPlaylistsCheckbox: document.getElementById('expandPlaylistsCheckbox'),
  globalQualitySelect: document.getElementById('globalQualitySelect'),
  formatPills: document.getElementById('formatPills'),
  downloadNowBtn: document.getElementById('downloadNowBtn'),
  addToListBtn: document.getElementById('addToListBtn'),
  startReadyBtn: document.getElementById('startReadyBtn'),
  downloadZipBtn: document.getElementById('downloadZipBtn'),
  clearCompletedBtn: document.getElementById('clearCompletedBtn'),
  clearAllBtn: document.getElementById('clearAllBtn'),
  jobsList: document.getElementById('jobsList'),
  emptyState: document.getElementById('emptyState'),
  countAll: document.getElementById('countAll'),
  countActive: document.getElementById('countActive'),
  countCompleted: document.getElementById('countCompleted'),
  countError: document.getElementById('countError'),
  toastContainer: document.getElementById('toastContainer'),
};

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4200);
}

function parseUrlsClient(text) {
  if (!text || !text.trim()) return { valid: [], invalid: [] };
  const tokens = text
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const valid = [];
  const invalid = [];
  const seen = new Set();

  for (const token of tokens) {
    try {
      const parsed = new URL(token);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())
      ) {
        const normalized = parsed.toString();
        if (!seen.has(normalized)) {
          seen.add(normalized);
          valid.push(normalized);
        }
      } else {
        invalid.push(token);
      }
    } catch {
      invalid.push(token);
    }
  }

  return { valid, invalid };
}

function isPlaylistUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.pathname.startsWith('/playlist') || parsed.searchParams.has('list');
  } catch {
    return false;
  }
}

function formatDuration(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Erro HTTP ${response.status}`);
  }
  return data;
}

async function loadHealth() {
  try {
    const health = await apiFetch('/api/health');
    if (health.ok) {
      els.envBadge.className = 'env-badge env-ok';
      els.envBadgeText.textContent = `yt-dlp ${health.ytDlpVersion} • FFmpeg pronto`;
    } else {
      els.envBadge.className = 'env-badge env-err';
      els.envBadgeText.textContent = 'yt-dlp ou FFmpeg ausente';
    }
    if (health.settings && health.settings.concurrency) {
      els.concurrencySelect.value = String(health.settings.concurrency);
    }
  } catch {
    els.envBadge.className = 'env-badge env-err';
    els.envBadgeText.textContent = 'Servidor indisponível';
  }
}

async function loadFormats() {
  const data = await apiFetch('/api/formats');
  state.formats = data.formats || {};
  state.qualityLabels = data.qualityLabels || {};
  renderFormatSelector();
}

function renderFormatSelector() {
  document.querySelectorAll('.cat-tab').forEach((btn) => {
    const active = btn.dataset.category === state.selectedCategory;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const matchingFormats = Object.values(state.formats).filter(
    (f) => f.category === state.selectedCategory
  );

  if (!matchingFormats.some((f) => f.id === state.selectedFormat) && matchingFormats[0]) {
    state.selectedFormat = matchingFormats[0].id;
    state.selectedQuality = matchingFormats[0].defaultQuality;
  }

  els.formatPills.innerHTML = '';
  for (const fmt of matchingFormats) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `format-pill ${fmt.id === state.selectedFormat ? 'active' : ''}`;
    btn.innerHTML = `
      <span class="format-pill-title">${fmt.label}</span>
      <span class="format-pill-desc">${fmt.description}</span>
    `;
    btn.addEventListener('click', () => {
      state.selectedFormat = fmt.id;
      state.selectedQuality = fmt.defaultQuality;
      renderFormatSelector();
    });
    els.formatPills.appendChild(btn);
  }

  const currentSpec = state.formats[state.selectedFormat];
  els.globalQualitySelect.innerHTML = '';
  if (currentSpec) {
    if (!currentSpec.qualities.includes(state.selectedQuality)) {
      state.selectedQuality = currentSpec.defaultQuality;
    }
    for (const q of currentSpec.qualities) {
      const opt = document.createElement('option');
      opt.value = q;
      opt.textContent = state.qualityLabels[q] || q;
      opt.selected = q === state.selectedQuality;
      els.globalQualitySelect.appendChild(opt);
    }
  }
}

function updateUrlCounters() {
  const { valid, invalid } = parseUrlsClient(els.urlsInput.value);
  els.validUrlCount.textContent =
    valid.length === 1 ? '1 link válido' : `${valid.length} links válidos`;

  if (invalid.length > 0) {
    els.invalidUrlCount.classList.remove('hidden');
    els.invalidUrlCount.textContent =
      invalid.length === 1 ? '1 ignorado' : `${invalid.length} ignorados`;
  } else {
    els.invalidUrlCount.classList.add('hidden');
  }

  const hasValid = valid.length > 0 && !state.busyComposer;
  els.downloadNowBtn.disabled = !hasValid;
  els.addToListBtn.disabled = !hasValid;
}

function setComposerBusy(busy, label = null) {
  state.busyComposer = busy;
  els.downloadNowBtn.querySelector('span').textContent =
    busy && label === 'download' ? 'Preparando...' : 'Baixar Agora';
  els.addToListBtn.querySelector('span').textContent =
    busy && label === 'inspect' ? 'Analisando links...' : 'Adicionar à Lista';
  updateUrlCounters();
}

async function handleComposerSubmit(autoStart) {
  const { valid } = parseUrlsClient(els.urlsInput.value);
  if (valid.length === 0) {
    showToast('Cole pelo menos um link válido do YouTube.', 'error');
    return;
  }

  const expandPlaylists = els.expandPlaylistsCheckbox.checked;
  const needsInspect =
    !autoStart ||
    valid.some((url) => {
      try {
        const parsed = new URL(url);
        return (
          parsed.pathname.startsWith('/playlist') ||
          (expandPlaylists && isPlaylistUrl(url))
        );
      } catch {
        return false;
      }
    });

  setComposerBusy(true, autoStart ? 'download' : 'inspect');

  try {
    let itemsToQueue = [];

    if (needsInspect) {
      const inspected = await apiFetch('/api/inspect', {
        method: 'POST',
        body: JSON.stringify({
          text: valid.join('\n'),
          expandPlaylists,
        }),
      });

      if (inspected.errors && inspected.errors.length > 0) {
        showToast(
          `${inspected.errors.length} link(s) falharam na análise: ${inspected.errors[0].error}`,
          'error'
        );
      }

      itemsToQueue = (inspected.items || []).map((item) => ({
        ...item,
        format: state.selectedFormat,
        quality: state.selectedQuality,
      }));
    } else {
      itemsToQueue = valid.map((url) => ({
        url,
        format: state.selectedFormat,
        quality: state.selectedQuality,
      }));
    }

    if (itemsToQueue.length === 0) {
      return;
    }

    await apiFetch('/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ items: itemsToQueue, autoStart }),
    });

    els.urlsInput.value = '';
    updateUrlCounters();
    showToast(
      autoStart
        ? `${itemsToQueue.length} item(ns) adicionado(s) à fila de download!`
        : `${itemsToQueue.length} item(ns) adicionado(s) à lista.`,
      'success'
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setComposerBusy(false);
  }
}

function getFilteredJobs() {
  const all = Array.from(state.jobs.values());
  if (state.filter === 'active') {
    return all.filter((j) =>
      ['ready', 'queued', 'downloading', 'converting'].includes(j.status)
    );
  }
  if (state.filter === 'completed') {
    return all.filter((j) => j.status === 'completed');
  }
  if (state.filter === 'error') {
    return all.filter((j) => j.status === 'error' || j.status === 'cancelled');
  }
  return all;
}

function renderJobs() {
  const all = Array.from(state.jobs.values());
  const readyCount = all.filter((j) => j.status === 'ready').length;
  const activeCount = all.filter((j) =>
    ['ready', 'queued', 'downloading', 'converting'].includes(j.status)
  ).length;
  const completedCount = all.filter((j) => j.status === 'completed').length;
  const errorCount = all.filter(
    (j) => j.status === 'error' || j.status === 'cancelled'
  ).length;

  els.countAll.textContent = String(all.length);
  els.countActive.textContent = String(activeCount);
  els.countCompleted.textContent = String(completedCount);
  els.countError.textContent = String(errorCount);

  els.startReadyBtn.classList.toggle('hidden', readyCount === 0);
  els.downloadZipBtn.classList.toggle('hidden', completedCount < 1);
  els.clearCompletedBtn.classList.toggle('hidden', completedCount + errorCount === 0);
  els.clearAllBtn.classList.toggle('hidden', all.length === 0);

  const visible = getFilteredJobs();
  els.jobsList.innerHTML = '';

  if (visible.length === 0) {
    els.jobsList.appendChild(els.emptyState);
    els.emptyState.classList.remove('hidden');
    return;
  }

  for (const job of visible) {
    els.jobsList.appendChild(buildJobCard(job));
  }
}

function buildJobCard(job) {
  const card = document.createElement('article');
  card.className = `job-card job-card--${job.status}`;
  card.dataset.jobId = job.id;

  const isRunning = job.status === 'downloading' || job.status === 'converting';
  const durationLabel = formatDuration(job.duration);

  const thumbWrap = document.createElement('div');
  thumbWrap.className = 'job-thumb-wrap';
  if (job.thumbnail) {
    const img = document.createElement('img');
    img.className = 'job-thumb';
    img.src = job.thumbnail;
    img.alt = job.title || 'Miniatura';
    img.loading = 'lazy';
    thumbWrap.appendChild(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'job-thumb-placeholder';
    ph.textContent = 'YouTube';
    thumbWrap.appendChild(ph);
  }
  if (durationLabel) {
    const dur = document.createElement('span');
    dur.className = 'job-duration';
    dur.textContent = durationLabel;
    thumbWrap.appendChild(dur);
  }

  const body = document.createElement('div');
  body.className = 'job-body';

  const top = document.createElement('div');
  top.className = 'job-top';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'job-title-wrap';
  const titleEl = document.createElement('h3');
  titleEl.className = 'job-title';
  titleEl.textContent = job.title || job.url;
  titleEl.title = job.title || job.url;

  const subEl = document.createElement('div');
  subEl.className = 'job-sub';
  if (job.channel) {
    const ch = document.createElement('span');
    ch.textContent = job.channel;
    subEl.appendChild(ch);
  }
  const link = document.createElement('a');
  link.href = job.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Abrir no YouTube';
  subEl.appendChild(link);

  titleWrap.appendChild(titleEl);
  titleWrap.appendChild(subEl);

  const statusPill = document.createElement('span');
  statusPill.className = `status-pill status-${job.status}`;
  statusPill.textContent = STATUS_LABELS[job.status] || job.status;

  top.appendChild(titleWrap);
  top.appendChild(statusPill);
  body.appendChild(top);

  const controlsRow = document.createElement('div');
  controlsRow.className = 'job-controls-row';

  const selectors = document.createElement('div');
  selectors.className = 'job-selectors';

  const formatSelect = document.createElement('select');
  formatSelect.disabled = isRunning;
  formatSelect.title = 'Formato de saída';
  for (const fmt of Object.values(state.formats)) {
    const opt = document.createElement('option');
    opt.value = fmt.id;
    opt.textContent = `${fmt.label} (${fmt.category === 'audio' ? 'Áudio' : 'Vídeo'})`;
    opt.selected = fmt.id === job.format;
    formatSelect.appendChild(opt);
  }

  const qualitySelect = document.createElement('select');
  qualitySelect.disabled = isRunning;
  qualitySelect.title = 'Qualidade';
  const jobSpec = state.formats[job.format];
  if (jobSpec) {
    for (const q of jobSpec.qualities) {
      const opt = document.createElement('option');
      opt.value = q;
      opt.textContent = state.qualityLabels[q] || q;
      opt.selected = q === job.quality;
      qualitySelect.appendChild(opt);
    }
  }

  formatSelect.addEventListener('change', async () => {
    try {
      await apiFetch(`/api/jobs/${job.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ format: formatSelect.value }),
      });
    } catch (err) {
      showToast(err.message, 'error');
      renderJobs();
    }
  });

  qualitySelect.addEventListener('change', async () => {
    try {
      await apiFetch(`/api/jobs/${job.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ format: job.format, quality: qualitySelect.value }),
      });
    } catch (err) {
      showToast(err.message, 'error');
      renderJobs();
    }
  });

  selectors.appendChild(formatSelect);
  selectors.appendChild(qualitySelect);

  const actions = document.createElement('div');
  actions.className = 'job-actions';

  if (job.status === 'ready') {
    actions.appendChild(
      makeActionBtn('Iniciar', 'btn btn-primary btn-sm', () =>
        apiFetch(`/api/jobs/${job.id}/start`, { method: 'POST' })
      )
    );
  }

  if (job.status === 'queued' || isRunning) {
    actions.appendChild(
      makeActionBtn('Cancelar', 'btn btn-danger-soft btn-sm', () =>
        apiFetch(`/api/jobs/${job.id}/cancel`, { method: 'POST' })
      )
    );
  }

  if (job.status === 'completed') {
    const dlLink = document.createElement('a');
    dlLink.className = 'btn btn-success btn-sm';
    dlLink.href = `/api/jobs/${job.id}/file`;
    dlLink.textContent = 'Baixar Arquivo';
    actions.appendChild(dlLink);
  }

  if (job.status === 'error' || job.status === 'cancelled') {
    actions.appendChild(
      makeActionBtn('Tentar Novamente', 'btn btn-secondary btn-sm', () =>
        apiFetch(`/api/jobs/${job.id}/retry`, { method: 'POST' })
      )
    );
  }

  actions.appendChild(
    makeActionBtn('Remover', 'btn btn-ghost btn-sm', () =>
      apiFetch(`/api/jobs/${job.id}`, { method: 'DELETE' })
    )
  );

  controlsRow.appendChild(selectors);
  controlsRow.appendChild(actions);
  body.appendChild(controlsRow);

  if (
    job.status === 'downloading' ||
    job.status === 'converting' ||
    job.status === 'completed'
  ) {
    const progressWrap = document.createElement('div');
    progressWrap.className = 'progress-wrap';

    const track = document.createElement('div');
    track.className = 'progress-track';

    const fill = document.createElement('div');
    fill.className = `progress-fill ${
      job.status === 'converting'
        ? 'converting'
        : job.status === 'completed'
        ? 'completed'
        : ''
    }`;
    if (job.status === 'downloading') {
      fill.style.width = `${Math.round(job.progress || 0)}%`;
    }
    track.appendChild(fill);

    const meta = document.createElement('div');
    meta.className = 'progress-meta';
    const leftSpan = document.createElement('span');
    leftSpan.className = 'progress-filename';
    const rightSpan = document.createElement('span');
    rightSpan.className = 'progress-size';

    if (job.status === 'downloading') {
      const pct = `${(job.progress || 0).toFixed(1)}%`;
      const parts = [pct];
      if (job.speed) parts.push(job.speed);
      if (job.eta) parts.push(`ETA ${job.eta}`);
      leftSpan.textContent = parts.join(' • ');
      if (job.totalSize) {
        rightSpan.textContent = job.totalSize;
      }
    } else if (job.status === 'converting') {
      leftSpan.textContent = 'Convertendo e finalizando com FFmpeg...';
    } else if (job.status === 'completed') {
      leftSpan.textContent = job.fileName || 'Arquivo pronto';
      leftSpan.title = job.fileName || '';
      rightSpan.textContent = formatBytes(job.fileSize);
    }

    meta.appendChild(leftSpan);
    if (rightSpan.textContent) {
      meta.appendChild(rightSpan);
    }

    progressWrap.appendChild(track);
    progressWrap.appendChild(meta);
    body.appendChild(progressWrap);
  }

  if (job.status === 'error' && job.error) {
    const errBox = document.createElement('div');
    errBox.className = 'job-error-msg';
    errBox.textContent = job.error;
    body.appendChild(errBox);
  }

  card.appendChild(thumbWrap);
  card.appendChild(body);
  return card;
}

function makeActionBtn(label, className, handler) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await handler();
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });
  return btn;
}

function connectEvents() {
  const source = new EventSource('/api/events');

  source.addEventListener('snapshot', (event) => {
    const data = JSON.parse(event.data);
    state.jobs.clear();
    for (const job of data.jobs || []) {
      state.jobs.set(job.id, job);
    }
    if (data.settings && data.settings.concurrency) {
      els.concurrencySelect.value = String(data.settings.concurrency);
    }
    renderJobs();
  });

  source.addEventListener('job:added', (event) => {
    const job = JSON.parse(event.data);
    state.jobs.set(job.id, job);
    renderJobs();
  });

  source.addEventListener('job:updated', (event) => {
    const job = JSON.parse(event.data);
    state.jobs.set(job.id, job);
    renderJobs();
  });

  source.addEventListener('job:removed', (event) => {
    const { id } = JSON.parse(event.data);
    state.jobs.delete(id);
    renderJobs();
  });

  source.addEventListener('settings:updated', (event) => {
    const settings = JSON.parse(event.data);
    if (settings.concurrency) {
      els.concurrencySelect.value = String(settings.concurrency);
    }
  });
}

function bindEvents() {
  els.urlsInput.addEventListener('input', updateUrlCounters);

  els.pasteBtn.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        els.urlsInput.value = els.urlsInput.value
          ? `${els.urlsInput.value.trimEnd()}\n${text}`
          : text;
        updateUrlCounters();
      }
    } catch {
      showToast('Permita o acesso à área de transferência ou cole com Ctrl+V.', 'error');
    }
  });

  els.clearInputBtn.addEventListener('click', () => {
    els.urlsInput.value = '';
    updateUrlCounters();
  });

  els.dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropZone.classList.add('drag-over');
  });

  els.dropZone.addEventListener('dragleave', () => {
    els.dropZone.classList.remove('drag-over');
  });

  els.dropZone.addEventListener('drop', async (e) => {
    e.preventDefault();
    els.dropZone.classList.remove('drag-over');

    const chunks = [];
    const files = Array.from(e.dataTransfer.files || []);
    for (const file of files) {
      if (file.type.startsWith('text/') || file.name.endsWith('.txt')) {
        chunks.push(await file.text());
      }
    }
    const droppedText = e.dataTransfer.getData('text/plain');
    if (droppedText) {
      chunks.push(droppedText);
    }

    if (chunks.length > 0) {
      const merged = chunks.join('\n').trim();
      els.urlsInput.value = els.urlsInput.value
        ? `${els.urlsInput.value.trimEnd()}\n${merged}`
        : merged;
      updateUrlCounters();
    }
  });

  document.querySelectorAll('.cat-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedCategory = btn.dataset.category;
      renderFormatSelector();
    });
  });

  els.globalQualitySelect.addEventListener('change', () => {
    state.selectedQuality = els.globalQualitySelect.value;
  });

  els.downloadNowBtn.addEventListener('click', () => handleComposerSubmit(true));
  els.addToListBtn.addEventListener('click', () => handleComposerSubmit(false));

  els.concurrencySelect.addEventListener('change', async () => {
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ concurrency: Number(els.concurrencySelect.value) }),
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.querySelectorAll('.filter-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.filter;
      document
        .querySelectorAll('.filter-tab')
        .forEach((b) => b.classList.toggle('active', b === btn));
      renderJobs();
    });
  });

  els.startReadyBtn.addEventListener('click', async () => {
    try {
      await apiFetch('/api/jobs/start-all', { method: 'POST' });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.downloadZipBtn.addEventListener('click', () => {
    window.location.href = '/api/downloads/zip';
  });

  els.clearCompletedBtn.addEventListener('click', async () => {
    try {
      await apiFetch('/api/jobs/clear', {
        method: 'POST',
        body: JSON.stringify({ scope: 'completed' }),
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.clearAllBtn.addEventListener('click', async () => {
    try {
      await apiFetch('/api/jobs/clear', {
        method: 'POST',
        body: JSON.stringify({ scope: 'all' }),
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function init() {
  bindEvents();
  updateUrlCounters();
  await Promise.all([loadHealth(), loadFormats()]);
  connectEvents();
}

init().catch((err) => {
  showToast(err.message || 'Erro ao inicializar o aplicativo.', 'error');
});
