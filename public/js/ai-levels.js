import { api } from './api.js';
import { $, setText } from './dom.js';

const FALLBACK_LEVELS = [
  { id: 'rookie', name: '入门 AI', subtitle: '适合新手练手' },
  { id: 'dorm', name: '标准 AI', subtitle: '攻守平衡' }
];

export function createAiDialog() {
  let levels = FALLBACK_LEVELS;
  let loaded = false;
  let selectedSide = 'red';
  let selectedOpponent = 'friend';
  let modelState = { models: [], loading: false, hasLibrary: false };

  function renderOpponentSelect() {
    const select = $('create-opponent');
    if (!select) return;
    const validValues = new Set([
      'friend',
      ...levels.map((tier) => `ai:${tier.id}`),
      ...modelState.models.map((model) => `model:${model.id}`)
    ]);
    if (!validValues.has(selectedOpponent)) {
      selectedOpponent = 'friend';
    }

    const fragment = document.createDocumentFragment();
    fragment.append(new Option('等待棋友', 'friend'));

    const aiGroup = document.createElement('optgroup');
    aiGroup.label = '默认人机';
    for (const tier of levels) {
      const label = tier.subtitle ? `${tier.name} · ${tier.subtitle}` : tier.name;
      aiGroup.append(new Option(label, `ai:${tier.id}`));
    }
    fragment.append(aiGroup);

    const modelGroup = document.createElement('optgroup');
    modelGroup.label = '我的模型';
    if (modelState.models.length) {
      for (const model of modelState.models) {
        modelGroup.append(new Option(model.name, `model:${model.id}`));
      }
    } else {
      const empty = new Option(modelState.loading ? '正在读取模型…' : '暂无模型', '');
      empty.disabled = true;
      modelGroup.append(empty);
    }
    fragment.append(modelGroup);

    select.replaceChildren(fragment);
    select.value = selectedOpponent;
    renderSelection();
  }

  function renderSelection() {
    const red = selectedSide === 'red';
    $('create-side-red')?.setAttribute('aria-checked', String(red));
    $('create-side-red')?.setAttribute('aria-selected', String(red));
    $('create-side-black')?.setAttribute('aria-checked', String(!red));
    $('create-side-black')?.setAttribute('aria-selected', String(!red));

    const select = $('create-opponent');
    const modeSelect = $('create-mode');
    const mode = modeSelect?.value === 'jujutsu' ? 'jujutsu' : 'classic';
    if (mode === 'jujutsu') {
      selectedOpponent = 'friend';
      if (select) {
        select.value = 'friend';
        select.disabled = true;
      }
    } else {
      if (select) {
        select.disabled = false;
        if (select.value) selectedOpponent = select.value;
      }
    }

    const isFriend = selectedOpponent === 'friend';
    const wagerField = $('create-wager-field');
    const wagerSelect = $('create-wager');
    const controllerSelect = $('create-controller');
    if (wagerField) wagerField.hidden = !isFriend;
    if (!isFriend && wagerSelect) wagerSelect.value = '0';
    const wager = isFriend ? Number(wagerSelect?.value || 0) : 0;
    const humanOnly = wager > 0 || mode === 'jujutsu';
    if (controllerSelect) {
      if (humanOnly) {
        controllerSelect.value = '';
        controllerSelect.disabled = true;
      } else {
        controllerSelect.disabled = false;
      }
    }

    const buttonText = !isFriend ? '开始对局'
      : mode === 'jujutsu' ? (wager > 0 ? `创建娱乐彩头局（${wager} 币）` : '创建娱乐房间')
      : wager > 0 ? `创建彩头局（${wager} 币）` : '创建房间';
    setText('create-start', buttonText);
  }

  async function loadLevels() {
    try {
      const data = await api('/ai-levels');
      if (Array.isArray(data?.levels) && data.levels.length) {
        levels = data.levels.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string');
        loaded = true;
        renderOpponentSelect();
      }
    } catch {
      if (!loaded) renderOpponentSelect();
    }
  }

  function renderModels({ models, loading, hasLibrary }) {
    modelState = { models, loading, hasLibrary };
    renderOpponentSelect();

    const select = $('create-controller');
    if (!select) return;
    const current = select.value;
    select.replaceChildren(new Option('亲自下棋', ''), ...models.map(({ name, id }) => new Option(`模型：${name}`, id)));
    if (!models.length && (loading || hasLibrary)) {
      const empty = new Option(loading ? '正在读取模型…' : '暂无模型', '');
      empty.disabled = true;
      select.add(empty);
    }
    if (models.some(({ id }) => id === current)) select.value = current;
  }

  function setup() {
    renderOpponentSelect();
    $('create-opponent')?.addEventListener('change', () => {
      selectedOpponent = $('create-opponent').value || 'friend';
      renderSelection();
    });
    $('create-mode')?.addEventListener('change', () => {
      renderSelection();
    });
    $('create-wager')?.addEventListener('change', () => {
      renderSelection();
    });
  }

  function getSelection() {
    const selfModelId = $('create-controller')?.value || '';
    if (selectedOpponent.startsWith('ai:')) {
      return {
        color: selectedSide,
        aiLevel: selectedOpponent.slice(3),
        ...(selfModelId ? { modelId: selfModelId } : {})
      };
    }
    if (selectedOpponent.startsWith('model:')) {
      return {
        color: selectedSide,
        opponentModelId: selectedOpponent.slice(6),
        ...(selfModelId ? { modelId: selfModelId } : {})
      };
    }
    const wager = Number($('create-wager')?.value || 0);
    const mode = $('create-mode')?.value === 'jujutsu' ? 'jujutsu' : 'classic';
    const humanOnly = wager > 0 || mode === 'jujutsu';
    return {
      color: selectedSide,
      mode,
      hostKind: humanOnly ? 'human' : (selfModelId ? 'model' : 'human'),
      ...(!humanOnly && selfModelId ? { hostModelId: selfModelId } : {}),
      ...(wager > 0 ? { wager } : {})
    };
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
    getSelection
  };
}
