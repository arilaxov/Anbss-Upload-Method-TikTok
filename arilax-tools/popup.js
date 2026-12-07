import { loadSettings, keyFor, PROVIDERS, version } from './lib/settings.js';

const versionEl = document.getElementById('version');
const engine = document.getElementById('engine');
const engineText = document.getElementById('engineText');

versionEl.textContent = `v${version()}`;

// Open extension pages through the tabs API when it is there (the popup then closes cleanly).
for (const link of document.querySelectorAll('a[target="_blank"]')) {
  link.addEventListener('click', (event) => {
    if (typeof chrome === 'undefined' || !chrome.tabs?.create) return;
    event.preventDefault();
    chrome.tabs.create({ url: chrome.runtime.getURL(link.getAttribute('href')) });
    window.close();
  });
}

const settings = await loadSettings();
const provider = PROVIDERS[settings.provider] || PROVIDERS.groq;
const ready = Boolean(keyFor(settings));
engine.classList.add(ready ? 'is-ok' : 'is-warn');
engineText.textContent = ready ? `${provider.name} · готов` : 'Нужен API-ключ';
