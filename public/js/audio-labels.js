import { api } from './api.js';

const GENERIC_LABELS = {
  capture: '默认吃子音效',
  captured: '默认被吃音效',
  win: '默认胜利曲目',
  loss: '默认落败曲目',
  background: '默认背景音乐'
};

let labels = {};
let loaded = false;

export async function loadAudioLabels() {
  if (loaded) return labels;
  try {
    const data = await api('/audio-labels');
    if (data && typeof data === 'object') {
      labels = data;
      loaded = true;
    }
  } catch {
    // Fall back to generic labels when unavailable.
  }
  return labels;
}

export function resetAudioLabels() {
  labels = {};
  loaded = false;
}

export function defaultSlotLabel(effect, available) {
  if (!available) return '';
  const custom = labels?.[effect];
  return custom ? `默认 · ${custom}` : (GENERIC_LABELS[effect] || '默认');
}

export function resultTrackLabel(effect, hasCustom) {
  if (hasCustom) return '自定义结算音效';
  const custom = labels?.[effect];
  return custom || (effect === 'win' ? '默认胜利曲目' : '默认落败曲目');
}
