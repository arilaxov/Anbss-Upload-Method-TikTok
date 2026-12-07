// Settings live only on this machine: chrome.storage.local (localStorage outside the extension).

export const PROVIDERS = {
  groq: {
    name: 'Groq',
    endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions',
    model: 'whisper-large-v3',
    keyUrl: 'https://console.groq.com/keys',
    keyHint: 'gsk_…',
    note: 'Бесплатный ключ, Whisper large-v3, очень быстро',
  },
  openai: {
    name: 'OpenAI',
    endpoint: 'https://api.openai.com/v1/audio/transcriptions',
    model: 'whisper-1',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyHint: 'sk-…',
    note: 'Платно, Whisper v2',
  },
};

export const DEFAULTS = {
  provider: 'groq',
  groqKey: '',
  openaiKey: '',
  language: 'auto',
  style: 'short',
  caps: false,
  noPunct: false,
};

const STORE_KEY = 'arilaxSettings';

function hasChromeStorage() {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

export async function loadSettings() {
  if (hasChromeStorage()) {
    const data = await chrome.storage.local.get(STORE_KEY);
    return { ...DEFAULTS, ...(data[STORE_KEY] || {}) };
  }
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function saveSettings(patch) {
  const next = { ...(await loadSettings()), ...patch };
  if (hasChromeStorage()) await chrome.storage.local.set({ [STORE_KEY]: next });
  else localStorage.setItem(STORE_KEY, JSON.stringify(next));
  return next;
}

export function keyFor(settings, provider = settings.provider) {
  return ((provider === 'openai' ? settings.openaiKey : settings.groqKey) || '').trim();
}

export function version() {
  try {
    const manifest = chrome?.runtime?.getManifest?.();
    return manifest?.version_name || manifest?.version || 'dev';
  } catch {
    return 'dev';
  }
}
