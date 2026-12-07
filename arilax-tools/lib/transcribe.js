// Whisper transcription through an OpenAI-compatible endpoint (Groq or OpenAI), chunk by chunk.

import { PROVIDERS } from './settings.js';
import { encodeWav, splitAudio } from './audio.js';

export class ApiError extends Error {}

const MAX_RETRIES = 2;
const MAX_WAIT_SECONDS = 30;

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const id = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(id); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

function messageFor(status, detail) {
  if (status === 401 || status === 403) return 'API-ключ не подошёл. Проверь его в настройках.';
  if (status === 413) return 'Кусок аудио слишком большой для сервиса.';
  if (status === 429) return 'Сервис просит подождать: лимит запросов. Попробуй через минуту.';
  if (status >= 500) return 'Сервис распознавания сейчас не отвечает. Попробуй ещё раз чуть позже.';
  return detail ? `Ошибка сервиса: ${detail}` : `Ошибка сервиса (${status}).`;
}

async function requestChunk(provider, apiKey, wav, { language, prompt, signal }) {
  for (let attempt = 0; ; attempt += 1) {
    const form = new FormData();
    form.append('file', wav, 'audio.wav');
    form.append('model', provider.model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('timestamp_granularities[]', 'segment');
    form.append('temperature', '0');
    if (language && language !== 'auto') form.append('language', language);
    if (prompt) form.append('prompt', prompt);

    let response;
    try {
      response = await fetch(provider.endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal,
      });
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      throw new ApiError('Нет связи с сервисом распознавания. Проверь интернет.');
    }

    if (response.ok) return response.json();

    const retryAfter = Number(response.headers.get('retry-after'));
    if (response.status === 429 && attempt < MAX_RETRIES && retryAfter > 0 && retryAfter <= MAX_WAIT_SECONDS) {
      await sleep(retryAfter * 1000, signal);
      continue;
    }

    let detail = '';
    try { detail = (await response.json())?.error?.message || ''; } catch { /* not JSON */ }
    throw new ApiError(messageFor(response.status, detail));
  }
}

/**
 * @param {Float32Array} samples 16 kHz mono audio
 * @returns {Promise<{ words: Array, segments: Array }>} times in seconds from the start of the file
 */
export async function transcribe(samples, { provider: providerId, apiKey, language, signal, onChunk }) {
  const provider = PROVIDERS[providerId] || PROVIDERS.groq;
  const chunks = splitAudio(samples);
  const words = [];
  const segments = [];
  let prompt = '';

  for (let i = 0; i < chunks.length; i += 1) {
    onChunk?.(i, chunks.length);
    const { start, samples: part } = chunks[i];
    const result = await requestChunk(provider, apiKey, encodeWav(part), { language, prompt, signal });

    for (const s of result.segments || []) segments.push({ start: s.start + start, end: s.end + start, text: s.text });
    for (const w of result.words || []) words.push({ word: w.word, start: w.start + start, end: w.end + start });
    // The tail of the previous chunk keeps spelling and names consistent across the cut.
    prompt = String(result.text || '').slice(-200);
  }

  return { words, segments };
}
