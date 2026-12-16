import { audioEffects } from './audio.js';

const status = document.getElementById('preview-message');
const buttons = [...document.querySelectorAll('button[data-sound]')];
const voice = new Map();
let sequence = 0;

void Promise.all([
  audioEffects.loadDefaults(),
  fetch('/api/audio-labels', { credentials: 'same-origin' })
    .then(res => res.ok ? res.json() : {})
    .catch(() => ({}))
]).then(([defaults, labels]) => {
  for (const effect of ['capture', 'captured']) {
    if (!defaults[effect]) {
      voice.set(effect, fetch(`/preview-voices/${effect}.wav`)
        .then(res => res.ok ? res.blob() : null).catch(() => null));
    }
  }
  for (const el of document.querySelectorAll('[data-fallback]')) el.hidden = !!defaults[el.dataset.fallback];
  for (const el of document.querySelectorAll('[data-label]')) {
    const custom = labels?.[el.dataset.label];
    if (custom) el.textContent = custom;
  }
});

for (const button of buttons) {
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', async () => {
    const next = ++sequence;
    void audioEffects.unlock();
    status.textContent = '';
    const effect = button.dataset.sound;
    const stop = button.getAttribute('aria-pressed') === 'true';
    for (const item of buttons) {
      item.setAttribute('aria-pressed', 'false');
      item.textContent = '试听';
    }
    audioEffects.stop();
    if (stop) return;
    button.setAttribute('aria-pressed', 'true');
    button.textContent = '停止';
    try {
      const sample = await voice.get(effect);
      if (next === sequence) await audioEffects.preview(effect, null, sample);
    } catch (error) { if (next === sequence) status.textContent = error.message; }
    finally {
      if (next === sequence) {
        button.setAttribute('aria-pressed', 'false');
        button.textContent = '试听';
      }
    }
  });
}
