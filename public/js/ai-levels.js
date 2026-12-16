import { api } from './api.js';
import { $ } from './dom.js';

const FALLBACK_LEVELS = [
  { id: 'rookie', name: '入门 AI', subtitle: '适合新手练手' },
  { id: 'dorm', name: '标准 AI', subtitle: '攻守平衡' }
];

export function createAiDialog() {
  let levels = FALLBACK_LEVELS;
  let loaded = false;
  let selectedSide = 'red';
  let selectedLevel = 'dorm';

  function renderLevels() {
    const list = $('ai-levels');
    if (!list) return;
    if (!levels.some((tier) => tier.id === selectedLevel)) {
      selectedLevel = levels.some((tier) => tier.id === 'dorm') ? 'dorm' : (levels[0]?.id || 'dorm');
    }
    const items = document.createDocumentFragment();
    for (const tier of levels) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-level-option';
      btn.setAttribute('role', 'radio');
      btn.dataset.level = tier.id;
      btn.setAttribute('aria-checked', String(tier.id === selectedLevel));
      const title = document.createElement('strong');
      title.textContent = tier.name;
      const desc = document.createElement('span');
      desc.textContent = tier.subtitle || '';
      btn.append(title, desc);
      btn.addEventListener('click', () => {
        selectedLevel = tier.id;
        renderSelection();
      });
      items.append(btn);
    }
    list.replaceChildren(items);
  }

  function renderSelection() {
    const red = selectedSide === 'red';
    $('ai-side-red')?.setAttribute('aria-checked', String(red));
    $('ai-side-red')?.setAttribute('aria-selected', String(red));
    $('ai-side-black')?.setAttribute('aria-checked', String(!red));
    $('ai-side-black')?.setAttribute('aria-selected', String(!red));
    for (const btn of document.querySelectorAll('#ai-levels button')) {
      btn.setAttribute('aria-checked', String(btn.dataset.level === selectedLevel));
    }
  }

  async function loadLevels() {
    try {
      const data = await api('/ai-levels');
      if (Array.isArray(data?.levels) && data.levels.length) {
        levels = data.levels.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string');
        loaded = true;
        renderLevels();
        renderSelection();
      }
    } catch {
      if (!loaded) renderLevels();
    }
  }

  function renderModels({ models, loading, hasLibrary }) {
    const select = $('ai-controller');
    if (!select) return;
    const current = select.value;
    select.replaceChildren(new Option('亲自下棋', ''), ...models.map(({ name, id }) => new Option(`模型：${name}`, id)));
    if (!models.length && (loading || hasLibrary)) {
      const empty = new Option(loading ? '正在读取模型…' : '暂无可出战的模型', '');
      empty.disabled = true;
      select.add(empty);
    }
    if (models.some(({ id }) => id === current)) select.value = current;
  }

  function setup() {
    renderLevels();
    renderSelection();
  }

  return {
    setup,
    loadLevels,
    isLoaded: () => loaded,
    render: renderSelection,
    renderModels,
    setSide: (color) => {
      selectedSide = color === 'black' ? 'black' : 'red';
      renderSelection();
    },
    getSelection: () => ({
      color: selectedSide,
      aiLevel: selectedLevel,
      modelId: $('ai-controller')?.value || ''
    })
  };
}
