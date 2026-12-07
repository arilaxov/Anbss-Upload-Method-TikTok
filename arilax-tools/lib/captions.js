// Whisper words + segments -> timed captions -> SRT / VTT / TXT.

export const STYLES = {
  word: { maxWords: 1, maxChars: 22, maxDur: 2, minDur: 0.3 },
  short: { maxWords: 3, maxChars: 22, maxDur: 2.6, minDur: 0.5 },
  phrase: { maxWords: 6, maxChars: 34, maxDur: 4, minDur: 0.7 },
  line: { maxWords: 14, maxChars: 42, maxDur: 6, minDur: 0.9 },
};

const MAX_GAP = 0.8;      // a pause longer than this starts a new caption
const FILL_GAP = 0.4;     // shorter gaps are closed so captions do not blink
const LOOKAHEAD = 8;

const keyOf = (text) => String(text).toLowerCase().normalize('NFKC').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');

function tokensOf(segments) {
  const tokens = [];
  for (const segment of segments) {
    for (const raw of String(segment.text || '').split(/\s+/)) {
      if (!raw) continue;
      const key = keyOf(raw);
      if (!key && tokens.length) tokens[tokens.length - 1].text += ` ${raw}`; // a lone dash or ellipsis
      else if (key) tokens.push({ text: raw, key });
    }
  }
  return tokens;
}

/** Spread a segment's words evenly over its time when the API gave no word timestamps. */
function wordsFromSegments(segments) {
  const words = [];
  for (const segment of segments) {
    const parts = String(segment.text || '').split(/\s+/).filter((p) => keyOf(p));
    const weight = parts.reduce((sum, p) => sum + keyOf(p).length + 1, 0) || 1;
    let t = segment.start;
    for (const part of parts) {
      const dur = ((segment.end - segment.start) * (keyOf(part).length + 1)) / weight;
      words.push({ word: part, start: t, end: t + dur });
      t += dur;
    }
  }
  return words;
}

/**
 * Word timestamps come without punctuation; segment text has it.
 * Walk both in order and give every timed word its punctuated spelling.
 */
export function alignWords(words, segments) {
  const timed = (words && words.length ? words : wordsFromSegments(segments || []))
    .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end));
  const tokens = tokensOf(segments || []);
  const out = [];
  let t = 0;
  let rest = ''; // the unmatched tail of a token that Whisper split into several words

  for (const w of timed) {
    const key = keyOf(w.word);
    if (!key) continue;

    if (rest) {
      if (rest.startsWith(key)) {
        rest = rest.slice(key.length);
        if (out.length) out[out.length - 1].end = w.end;
        if (!rest) t += 1;
        continue;
      }
      rest = '';
      t += 1;
    }

    const token = tokens[t];
    if (token && token.key === key) {
      out.push({ text: token.text, start: w.start, end: w.end });
      t += 1;
      continue;
    }

    if (token && token.key.startsWith(key)) {
      out.push({ text: token.text, start: w.start, end: w.end });
      rest = token.key.slice(key.length);
      continue;
    }

    if (token && key.startsWith(token.key)) {
      let acc = token.key;
      let text = token.text;
      let j = t + 1;
      while (j < tokens.length && acc.length < key.length && key.startsWith(acc + tokens[j].key)) {
        acc += tokens[j].key;
        text += ` ${tokens[j].text}`;
        j += 1;
      }
      if (acc === key) {
        out.push({ text, start: w.start, end: w.end });
        t = j;
        continue;
      }
    }

    // The segment text skipped or reworded something: look a few tokens ahead.
    let found = -1;
    for (let j = t + 1; j < Math.min(tokens.length, t + LOOKAHEAD); j += 1) {
      if (tokens[j].key === key) { found = j; break; }
    }
    if (found >= 0) {
      out.push({ text: tokens[found].text, start: w.start, end: w.end });
      t = found + 1;
      continue;
    }

    out.push({ text: String(w.word).trim(), start: w.start, end: w.end });
  }

  return out;
}

export function formatText(text, { caps = false, noPunct = false } = {}) {
  let value = String(text);
  if (noPunct) {
    value = value
      .replace(/[.,!?…;:«»"“”„()[\]{}¿¡]/g, '')
      .replace(/(^|\s)[-—–]+(?=\s|$)/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  if (caps) value = value.toLocaleUpperCase();
  return value.trim();
}

/** Group timed words into captions for the chosen style. */
export function buildCaptions(tokens, { style = 'short', caps = false, noPunct = false } = {}) {
  const rule = STYLES[style] || STYLES.short;
  const captions = [];
  let cur = null;

  for (const token of tokens) {
    const text = formatText(token.text, { caps, noPunct });
    if (!text) {
      if (cur) cur.end = Math.max(cur.end, token.end);
      continue;
    }

    if (cur) {
      const breakHere =
        cur.words >= rule.maxWords ||
        cur.text.length + 1 + text.length > rule.maxChars ||
        token.start - cur.end > MAX_GAP ||
        token.end - cur.start > rule.maxDur ||
        cur.sentenceEnd ||
        (cur.pause && cur.words >= Math.ceil(rule.maxWords / 2));
      if (breakHere) {
        captions.push(cur);
        cur = null;
      }
    }

    if (!cur) cur = { start: token.start, end: token.end, text, words: 0 };
    else cur.text += ` ${text}`;
    cur.words += 1;
    cur.end = Math.max(cur.end, token.end);
    cur.sentenceEnd = /[.!?…]["»”)]*$/.test(token.text);
    cur.pause = /[,;:—–]["»”)]*$/.test(token.text);
  }
  if (cur) captions.push(cur);

  for (let i = 0; i < captions.length; i += 1) {
    const c = captions[i];
    const next = captions[i + 1];
    const limit = next ? next.start : Infinity;
    if (next && next.start - c.end < FILL_GAP) c.end = next.start;
    if (c.end - c.start < rule.minDur) c.end = Math.min(c.start + rule.minDur, limit);
    if (c.end <= c.start) c.end = c.start + 0.05;
  }

  return captions.map(({ start, end, text }) => ({ start, end, text }));
}

function stamp(seconds, separator) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(ms % 1000, 3)}`;
}

export function shortTime(seconds) {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  return `${m}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

const usable = (captions) => captions.filter((c) => c.text.trim());

export function toSrt(captions) {
  return usable(captions)
    .map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text.trim()}\n`)
    .join('\n');
}

export function toVtt(captions) {
  const body = usable(captions)
    .map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text.trim()}\n`)
    .join('\n');
  return `WEBVTT\n\n${body}`;
}

export function toText(captions) {
  return usable(captions)
    .map((c) => c.text.trim())
    .join(' ')
    .replace(/([.!?…])\s+/g, '$1\n')
    .trim();
}
