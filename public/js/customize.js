import { audioEffects } from '../audio.js';
import { api, friendly, uploadForm, validCode } from './api.js';
import { defaultSlotLabel } from './audio-labels.js';
import { $, audioElement, dialog, glyphCount, notify, setText, side, svgNS } from './dom.js';
import { BLANK_FACE, FONT_BY_ID, FONT_PRESETS, makePiece, normalizeFace, ROLE_NAMES, ROLES, TIAN, TOU, TRAD } from './pieces.js';

const EFFECTS = { capture: '吃子声', captured: '被吃声' };
const RESULTS = { win: '胜利声', loss: '落败声' };
const MUSIC = { background: '背景音乐' };
const MODEL_NAME_LIMIT = 20;
const MiB = 1024 * 1024;
const storageFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const formatStorage = (bytes) => bytes > 0 && bytes < MiB / 10 ? '<0.1' : storageFormat.format(bytes / MiB);
function formatUploadSpeed(rate) {
  if (rate >= MiB) return storageFormat.format(rate / MiB) + ' MB/s';
  if (rate >= 1024) return storageFormat.format(rate / 1024) + ' KB/s';
  return Math.round(rate) + ' B/s';
}
const rateFormat = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const matchDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
const matchOutcomes = { win: '胜', draw: '和', loss: '负' };
const soundRoleName = (type) => type === 'result' ? '胜负' : type === 'music' ? MUSIC.background : ROLE_NAMES[type];

export function createCustomizeController({ getState, setUser, onRenderAccount, onModelsUpdated, onModelsChanged, onOpenChallenge, onSessionError }) {
  const soundSlots = new Map();
  const stagedSounds = new Map();
  let profileSaving = false;
  let defaultSounds = {};
  let previewSequence = 0;
  let activePreviewKey = null;
  let selectedFontPreset = '';
  let modelLibrary = null;
  let modelLibraryRequest = null;
  let modelSaving = false;
  let uploadController = null;
  let matchHistory = null;
  let achievementsData = null;
  let achievementsLoading = false;
  let achievementsSaving = false;
  let achFilter = 'daily';

  const availableModels = () => (modelLibrary?.models ?? []).filter((model) => !model.archived);

  function formFont() {
    const custom = $('customize-font')?.value.trim() || '';
    return custom || selectedFontPreset;
  }

  function formPieces() {
    return Object.fromEntries(ROLES.map((type) => {
      const value = $(`skin-${type}`).value;
      return [type, value && /^\s$/u.test(value) ? BLANK_FACE : value];
    }));
  }

  function renderPreview() {
    const pieces = formPieces();
    const tou = ROLES.every((type) => pieces[type] === TOU[type]);
    const tian = ROLES.every((type) => pieces[type] === TIAN[type]);
    $('preset-classic').setAttribute('aria-pressed', String(ROLES.every((type) => !pieces[type])));
    $('preset-ppt').setAttribute('aria-pressed', String(tou));
    $('preset-tian').setAttribute('aria-pressed', String(tian));
    for (const type of ROLES) {
      const input = $(`skin-${type}`);
      const invalid = glyphCount(pieces[type]) > 1;
      input.setAttribute('aria-invalid', String(invalid));
      input.title = pieces[type] === BLANK_FACE ? '棋面留白'
        : invalid ? '棋面只能填一个字或表情'
        : type === 'a' && pieces[type] === TOU.a ? '柿子图案' : '';
    }
    const color = tou ? 'black' : 'red';
    const pieceFont = formFont();
    const customFontText = $('customize-font')?.value.trim() || '';
    for (const btn of document.querySelectorAll('#font-presets button')) {
      btn.setAttribute('aria-pressed', String(!customFontText && btn.dataset.fontId === selectedFontPreset));
    }
    $('skin-preview').replaceChildren(...ROLES.map((type) => makePiece({ color, type }, { pieces, pieceFont })));
  }

  function setSkin(preset) {
    for (const type of ROLES) {
      const face = normalizeFace(type, preset[type]);
      $(`skin-${type}`).value = face === BLANK_FACE ? ' ' : (face || '');
    }
    renderPreview();
  }

  function renderSoundSlots() {
    const { user } = getState();
    let validating = false;
    for (const slot of soundSlots.values()) {
      const customId = user?.sounds?.[slot.type]?.[slot.effect];
      const staged = stagedSounds.get(slot.key);
      const theme = defaultSlotLabel(slot.effect, !!defaultSounds[slot.effect]);
      const music = slot.type === 'music';
      const available = staged || (staged === null ? theme : customId || theme);
      slot.state.textContent = slot.validating ? '检查中…'
        : staged ? staged.name
        : staged === null ? (music && !theme ? '将移除自定义曲目' : '将恢复默认')
        : customId ? '自定义'
        : theme || (music ? '未设置' : '默认');
      slot.state.title = staged?.name || '';
      const isPlaying = activePreviewKey === slot.key;
      slot.preview.textContent = isPlaying ? '停止' : '试听';
      slot.preview.setAttribute('aria-pressed', String(isPlaying));
      slot.preview.setAttribute('aria-label', `${isPlaying ? '停止' : '试听'}${slot.label}`);
      validating ||= !!slot.validating;
      slot.input.disabled = !!slot.validating || profileSaving;
      slot.preview.disabled = slot.input.disabled || (music && !available);
      slot.select.setAttribute('aria-disabled', String(slot.input.disabled));
      if (music) {
        slot.clear.textContent = theme ? '恢复默认' : '移除';
        slot.clear.setAttribute('aria-label', theme ? '恢复默认背景音乐' : '移除背景音乐');
      }
      slot.clear.disabled = slot.input.disabled || (!staged && (!customId || staged === null));
    }
    $('customize-save').disabled = validating || profileSaving;
    $('logout').disabled = profileSaving;
  }

  async function selectSound(slot) {
    const file = slot.input.files?.[0];
    slot.input.value = '';
    if (!file) return;
    const request = Symbol();
    slot.validating = request;
    previewSequence++;
    activePreviewKey = null;
    audioEffects.stop();
    renderSoundSlots();
    setText('customize-error', '');
    try {
      const music = slot.type === 'music';
      const audio = await (music ? audioEffects.validateBackground(file) : audioEffects.validateFile(file));
      if (slot.validating === request) stagedSounds.set(slot.key, { audio, name: file.name });
    } catch (error) {
      if (slot.validating === request) setText('customize-error', `${slot.label}：${friendly(error)}`);
    } finally {
      if (slot.validating === request) {
        slot.validating = null;
        renderSoundSlots();
      }
    }
  }

  function setupSoundRole(type) {
    const music = type === 'music';
    const row = audioElement('div', music ? 'piece-audio-row piece-audio-music' : 'piece-audio-row');
    const role = soundRoleName(type);
    row.append(audioElement('b', 'piece-audio-type', role));
    for (const [effect, title] of Object.entries(music ? MUSIC : type === 'result' ? RESULTS : EFFECTS)) {
      const key = `${type}:${effect}`, label = music ? title : `${role}${title}`;
      const group = audioElement('div', 'audio-slot');
      group.dataset.role = type;
      group.dataset.effect = effect;
      const heading = audioElement('span', 'audio-slot-title', title);
      const state = audioElement('span', 'audio-state');
      const actions = audioElement('div', 'audio-actions');
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = music ? '.mp3,.wav,.ogg,.m4a,audio/mpeg,audio/wav,audio/ogg,audio/mp4' : 'audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm,.flac';
      input.setAttribute('aria-label', `为${label}选文件`);
      const select = audioElement('label', 'button button-secondary audio-choose', '选文件');
      select.append(input);
      const preview = audioElement('button', 'button button-secondary audio-preview', '试听');
      const clear = audioElement('button', 'button button-secondary audio-clear', '恢复默认');
      preview.setAttribute('aria-label', `试听${label}`);
      preview.setAttribute('aria-pressed', 'false');
      clear.setAttribute('aria-label', `恢复${label}默认`);
      const slot = { type, effect, title, key, label, state, select, preview, clear, input, validating: null };
      soundSlots.set(key, slot);
      input.addEventListener('change', () => void selectSound(slot));
      preview.addEventListener('click', async () => {
        const { user } = getState();
        const next = ++previewSequence;
        const stopping = activePreviewKey === key;
        audioEffects.stop();
        activePreviewKey = null;
        renderSoundSlots();
        if (stopping) return;
        activePreviewKey = key;
        renderSoundSlots();
        setText('customize-error', '');
        const staged = stagedSounds.get(key);
        try {
          await audioEffects.preview(effect, stagedSounds.has(key) ? null : user?.sounds?.[type]?.[effect], staged?.audio);
        } catch (error) {
          if (next === previewSequence) setText('customize-error', friendly(error));
        } finally {
          if (next === previewSequence && activePreviewKey === key) {
            activePreviewKey = null;
            renderSoundSlots();
          }
        }
      });
      clear.addEventListener('click', () => {
        const { user } = getState();
        previewSequence++;
        activePreviewKey = null;
        audioEffects.stop();
        if (user?.sounds?.[type]?.[effect]) stagedSounds.set(key, null);
        else stagedSounds.delete(key);
        setText('customize-error', '');
        renderSoundSlots();
      });
      actions.append(select, preview, clear);
      if (!music) group.append(heading);
      group.append(state, actions);
      row.append(group);
    }
    $('piece-audio-fields').append(row);
  }

  function setup() {
    for (const type of ROLES) {
      const wrapper = document.createElement('label');
      wrapper.className = 'piece-field';
      const role = document.createElement('span');
      role.className = 'piece-role';
      role.textContent = ROLE_NAMES[type];
      const input = document.createElement('input');
      input.type = 'text';
      input.name = type;
      input.id = `skin-${type}`;
      input.placeholder = TRAD.red[type];
      input.maxLength = 64;
      input.autocomplete = 'off';
      input.addEventListener('input', renderPreview);
      wrapper.append(role, input);
      $('piece-fields').append(wrapper);
      setupSoundRole(type);
    }
    setupSoundRole('result');
    setupSoundRole('music');
    const fontGroup = $('font-presets');
    if (fontGroup) {
      for (const preset of FONT_PRESETS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'button button-secondary';
        btn.dataset.fontId = preset.id;
        btn.textContent = preset.label;
        if (preset.family) btn.style.fontFamily = preset.family;
        btn.setAttribute('aria-pressed', String(preset.id === ''));
        btn.addEventListener('click', () => {
          selectedFontPreset = preset.id;
          $('customize-font').value = '';
          renderPreview();
        });
        fontGroup.append(btn);
      }
    }
    $('customize-font')?.addEventListener('input', renderPreview);
  }

  function matchHistoryRow(match) {
    const isChallenge = match.kind === 'challenge' && match.challengeId;
    const row = audioElement('li', 'match-history-item');
    const link = audioElement('a', 'match-history-link');
    link.href = isChallenge ? `/?challenge=${match.challengeId}` : `/?room=${match.code}&replay=1`;
    if (isChallenge) link.dataset.challengeId = match.challengeId;
    link.title = isChallenge ? `点击复盘打榜${match.score ? `（${match.score.replace(':', ' : ')}）` : ''}` : '点击复盘棋局';

    const result = audioElement('span', 'match-history-result', matchOutcomes[match.outcome]);
    result.dataset.outcome = match.outcome;

    const sideTag = audioElement(
      'span',
      'match-history-side',
      isChallenge ? '打榜' : match.color === 'red' ? '执红' : '执黑'
    );
    sideTag.dataset.side = isChallenge ? 'challenge' : match.color;

    const selfName = match.model || getState().user?.displayName || '自己';
    const selfCell = audioElement('span', 'match-history-self', selfName);
    if (match.model) selfCell.dataset.kind = 'model';
    selfCell.title = match.model ? `己方模型：${match.model}` : `己方：${selfName}`;

    const oppName = match.opponent || '对手未登记';
    const oppCell = audioElement('span', 'match-history-opponent', oppName);
    oppCell.title = `对手：${oppName}`;

    let timeNode;
    if (Number.isFinite(match.finishedAt)) {
      const date = new Date(match.finishedAt);
      if (!Number.isNaN(+date)) {
        timeNode = audioElement('time', 'match-history-date', matchDate.format(date));
        timeNode.dateTime = date.toISOString();
      }
    }
    if (!timeNode) timeNode = audioElement('span', 'match-history-date', '—');

    const arrow = document.createElementNS(svgNS, 'svg');
    arrow.setAttribute('class', 'icon match-history-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(svgNS, 'use');
    use.setAttribute('href', '#i-arrow');
    arrow.append(use);

    link.append(result, sideTag, selfCell, oppCell, timeNode, arrow);
    row.append(link);
    return row;
  }

  function updateMatchHistoryPages() {
    const state = matchHistory;
    const page = state?.pages[state.page];
    $('match-history-pages').hidden = !page?.matches.length;
    $('match-history-prev').disabled = !state?.page || state.loading;
    $('match-history-next').disabled = !page?.next || state.loading;
    $('match-history-retry').hidden = state?.retry == null;
    setText('match-history-page', page ? `第 ${state.page + 1} 页` : '');
  }

  async function loadMatchHistory(target = 0, { focusNew = false } = {}) {
    const { user } = getState();
    const state = matchHistory;
    if (!user || !state || state.loading || target < 0 || (target && !state.cursors[target])) return;
    if (state.pages[target] && target === state.page && state.retry == null) return;
    const needsFetch = !state.pages[target];
    state.loading = needsFetch;
    state.retry = null;
    if (needsFetch) {
      updateMatchHistoryPages();
      setText('match-history-message', '正在读取战绩…');
    }
    try {
      if (needsFetch) {
        const query = target ? `?${new URLSearchParams({ before: state.cursors[target] })}` : '';
        const { matches, next } = await api(`/history${query}`);
        if (matchHistory !== state) return;
        const valid = matches.filter((match) => (
          (validCode(match.code) || (match.kind === 'challenge' && typeof match.challengeId === 'string' && /^[a-f0-9]{24}$/.test(match.challengeId)))
          && Object.hasOwn(matchOutcomes, match.outcome)
        )).slice(0, 10);
        state.pages[target] = { matches: valid, next: typeof next === 'string' && next ? next : null };
        if (state.pages[target].next) state.cursors[target + 1] = state.pages[target].next;
      }
      state.page = target;
      const rows = state.pages[target].matches.map(matchHistoryRow);
      $('match-history-head').hidden = !rows.length;
      $('match-history-list').replaceChildren(...rows);
      setText('match-history-message', rows.length ? '' : '还没有已结束的对局。');
      if (focusNew && rows.length) rows[0].firstElementChild.focus();
    } catch (error) {
      if (matchHistory !== state || onSessionError(error)) return;
      state.retry = target;
      setText('match-history-message', '暂时无法读取战绩。');
    } finally {
      if (matchHistory === state) {
        state.loading = false;
        updateMatchHistoryPages();
        if (state.restore && state.pages[0]) {
          const page = state.restore;
          state.restore = 0;
          if (state.pages[0].next) void loadMatchHistory(page);
        }
      }
    }
  }

  function openMatchHistory({ restorePosition = false } = {}) {
    const { user } = getState();
    if (!user || matchHistory || !$('customize-dialog').open) return;
    const saved = restorePosition ? history.state?.matchHistory : null;
    const cursors = Array.isArray(saved?.cursors) && saved.cursors.every((cursor) => typeof cursor === 'string') ? saved.cursors : [];
    const restore = Number.isInteger(saved?.page) && saved.page > 0 && saved.page <= cursors.length ? saved.page : 0;
    matchHistory = { loading: false, pages: [], page: 0, retry: null, cursors: [null, ...cursors], restore };
    $('match-history-head').hidden = true;
    $('match-history-list').replaceChildren();
    setText('match-history-message', '');
    updateMatchHistoryPages();
    void loadMatchHistory();
  }

  function invalidateMatchHistory() {
    matchHistory = null;
    if (history.state?.matchHistory) history.replaceState({ ...history.state, matchHistory: null }, '');
    if ($('history-settings').open) openMatchHistory();
  }

  function editModelName(model, item, title, actions) {
    setText('models-error', '');
    setText('models-message', '');
    const editor = audioElement('form', 'model-edit-row field');
    const input = audioElement('input', 'model-edit-input');
    input.value = model.name;
    input.setAttribute('aria-label', `模型「${model.name}」的新名称`);
    const save = audioElement('button', 'button button-primary', '保存');
    save.type = 'submit';
    const cancel = audioElement('button', 'button button-secondary', '取消');
    const error = audioElement('p', 'form-error model-edit-error');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const restore = () => {
      editor.remove();
      title.hidden = actions.hidden = false;
      actions.querySelector('.model-rename').focus({ preventScroll: true });
    };
    cancel.addEventListener('click', restore);
    editor.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        restore();
      }
    });
    editor.addEventListener('submit', (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name || glyphCount(name) > MODEL_NAME_LIMIT) {
        error.textContent = `请输入模型名称，最多 ${MODEL_NAME_LIMIT} 个字。`;
        error.hidden = false;
        input.focus();
        return;
      }
      if (name === model.name) return restore();
      void saveModelChange(() => api(`/models/${model.id}`, 'PATCH', { name }), '模型名称已更新。', { modelId: model.id });
    });
    title.hidden = actions.hidden = true;
    editor.append(input, save, cancel, error);
    item.prepend(editor);
    input.select();
  }

  function renderModelLibrary() {
    const panel = $('models-list');
    const items = modelLibrary?.models ?? [];
    const { limit = 5, usedBytes = 0, maxStorageBytes = 256 * MiB } = modelLibrary || {};
    setText('models-count', modelLibrary ? items.length + ' / ' + limit : '—');
    setText('models-storage', modelLibrary ? formatStorage(usedBytes) + ' / ' + formatStorage(maxStorageBytes) + ' MB' : '—');
    const countBar = $('model-count-progress'), storageBar = $('model-storage-progress');
    countBar.max = limit;
    countBar.value = items.length;
    storageBar.max = maxStorageBytes;
    storageBar.value = usedBytes;
    $('model-upload').disabled = modelSaving || !!modelLibraryRequest || !modelLibrary || items.length >= limit || usedBytes >= maxStorageBytes;
    if (!items.length) {
      const status = modelLibraryRequest ? '正在读取模型…' : modelLibrary ? '还没有上传模型。' : '';
      panel.replaceChildren(...(status ? [audioElement('p', 'settings-note model-empty', status)] : []));
    } else {
      panel.replaceChildren(...items.map((model) => {
        const item = audioElement('section', 'model-item');
        const title = audioElement('h3', 'model-title', model.name);
        if (model.modelNo != null) {
          title.append(audioElement('span', 'model-arch-tag', `#${model.modelNo}`));
        }
        if (model.archived) {
          title.append(audioElement('small', 'settings-note', '（已归档）'));
        } else if (model.architecture) {
          const archLabel = model.architecture === 'custom-graph-v1' ? '自定义' : model.architecture;
          title.append(audioElement('span', 'model-arch-tag', archLabel));
        }
        const actions = audioElement('div', 'model-actions');
        const rename = audioElement('button', 'button button-secondary model-rename', '重命名');
        rename.disabled = modelSaving || !!modelLibraryRequest;
        rename.dataset.modelId = model.id;
        rename.setAttribute('aria-label', `重命名模型 ${model.name}`);
        rename.addEventListener('click', () => editModelName(model, item, title, actions));
        const isListed = model.rating ? model.rating.enrolled : model.rank != null;
        const listingAction = audioElement(
          'button',
          `button button-secondary model-${isListed ? 'unlist' : 'enroll'}`,
          isListed ? '下架' : model.rating ? '报名' : '加入榜尾'
        );
        listingAction.type = 'button';
        listingAction.disabled = modelSaving || !!modelLibraryRequest || model.rating?.eligible === false;
        if (model.rating?.eligible === false) listingAction.title = '重新上传架构与权重后可报名';
        listingAction.dataset.modelId = model.id;
        listingAction.setAttribute('aria-label', isListed
          ? `将模型 ${model.name} 从排行榜下架`
          : model.rating ? `为模型 ${model.name} 报名` : `将模型 ${model.name} 加入排行榜榜尾`);
        listingAction.addEventListener('click', () => void (isListed ? unlistModel(model) : enrollModel(model)));
        actions.append(rename, listingAction);
        const remove = audioElement('button', 'button button-secondary model-remove', '删除');
        remove.type = 'button';
        remove.disabled = modelSaving || !!modelLibraryRequest;
        remove.dataset.modelId = model.id;
        remove.setAttribute('aria-label', `删除模型 ${model.name}`);
        remove.addEventListener('click', () => void deleteModel(model));
        const stats = audioElement('div', 'model-stats');
        for (const color of ['red', 'black']) {
          const { wins, draws, losses } = model.stats[color];
          const total = wins + draws + losses;
          const rate = total ? rateFormat.format(wins / total) : '—';
          const item = audioElement('span', 'model-stat-item');
          item.append(
            audioElement('strong', `model-stat-side ${color}`, side(color)),
            audioElement('span', 'model-stat-text', `${wins}胜·${draws}和·${losses}负 · 胜率 ${rate}`)
          );
          stats.append(item);
        }
        actions.append(remove);
        item.append(title, actions, stats);
        return item;
      }));
    }
    onModelsUpdated();
  }

  async function loadModelLibrary() {
    if (modelLibraryRequest) return modelLibraryRequest;
    const { user } = getState();
    const id = user?.id;
    if (!id) return;
    const request = (async () => {
      try {
        const data = await api('/models');
        if (getState().user?.id === id && modelLibraryRequest === request) modelLibrary = data;
      } finally {
        if (modelLibraryRequest === request) {
          modelLibraryRequest = null;
          renderModelLibrary();
        }
      }
    })();
    modelLibraryRequest = request;
    renderModelLibrary();
    return request;
  }

  async function saveModelChange(operation, message, { modelId, removing = false } = {}) {
    const { user } = getState();
    if (!user || modelSaving || modelLibraryRequest) return;
    const id = user.id;
    modelSaving = true;
    setText('models-error', '');
    setText('models-message', '');
    renderModelLibrary();
    try {
      const data = await operation();
      if (getState().user?.id !== id) return;
      modelLibrary = data;
      if (removing) invalidateMatchHistory();
      if (!modelId) $('model-form').reset();
      onModelsChanged();
      setText('models-message', message);
    } catch (error) {
      if (error?.name !== 'AbortError' && getState().user?.id === id && !onSessionError(error)) setText('models-error', friendly(error));
    } finally {
      modelSaving = false;
      renderModelLibrary();
      if (modelId && $('models-dialog').open) {
        const button = $('models-list').querySelector(`[data-model-id="${modelId}"]`);
        (button ?? $('model-name')).focus({ preventScroll: true });
      }
    }
  }

  async function uploadWithProgress(path, form) {
    const modal = $('model-upload-dialog');
    const progress = $('model-upload-progress');
    const cancel = $('model-upload-cancel');
    const controller = uploadController = new AbortController();
    let loaded = 0, sampled = 0, lastSample = performance.now(), sent = false;
    const sample = () => {
      if (sent) return;
      const now = performance.now();
      const elapsed = (now - lastSample) / 1000;
      if (elapsed < 0.2) return;
      setText('model-upload-speed', formatUploadSpeed((loaded - sampled) / elapsed));
      sampled = loaded;
      lastSample = now;
    };
    progress.max = 1;
    progress.value = 0;
    cancel.disabled = false;
    setText('model-upload-percent', '0%');
    setText('model-upload-phase', '正在上传文件');
    setText('model-upload-speed', '0 B/s');
    modal.showModal();
    const timer = setInterval(sample, 600);
    const requestCancel = (event) => {
      event.preventDefault();
      if (!sent) controller.abort();
    };
    modal.addEventListener('cancel', requestCancel);
    cancel.addEventListener('click', requestCancel);
    try {
      return await uploadForm(path, form, {
        signal: controller.signal,
        onProgress: (event) => {
          loaded = event.loaded;
          if (event.lengthComputable && event.total) {
            const received = event.loaded / event.total;
            progress.value = received;
            setText('model-upload-percent', Math.floor(received * 100) + '%');
          }
        },
        onSent: () => {
          sent = true;
          progress.value = 1;
          cancel.disabled = true;
          setText('model-upload-percent', '100%');
          setText('model-upload-phase', '正在校验模型');
          setText('model-upload-speed', '—');
        }
      });
    } finally {
      clearInterval(timer);
      uploadController = null;
      modal.removeEventListener('cancel', requestCancel);
      cancel.removeEventListener('click', requestCancel);
      modal.close();
    }
  }

  async function uploadModel(event) {
    event.preventDefault();
    if (!modelLibrary || modelSaving) return;
    const name = $('model-name').value.trim();
    const spec = $('model-spec-file').files[0];
    const weights = $('model-file').files[0];
    const { maxSpecBytes, maxBytes, usedBytes, maxStorageBytes, limit } = modelLibrary;
    if (!name || glyphCount(name) > MODEL_NAME_LIMIT) {
      setText('models-error', '请输入模型名称，最多 ' + MODEL_NAME_LIMIT + ' 个字。');
      $('model-name').focus();
      return;
    }
    if (!spec?.size || !spec.name.toLowerCase().endsWith('.json') || spec.size > maxSpecBytes) {
      setText('models-error', '请选择不超过 256 KB 的 .json 架构文件。');
      $('model-spec-file').focus();
      return;
    }
    if (!weights?.size || !weights.name.toLowerCase().endsWith('.npz') || weights.size > maxBytes) {
      setText('models-error', '请选择不超过 ' + formatStorage(maxBytes) + ' MB 的 .npz 权重文件。');
      $('model-file').focus();
      return;
    }
    if (modelLibrary.models.length >= limit || usedBytes + spec.size + weights.size > maxStorageBytes) {
      setText('models-error', '模型名额或存储空间不足，请先删除不用的模型。');
      return;
    }
    const form = new FormData();
    form.append('spec', spec);
    form.append('weights', weights);
    const query = new URLSearchParams({ name });
    await saveModelChange(() => uploadWithProgress('/models?' + query, form), '模型已上传。');
  }

  async function deleteModel(model) {
    const extra = model.rating
      ? '该模型会从排行榜和模型大厅移除；重新上传相同权重会作为新模型重新定级，历史对局记录和回放会保留。'
      : '该模型会从模型大厅移除；历史记录和回放会保留。';
    if (!window.confirm(`删除模型「${model.name}」？\n\n${extra}`)) return;
    await saveModelChange(() => api(`/models/${model.id}`, 'DELETE'), '模型已删除，历史对局记录和回放已保留。', { modelId: model.id, removing: true });
  }

  async function unlistModel(model) {
    const listingNote = model.rating ? '该模型将从排行榜消失，保留模型文件与已有记录，重新报名后可恢复上榜。' : '模型及历史战绩会保留；重新加入榜单时将排到榜尾。';
    if (!window.confirm(`将模型「${model.name}」从排行榜下架？\n\n${listingNote}`)) return;
    await saveModelChange(
      () => api('/leaderboard/withdraw', 'POST', { modelId: model.id }),
      '模型已从排行榜下架。',
      { modelId: model.id }
    );
  }

  async function enrollModel(model) {
    await saveModelChange(async () => {
      await api('/leaderboard/enroll', 'POST', { modelId: model.id });
      return api('/models');
    }, model.rating ? '模型已报名。' : '模型已加入排行榜榜尾。', { modelId: model.id });
  }

  function openModels() {
    const { user, view } = getState();
    if (!user || view !== 'leaderboard') return;
    setText('models-error', '');
    setText('models-message', '');
    dialog('models-dialog');
    void loadModelLibrary().catch((error) => {
      if ($('models-dialog').open && !onSessionError(error)) setText('models-error', friendly(error));
    });
  }

  async function saveSkin(event) {
    event.preventDefault();
    const { user } = getState();
    if (!user || profileSaving || [...soundSlots.values()].some((slot) => slot.validating)) return;
    const body = {
      displayName: $('customize-name').value.trim(),
      riverName: $('customize-river').value.trim(),
      pieces: formPieces(),
      pieceFont: formFont()
    };
    const invalid = ROLES.find((type) => glyphCount(body.pieces[type]) > 1);
    if (invalid) {
      setText('customize-error', `${ROLE_NAMES[invalid]}的棋面只能填一个字或表情`);
      $('piece-settings').open = true;
      $(`skin-${invalid}`).focus();
      return;
    }
    profileSaving = true;
    renderSoundSlots();
    setText('customize-error', '');
    let savedProfile = false;
    try {
      setUser((await api('/profile', 'PATCH', body)).user);
      savedProfile = true;
      for (const [key, sound] of stagedSounds) {
        const { type, effect } = soundSlots.get(key);
        const query = new URLSearchParams({ role: type, effect });
        const response = await api(`/sounds?${query}`, sound ? 'POST' : 'DELETE', sound?.audio, sound?.audio?.type);
        setUser(response?.user || (await api('/me')).user);
        stagedSounds.delete(key);
      }
      onRenderAccount();
      $('customize-dialog').close();
      notify('个人资料已保存');
    } catch (error) {
      if (onSessionError(error)) return;
      if (savedProfile) onRenderAccount();
      setText('customize-error', `${savedProfile ? '部分音效未保存：' : ''}${friendly(error)}`);
    } finally {
      profileSaving = false;
      renderSoundSlots();
    }
  }

  function open({ records = false } = {}) {
    const { user, view } = getState();
    if (!user || view !== 'lobby') return;
    $('piece-settings').open = false;
    $('history-settings').open = records;
    $('customize-name').value = user.displayName || '';
    $('customize-river').value = user.riverName || '';
    const savedFont = user.pieceFont || '';
    if (Object.hasOwn(FONT_BY_ID, savedFont)) {
      selectedFontPreset = savedFont;
      $('customize-font').value = '';
    } else {
      selectedFontPreset = '';
      $('customize-font').value = savedFont;
    }
    setSkin(user.pieces || {});
    stagedSounds.clear();
    previewSequence++;
    activePreviewKey = null;
    for (const slot of soundSlots.values()) slot.validating = null;
    renderSoundSlots();
    onRenderAccount();
    setText('customize-error', '');
    dialog('customize-dialog');
    if (records) {
      $('audio-settings').open = false;
      const summary = $('history-settings').querySelector('summary');
      summary.focus({ preventScroll: true });
      summary.scrollIntoView({ block: 'center' });
      openMatchHistory({ restorePosition: true });
    }
    void loadAchievements({ silent: true });
  }

  function renderAchievements() {
    const data = achievementsData;
    const container = $('achievements-list');
    const filtersEl = $('ach-filters');
    if (!container) return;
    if (!data) {
      setText('achievements-count', '');
      container.replaceChildren(...(achievementsLoading ? [audioElement('p', 'settings-note', '正在读取成就…')] : []));
      return;
    }
    const unlockedSet = new Set(Object.keys(data.unlocked || {}));
    const pinnedList = data.pinned || [];
    const pinnedSet = new Set(pinnedList);
    const maxPinned = data.maxPinned || 3;
    const grandId = data.grandAchievementId || 'all_achievements';
    const regularGroups = (data.groups || []).filter((g) => g.id !== 'grand');
    const validTabs = new Set([...regularGroups.map((g) => g.id), 'unlocked']);
    if (!validTabs.has(achFilter)) achFilter = regularGroups[0]?.id || 'unlocked';

    setText('achievements-count', `${unlockedSet.size} / ${data.catalog.length}`);
    setText('ach-pinned-hint', `名片展示 ${pinnedList.length} / ${maxPinned}`);

    if (filtersEl) {
      const tabs = [
        ...regularGroups.map((g) => {
          const allIn = data.catalog.filter((a) => a.group === g.id);
          const doneIn = allIn.filter((a) => unlockedSet.has(a.id)).length;
          return { id: g.id, label: g.label, count: `${doneIn}/${allIn.length}` };
        }),
        { id: 'unlocked', label: '已解锁', count: String(unlockedSet.size) }
      ];
      filtersEl.replaceChildren(...tabs.map((tab) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ach-tab-btn';
        btn.dataset.achFilter = tab.id;
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(tab.id === achFilter));
        btn.append(
          audioElement('span', '', tab.label),
          audioElement('span', 'ach-tab-count', tab.count)
        );
        return btn;
      }));
    }

    renderGrandSealBox(data, unlockedSet);

    const items = achFilter === 'unlocked'
      ? data.catalog.filter((a) => unlockedSet.has(a.id))
      : data.catalog.filter((a) => a.group === achFilter && a.id !== grandId);

    if (!items.length) {
      container.replaceChildren(audioElement('p', 'ach-empty', '还没有已解锁的成就'));
      return;
    }

    // Sort unlocked items first within each tab for effortless scanning
    const sorted = [...items].sort((a, b) => Number(unlockedSet.has(b.id)) - Number(unlockedSet.has(a.id)));
    const grid = audioElement('div', 'ach-grid');
    for (const item of sorted) {
      const isUnlocked = unlockedSet.has(item.id);
      const isPinned = pinnedSet.has(item.id);
      const card = document.createElement(isUnlocked ? 'label' : 'div');
      card.className = `ach-card${isUnlocked ? ' is-unlocked' : ' is-locked'}${isPinned ? ' is-pinned' : ''}`;

      const prog = data.progress?.[item.id] || { current: isUnlocked ? 1 : 0, target: 1 };
      const body = audioElement('div', 'ach-card-body');
      const head = audioElement('div', 'ach-card-head');
      head.append(audioElement('strong', 'ach-name', item.name));

      if (isUnlocked) {
        const pinWrap = audioElement('span', 'ach-pin-toggle');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = isPinned;
        checkbox.disabled = achievementsSaving || (!isPinned && pinnedList.length >= maxPinned);
        checkbox.addEventListener('change', () => void toggleAchievementPin(item.id, checkbox.checked));
        pinWrap.append(checkbox, audioElement('span', '', isPinned ? '已展示' : '展示'));
        head.append(pinWrap);
      } else if (prog.target > 1) {
        head.append(audioElement('span', 'ach-progress', `${prog.current}/${prog.target}`));
      }

      body.append(head, audioElement('span', 'ach-desc', item.description));
      if (!isUnlocked && prog.target > 1) {
        const pct = Math.min(100, Math.round((prog.current / prog.target) * 100));
        const bar = audioElement('div', 'ach-bar');
        const fill = audioElement('span', 'ach-bar-fill');
        fill.style.width = `${pct}%`;
        bar.append(fill);
        body.append(bar);
      }
      card.append(body);
      grid.append(card);
    }
    container.replaceChildren(grid);
  }

  function renderGrandSealBox(data, unlockedSet) {
    const box = $('ach-seal-box');
    if (!box) return;
    const grandId = data.grandAchievementId || 'all_achievements';
    const prog = data.progress?.[grandId] || { current: 0, target: 32 };
    const seal = data.customSeal || '';
    const unlockedGrand = unlockedSet.has(grandId);
    box.hidden = false;
    box.textContent = '';

    const head = audioElement('div', 'ach-seal-head');
    head.append(
      audioElement('strong', 'ach-seal-title', '全满贯宗师印章'),
      seal
        ? audioElement('span', 'pcard-seal', seal)
        : audioElement('span', 'ach-seal-badge', unlockedGrand ? '可篆刻' : `${prog.current} / ${prog.target}`)
    );
    box.append(head);

    if (seal || !unlockedGrand) return;

    const row = audioElement('div', 'ach-seal-editor');
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'ach-seal-input';
    input.maxLength = 6;
    input.placeholder = '2～6 字专属印章（刻下不可改）';
    input.disabled = achievementsSaving;
    const preview = audioElement('span', 'pcard-seal ach-seal-preview', '印章预览');
    const submitBtn = audioElement('button', 'button button-primary', '永久刻章');
    submitBtn.type = 'button';
    submitBtn.disabled = achievementsSaving;
    input.addEventListener('input', () => {
      const val = input.value.trim();
      preview.textContent = val || '印章预览';
    });
    submitBtn.addEventListener('click', () => { void submitCustomSeal(input.value.trim()); });
    row.append(input, preview, submitBtn);
    box.append(row);
  }

  async function submitCustomSeal(seal) {
    if (!achievementsData || achievementsSaving) return;
    const len = glyphCount(seal);
    if (len < 2 || len > 6 || /\s/.test(seal)) {
      setText('achievements-error', '专属印章请填写 2 至 6 个字（不含空格）。');
      return;
    }
    if (!window.confirm(`确认永久篆刻名片印章「${seal}」吗？\n\n印章一经刻下将永久生效，无法再次修改。`)) return;
    achievementsSaving = true;
    setText('achievements-error', '');
    renderAchievements();
    try {
      const res = await api('/achievements/seal', 'POST', { seal });
      achievementsData = { ...achievementsData, customSeal: res.customSeal, canSetSeal: false };
      notify(`专属印章「${res.customSeal}」已永久篆刻`);
    } catch (error) {
      if (!onSessionError(error)) setText('achievements-error', friendly(error));
    } finally {
      achievementsSaving = false;
      renderAchievements();
    }
  }

  async function loadAchievements({ silent = false } = {}) {
    const { user } = getState();
    if (!user || achievementsLoading) return;
    achievementsLoading = true;
    if (!silent) setText('achievements-error', '');
    renderAchievements();
    try {
      achievementsData = await api('/achievements');
    } catch (error) {
      if ($('customize-dialog').open && !onSessionError(error) && !silent) {
        setText('achievements-error', friendly(error));
      }
    } finally {
      achievementsLoading = false;
      renderAchievements();
    }
  }

  async function toggleAchievementPin(id, checked) {
    if (!achievementsData || achievementsSaving) return;
    const maxPinned = achievementsData.maxPinned || 3;
    const prev = achievementsData.pinned || [];
    const next = checked
      ? (prev.includes(id) ? prev : [...prev, id])
      : prev.filter((item) => item !== id);
    if (next.length > maxPinned) {
      setText('achievements-error', `名片最多同时展示 ${maxPinned} 个成就。`);
      renderAchievements();
      return;
    }
    achievementsSaving = true;
    setText('achievements-error', '');
    achievementsData = { ...achievementsData, pinned: next };
    renderAchievements();
    try {
      const res = await api('/achievements/pinned', 'PATCH', { pinned: next });
      if (achievementsData) achievementsData = { ...achievementsData, pinned: res.pinned };
    } catch (error) {
      if (achievementsData) achievementsData = { ...achievementsData, pinned: prev };
      if (!onSessionError(error)) setText('achievements-error', friendly(error));
    } finally {
      achievementsSaving = false;
      renderAchievements();
    }
  }

  function bind() {
    $('customize-form').addEventListener('submit', saveSkin);
    $('model-form').addEventListener('submit', uploadModel);
    $('history-settings').addEventListener('toggle', (event) => {
      if (event.currentTarget.open) openMatchHistory();
    });
    $('achievements-settings')?.addEventListener('toggle', (event) => {
      if (event.currentTarget.open) void loadAchievements();
    });
    $('ach-filters')?.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-ach-filter]');
      if (!btn?.dataset.achFilter) return;
      achFilter = btn.dataset.achFilter;
      renderAchievements();
    });
    for (const [id, direction] of [['match-history-prev', -1], ['match-history-next', 1]]) {
      $(id).addEventListener('click', (event) => {
        if (matchHistory) void loadMatchHistory(matchHistory.page + direction, { focusNew: event.detail === 0 });
      });
    }
    $('match-history-retry').addEventListener('click', (event) => {
      if (matchHistory?.retry != null) void loadMatchHistory(matchHistory.retry, { focusNew: event.detail === 0 });
    });
    $('match-history-list').addEventListener('click', (event) => {
      const link = event.target.closest('a');
      if (!link || event.defaultPrevented || event.button !== 0
        || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (profileSaving) { event.preventDefault(); return; }
      const challengeId = link.dataset.challengeId;
      if (challengeId && onOpenChallenge) {
        event.preventDefault();
        $('customize-dialog')?.close();
        onOpenChallenge(challengeId);
        return;
      }
      const url = new URL(location.href);
      url.searchParams.set('settings', 'history');
      const position = matchHistory ? { page: matchHistory.page, cursors: matchHistory.cursors.slice(1, matchHistory.page + 1) } : null;
      history.replaceState({ matchHistory: position }, '', url);
    });
    $('preset-classic').addEventListener('click', () => setSkin({}));
    $('preset-ppt').addEventListener('click', () => setSkin(TOU));
    $('preset-tian').addEventListener('click', () => setSkin(TIAN));
    $('customize-dialog').addEventListener('cancel', (event) => {
      if (profileSaving) event.preventDefault();
    });
    $('models-dialog').addEventListener('cancel', (event) => { if (modelSaving) event.preventDefault(); });
    $('customize-dialog').addEventListener('close', () => {
      matchHistory = null;
      const url = new URL(location.href);
      if (url.searchParams.get('settings') === 'history') {
        url.searchParams.delete('settings');
        history.replaceState(null, '', url);
      }
      previewSequence++;
      activePreviewKey = null;
      audioEffects.stop();
      stagedSounds.clear();
      for (const slot of soundSlots.values()) slot.validating = null;
      renderSoundSlots();
    });
    $('models-dialog').addEventListener('close', () => {
      const url = new URL(location.href);
      if (url.searchParams.get('settings') === 'models') {
        url.searchParams.delete('settings');
        history.replaceState(null, '', url);
      }
    });
  }

  return {
    setup,
    bind,
    open,
    openModels,
    setDefaultSounds: (value) => { defaultSounds = value || {}; renderSoundSlots(); },
    renderSoundSlots,
    availableModels,
    loadModelLibrary,
    isLoadingModels: () => !!modelLibraryRequest,
    hasModelLibrary: () => !!modelLibrary,
    isBusy: () => profileSaving || modelSaving,
    resetSession: () => {
      uploadController?.abort();
      modelLibrary = null;
      modelLibraryRequest = null;
      $('model-form').reset();
      matchHistory = null;
      achievementsData = null;
      achFilter = 'daily';
    }
  };
}
