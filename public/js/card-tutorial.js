import { CARD_TIERS, CARDS } from './jujutsu-catalog.js';
import { createFoilCardElement } from './jujutsu.js';
import { makePiece, TRAD } from './pieces.js';
import {
  CARD_TUTORIAL_MAP,
  CARD_TUTORIALS,
  createTutorialState,
  executeTutorialStep,
  isCheckedNow
} from './card-tutorial-scenarios.js';

const $ = id => document.getElementById(id);
const points = [];
let state = null;
let flashTimer = null;

function requestedCardId() {
  const raw = new URLSearchParams(location.search).get('card') || '';
  return CARD_TUTORIAL_MAP.has(raw) ? raw : CARD_TUTORIALS[0].cardId;
}

function exitTutorial() {
  try { window.close(); } catch {}
  setTimeout(() => {
    if (history.length > 1 && document.referrer) {
      try {
        if (new URL(document.referrer).origin === location.origin) {
          history.back();
          return;
        }
      } catch {}
    }
    location.href = '/';
  }, 80);
}

function currentStep() {
  if (!state || state.completed) return null;
  return state.scenario.steps[state.stepIndex] || null;
}

function expectedBoardIndex(step) {
  if (!step) return null;
  if (step.type === 'target') return step.index;
  if (step.type === 'shrine_preview') return step.center;
  if (step.type === 'target_pair' || step.type === 'move') {
    return state.subPhase === 'first' ? step.from : step.to;
  }
  return null;
}

function showWrongHint(message) {
  const hint = $('tut-wrong-hint');
  if (hint) {
    hint.textContent = message;
    hint.hidden = false;
  }
  const idx = expectedBoardIndex(currentStep());
  if (idx !== null && points[idx]) {
    const btn = points[idx];
    btn.classList.remove('is-guide-shake');
    void btn.offsetWidth;
    btn.classList.add('is-guide-shake');
  }
}

function clearWrongHint() {
  const hint = $('tut-wrong-hint');
  if (hint) {
    hint.textContent = '';
    hint.hidden = true;
  }
}

function playTutorialCardFlash(card) {
  const layer = $('tut-board-flash');
  if (!layer || !card) return;
  clearTimeout(flashTimer);
  layer.replaceChildren();
  const stage = document.createElement('div');
  stage.className = `jj-totem-stage tier-${card.tier}`;
  const cardEl = createFoilCardElement(card, {
    owned: true,
    showEmblem: false,
    showDescription: false
  });
  cardEl.classList.add('jj-totem-card');
  stage.append(cardEl);
  layer.append(stage);
  flashTimer = setTimeout(() => {
    stage.remove();
    flashTimer = null;
  }, 1500);
}

function renderCardSummary() {
  const { card, scenario } = state;
  const tier = CARD_TIERS[card.tier];
  const step = currentStep();
  const isCastStep = step?.type === 'cast';

  document.title = `${card.character} · ${card.skill}｜卡牌使用教学`;
  $('tut-card-name').textContent = card.character;
  $('tut-card-skill').textContent = card.skill;
  $('tut-card-sub').textContent = scenario.subtitle;

  const badges = $('tut-card-badges');
  badges.replaceChildren();
  for (const text of [tier.label, `${card.cost} 币`, card.consumesTurn ? '占用走棋权' : '不占走棋权']) {
    const pill = document.createElement('span');
    pill.className = 'tutorial-meta-pill';
    pill.textContent = text;
    badges.append(pill);
  }

  const artBox = $('tut-card-art');
  artBox.classList.toggle('is-cast-pulse', isCastStep);
  const foil = createFoilCardElement(card, {
    owned: true,
    showEmblem: false,
    showDescription: false,
    interactive: isCastStep,
    disabled: !isCastStep,
    onClick: isCastStep ? () => handleGuidedAction() : null
  });
  foil.classList.toggle('is-spent', state.cardUsed);
  artBox.replaceChildren(foil);
}

function renderEffectsBar() {
  const bar = $('tut-effects-bar');
  const eff = state.jujutsu.effects;
  const chips = [];
  if (eff.miwa) chips.push('三轮霞 · 反斩保护中');
  if (eff.freeze) chips.push('狗卷棘 · 敌子定身中');
  if (eff.panda) chips.push('熊猫 · 铁躯护体中');
  if (eff.maki?.owners?.length) chips.push('禅院真希 · 天与咒缚生效（马不蹩腿 / 相不塞眼）');
  if (state.jujutsu.getoActive.red) chips.push(`夏油杰 · 咒灵操术生效（已升变 ${state.jujutsu.getoUses.red}/2）`);
  if (state.jujutsu.extraMovesRemaining > 0) chips.push('五条悟 · 无量空处（第 1 步不可吃子/将军）');
  if (state.board.some(p => p?.type === 'x')) chips.push('机械丸 · 傀儡屏障在场（红方下回合消散）');
  bar.replaceChildren();
  for (const label of chips) {
    const span = document.createElement('span');
    span.className = 'jj-effect-chip';
    span.textContent = label;
    bar.append(span);
  }
  bar.hidden = chips.length === 0;
}

function renderTargetBar() {
  const bar = $('tut-target-bar');
  const text = $('tut-target-text');
  const confirmBtn = $('tut-shrine-confirm');
  const step = currentStep();
  if (!step || !['target', 'target_pair', 'shrine_preview', 'shrine_confirm'].includes(step.type)) {
    bar.hidden = true;
    confirmBtn.hidden = true;
    return;
  }
  bar.hidden = false;
  if (step.type === 'shrine_confirm') {
    const count = state.shrinePreview?.captures?.length || 0;
    text.textContent = `已预览 3×3 伏魔御厨子范围：将斩除 ${count} 枚敌子（黑车免疫）`;
    confirmBtn.hidden = false;
  } else {
    confirmBtn.hidden = true;
    text.textContent = step.type === 'target_pair'
      ? (state.subPhase === 'first' ? step.promptFrom : step.promptTo)
      : step.prompt;
  }
}

function renderBoard() {
  const boardEl = $('tut-board');
  const step = currentStep();
  const guideIdx = expectedBoardIndex(step);
  const shrineArea = state.shrinePreview ? new Set(state.shrinePreview.area) : null;
  const shrineHits = state.shrinePreview ? new Set(state.shrinePreview.captures.map(c => c.index)) : null;
  const eff = state.jujutsu.effects;
  const checked = isCheckedNow(state);

  boardEl.dataset.completed = String(state.completed);
  boardEl.classList.toggle('is-jj-targeting', Boolean(state.targetingCardId));

  for (let index = 0; index < 90; index += 1) {
    const piece = state.board[index];
    const btn = points[index];
    const puppet = piece?.type === 'x';
    const isFrozen = Boolean(piece && eff.freeze?.index === index && eff.freeze.targetColor === piece.color);
    const isMiwa = Boolean(piece && eff.miwa?.index === index && eff.miwa.owner === piece.color);
    const isPanda = Boolean(piece && eff.panda?.index === index && eff.panda.owner === piece.color);
    const badgeKey = isFrozen ? 'F' : isMiwa ? 'M' : isPanda ? 'P' : '';
    const styleKey = piece ? `${piece.color}/${piece.type}/${badgeKey}` : '';
    const isGuide = !state.completed && guideIdx === index;
    const isPicked = !state.completed && state.selected === index;
    const isHit = Boolean(shrineHits?.has(index));
    const isLast = state.lastMove?.to === index && !isHit;

    btn.disabled = state.completed;
    btn.classList.toggle('selected', isPicked && step?.type === 'move');
    btn.classList.toggle('is-guide-target', isGuide);
    btn.classList.toggle('is-guide-picked', isPicked && step?.type === 'target_pair');
    btn.classList.toggle('legal', isGuide && step?.type === 'move' && state.subPhase === 'second');
    btn.classList.toggle('capture', isGuide && step?.type === 'move' && state.subPhase === 'second' && Boolean(piece));
    btn.classList.toggle('last', isLast);
    btn.classList.toggle('checked', checked && piece?.type === 'k' && piece.color === state.turn);
    btn.classList.toggle('is-jj-frozen', isFrozen);
    btn.classList.toggle('is-jj-miwa', isMiwa);
    btn.classList.toggle('is-jj-panda', isPanda);
    btn.classList.toggle('is-shrine-area', Boolean(shrineArea?.has(index)));
    btn.classList.toggle('is-shrine-hit', isHit);

    const name = puppet ? '傀儡屏障' : piece ? `${piece.color === 'red' ? '红' : '黑'}${TRAD[piece.color][piece.type]}` : '空位';
    btn.setAttribute('aria-label', `${name}，第${Math.floor(index / 9) + 1}行第${index % 9 + 1}列${isGuide ? '，提示目标' : ''}`);

    if (btn.dataset.piece !== styleKey) {
      const nodes = [];
      if (piece) {
        if (puppet) {
          const marker = document.createElement('span');
          marker.className = 'jj-puppet';
          marker.textContent = '傀';
          marker.setAttribute('aria-hidden', 'true');
          nodes.push(marker);
        } else {
          nodes.push(makePiece(piece));
        }
        if (badgeKey) {
          const tag = document.createElement('span');
          tag.className = `jj-piece-tag ${isFrozen ? 'is-frozen' : isMiwa ? 'is-miwa' : 'is-panda'}`;
          tag.textContent = isFrozen ? '定' : isMiwa ? '斩' : '护';
          nodes.push(tag);
        }
      }
      btn.replaceChildren(...nodes);
      btn.dataset.piece = styleKey;
    }
  }

  $('tut-red-strip').classList.toggle('is-active', !state.completed && state.turn === 'red');
  $('tut-black-strip').classList.toggle('is-active', !state.completed && state.turn === 'black');

  for (const color of ['red', 'black']) {
    const well = $(`tut-captured-${color}`);
    well.replaceChildren(...state.captures[color].map(piece => makePiece(piece)));
  }
}

function renderStepPanel() {
  const stepPanel = $('tut-step-panel');
  const completePanel = $('tut-complete-panel');
  const promoteDialog = $('tut-promote-dialog');

  if (state.completed) {
    if (promoteDialog.open) promoteDialog.close();
    stepPanel.hidden = true;
    completePanel.hidden = false;
    $('tut-complete-skill').textContent = `${state.card.character} · ${state.card.skill}`;
    $('tut-complete-takeaway').textContent = state.scenario.takeaway;
    const note = $('tut-complete-note');
    note.textContent = state.statusNote || '';
    note.hidden = !state.statusNote;
    return;
  }

  stepPanel.hidden = false;
  completePanel.hidden = true;

  const steps = state.scenario.steps;
  const step = currentStep();
  $('tut-step-counter').textContent = `第 ${state.stepIndex + 1} / ${steps.length} 步`;

  const dots = $('tut-step-dots');
  dots.replaceChildren();
  for (let i = 0; i < steps.length; i += 1) {
    const dot = document.createElement('span');
    dot.className = 'tutorial-step-dot';
    if (i < state.stepIndex) dot.classList.add('is-done');
    else if (i === state.stepIndex) dot.classList.add('is-current');
    dots.append(dot);
  }

  $('tut-step-title').textContent = step.title;
  const promptText = (step.type === 'move' || step.type === 'target_pair')
    ? (state.subPhase === 'first' ? step.promptFrom : step.promptTo)
    : step.prompt;
  $('tut-step-prompt').textContent = promptText;

  const note = $('tut-event-note');
  note.textContent = state.statusNote || '';
  note.hidden = !state.statusNote;

  const actionBtn = $('tut-step-action');
  if (step.type === 'cast') {
    actionBtn.textContent = `发动「${state.card.skill}」`;
    actionBtn.hidden = false;
  } else if (step.type === 'shrine_confirm') {
    actionBtn.textContent = '确认斩除';
    actionBtn.hidden = false;
  } else if (step.type === 'opponent_demo') {
    actionBtn.textContent = step.buttonLabel || '观察对手回应 →';
    actionBtn.hidden = false;
  } else if (step.type === 'promote') {
    actionBtn.textContent = '打开升变选择窗口';
    actionBtn.hidden = false;
    if (!promoteDialog.open) promoteDialog.showModal();
  } else {
    actionBtn.hidden = true;
    if (promoteDialog.open) promoteDialog.close();
  }
}

function renderAll() {
  renderCardSummary();
  renderEffectsBar();
  renderTargetBar();
  renderBoard();
  renderStepPanel();
}

function commitStep(step) {
  clearWrongHint();
  const { flashCard } = executeTutorialStep(state, step);
  if (flashCard) playTutorialCardFlash(flashCard);
  renderAll();
}

function handleGuidedAction() {
  const step = currentStep();
  if (!step) return;
  if (step.type === 'cast' || step.type === 'shrine_confirm' || step.type === 'opponent_demo') {
    commitStep(step);
  } else if (step.type === 'promote') {
    const dlg = $('tut-promote-dialog');
    if (!dlg.open) dlg.showModal();
  }
}

function handleBoardClick(index) {
  const step = currentStep();
  if (!step) return;

  if (step.type === 'cast' || step.type === 'shrine_confirm' || step.type === 'opponent_demo' || step.type === 'promote') {
    showWrongHint(step.wrongHint || '请点击右侧的提示按钮继续。');
    return;
  }

  if (step.type === 'target') {
    if (index !== step.index) {
      showWrongHint(step.wrongHint || '请点击棋盘上标亮的提示位置。');
      return;
    }
    commitStep(step);
    return;
  }

  if (step.type === 'shrine_preview') {
    if (index !== step.center) {
      showWrongHint(step.wrongHint || '请点击标亮的 3×3 区域中心。');
      return;
    }
    commitStep(step);
    return;
  }

  if (step.type === 'target_pair' || step.type === 'move') {
    if (state.subPhase === 'first') {
      if (index !== step.from) {
        showWrongHint(step.wrongHintFrom || '请先点击标亮的棋子。');
        return;
      }
      clearWrongHint();
      state.selected = index;
      state.subPhase = 'second';
      renderAll();
      return;
    }
    if (index !== step.to) {
      showWrongHint(step.wrongHintTo || '请点击标亮的目标位置。');
      return;
    }
    commitStep(step);
  }
}

function loadCardTutorial(cardId, { updateUrl = false } = {}) {
  clearTimeout(flashTimer);
  flashTimer = null;
  $('tut-board-flash')?.replaceChildren();
  const dlg = $('tut-promote-dialog');
  if (dlg?.open) dlg.close();
  state = createTutorialState(cardId);
  clearWrongHint();
  const select = $('tutorial-card-select');
  if (select && select.value !== state.cardId) select.value = state.cardId;
  if (updateUrl) {
    const url = new URL(location.href);
    url.searchParams.set('card', state.cardId);
    history.replaceState(null, '', url);
  }
  renderAll();
}

function populateCardSelect() {
  const select = $('tutorial-card-select');
  if (!select) return;
  select.replaceChildren();
  const groups = [
    ['rare', '二级术式'],
    ['sr', '一级术式'],
    ['ssr', '特级术式']
  ];
  for (const [tierId, label] of groups) {
    const group = document.createElement('optgroup');
    group.label = label;
    for (const card of CARDS.filter(c => c.tier === tierId)) {
      const option = document.createElement('option');
      option.value = card.id;
      option.textContent = `${card.character} · ${card.skill}`;
      group.append(option);
    }
    select.append(group);
  }
  select.addEventListener('change', () => {
    loadCardTutorial(select.value, { updateUrl: true });
  });
}

function setupBoardGrid() {
  const container = $('tut-board-targets');
  const frag = document.createDocumentFragment();
  for (let index = 0; index < 90; index += 1) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'board-point';
    btn.dataset.index = String(index);
    btn.addEventListener('click', () => handleBoardClick(index));
    frag.append(btn);
    points.push(btn);
  }
  container.append(frag);
}

function setupEvents() {
  $('tutorial-exit-top').addEventListener('click', exitTutorial);
  $('tut-finish-exit').addEventListener('click', exitTutorial);
  $('tut-replay').addEventListener('click', () => loadCardTutorial(state.cardId));
  $('tut-step-action').addEventListener('click', handleGuidedAction);
  $('tut-shrine-confirm').addEventListener('click', handleGuidedAction);

  const promoteDialog = $('tut-promote-dialog');
  promoteDialog.addEventListener('cancel', (event) => {
    // Keep strictly guided until the learner picks the prompted promotion.
    event.preventDefault();
  });
  for (const btn of $('tut-promote-choices').querySelectorAll('button[data-promote-type]')) {
    btn.addEventListener('click', () => {
      const step = currentStep();
      if (!step || step.type !== 'promote') return;
      if (btn.dataset.promoteType !== step.pieceType) {
        showWrongHint(step.wrongHint || '请点击标亮的升变按钮。');
        return;
      }
      promoteDialog.close();
      commitStep(step);
    });
  }
}

populateCardSelect();
setupBoardGrid();
setupEvents();
loadCardTutorial(requestedCardId());
