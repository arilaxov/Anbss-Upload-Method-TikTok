// Audio track of a video/audio file -> 16 kHz mono PCM -> WAV chunks small enough for the Whisper APIs.

export const SAMPLE_RATE = 16000;
const MAX_CHUNK_SECONDS = 600;      // 10 min = ~19.2 MB of 16-bit WAV, under the 25 MB API limit
const CUT_SEARCH_SECONDS = 30;      // look for the quietest spot in the last 30 s of a chunk
const CUT_WINDOW_SECONDS = 0.3;

export class AudioError extends Error {}

/** Decode the file's audio, resampled to 16 kHz and mixed down to mono. */
export async function extractAudio(file) {
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new AudioError('Не получилось прочитать файл. Возможно, он слишком большой для браузера.');
  }

  let decoded;
  try {
    // decodeAudioData resamples to the context's rate, so the 16 kHz context does the resampling.
    const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    decoded = await ctx.decodeAudioData(bytes);
  } catch {
    throw new AudioError('Не удалось достать звук из этого файла. Подойдут MP4, MOV, WebM или аудио MP3 / WAV / M4A.');
  }

  const channels = decoded.numberOfChannels;
  const mono = new Float32Array(decoded.length);
  for (let c = 0; c < channels; c += 1) {
    const data = decoded.getChannelData(c);
    for (let i = 0; i < data.length; i += 1) mono[i] += data[i] / channels;
  }

  let peak = 0;
  for (let i = 0; i < mono.length; i += 1) {
    const v = Math.abs(mono[i]);
    if (v > peak) peak = v;
  }
  if (!mono.length || peak < 1e-4) throw new AudioError('В этом файле нет звука — распознавать нечего.');

  return { samples: mono, duration: mono.length / SAMPLE_RATE };
}

/** Split long audio at quiet moments. Returns [{ start, samples }] with start in seconds. */
export function splitAudio(samples) {
  const maxLen = MAX_CHUNK_SECONDS * SAMPLE_RATE;
  if (samples.length <= maxLen) return [{ start: 0, samples }];

  const chunks = [];
  const win = Math.round(CUT_WINDOW_SECONDS * SAMPLE_RATE);
  let from = 0;
  while (from < samples.length) {
    if (samples.length - from <= maxLen) {
      chunks.push({ start: from / SAMPLE_RATE, samples: samples.subarray(from) });
      break;
    }
    const searchEnd = from + maxLen;
    const searchStart = searchEnd - CUT_SEARCH_SECONDS * SAMPLE_RATE;
    let cut = searchEnd;
    let quietest = Infinity;
    for (let pos = searchStart; pos + win <= searchEnd; pos += win) {
      let energy = 0;
      for (let i = pos; i < pos + win; i += 4) energy += samples[i] * samples[i];
      if (energy < quietest) {
        quietest = energy;
        cut = pos + Math.round(win / 2);
      }
    }
    chunks.push({ start: from / SAMPLE_RATE, samples: samples.subarray(from, cut) });
    from = cut;
  }
  return chunks;
}

/** 16-bit PCM WAV. */
export function encodeWav(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset, text) => { for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i)); };

  write(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
