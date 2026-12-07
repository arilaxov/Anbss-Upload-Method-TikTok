import { loadSettings, saveSettings, keyFor, PROVIDERS } from './lib/settings.js';
import { extractAudio } from './lib/audio.js';
import { transcribe } from './lib/transcribe.js';
import { alignWords, buildCaptions, shortTime, toSrt, toVtt, toText } from './lib/captions.js';

const $ = (id) => document.getElementById(id);

const el = {
  engineChip: $('engineChip'),
  engineText: $('engineText'),
  settingsBtn: $('settingsBtn'),
  drop: $('drop'),
  fileInput: $('fileInput'),
  player: $('player'),
  video: $('video'),
  overlayText: $('overlayText'),
  fileName: $('fileName'),
  fileMeta: $('fileMeta'),
  replaceBtn: $('replaceBtn'),
  countChip: $('countChip'),
  language: $('language'),
  caps: $('caps'),
  noPunct: $('noPunct'),
  runBtn: $('runBtn'),
  progress: $('progress'),
  progressText: $('progressText'),
  progressBar: $('progressBar'),
  cancelBtn: $('cancelBtn'),
  notice: $('notice'),
  captions: $('captions'),
  empty: $('empty'),
  exportBar: $('export'),
  copyBtn: $('copyBtn'),
  settings: $('settings'),
  settingsForm: $('settingsForm'),
  providerNote: $('providerNote'),
  apiKey: $('apiKey'),
  toggleKey: $('toggleKey'),
  keyLink: $('keyLink'),
};

const MEDIA_EXT = /\.(mp4|mov|m4v|webm|mkv|mp3|wav|m4a|aac|ogg|oga|flac)$/i;

const state = {
  settings: await loadSettings(),
  file: null,
  url: '',
  audio: null,
  tokens: null,
  captions: [],
  edited: false,
  active: -1,
  controller: null,
  frame: 0,
};

/* ---------------- helpers ---------------- */

function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function clock(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function showNotice(text, kind = 'error') {
  el.notice.textContent = text;
  el.notice.classList.toggle('is-info', kind === 'info');
  el.notice.hidden = !text;
}

function setProgress(value, text) {
  el.progress.hidden = false;
  el.progressBar.style.width = `${Math.round(value * 100)}%`;
  if (text) el.progressText.textContent = text;
}

function styleOptions() {
  const { style, caps, noPunct } = state.settings;
  return { style, caps, noPunct };
}

/* ---------------- engine & settings ---------------- */

function renderEngine() {
  const provider = PROVIDERS[state.settings.provider] || PROVIDERS.groq;
  const ready = Boolean(keyFor(state.settings));
  el.engineChip.classList.toggle('is-ok', ready);
  el.engineChip.classList.toggle('is-warn', !ready);
  el.engineText.textContent = ready ? `${provider.name} · готов` : 'Нужен API-ключ';
}

const keyDraft = {};

function showProvider(id) {
  const provider = PROVIDERS[id];
  el.providerNote.textContent = provider.note;
  el.keyLink.href = provider.keyUrl;
  el.apiKey.placeholder = provider.keyHint;
  el.apiKey.value = keyDraft[id] ?? keyFor(state.settings, id);
}

function openSettings() {
  delete keyDraft.groq;
  delete keyDraft.openai;
  const provider = state.settings.provider;
  el.settingsForm.querySelector(`input[name="provider"][value="${provider}"]`).checked = true;
  showProvider(provider);
  setKeyVisible(false);
  el.settings.returnValue = '';
  el.settings.showModal();
  el.apiKey.focus();
}

function setKeyVisible(visible) {
  el.apiKey.type = visible ? 'text' : 'password';
  el.toggleKey.setAttribute('aria-pressed', String(visible));
  el.toggleKey.setAttribute('aria-label', visible ? 'Скрыть ключ' : 'Показать ключ');
}

el.settingsBtn.addEventListener('click', openSettings);
el.toggleKey.addEventListener('click', () => setKeyVisible(el.apiKey.type === 'password'));

el.settingsForm.addEventListener('change', (event) => {
  if (event.target.name !== 'provider') return;
  const previous = event.target.value === 'groq' ? 'openai' : 'groq';
  keyDraft[previous] = el.apiKey.value;
  showProvider(event.target.value);
});

el.settings.addEventListener('click', (event) => {
  if (event.target === el.settings) el.settings.close('cancel');
});

el.settings.addEventListener('close', async () => {
  if (el.settings.returnValue !== 'save') return;
  const provider = el.settingsForm.querySelector('input[name="provider"]:checked').value;
  keyDraft[provider] = el.apiKey.value.trim();
  const patch = { provider };
  if ('groq' in keyDraft) patch.groqKey = keyDraft.groq.trim();
  if ('openai' in keyDraft) patch.openaiKey = keyDraft.openai.trim();
  state.settings = await saveSettings(patch);
  renderEngine();
  if (keyFor(state.settings) && el.notice.dataset.reason === 'key') showNotice('');
});

/* ---------------- options ---------------- */

function applyOptionsToControls() {
  const s = state.settings;
  el.language.value = s.language;
  document.querySelector(`input[name="style"][value="${s.style}"]`).checked = true;
  el.caps.checked = s.caps;
  el.noPunct.checked = s.noPunct;
}

async function changeOption(patch) {
  if (state.tokens && state.edited && !confirm('Пересобрать субтитры? Ручные правки пропадут.')) {
    applyOptionsToControls();
    return;
  }
  state.settings = await saveSettings(patch);
  if (state.tokens) rebuild();
}

for (const radio of document.querySelectorAll('input[name="style"]')) {
  radio.addEventListener('change', () => changeOption({ style: radio.value }));
}
el.caps.addEventListener('change', () => changeOption({ caps: el.caps.checked }));
el.noPunct.addEventListener('change', () => changeOption({ noPunct: el.noPunct.checked }));

el.language.addEventListener('change', async () => {
  state.settings = await saveSettings({ language: el.language.value });
  updateRunButton();
});

/* ---------------- file ---------------- */

function isMedia(file) {
  return /^(video|audio)\//.test(file.type) || MEDIA_EXT.test(file.name);
}

function setFile(file) {
  if (!file) return;
  if (!isMedia(file)) {
    showNotice('Это не видео и не аудио. Подойдут MP4, MOV, WebM, MP3, WAV, M4A.');
    return;
  }
  if (state.controller) state.controller.abort();
  if (state.url) URL.revokeObjectURL(state.url);

  state.file = file;
  state.url = URL.createObjectURL(file);
  state.audio = null;
  state.tokens = null;
  state.captions = [];
  state.edited = false;
  state.active = -1;

  el.video.src = state.url;
  el.fileName.textContent = file.name;
  el.fileName.title = file.name;
  el.fileMeta.textContent = '—';
  el.drop.hidden = true;
  el.player.hidden = false;
  showNotice('');
  renderCaptions();
  updateRunButton();
}

el.fileInput.addEventListener('change', () => {
  setFile(el.fileInput.files[0]);
  el.fileInput.value = '';
});

el.replaceBtn.addEventListener('click', () => el.fileInput.click());

el.video.addEventListener('loadedmetadata', () => {
  const { duration, videoWidth, videoHeight } = el.video;
  el.fileMeta.textContent = videoWidth ? `${clock(duration)} · ${videoWidth}×${videoHeight}` : clock(duration);
});

// Any file dropped anywhere on the page goes to the studio, never opens in the tab.
let dragDepth = 0;
window.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth += 1;
  el.drop.classList.add('is-over');
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) el.drop.classList.remove('is-over');
});
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  el.drop.classList.remove('is-over');
  if (state.controller) return;
  setFile(event.dataTransfer?.files?.[0]);
});

/* ---------------- run ---------------- */

function updateRunButton() {
  const busy = Boolean(state.controller);
  el.runBtn.disabled = !state.file || busy;
  el.replaceBtn.disabled = busy;
  el.runBtn.textContent = state.tokens ? 'Распознать заново' : 'Создать субтитры';
}

async function run() {
  if (!state.file || state.controller) return;
  const apiKey = keyFor(state.settings);
  if (!apiKey) {
    showNotice('Добавь API-ключ в настройках — без него распознавать речь нечем.');
    el.notice.dataset.reason = 'key';
    openSettings();
    return;
  }

  if (state.edited && !confirm('Распознать заново? Ручные правки пропадут.')) return;

  const controller = new AbortController();
  state.controller = controller;
  showNotice('');
  el.notice.dataset.reason = '';
  updateRunButton();

  try {
    if (!state.audio) {
      setProgress(0.06, 'Извлекаю звук из видео…');
      state.audio = await extractAudio(state.file);
    }
    if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    setProgress(0.22, 'Распознаю речь…');
    const result = await transcribe(state.audio.samples, {
      provider: state.settings.provider,
      apiKey,
      language: state.settings.language,
      signal: controller.signal,
      onChunk: (i, total) => {
        if (total > 1) setProgress(0.22 + (0.7 * i) / total, `Распознаю речь · часть ${i + 1} из ${total}…`);
      },
    });

    setProgress(0.96, 'Собираю субтитры…');
    const tokens = alignWords(result.words, result.segments);
    if (!tokens.length) throw new Error('Речь не распознана. Проверь, что в видео слышно голос, или выбери язык вручную.');

    state.tokens = tokens;
    rebuild();
    setProgress(1, 'Готово');
  } catch (error) {
    if (error.name === 'AbortError') showNotice('Остановлено.', 'info');
    else showNotice(error.message || 'Что-то пошло не так.');
  } finally {
    state.controller = null;
    el.progress.hidden = true;
    el.progressBar.style.width = '0%';
    updateRunButton();
  }
}

el.runBtn.addEventListener('click', run);
el.cancelBtn.addEventListener('click', () => state.controller?.abort());

/* ---------------- captions ---------------- */

function rebuild() {
  state.captions = buildCaptions(state.tokens, styleOptions());
  state.edited = false;
  state.active = -1;
  renderCaptions();
}

const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

function renderCaptions() {
  const list = state.captions;
  el.captions.textContent = '';
  const fragment = document.createDocumentFragment();

  list.forEach((caption, i) => {
    const li = document.createElement('li');
    li.className = 'cap';
    li.dataset.index = String(i);

    const time = document.createElement('button');
    time.type = 'button';
    time.className = 'cap-time';
    time.title = 'Перейти к этому месту';
    time.innerHTML = `<span>${shortTime(caption.start)}</span><small>${shortTime(caption.end)}</small>`;

    const text = document.createElement('textarea');
    text.className = 'cap-text';
    text.rows = 1;
    text.spellcheck = true;
    text.value = caption.text;
    text.setAttribute('aria-label', `Субтитр ${i + 1}`);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn cap-del';
    del.setAttribute('aria-label', `Удалить субтитр ${i + 1}`);
    del.title = 'Удалить';
    del.innerHTML = TRASH;

    li.append(time, text, del);
    fragment.append(li);
  });

  el.captions.append(fragment);
  const n = list.length;
  el.countChip.hidden = !n;
  el.countChip.textContent = `${n} ${plural(n, 'субтитр', 'субтитра', 'субтитров')}`;
  el.empty.hidden = Boolean(n);
  el.exportBar.hidden = !n;
  state.active = -1;
  syncOverlay(true);
}

el.captions.addEventListener('click', (event) => {
  const row = event.target.closest('.cap');
  if (!row) return;
  const index = Number(row.dataset.index);

  if (event.target.closest('.cap-time')) {
    el.video.currentTime = state.captions[index].start + 0.01;
    syncOverlay();
  } else if (event.target.closest('.cap-del')) {
    state.captions.splice(index, 1);
    state.edited = true;
    renderCaptions();
  }
});

el.captions.addEventListener('input', (event) => {
  if (!event.target.classList.contains('cap-text')) return;
  const index = Number(event.target.closest('.cap').dataset.index);
  state.captions[index].text = event.target.value;
  state.edited = true;
  syncOverlay(true);
});

/* ---------------- preview overlay ---------------- */

function findActive(time) {
  const list = state.captions;
  for (let i = 0; i < list.length; i += 1) {
    if (time >= list[i].start && time < list[i].end) return i;
    if (list[i].start > time) break;
  }
  return -1;
}

function highlight(index) {
  if (index === state.active) return;
  el.captions.querySelector('.cap.is-active')?.classList.remove('is-active');
  state.active = index;
  if (index < 0) return;
  const row = el.captions.children[index];
  if (!row) return;
  row.classList.add('is-active');
  if (!el.video.paused && !el.captions.contains(document.activeElement)) {
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function syncOverlay(force = false) {
  const index = findActive(el.video.currentTime);
  const changed = index !== state.active;
  highlight(index);
  if (!changed && !force) return;
  const text = index >= 0 ? state.captions[index].text.trim() : '';
  el.overlayText.textContent = text;
  el.overlayText.classList.toggle('is-on', Boolean(text));
}

function tick() {
  syncOverlay();
  state.frame = el.video.paused ? 0 : requestAnimationFrame(tick);
}

el.video.addEventListener('play', () => { cancelAnimationFrame(state.frame); tick(); });
el.video.addEventListener('seeked', () => syncOverlay());
el.video.addEventListener('timeupdate', () => { if (el.video.paused) syncOverlay(); });

new ResizeObserver(([entry]) => {
  el.video.parentElement.style.setProperty('--frame-w', `${entry.contentRect.width}px`);
}).observe(el.video);

/* ---------------- export ---------------- */

function baseName() {
  return (state.file?.name || 'subtitles').replace(/\.[^.]+$/, '');
}

function download(content, ext, type) {
  // The BOM keeps Cyrillic readable in Premiere and Windows tools.
  const blob = new Blob(['﻿', content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${baseName()}.${ext}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

el.exportBar.addEventListener('click', (event) => {
  const button = event.target.closest('[data-export]');
  if (!button) return;
  const kind = button.dataset.export;
  if (kind === 'srt') download(toSrt(state.captions), 'srt', 'application/x-subrip');
  if (kind === 'vtt') download(toVtt(state.captions), 'vtt', 'text/vtt');
  if (kind === 'txt') download(toText(state.captions), 'txt', 'text/plain');
});

el.copyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(toText(state.captions));
    el.copyBtn.textContent = 'Скопировано';
  } catch {
    el.copyBtn.textContent = 'Не вышло';
  }
  setTimeout(() => { el.copyBtn.textContent = 'Копировать'; }, 1600);
});

/* ---------------- start ---------------- */

window.addEventListener('beforeunload', (event) => {
  if (state.edited || state.controller) event.preventDefault();
});

applyOptionsToControls();
renderEngine();
renderCaptions();
updateRunButton();
if (location.hash === '#settings') openSettings();
