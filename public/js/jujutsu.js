import { $, other, side, svgNS } from './dom.js';
import { CARD_MAP, CARD_TIERS, CARDS, CARD_UNLOCK_ROUNDS, FIRST_SSR_ROUND, PROP_MAP, PROPS } from './jujutsu-catalog.js';
import { starterSlotStates } from './jujutsu-slots.js';
import { isExpansionCard } from './jujutsu-expansion.js';
import {
  expansionPlays, gojoFirstMoves, inJujutsuCheck, isLegalSquareForPiece, isMaiSpawnSquare, isOwnHalf,
  isPieceFrozen as isFrozen, legalMovesWithJujutsu, makiEffectOwners, nobaraKnockbackDest, resolveSukunaShrine, safeAtTurnEnd, shrineCenters, validSwapBoard
} from './jujutsu-rules.js';
import {
  BOARD_ACTION_VFX_DURATION_MS,
  animateBoardPieceMotion,
  boardActionDurationMs,
  boardActionImpactDelayMs,
  buildCardVfxLayers,
  cardFlashDurationMs,
  createBoardActionVfx,
  hasBoardActionVfx
} from './jujutsu-vfx.js';

export {
  BOARD_ACTION_VFX_DURATION_MS,
  CARD_MAP,
  CARD_TIERS,
  CARDS,
  PROP_MAP,
  PROPS,
  animateBoardPieceMotion,
  boardActionDurationMs,
  boardActionImpactDelayMs,
  cardFlashDurationMs,
  createBoardActionVfx,
  hasBoardActionVfx,
  isLegalSquareForPiece,
  isOwnHalf
};

export const PROP_CATEGORIES = Object.freeze({
  throw: '投掷',
  cheer: '喝彩',
  aura: '气势'
});

export const CARD_FLASH_DURATION_MS = 2250;

export function createCardFlashStage(event, opts) {
  const card = CARD_MAP.get(event.cardId);
  if (!card) return null;
  return buildCardVfxLayers(card, event, createFoilCardElement, side(event.color), opts);
}

export function cardImageUrl(cardId, { emblem = false } = {}) {
  return `/assets/cards/${cardId}${emblem ? '?art=emblem' : ''}`;
}

// ============================================================================
// Bespoke Collectible Vector SVG Emblems for all 9 Interactive Props
// ============================================================================
let svgUid = 0;

function sEl(tag, attrs = {}, children = []) {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  for (const c of children) el.append(c);
  return el;
}

function makeLinearGrad(id, x1, y1, x2, y2, stops) {
  return sEl('linearGradient', { id, x1, y1, x2, y2 }, stops.map(([offset, color, opacity]) =>
    sEl('stop', { offset, 'stop-color': color, ...(opacity !== undefined ? { 'stop-opacity': opacity } : {}) })
  ));
}

function makeRadialGrad(id, cx, cy, r, stops) {
  return sEl('radialGradient', { id, cx, cy, r }, stops.map(([offset, color, opacity]) =>
    sEl('stop', { offset, 'stop-color': color, ...(opacity !== undefined ? { 'stop-opacity': opacity } : {}) })
  ));
}

export function renderPropGraphic(propId, size = 48) {
  const prop = PROP_MAP.get(propId) || PROPS[0];
  const uid = `pg${++svgUid}`;
  const svg = sEl('svg', {
    viewBox: '0 0 64 64',
    width: size,
    height: size,
    class: `prop-svg tier-${prop.tier}`,
    'aria-hidden': 'true'
  });

  const rimColors = {
    rare: ['#7dd3fc', '#0284c7', '#0c4a6e'],
    sr: ['#e9d5ff', '#7c3aed', '#3b0764'],
    ssr: ['#fef08a', '#d97706', '#78350f']
  }[prop.tier];

  const bgColors = {
    rare: ['#172554', '#0f172a'],
    sr: ['#2e1065', '#110a22'],
    ssr: ['#291d0a', '#140f08']
  }[prop.tier];

  const defs = sEl('defs', {}, [
    makeLinearGrad(`${uid}-rim`, '0%', '0%', '100%', '100%', [
      ['0%', rimColors[0]], ['50%', rimColors[1]], ['100%', rimColors[2]]
    ]),
    makeRadialGrad(`${uid}-bg`, '35%', '28%', '70%', [
      ['0%', bgColors[0]], ['100%', bgColors[1]]
    ]),
    makeLinearGrad(`${uid}-gold`, '0%', '0%', '100%', '100%', [
      ['0%', '#fef9c3'], ['45%', '#f59e0b'], ['100%', '#b45309']
    ]),
    makeLinearGrad(`${uid}-jade`, '0%', '0%', '100%', '100%', [
      ['0%', '#a7f3d0'], ['55%', '#10b981'], ['100%', '#047857']
    ])
  ]);
  svg.append(defs);

  // Medallion base with double metallic rim
  svg.append(
    sEl('circle', { cx: 32, cy: 32, r: 30, fill: `url(#${uid}-rim)` }),
    sEl('circle', { cx: 32, cy: 32, r: 26.8, fill: `url(#${uid}-bg)` }),
    sEl('circle', { cx: 32, cy: 32, r: 25.5, fill: 'none', stroke: rimColors[0], 'stroke-width': 0.8, 'stroke-opacity': 0.45 })
  );

  if (prop.id === 'egg') {
    // Cracked comedic egg & golden yolk splash
    svg.append(
      sEl('path', { d: 'M17 41c-3-4 2-9 7-8 2-6 14-7 17-1 5-1 9 4 6 9-2 4-8 6-15 6s-13-2-15-6Z', fill: '#f59e0b', opacity: 0.9 }),
      sEl('ellipse', { cx: 32, cy: 39, rx: 9.5, ry: 7.5, fill: '#fde047' }),
      sEl('path', { d: 'M21 26c0-9 5-14 11-14s11 5 11 14l-4-3-4 4-3-4-4 4-3-3-4 2Z', fill: '#f8fafc', stroke: '#cbd5e1', 'stroke-width': 1.2, 'stroke-linejoin': 'round' }),
      sEl('circle', { cx: 29, cy: 37, r: 2.2, fill: '#fffbeb', opacity: 0.8 }),
      sEl('path', { d: 'M18 19l3-3m25 3-3-3', stroke: '#86efac', 'stroke-width': 2, 'stroke-linecap': 'round' })
    );
  } else if (prop.id === 'tea') {
    // Celadon porcelain teacup & curling aromatic steam
    svg.append(
      sEl('ellipse', { cx: 32, cy: 46, rx: 16, ry: 4.5, fill: '#92400e', stroke: '#fbbf24', 'stroke-width': 1 }),
      sEl('path', { d: 'M19 29h26c0 10-5 16-13 16s-13-6-13-16Z', fill: `url(#${uid}-jade)`, stroke: '#d1fae5', 'stroke-width': 1.3 }),
      sEl('ellipse', { cx: 32, cy: 29, rx: 13, ry: 3.6, fill: '#ecfdf5', stroke: '#6ee7b7', 'stroke-width': 1 }),
      sEl('ellipse', { cx: 32, cy: 29.4, rx: 9.5, ry: 2.2, fill: '#34d399' }),
      sEl('path', { d: 'M26 22c-2-3 2-5 0-8m6 7c-2-3 2-5 0-8m6 9c-2-3 2-5 0-8', fill: 'none', stroke: '#e0f2fe', 'stroke-width': 1.8, 'stroke-linecap': 'round', opacity: 0.88 })
    );
  } else if (prop.id === 'hourglass') {
    // Brass & sapphire hourglass
    svg.append(
      sEl('rect', { x: 20, y: 14, width: 24, height: 3.6, rx: 1.8, fill: `url(#${uid}-gold)` }),
      sEl('rect', { x: 20, y: 46.4, width: 24, height: 3.6, rx: 1.8, fill: `url(#${uid}-gold)` }),
      sEl('path', { d: 'M23 18h18c0 8-6 11-9 14 3 3 9 6 9 14H23c0-8 6-11 9-14-3-3-9-6-9-14Z', fill: 'rgba(186,230,253,0.2)', stroke: '#bae6fd', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }),
      sEl('path', { d: 'M26 22h12c-1 4-4 6-6 8-2-2-5-4-6-8Z', fill: '#38bdf8' }),
      sEl('path', { d: 'M26 45h12c-1-3-4-5-6-7-2 2-5 4-6 7Z', fill: '#fde047' }),
      sEl('line', { x1: 32, y1: 31, x2: 32, y2: 40, stroke: '#fde047', 'stroke-width': 1.6, 'stroke-dasharray': '2 2' })
    );
  } else if (prop.id === 'basket') {
    // Woven bamboo 「臭棋篓子」 overturned basket crest
    svg.append(
      sEl('path', { d: 'M17 40l4-18c1-4 5-7 11-7s10 3 11 7l4 18Z', fill: '#d97706', stroke: '#fef3c7', 'stroke-width': 1.4, 'stroke-linejoin': 'round' }),
      sEl('path', { d: 'M20 28h24M18.5 34h27M26 16l-2 24M32 15v25M38 16l2 24', stroke: '#78350f', 'stroke-width': 1.5, opacity: 0.78 }),
      sEl('ellipse', { cx: 32, cy: 40.5, rx: 16.5, ry: 4.5, fill: '#b45309', stroke: '#fde68a', 'stroke-width': 1.5 }),
      sEl('path', { d: 'M48 16l2 4 4 2-4 2-2 4-2-4-4-2 4-2Z', fill: '#f5d0fe' })
    );
  } else if (prop.id === 'firework') {
    // Multi-ring hanabi firework burst
    const rays = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
    for (const deg of rays) {
      const rad = (deg * Math.PI) / 180;
      const x1 = 32 + Math.cos(rad) * 7;
      const y1 = 32 + Math.sin(rad) * 7;
      const x2 = 32 + Math.cos(rad) * (deg % 60 === 0 ? 20 : 15);
      const y2 = 32 + Math.sin(rad) * (deg % 60 === 0 ? 20 : 15);
      svg.append(sEl('line', {
        x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1),
        stroke: deg % 60 === 0 ? '#fde047' : '#e879f9', 'stroke-width': deg % 60 === 0 ? 2.4 : 1.8, 'stroke-linecap': 'round'
      }));
      svg.append(sEl('circle', {
        cx: x2.toFixed(1), cy: y2.toFixed(1), r: deg % 60 === 0 ? 2.2 : 1.5,
        fill: deg % 60 === 0 ? '#fffbeb' : '#f0abfc'
      }));
    }
    svg.append(sEl('circle', { cx: 32, cy: 32, r: 5.2, fill: '#fffbeb' }));
  } else if (prop.id === 'blackflash') {
    // Iconic JJK Black Flash (黒閃): pitch-black core + crimson jagged lightning
    svg.append(
      sEl('path', { d: 'M32 10l5 13 15-4-10 12 12 8-15 1 2 14-10-10-12 7 6-13-13-6 14-3-4-14 10 8Z', fill: '#dc2626', opacity: 0.92 }),
      sEl('path', { d: 'M32 16l3.5 10 10.5-2.5-7 8.5 8.5 5.5-10.5.5 1.5 10-7-7-8.5 5 4-9.5-9-4 10-2-3-9.5 7 5.5Z', fill: '#09090b', stroke: '#f87171', 'stroke-width': 1.2 }),
      sEl('circle', { cx: 32, cy: 32, r: 4.5, fill: '#000', stroke: '#ef4444', 'stroke-width': 2 })
    );
  } else if (prop.id === 'toilet') {
    // Royal Golden Toilet Trophy
    svg.append(
      sEl('rect', { x: 19, y: 17, width: 10, height: 18, rx: 2.5, fill: `url(#${uid}-gold)`, stroke: '#fef9c3', 'stroke-width': 1.2 }),
      sEl('rect', { x: 17.5, y: 15, width: 13, height: 3.4, rx: 1.5, fill: '#fef08a' }),
      sEl('path', { d: 'M28 29h18c0 9-4.5 13-11 13h-7Z', fill: `url(#${uid}-gold)`, stroke: '#fef9c3', 'stroke-width': 1.2 }),
      sEl('path', { d: 'M25 42h15l2 6H22Z', fill: '#b45309', stroke: '#fde047', 'stroke-width': 1.1 }),
      sEl('path', { d: 'M46 15l1.6 3.5 3.5 1.6-3.5 1.6-1.6 3.5-1.6-3.5-3.5-1.6 3.5-1.6Z', fill: '#fef9c3' })
    );
  } else {
    // Domain Expansion cosmic concentric seal
    svg.append(
      sEl('circle', { cx: 32, cy: 32, r: 19, fill: 'none', stroke: '#a855f7', 'stroke-width': 1.6, 'stroke-dasharray': '4 3' }),
      sEl('circle', { cx: 32, cy: 32, r: 13.5, fill: 'rgba(88,28,135,0.55)', stroke: '#fde047', 'stroke-width': 1.5 }),
      sEl('polygon', { points: '32,16 36,28 48,32 36,36 32,48 28,36 16,32 28,28', fill: `url(#${uid}-gold)`, opacity: 0.92 }),
      sEl('circle', { cx: 32, cy: 32, r: 5.5, fill: '#09090b', stroke: '#7dd3fc', 'stroke-width': 1.8 })
    );
  }

  // Subtle top glass specular arc
  svg.append(
    sEl('path', {
      d: 'M14 21a21 21 0 0 1 36 0',
      fill: 'none',
      stroke: '#ffffff',
      'stroke-width': 1.6,
      'stroke-linecap': 'round',
      opacity: 0.24
    })
  );

  return svg;
}

export function decodeBoardSnap(snap) {
  if (typeof snap !== 'string' || snap.length !== 90) return null;
  const board = new Array(90).fill(null);
  for (let i = 0; i < 90; i++) {
    const ch = snap[i];
    if (ch === '.') continue;
    const lower = ch.toLowerCase();
    board[i] = { color: ch === lower ? 'black' : 'red', type: lower };
  }
  return board;
}

export function jujutsuLegalDestinations(room, fromIndex) {
  const { board, turn, jujutsu } = room;
  if (room.winner || jujutsu?.pendingPromotion) return [];
  const moves = jujutsu?.extraMovesRemaining
    ? gojoFirstMoves(board, turn, jujutsu)
    : legalMovesWithJujutsu(board, turn, jujutsu);
  return moves.filter(m => m.from === fromIndex).map(m => m.to);
}

export function jujutsuHandForSide(room, color, reviewPly = null) {
  const jj = room?.jujutsu;
  const history = room?.history || [];
  const snap = reviewPly === null ? jj : history[reviewPly - 1]?.jjSnap;
  const used = snap?.used?.[color] ?? (reviewPly === null ? [] : history.slice(0, reviewPly)
    .filter(step => step.color === color && step.cardId && step.cardSource !== 'reinforcement')
    .map(step => step.cardId));
  const deck = jj?.decks?.[color] || [];
  const slots = reviewPly === 0 && jj?.starterSlots?.[color]?.length === deck.length && jj?.unlockRounds
    ? deck.map(() => 'locked')
    : starterSlotStates(deck, snap?.starterSlots?.[color], used, snap?.sealed?.[color]);
  const entries = deck.map((id, index) => ({
    card: CARD_MAP.get(id),
    source: 'starter',
    starterSlot: index,
    state: slots[index]
  })).filter(entry => entry.card);
  // Preserve the hand view for older matches that still contain a fifth-card
  // reinforcement record. New matches unlock only the four selected cards.
  const reserve = jj?.reinforcements?.[color];
  const ply = reviewPly ?? history.length;
  if (reserve && CARD_MAP.has(reserve.cardId) && reserve.grantedAtPly <= ply
      && (color === room.myColor || (reserve.usedAtPly != null && reserve.usedAtPly <= ply))) {
    const played = reserve.usedAtPly != null && reserve.usedAtPly <= ply;
    entries.push({ card: CARD_MAP.get(reserve.cardId), source: 'reinforcement', state: played ? 'played' : 'ready' });
  }
  const usedSsr = entries.some(entry => entry.card.tier === 'ssr' && entry.state === 'played')
    || used.some(id => CARD_MAP.get(id)?.tier === 'ssr');
  return entries.map(entry => usedSsr && entry.card.tier === 'ssr' && entry.state === 'ready'
    ? { ...entry, state: 'limit' }
    : entry);
}

/**
 * Create a high-craft collectible metallic foil card element (精致闪卡).
 */
export function createFoilCardElement(card, {
  owned = true,
  showEmblem = !owned,
  trialCount = 0,
  freeCost = false,
  statusText = '',
  compact = false,
  hero = false,
  showDescription = !compact,
  interactive = false,
  disabled = false,
  locked = false,
  onClick = null
} = {}) {
  const tier = CARD_TIERS[card.tier] || CARD_TIERS.rare;
  const root = document.createElement(interactive ? 'button' : 'div');
  if (interactive) {
    root.type = 'button';
    root.disabled = disabled;
  }
  const showTrialCorner = trialCount > 0;
  root.className = `jj-card tier-${card.tier}${owned ? ' is-owned' : ' is-locked'}${showTrialCorner ? ' has-trial' : ''}${compact ? ' is-compact' : ''}${hero ? ' is-hero' : ''}${disabled ? ' is-disabled' : ''}`;
  root.classList.toggle('is-hand-locked', locked);
  root.dataset.cardId = card.id;
  root.title = `${card.character} · ${card.skill}（${tier.label} · ${showTrialCorner ? `体验×${trialCount}` : `${card.cost} 币`}）— ${card.description}`;

  const frame = document.createElement('div');
  frame.className = 'jj-card-frame';

  const artWrap = document.createElement('div');
  artWrap.className = 'jj-card-art';

  const img = document.createElement('img');
  img.src = cardImageUrl(card.id, { emblem: showEmblem });
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  artWrap.append(img);

  const prism = document.createElement('div');
  prism.className = 'jj-card-prism';
  prism.setAttribute('aria-hidden', 'true');
  artWrap.append(prism);

  const foil = document.createElement('div');
  foil.className = 'jj-card-foil';
  foil.setAttribute('aria-hidden', 'true');
  artWrap.append(foil);

  const topBar = document.createElement('div');
  topBar.className = 'jj-card-top';

  const tierPill = document.createElement('span');
  tierPill.className = `jj-tier-pill tier-${card.tier}`;
  tierPill.textContent = tier.label;
  topBar.append(tierPill);

  const costPill = document.createElement('span');
  costPill.className = `jj-cost-pill${showTrialCorner ? ' is-trial-cost' : ''}`;
  costPill.textContent = showTrialCorner ? `体验×${trialCount}` : `${card.cost} 币`;
  topBar.append(costPill);

  artWrap.append(topBar);

  if (locked) {
    const lock = document.createElement('span');
    lock.className = 'jj-card-lock';
    lock.textContent = '🔒';
    lock.setAttribute('aria-label', '尚未解锁');
    artWrap.append(lock);
  }

  // Sleek translucent frosted plate at the lower part of the card art
  const info = document.createElement('div');
  info.className = 'jj-card-info';

  const titleRow = document.createElement('div');
  titleRow.className = 'jj-card-titles';
  const charEl = document.createElement('strong');
  charEl.className = 'jj-card-char';
  charEl.textContent = card.character;
  const skillEl = document.createElement('span');
  skillEl.className = 'jj-card-skill';
  skillEl.textContent = card.skill;
  titleRow.append(charEl, skillEl);
  info.append(titleRow);

  if (showDescription) {
    const desc = document.createElement('p');
    desc.className = 'jj-card-desc';
    desc.textContent = card.description;
    info.append(desc);
  }

  if (statusText) {
    const ribbon = document.createElement('span');
    ribbon.className = 'jj-card-status';
    ribbon.textContent = statusText;
    info.append(ribbon);
  }

  artWrap.append(info);
  frame.append(artWrap);
  root.append(frame);
  if (interactive && onClick) {
    root.addEventListener('click', () => onClick(card));
  }
  return root;
}

function generalCoords(board, color, flipped) {
  let idx = Array.isArray(board) ? board.findIndex(p => p && p.color === color && p.type === 'k') : -1;
  if (idx < 0) idx = color === 'red' ? 85 : 4;
  const row = Math.floor(idx / 9);
  const col = idx % 9;
  const dispRow = flipped ? 9 - row : row;
  const dispCol = flipped ? 8 - col : col;
  return {
    x: ((dispCol + 0.5) / 9) * 100,
    y: ((dispRow + 0.5) / 10) * 100
  };
}

/**
 * Play pure CSS/SVG interactive prop FX on `#board-prop-layer`.
 */
export function playPropAnimation(layer, propId, senderColor, room, flipped) {
  if (!layer) return;
  const prop = PROP_MAP.get(propId);
  if (!prop) return;
  const targetColor = other(senderColor);
  const from = generalCoords(room?.board, senderColor, flipped);
  const to = generalCoords(room?.board, targetColor, flipped);

  const fx = document.createElement('div');
  fx.className = `prop-fx prop-fx-${prop.id} tier-${prop.tier}`;
  fx.style.setProperty('--from-x', `${from.x}%`);
  fx.style.setProperty('--from-y', `${from.y}%`);
  fx.style.setProperty('--to-x', `${to.x}%`);
  fx.style.setProperty('--to-y', `${to.y}%`);

  const makePropSvg = (vb, cls, nodes) => {
    const svg = sEl('svg', { viewBox: vb, class: cls, 'aria-hidden': 'true' });
    for (const n of nodes) svg.append(n);
    return svg;
  };

  if (prop.category === 'throw') {
    const proj = document.createElement('div');
    proj.className = 'prop-projectile';
    proj.append(renderPropGraphic(prop.id, prop.tier === 'ssr' ? 60 : prop.tier === 'sr' ? 56 : 50));

    const impact = document.createElement('div');
    impact.className = 'prop-impact';

    if (prop.id === 'egg') {
      // 二级 · 臭鸡蛋：落点轻巧蛋黄飞溅
      impact.append(makePropSvg('0 0 120 120', 'prop-impact-svg prop-egg-splat', [
        sEl('path', {
          d: 'M60 28 C72 24 84 36 82 48 C96 52 94 72 80 74 C78 88 58 92 50 80 C34 86 24 68 34 56 C24 44 38 26 52 34 Z',
          fill: 'rgba(245,158,11,0.82)', stroke: '#fef08a', 'stroke-width': 2
        }),
        sEl('circle', { cx: 60, cy: 58, r: 13, fill: '#fde047' }),
        sEl('circle', { cx: 56, cy: 54, r: 3.2, fill: '#fffbeb', opacity: 0.85 }),
        sEl('circle', { cx: 24, cy: 38, r: 4.5, fill: '#fbbf24' }),
        sEl('circle', { cx: 96, cy: 40, r: 4, fill: '#f59e0b' }),
        sEl('circle', { cx: 88, cy: 86, r: 3.5, fill: '#fde047' })
      ]));
    } else if (prop.id === 'basket') {
      // 一级 · 臭棋篓子：扣帽冲击环 + 6 颗环绕晕星火花
      const stars = [];
      for (let i = 0; i < 6; i++) {
        const a = (i * 60 * Math.PI) / 180;
        const sx = 60 + Math.cos(a) * 44;
        const sy = 60 + Math.sin(a) * 30;
        stars.push(sEl('path', {
          d: `M${sx.toFixed(1)} ${(sy - 7).toFixed(1)} L${(sx + 2.2).toFixed(1)} ${(sy - 2.2).toFixed(1)} L${(sx + 7).toFixed(1)} ${sy.toFixed(1)} L${(sx + 2.2).toFixed(1)} ${(sy + 2.2).toFixed(1)} L${sx.toFixed(1)} ${(sy + 7).toFixed(1)} L${(sx - 2.2).toFixed(1)} ${(sy + 2.2).toFixed(1)} L${(sx - 7).toFixed(1)} ${sy.toFixed(1)} L${(sx - 2.2).toFixed(1)} ${(sy - 2.2).toFixed(1)} Z`,
          fill: i % 2 === 0 ? '#e9d5ff' : '#fde047'
        }));
      }
      impact.append(makePropSvg('0 0 120 120', 'prop-impact-svg prop-basket-stars', [
        sEl('ellipse', { cx: 60, cy: 60, rx: 46, ry: 28, fill: 'none', stroke: '#c084fc', 'stroke-width': 2.5, 'stroke-dasharray': '10 6' }),
        ...stars
      ]));
    } else if (prop.id === 'toilet') {
      // 特级 · 黄金马桶：落点先亮金色聚光环 + 授勋星芒 + 10 颗金白彩屑
      const spotlight = document.createElement('div');
      spotlight.className = 'prop-ssr-spotlight';
      fx.append(spotlight);
      const rays = [];
      for (let i = 0; i < 10; i++) {
        const a = (i * 36 * Math.PI) / 180;
        rays.push(sEl('line', {
          x1: (70 + Math.cos(a) * 18).toFixed(1),
          y1: (70 + Math.sin(a) * 18).toFixed(1),
          x2: (70 + Math.cos(a) * (i % 2 === 0 ? 58 : 40)).toFixed(1),
          y2: (70 + Math.sin(a) * (i % 2 === 0 ? 58 : 40)).toFixed(1),
          stroke: i % 2 === 0 ? '#fef08a' : '#f59e0b',
          'stroke-width': i % 2 === 0 ? 3.2 : 2,
          'stroke-linecap': 'round'
        }));
      }
      impact.append(makePropSvg('0 0 140 140', 'prop-impact-svg prop-toilet-glory', [
        sEl('circle', { cx: 70, cy: 70, r: 44, fill: 'rgba(251,191,36,0.22)', stroke: '#fde047', 'stroke-width': 3 }),
        sEl('circle', { cx: 70, cy: 70, r: 58, fill: 'none', stroke: '#fef08a', 'stroke-width': 2, 'stroke-dasharray': '10 8' }),
        ...rays
      ]));
      for (let i = 0; i < 10; i++) {
        const sp = document.createElement('span');
        sp.className = 'prop-impact-spark';
        sp.style.setProperty('--ang', `${i * 36 + (i % 2) * 10}deg`);
        sp.style.setProperty('--dist', `${44 + (i % 3) * 16}px`);
        sp.style.setProperty('--hue', i % 2 === 0 ? '46' : '38');
        impact.append(sp);
      }
    }

    const caption = document.createElement('span');
    caption.className = 'prop-impact-label';
    caption.textContent = prop.id === 'egg' ? '啪！臭鸡蛋' : prop.id === 'basket' ? '扣上臭棋篓子！' : '至尊荣誉 · 黄金马桶！';
    impact.append(caption);
    fx.append(proj, impact);
  } else if (prop.category === 'cheer') {
    if (prop.id === 'tea') {
      // 二级 · 奉清茶：翡翠茶香涟漪 + 袅袅茶烟
      const ripple = document.createElement('div');
      ripple.className = 'prop-tea-ripple';
      const steam = makePropSvg('0 0 120 120', 'prop-tea-steam', [
        sEl('path', { d: 'M42 78 C36 62 48 52 42 36', fill: 'none', stroke: '#6ee7b7', 'stroke-width': 3, 'stroke-linecap': 'round' }),
        sEl('path', { d: 'M60 74 C54 56 66 46 60 28', fill: 'none', stroke: '#a7f3d0', 'stroke-width': 3.2, 'stroke-linecap': 'round' }),
        sEl('path', { d: 'M78 78 C72 62 84 52 78 36', fill: 'none', stroke: '#34d399', 'stroke-width': 3, 'stroke-linecap': 'round' })
      ]);
      const cup = document.createElement('div');
      cup.className = 'prop-cheer-center';
      cup.append(renderPropGraphic(prop.id, 64));
      const label = document.createElement('span');
      label.className = 'prop-banner-label';
      label.textContent = `${side(senderColor)}奉上清茶`;
      fx.append(ripple, steam, cup, label);
    } else {
      // 一级 · 小烟花：升空流光 + 双层 18 星花绽放
      const rocket = document.createElement('span');
      rocket.className = 'prop-firework-rocket';
      fx.append(rocket);
      const count = 18;
      for (let i = 0; i < count; i++) {
        const p = document.createElement('span');
        const inner = i % 2 === 1;
        p.className = `prop-particle${inner ? ' is-inner' : ''}`;
        const angle = (360 / count) * i + (i % 3) * 5;
        const dist = inner ? 46 + (i % 3) * 10 : 76 + (i % 3) * 18;
        p.style.setProperty('--ang', `${angle}deg`);
        p.style.setProperty('--dist', `${dist}px`);
        p.style.setProperty('--hue', String(inner ? 48 : (i * 34 + 260) % 360));
        fx.append(p);
      }
      const icon = document.createElement('div');
      icon.className = 'prop-cheer-center is-delayed';
      icon.append(renderPropGraphic(prop.id, 64));
      const label = document.createElement('span');
      label.className = 'prop-banner-label is-delayed';
      label.textContent = '小烟花 · 好棋！';
      fx.append(icon, label);
    }
  } else if (prop.id === 'hourglass') {
    // 二级 · 催促沙漏：轻快双滴答环 + 180° 翻转沙漏
    const r1 = document.createElement('div');
    r1.className = 'prop-aura-ring';
    const r2 = document.createElement('div');
    r2.className = 'prop-aura-ring is-echo';
    const icon = document.createElement('div');
    icon.className = 'prop-aura-icon prop-hourglass-spin';
    icon.append(renderPropGraphic(prop.id, 64));
    const label = document.createElement('span');
    label.className = 'prop-banner-label';
    label.textContent = '快落子啦…';
    fx.append(r1, r2, icon, label);
  } else if (prop.id === 'blackflash') {
    // 一级 · 黑闪火花：黑红不规则雷弧 + 空间扭曲冲击环（不遮挡棋盘）
    const bolts = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * 60 + 20) * (Math.PI / 180);
      const x1 = 150 + Math.cos(a) * 28;
      const y1 = 150 + Math.sin(a) * 28;
      const x2 = 150 + Math.cos(a + 0.18) * 78;
      const y2 = 150 + Math.sin(a + 0.18) * 78;
      const x3 = 150 + Math.cos(a - 0.12) * 126;
      const y3 = 150 + Math.sin(a - 0.12) * 126;
      const d = `M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} L${x3.toFixed(1)} ${y3.toFixed(1)}`;
      bolts.push(
        sEl('path', { d, fill: 'none', stroke: '#dc2626', 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        sEl('path', { d, fill: 'none', stroke: '#09090b', 'stroke-width': 3.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      );
    }
    const bfSvg = makePropSvg('0 0 300 300', 'prop-blackflash-svg', [
      sEl('circle', { cx: 150, cy: 150, r: 44, fill: 'rgba(9,9,11,0.55)', stroke: '#ef4444', 'stroke-width': 4 }),
      ...bolts
    ]);
    const ring = document.createElement('div');
    ring.className = 'prop-aura-ring';
    const icon = document.createElement('div');
    icon.className = 'prop-aura-icon';
    icon.append(renderPropGraphic(prop.id, 68));
    const label = document.createElement('span');
    label.className = 'prop-banner-label';
    label.textContent = '黑 闪 ！';
    fx.append(ring, bfSvg, icon, label);
  } else {
    // 特级 · 领域威压：边缘微暗角 + 三重交错紫金震荡环 + 旋转术式阵 + 8 颗咒力星屑
    const edgeGlow = document.createElement('div');
    edgeGlow.className = 'prop-domain-edge';
    const rune = makePropSvg('0 0 300 300', 'prop-domain-rune', [
      sEl('circle', { cx: 150, cy: 150, r: 124, fill: 'none', stroke: 'rgba(192,132,252,0.72)', 'stroke-width': 2.6, 'stroke-dasharray': '16 10' }),
      sEl('circle', { cx: 150, cy: 150, r: 94, fill: 'none', stroke: 'rgba(253,224,71,0.68)', 'stroke-width': 2, 'stroke-dasharray': '8 8' })
    ]);
    const r1 = document.createElement('div');
    r1.className = 'prop-aura-ring';
    const r2 = document.createElement('div');
    r2.className = 'prop-aura-ring is-echo';
    const r3 = document.createElement('div');
    r3.className = 'prop-aura-ring is-echo2';
    for (let i = 0; i < 8; i++) {
      const sp = document.createElement('span');
      sp.className = 'prop-particle is-domain-spark';
      sp.style.setProperty('--ang', `${i * 45 + 12}deg`);
      sp.style.setProperty('--dist', `${96 + (i % 2) * 34}px`);
      sp.style.setProperty('--hue', i % 2 === 0 ? '275' : '46');
      fx.append(sp);
    }
    const icon = document.createElement('div');
    icon.className = 'prop-aura-icon';
    icon.append(renderPropGraphic(prop.id, 72));
    const label = document.createElement('span');
    label.className = 'prop-banner-label';
    label.textContent = '特级威压 · 领域展开';
    fx.append(edgeGlow, rune, r1, r2, r3, icon, label);
  }

  layer.append(fx);
  setTimeout(() => fx.remove(), prop.tier === 'ssr' ? 2550 : prop.tier === 'sr' ? 2150 : 1780);
}

// A poll can cover a card play and a later counter or promotion. The latter
// replaces lastEvent, but the original cast is still in the shared move list.
export function cardFlashesSince(room, previousPly, previousSeq) {
  const latest = room.jujutsu?.lastEvent;
  const events = [];
  for (let i = previousPly; i < room.history.length; i++) {
    const step = room.history[i];
    if (!CARD_MAP.has(step.cardId) || (latest && step.position === `card:${latest.seq}`)) continue;
    events.push({
      color: step.color,
      cardId: step.cardId,
      summary: step.notation,
      fx: {
        from: step.from,
        to: step.to,
        ...(Number.isInteger(step.shrineCenter) ? {
          shrineCenter: step.shrineCenter,
          hitIndices: [
            step.from,
            ...(Array.isArray(step.additionalCaptures) ? step.additionalCaptures.map(a => a.index) : [])
          ].filter(Number.isInteger)
        } : {}),
        ...(step.counterCaptured ? { counterSlash: true } : {})
      }
    });
  }
  if (latest?.seq > previousSeq && CARD_MAP.has(latest.cardId)) events.push(latest);
  return events;
}

export function boardMoveVfxSince(room, previousPly) {
  const history = room?.history || [];
  const moves = [];
  for (let i = Math.max(0, previousPly); i < history.length; i++) {
    const step = history[i];
    if (!step || step.cardId) continue;
    if (typeof step.notation === 'string' && step.notation.includes('·咒缚')) {
      moves.push({ cardId: 'maki_move', color: step.color, fx: { from: step.from, to: step.to } });
    } else if (i >= 1 && history[i - 1]?.cardId === 'gojo' && history[i - 1]?.color === step.color) {
      moves.push({ cardId: step.captured ? 'gojo_purple' : 'gojo_step1', color: step.color, fx: { from: step.from, to: step.to } });
    } else if (i >= 2 && history[i - 2]?.cardId === 'gojo' && history[i - 2]?.color === step.color && !history[i - 1]?.cardId) {
      moves.push({ cardId: step.captured ? 'gojo_purple' : 'gojo_step2', color: step.color, fx: { from: step.from, to: step.to } });
    }
  }
  return moves;
}

export function createJujutsuController({
  request,
  getRoom,
  getUser,
  onRoomUpdate,
  onEconomyUpdate,
  onOpenGachaShop,
  onClearSelection,
  showToast,
  openDialog,
  closeDialog,
  renderBoard,
  onAnimateMove,
  onSetupDeckChange
}) {
  let targeting = null;
  let busyCard = false;
  let lastRoomCode = null;
  let lastEventSeq = 0;
  let lastLivePly = 0;
  let lastUnlockRound = null;
  let lastStarterSlots = null;
  let lastReviewPly = null;
  const flashQueue = [];
  let activeFlash = null;
  let afterFlashes = null;
  let heldBoard = null;
  let heldRevealTimer = null;
  let setupRoomCode = null;
  let setupDeck = [];

  function ownedCardSet() {
    const list = getUser()?.economy?.ownedCards || [];
    return new Set(list);
  }

  function trialCardMap() {
    return getUser()?.economy?.trialCards || {};
  }

  function trialCountFor(cardId) {
    if (ownedCardSet().has(cardId)) return 0;
    return Number(trialCardMap()[cardId] || 0);
  }

  function maxCopiesForCard(cardId) {
    if (ownedCardSet().has(cardId)) return Infinity;
    return trialCountFor(cardId);
  }

  function sanitizeSetupDeck(list) {
    const counts = Object.create(null);
    const out = [];
    for (const id of list) {
      if (!CARD_MAP.has(id)) continue;
      const limit = maxCopiesForCard(id);
      if (limit <= 0) continue;
      counts[id] = (counts[id] || 0) + 1;
      if (counts[id] <= limit) out.push(id);
    }
    return out;
  }

  function validSwapPartners(board, color, firstIdx, jj) {
    const out = new Set();
    for (let i = 0; i < 90; i++) {
      if (validSwapBoard(board, color, firstIdx, i, jj)) out.add(i);
    }
    return out;
  }

  function validMegumiDestinations(board, color, firstIdx, jj) {
    const p = board[firstIdx];
    const out = new Set();
    if (!p || p.color !== color || p.type === 'k' || p.type === 'x' || isFrozen(jj, color, firstIdx)) return out;
    for (let i = 0; i < 90; i++) {
      if (board[i] || !isOwnHalf(color, i) || !isLegalSquareForPiece(p, i)) continue;
      const copy = board.slice();
      copy[i] = p;
      copy[firstIdx] = null;
      if (safeAtTurnEnd(copy, color, jj)) out.add(i);
    }
    return out;
  }

  function computeValidTargetSet() {
    const room = getRoom();
    const out = new Set();
    if (!targeting || !room || room.mode !== 'jujutsu' || room.status !== 'playing') return out;
    const myColor = room.myColor;
    const opp = other(myColor);
    const board = room.board;
    const jj = room.jujutsu;
    const { card, step, firstIndex } = targeting;

    if (card.id === 'sukuna') return shrineCenters(board, myColor, jj);
    if (isExpansionCard(card.id)) {
      const plays = expansionPlays(card.id, board, myColor, jj);
      if (card.id === 'choso') return new Set(step === 1
        ? plays.map(play => play.from)
        : plays.filter(play => play.from === firstIndex).map(play => play.to));
      return new Set(plays.map(play => play.target));
    }
    if (card.targetType === 'own_non_king') {
      for (let i = 0; i < 90; i++) {
        if (board[i]?.color === myColor && board[i].type !== 'k' && board[i].type !== 'x') out.add(i);
      }
    } else if (card.targetType === 'enemy_non_king') {
      for (let i = 0; i < 90; i++) {
        if (board[i]?.color === opp && board[i].type !== 'k' && board[i].type !== 'x') {
          out.add(i);
        }
      }
    } else if (card.targetType === 'enemy_knockback') {
      for (let i = 0; i < 90; i++) {
        const p = board[i];
        if (!p || p.color !== opp || p.type === 'k' || p.type === 'x' || isFrozen(jj, opp, i)) continue;
        const dest = nobaraKnockbackDest(opp, i);
        if (dest < 0 || board[dest] || !isLegalSquareForPiece(p, dest)) continue;
        const copy = board.slice();
        copy[dest] = p;
        copy[i] = null;
        if (inJujutsuCheck(copy, myColor, jj)) continue;
        const effects = { ...jj?.effects };
        for (const key of ['miwa', 'panda']) {
          const effect = effects[key];
          if (effect?.owner === opp && effect.index === i) effects[key] = { ...effect, index: dest };
        }
        const afterKnockback = { ...jj, effects, cardUsedThisTurn: true, lastEvent: { cardId: card.id, color: myColor } };
        if (legalMovesWithJujutsu(copy, myColor, afterKnockback).length) out.add(i);
      }
    } else if (card.targetType === 'mai_pawn_spawn') {
      const pawnCount = board.filter(p => p && p.color === myColor && p.type === 'p').length;
      if (pawnCount < 5) {
        for (let i = 0; i < 90; i++) {
          if (board[i] || !isMaiSpawnSquare(myColor, i)) continue;
          const copy = board.slice();
          copy[i] = { color: myColor, type: 'p' };
          if (safeAtTurnEnd(copy, myColor, jj)) out.add(i);
        }
      }
    } else if (card.targetType === 'swap_own_two') {
      if (step === 1) {
        for (let i = 0; i < 90; i++) {
          if (board[i]?.color === myColor && board[i].type !== 'x' && !isFrozen(jj, myColor, i) && validSwapPartners(board, myColor, i, jj).size > 0) {
            out.add(i);
          }
        }
      } else if (firstIndex !== null) {
        return validSwapPartners(board, myColor, firstIndex, jj);
      }
    } else if (card.targetType === 'own_to_own_half_empty') {
      if (step === 1) {
        for (let i = 0; i < 90; i++) {
          if (board[i]?.color === myColor && board[i].type !== 'k' && board[i].type !== 'x' && !isFrozen(jj, myColor, i) && validMegumiDestinations(board, myColor, i, jj).size > 0) {
            out.add(i);
          }
        }
      } else if (firstIndex !== null) {
        return validMegumiDestinations(board, myColor, firstIndex, jj);
      }
    }
    return out;
  }

  function clearTargeting() {
    if (!targeting) return;
    targeting = null;
    renderTargetBar();
    renderBoard();
  }

  function renderTargetBar() {
    const bar = $('jujutsu-target-bar');
    if (!bar) return;
    const confirm = $('jujutsu-shrine-confirm');
    if (confirm) confirm.hidden = !targeting?.shrine;
    if (!targeting) {
      bar.hidden = true;
      return;
    }
    const { card, step } = targeting;
    let prompt = '';
    if (card.id === 'miwa') prompt = '点击 1 枚己方非将帅棋子，挂载「简易领域」反斩';
    else if (card.id === 'inumaki') prompt = '点击 1 枚敌方非将帅棋子，施加咒言「别动」定身';
    else if (card.id === 'nobara') prompt = '点击 1 枚敌方非将帅棋子向后击退 1 格，发动后仍轮到你走棋';
    else if (card.id === 'panda') prompt = '点击 1 枚己方非将帅棋子，施加「铁躯护体」';
    else if (card.id === 'mai') prompt = '点击己方半场高亮兵线空位，构筑 1 枚己方兵/卒';
    else if (card.id === 'sukuna') prompt = targeting.shrine
      ? (targeting.shrine.random
        ? `范围内共 ${targeting.shrine.candidates.length} 子，将随机斩除 2 子（可改选中心）`
        : `将斩除 ${targeting.shrine.captures.length} 子，可改选中心`)
      : '点选 3×3 区域中心预览，最多斩除 2 枚（将帅、车除外）';
    else if (card.id === 'nishimiya') prompt = '点击 1 枚可向前跳两格的己方兵/卒';
    else if (card.id === 'mechamaru') prompt = '点击己方半场高亮空格放置傀儡屏障';
    else if (card.id === 'choso') prompt = step === 1 ? '点击 1 枚己方炮' : '点击三格内可直线吃到的敌子';
    else if (card.id === 'higuruma') prompt = '选择 1 枚己方两子均可合法吃到的敌方非将帅棋子';
    else if (card.id === 'todo') prompt = step === 1 ? '点击第 1 枚要换位的己方棋子' : '点击第 2 枚要互换位置的己方棋子';
    else if (card.id === 'megumi') prompt = step === 1 ? '点击 1 枚要瞬移的己方非将帅棋子' : '点击己方半场一处高亮空位完成影遁';
    const textEl = $('jujutsu-target-text');
    const costLabel = ownedCardSet().has(card.id) ? `${card.cost} 币` : '体验卡';
    if (textEl) textEl.textContent = targeting.shrine
      ? `${card.skill} · ${costLabel}　${prompt}`
      : `${card.character} · ${card.skill}（${costLabel}）：${prompt}`;
    bar.hidden = false;
  }

  function cardDisabledReason({ card, source, state }, room) {
    if (!room || room.mode !== 'jujutsu') return '当前不可发动';
    if (room.status !== 'playing') return '等待开局';
    const myColor = room.myColor;
    const jj = room.jujutsu;
    if (!myColor || !jj) return '观战不可操作';
    if (state === 'played') return '已打出';
    if (state === 'sealed') return '已被没收封印';
    if (state === 'locked') return card.tier === 'ssr' ? '特级在第三或第四次解锁' : '尚未解锁';
    if (state === 'limit') return '特级额度已用';
    if (source === 'reinforcement' && jj.reinforcements?.[myColor]?.cardId !== card.id) return '补充牌未到手';
    if (room.turn !== myColor) return '等待己方回合';
    if (jj.pendingPromotion) return '请先完成升变';
    if (jj.cardUsedThisTurn) return '本回合已发动过卡牌';
    if (card.id === 'gojo' && !gojoFirstMoves(room.board, myColor, jj).length) return '没有合规的首步';
    if (card.id === 'sukuna' && !shrineCenters(room.board, myColor, jj).size) return '没有可斩除的区域';
    if (card.id === 'mai') {
      const pawnCount = (room.board || []).filter(p => p && p.color === myColor && p.type === 'p').length;
      if (pawnCount >= 5) return '盘面兵/卒已满 5 枚';
    }
    if (isExpansionCard(card.id) && !expansionPlays(card.id, room.board, myColor, jj).length) return '当前无合法目标';
    if (!ownedCardSet().has(card.id)) {
      if (trialCountFor(card.id) <= 0) return '体验卡已用完';
      return '';
    }
    const coins = Number(getUser()?.economy?.coins ?? 0);
    if (coins < card.cost) return `偷偷币不足 (${coins}/${card.cost})`;
    return '';
  }

  function syncSetupDeck(room) {
    if (!room || room.mode !== 'jujutsu' || !room.myColor) return;
    if (room.code !== setupRoomCode) {
      setupRoomCode = room.code;
      const serverDeck = room.jujutsu?.decks?.[room.myColor] || [];
      setupDeck = sanitizeSetupDeck(serverDeck);
    } else {
      setupDeck = sanitizeSetupDeck(setupDeck);
    }
  }

  function getSelectedDeck() {
    return sanitizeSetupDeck(setupDeck);
  }

  function changeSetupCardCount(card, delta) {
    const room = getRoom();
    const limit = maxCopiesForCard(card.id);
    if (!room || room.status !== 'setup' || room.ready?.[room.myColor] || limit <= 0) return;
    if (delta < 0) {
      const idx = setupDeck.lastIndexOf(card.id);
      if (idx >= 0) setupDeck.splice(idx, 1);
      renderSetupDeck(room);
      onSetupDeckChange?.();
      return;
    }
    const maxDeck = room.jujutsu?.maxDeckSize || 4;
    const maxSsr = room.jujutsu?.maxSsrPerMatch || 1;
    if (setupDeck.length >= maxDeck) {
      showToast(`每局最多携带 ${maxDeck} 张卡牌，请先取消一张再选`);
      return;
    }
    const currentCount = setupDeck.filter(id => id === card.id).length;
    if (currentCount >= limit) {
      showToast(`「${card.character}」当前仅有 ${limit} 张体验卡`);
      return;
    }
    if (card.tier === 'ssr') {
      const ssrCount = setupDeck.filter(id => CARD_MAP.get(id)?.tier === 'ssr').length;
      if (ssrCount >= maxSsr) {
        showToast(`每局最多携带 ${maxSsr} 张特级卡牌`);
        return;
      }
    }
    setupDeck.push(card.id);
    renderSetupDeck(room);
    onSetupDeckChange?.();
  }

  function renderSetupDeck(room) {
    const section = $('setup-deck-section');
    const grid = $('setup-deck-grid');
    const meta = $('setup-deck-meta');
    const dlg = $('start-confirm-dialog');
    const isJJSetup = Boolean(room && room.mode === 'jujutsu' && room.status === 'setup' && room.myColor);
    if (dlg) dlg.classList.toggle('is-jujutsu-setup', isJJSetup);
    if (!section || !grid) return;
    section.hidden = !isJJSetup;
    if (!isJJSetup) return;

    syncSetupDeck(room);
    const maxDeck = room.jujutsu?.maxDeckSize || 4;
    const maxSsr = room.jujutsu?.maxSsrPerMatch || 1;
    const myReady = Boolean(room.ready?.[room.myColor]);
    const activeDeck = myReady ? (room.jujutsu?.decks?.[room.myColor] || setupDeck) : setupDeck;
    const ssrCount = activeDeck.filter(id => CARD_MAP.get(id)?.tier === 'ssr').length;

    if (meta) {
      meta.textContent = `已选 ${activeDeck.length} / ${maxDeck} · 特级 ${ssrCount} / ${maxSsr}`;
    }

    const owned = ownedCardSet();
    // Sort: owned cards first, then unowned with trial cards, then locked cards
    const orderedCards = [
      ...CARDS.filter(c => owned.has(c.id)),
      ...CARDS.filter(c => !owned.has(c.id) && trialCountFor(c.id) > 0),
      ...CARDS.filter(c => !owned.has(c.id) && trialCountFor(c.id) <= 0)
    ];
    const layoutKey = orderedCards.map(c => `${c.id}:${owned.has(c.id) ? 'o' : 't' + trialCountFor(c.id)}`).join(',');
    if (grid.dataset.layoutKey !== layoutKey) {
      grid.dataset.layoutKey = layoutKey;
      grid.textContent = '';
      for (const card of orderedCards) {
        const isOwned = owned.has(card.id);
        const trials = isOwned ? 0 : trialCountFor(card.id);
        const usable = isOwned || trials > 0;
        const tile = document.createElement('div');
        tile.className = 'setup-deck-tile';
        tile.dataset.cardId = card.id;
        const el = createFoilCardElement(card, {
          owned: usable,
          showEmblem: !usable,
          trialCount: trials,
          statusText: isOwned ? '未携带' : trials > 0 ? `体验 ×${trials}` : ''
        });
        tile.append(el);
        if (usable) {
          const controls = document.createElement('div');
          controls.className = 'setup-deck-quantity';
          const adjust = (delta, label, action) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button button-secondary';
            button.dataset.adjust = action;
            button.textContent = label;
            button.setAttribute('aria-label', `${delta > 0 ? '增加' : '减少'}一张${card.character}起手牌`);
            button.addEventListener('click', () => changeSetupCardCount(card, delta));
            return button;
          };
          const count = document.createElement('span');
          count.className = 'setup-deck-quantity-value';
          controls.append(adjust(-1, '−', 'remove'), count, adjust(1, '+', 'add'));
          tile.append(controls);
        }
        grid.append(tile);
      }
    }
    // Keep card art in place while the player adjusts quantities.
    for (const tile of grid.children) {
      const cid = tile.dataset.cardId;
      const card = CARD_MAP.get(cid);
      const isOwned = owned.has(cid);
      const trials = isOwned ? 0 : trialCountFor(cid);
      if (!card || (!isOwned && trials <= 0)) continue;
      const count = activeDeck.filter(id => id === cid).length;
      const el = tile.firstElementChild;
      el.classList.toggle('is-deck-picked', count > 0);
      el.querySelector('.jj-card-status').textContent = isOwned
        ? (count ? `已携带 ×${count}` : '未携带')
        : (count ? `体验携带 ${count}/${trials}` : `体验 ×${trials}`);
      tile.querySelector('.setup-deck-quantity-value').textContent = String(count);
      tile.querySelector('[data-adjust="remove"]').disabled = myReady || count === 0;
      tile.querySelector('[data-adjust="add"]').disabled = myReady || activeDeck.length >= maxDeck
        || (!isOwned && count >= trials)
        || (card.tier === 'ssr' && ssrCount >= maxSsr);
    }
  }

  function handlePickCardFromModal(entry) {
    const room = getRoom();
    if (!room || busyCard) return;
    const { card, source, starterSlot } = entry;
    const reason = cardDisabledReason(entry, room);
    if (reason) {
      showToast(reason);
      return;
    }
    closeDialog($('jujutsu-dialog'));
    onClearSelection?.();
    if (card.targetType === 'none') {
      void activateCard({ cardId: card.id, source, starterSlot });
      return;
    }
    targeting = { card, source, starterSlot, step: 1, firstIndex: null };
    const valid = computeValidTargetSet();
    if (!valid.size) {
      targeting = null;
      showToast(`当前棋盘没有符合「${card.character} · ${card.skill}」条件的目标`);
      return;
    }
    renderTargetBar();
    renderBoard();
  }

  function renderHandRow(grid, entries, room, color, interactive, isReview) {
    const owned = interactive ? ownedCardSet() : null;
    const key = JSON.stringify([room.code, color, interactive, isReview,
      entries.map(({ card, source, starterSlot, state }) => [
        card.id, source, starterSlot, state,
        interactive ? (owned.has(card.id) ? 'o' : `t${trialCountFor(card.id)}`) : ''
      ])]);
    const status = ({ card, source, state }) => {
      const prefix = source === 'reinforcement' ? '补充牌 · ' : '';
      if (state === 'played') return prefix + '已打出';
      if (state === 'sealed') return '已被没收封印';
      if (state === 'locked') return '';
      if (state === 'limit') return prefix + '特级额度已用';
      if (!interactive) return prefix + (isReview ? '回放只读' : '未打出');
      const trialPrefix = !owned.has(card.id) && trialCountFor(card.id) > 0 ? '体验 · ' : '';
      return prefix + (cardDisabledReason({ card, source, state }, room) || (trialPrefix + (card.consumesTurn ? '占回合 · 点击打出' : '瞬发 · 点击打出')));
    };

    if (grid.dataset.layoutKey !== key) {
      grid.dataset.layoutKey = key;
      grid.replaceChildren();
      grid.classList.toggle('has-five-cards', entries.length === 5);
      if (!entries.length) {
        const empty = document.createElement('div');
        empty.className = 'jj-hand-row-empty';
        empty.textContent = '本局暂无可显示的牌';
        grid.append(empty);
      }
      for (const entry of entries) {
        const playable = interactive && entry.state === 'ready';
        const isTrialCard = interactive && !owned.has(entry.card.id);
        const trials = isTrialCard ? trialCountFor(entry.card.id) : 0;
        const el = createFoilCardElement(entry.card, {
          statusText: status(entry),
          interactive: playable,
          locked: entry.state === 'locked',
          freeCost: isTrialCard,
          trialCount: trials,
          onClick: playable ? () => handlePickCardFromModal(entry) : null
        });
        el.classList.toggle('is-spent', ['played', 'sealed', 'limit'].includes(entry.state));
        grid.append(el);
      }
    }
    if (!interactive) return;
    entries.forEach((entry, i) => {
      if (entry.state !== 'ready') return;
      const el = grid.children[i];
      el.disabled = busyCard || Boolean(cardDisabledReason(entry, room));
      el.classList.toggle('is-disabled', el.disabled);
      el.querySelector('.jj-card-status').textContent = status(entry);
    });
  }

  function renderCardDialog(reviewPly = lastReviewPly) {
    const oppGrid = $('jujutsu-opp-grid');
    const selfGrid = $('jujutsu-self-grid');
    const room = getRoom();
    if (!oppGrid || !selfGrid || !room || room.mode !== 'jujutsu') return;

    const myColor = room.myColor;
    const selfColor = myColor || 'red';
    const oppColor = other(selfColor);
    const oppHand = jujutsuHandForSide(room, oppColor, reviewPly);
    const selfHand = jujutsuHandForSide(room, selfColor, reviewPly);
    const countReady = hand => hand.filter(entry => entry.state === 'ready').length;
    const selfCount = countReady(selfHand);
    const oppCount = countReady(oppHand);
    const isReview = reviewPly !== null;
    const interactive = Boolean(myColor && !isReview && room.status === 'playing' && !room.winner);

    const meta = $('jujutsu-picker-meta');
    if (meta) {
      const rounds = room.jujutsu.unlockRounds || CARD_UNLOCK_ROUNDS;
      meta.textContent = isReview
        ? `回放第 ${reviewPly} 步 · 双方当时手牌（只读）`
        : room.status === 'finished' ? '双方手牌 · 对局已结束'
        : `第 ${rounds.join('、')} 回合结束时各随机解锁 1 张 · 特级只在第 ${FIRST_SSR_ROUND} 或 ${rounds.at(-1)} 回合解锁`;
    }
    const titles = [
      ['jujutsu-opp-title', myColor ? `对方手牌（${side(oppColor)}）` : `${side(oppColor)}手牌`],
      ['jujutsu-self-title', myColor ? `己方手牌（${side(selfColor)}）` : `${side(selfColor)}手牌`],
      ['jujutsu-opp-count', `已解锁未打出 ${oppCount} / ${oppHand.length} 张`],
      ['jujutsu-self-count', `已解锁未打出 ${selfCount} / ${selfHand.length} 张`]
    ];
    for (const [id, title] of titles) {
      const el = $(id);
      if (el) el.textContent = title;
    }
    renderHandRow(oppGrid, oppHand, room, oppColor, false, isReview);
    renderHandRow(selfGrid, selfHand, room, selfColor, interactive, isReview);
  }

  async function activateCard(payload) {
    const room = getRoom();
    if (!room?.code || busyCard) return;
    busyCard = true;
    targeting = null;
    renderTargetBar();
    renderBoard();
    try {
      const data = await request(`/api/rooms/${room.code}/card`, {
        method: 'POST',
        body: { ...payload, version: room.version }
      });
      if (data.economy) onEconomyUpdate(data.economy);
      if (data.room) onRoomUpdate(data.room);
    } catch (error) {
      showToast(error.message || '卡牌发动失败');
    } finally {
      busyCard = false;
      if ($('jujutsu-dialog')?.open) renderCardDialog();
      renderBoard();
    }
  }

  async function submitPromotion(pieceType) {
    const room = getRoom();
    if (!room?.code || busyCard) return;
    busyCard = true;
    try {
      const data = await request(`/api/rooms/${room.code}/promote`, {
        method: 'POST',
        body: { pieceType, version: room.version }
      });
      closeDialog($('promote-dialog'));
      if (data.room) onRoomUpdate(data.room);
    } catch (error) {
      showToast(error.message || '升变失败');
    } finally {
      busyCard = false;
    }
  }

  function handleBoardClick(index) {
    if (!targeting) return false;
    if (targeting.card.targetType === 'none') {
      clearTargeting();
      return false;
    }
    const valid = computeValidTargetSet();
    const { card, source, starterSlot, step, firstIndex } = targeting;
    if (step === 2 && index === firstIndex) {
      targeting = { card, source, starterSlot, step: 1, firstIndex: null };
      renderTargetBar();
      renderBoard();
      return true;
    }
    if (!valid.has(index)) {
      if (targeting.shrine) {
        targeting = { card, source, starterSlot, step: 1, firstIndex: null };
        renderTargetBar();
        renderBoard();
      }
      showToast('请选择高亮标出的合法目标，或点取消退出选定');
      return true;
    }
    if (card.id === 'sukuna') {
      const room = getRoom();
      const shrine = resolveSukunaShrine(room.board, room.myColor, index, room.jujutsu, { preview: true });
      if (shrine) {
        targeting = { ...targeting, firstIndex: index, shrine, version: room.version };
        renderTargetBar();
        renderBoard();
      }
      return true;
    }
    if (card.targetType === 'own_non_king' || card.targetType === 'enemy_non_king'
        || card.targetType === 'enemy_knockback' || card.targetType === 'mai_pawn_spawn'
        || (isExpansionCard(card.id) && card.id !== 'choso')) {
      void activateCard({ cardId: card.id, source, starterSlot, target: index });
      return true;
    }
    if (card.targetType === 'swap_own_two' || card.targetType === 'own_to_own_half_empty' || card.id === 'choso') {
      if (step === 1) {
        targeting = { card, source, starterSlot, step: 2, firstIndex: index };
        renderTargetBar();
        renderBoard();
      } else {
        void activateCard({ cardId: card.id, source, starterSlot, from: firstIndex, to: index });
      }
      return true;
    }
    return true;
  }

  function clearHeldBoard() {
    clearTimeout(heldRevealTimer);
    heldRevealTimer = null;
    heldBoard = null;
  }

  function getHeldBoard(room) {
    if (!heldBoard || !room || room.code !== heldBoard.roomCode) return null;
    return heldBoard;
  }

  function resetFlashes() {
    clearTimeout(activeFlash?.timer);
    activeFlash?.stage.remove();
    activeFlash = null;
    flashQueue.length = 0;
    afterFlashes = null;
    clearHeldBoard();
  }

  function afterCardFlashes(callback) {
    if (activeFlash || flashQueue.length) afterFlashes = callback;
    else callback();
  }

  function playBoardActionOverlay(event, { delayMs = 0 } = {}) {
    const layer = $('board-jujutsu-flash');
    if (!layer || !event) return;
    const flipped = getRoom()?.myColor === 'black';
    const overlay = createBoardActionVfx(event, { flipped, delayMs });
    if (!overlay) return;
    layer.append(overlay);
    setTimeout(() => overlay.remove(), delayMs + boardActionDurationMs(event.cardId) + 120);
  }

  function syncFlashPlayback() {
    if (!activeFlash && !flashQueue.length) return;
    const covered = document.hidden || lastReviewPly !== null || document.querySelector('dialog[open]');
    if (covered) {
      if (activeFlash?.timer != null) {
        clearTimeout(activeFlash.timer);
        activeFlash.timer = null;
        activeFlash.remaining -= performance.now() - activeFlash.started;
        activeFlash.stage.classList.add('is-paused');
      }
      return;
    }
    if (activeFlash?.timer != null) return;
    if (!activeFlash) {
      const event = flashQueue.shift();
      const card = CARD_MAP.get(event.cardId);
      const hasBoard = hasBoardActionVfx(event);
      const dur = cardFlashDurationMs(card, { hasBoardAction: hasBoard });
      const stage = createCardFlashStage(event, { durationMs: dur });
      if (!stage) {
        if (flashQueue.length) return syncFlashPlayback();
        return;
      }
      $('board-jujutsu-flash').append(stage);
      const boardFxDelay = Math.max(0, dur - 40);
      if (hasBoard) playBoardActionOverlay(event, { delayMs: boardFxDelay });
      if (heldBoard && heldBoard.eventSeq === (event.seq ?? null)) {
        const revealDelay = boardFxDelay + boardActionImpactDelayMs(event.cardId);
        clearTimeout(heldRevealTimer);
        heldRevealTimer = setTimeout(() => {
          heldBoard = null;
          heldRevealTimer = null;
          renderBoard();
          if (hasBoard) onAnimateMove?.(event);
        }, revealDelay);
      }
      const totalHold = hasBoard ? boardFxDelay + boardActionImpactDelayMs(event.cardId) + 520 : dur;
      activeFlash = { stage, remaining: dur, totalRemaining: totalHold };
    }
    activeFlash.stage.classList.remove('is-paused');
    activeFlash.started = performance.now();
    activeFlash.timer = setTimeout(() => {
      activeFlash.stage.remove();
      const extraWait = Math.max(0, (activeFlash.totalRemaining || activeFlash.remaining) - activeFlash.remaining);
      activeFlash = null;
      if (flashQueue.length) return syncFlashPlayback();
      const callback = afterFlashes;
      afterFlashes = null;
      if (callback) {
        if (extraWait > 0) setTimeout(callback, extraWait);
        else callback();
      }
    }, activeFlash.remaining);
  }

  function showUnlockNotice(round, cards) {
    const dlg = $('jj-unlock-dialog');
    const grid = $('jj-unlock-card-grid');
    const meta = $('jj-unlock-meta');
    if (!dlg || !grid || !cards.length) return;
    grid.replaceChildren(...cards.map(card => createFoilCardElement(card, {
      owned: true,
      hero: cards.length === 1,
      statusText: '已解锁 · 可发动'
    })));
    if (meta) meta.textContent = `第 ${round} 回合 · 随机解锁 ${cards.length} 张起手牌`;
    if (!dlg.open) openDialog(dlg);
  }

  function renderEffectsBar(room, reviewPly = null) {
    const bar = $('jujutsu-effects-bar');
    if (!bar) return;
    if (!room || room.mode !== 'jujutsu') {
      bar.hidden = true;
      bar.textContent = '';
      return;
    }
    const isReview = reviewPly !== null;
    const step = isReview ? room.history?.[reviewPly - 1] : null;
    const jj = isReview ? step?.jjSnap : room.jujutsu;
    if (!jj) {
      bar.hidden = true;
      bar.textContent = '';
      return;
    }
    const nextMove = isReview ? room.history?.[reviewPly] : null;
    const activeTurn = isReview ? (nextMove?.color || (step ? other(step.color) : 'red')) : room.turn;
    const chips = [];
    if ((jj.extraMovesRemaining || 0) > 0) {
      chips.push({ cls: 'tier-ssr', text: `${side(activeTurn)} 无量空处 · 首步可吃子但不可将军` });
    }
    for (const owner of makiEffectOwners(jj.effects?.maki)) {
      chips.push({ cls: 'tier-sr', text: `${side(owner)} 天与咒缚（本局：马不蹩腿·相不塞眼）` });
    }
    for (const effects of [jj.effects, jj.effects?.next]) {
      if (!effects) continue;
      if (effects.gojo && (isReview || room.winner)) chips.push({ cls: 'tier-ssr', text: `${side(effects.gojo.owner)} 无下限护体` });
      if (effects.miwa) chips.push({ cls: 'tier-rare', text: `${side(effects.miwa.owner)} 简易领域（反斩）` });
      const freeze = effects.freeze || effects.nobara;
      if (freeze) chips.push({ cls: 'tier-rare', text: `${side(freeze.targetColor)} 1 子被定身` });
      if (effects.panda) chips.push({ cls: 'tier-rare', text: `${side(effects.panda.owner)} 铁躯护体` });
    }
    for (const c of ['red', 'black']) {
      if (jj.getoActive?.[c]) {
        const left = Math.max(0, 2 - (jj.getoUses?.[c] || 0));
        chips.push({ cls: 'tier-ssr', text: `${side(c)} 咒灵操术（剩 ${left}/2）` });
      }
    }
    bar.textContent = '';
    for (const chip of chips) {
      const el = document.createElement('span');
      el.className = `jj-effect-chip ${chip.cls}`;
      el.textContent = chip.text;
      bar.append(el);
    }
    bar.hidden = chips.length === 0;
  }

  function getBoardOverlay(room, reviewPly) {
    if (!room || room.mode !== 'jujutsu') return null;
    const isReview = reviewPly !== null;
    const jj = isReview ? room.history?.[reviewPly - 1]?.jjSnap : room.jujutsu;
    if (!jj) return null;
    const eff = jj.effects || {};
    const shrine = !isReview && targeting?.shrine;
    return {
      shrineSelecting: !isReview && targeting?.card.id === 'sukuna',
      shrineArea: shrine ? new Set(shrine.area) : null,
      shrineHits: shrine ? new Set(shrine.captures.map(hit => hit.index)) : null,
      effects: [eff, eff.next].filter(Boolean),
      targeting: !isReview && Boolean(targeting && targeting.card.targetType !== 'none'),
      validTargets: !isReview && !shrine && targeting ? computeValidTargetSet() : null,
      pickedTarget: !isReview ? (targeting?.firstIndex ?? -1) : -1
    };
  }

  function openPromotionIfPending() {
    const room = getRoom();
    const promoDlg = $('promote-dialog');
    const pendingPromo = room?.mode === 'jujutsu' && room.jujutsu?.pendingPromotion;
    if (pendingPromo && pendingPromo.color === room.myColor && !room.winner && promoDlg) {
      if (!promoDlg.open) openDialog(promoDlg);
      return true;
    }
    return false;
  }

  function onRoomSync(room, reviewPly = null, previousRoom = null) {
    lastReviewPly = reviewPly;
    const toggle = $('jujutsu-toggle');
    const isJJ = Boolean(room && room.mode === 'jujutsu');
    const canSeeBtn = Boolean(isJJ && (room.status === 'playing' || room.status === 'finished'));
    if (toggle) {
      toggle.hidden = !canSeeBtn;
      if (canSeeBtn) {
        const label = toggle.querySelector('[data-jj-label]');
        if (room.myColor && room.status === 'playing' && reviewPly === null) {
          const myRem = jujutsuHandForSide(room, room.myColor).filter(entry => entry.state === 'ready').length;
          if (label) label.textContent = `卡牌 (${myRem})`;
          const isMyTurn = room.turn === room.myColor && !room.jujutsu?.cardUsedThisTurn && myRem > 0;
          toggle.classList.toggle('is-jj-ready', isMyTurn);
        } else {
          if (label) label.textContent = '卡牌';
          toggle.classList.remove('is-jj-ready');
        }
      }
    }

    if (reviewPly !== null || !isJJ || room.status !== 'playing' || room.winner || room.turn !== room.myColor
        || room.jujutsu?.pendingPromotion || room.jujutsu?.cardUsedThisTurn
        || (targeting?.shrine && targeting.version !== room.version)) {
      if (targeting) clearTargeting();
    }
    if (!canSeeBtn && $('jujutsu-dialog')?.open) {
      closeDialog($('jujutsu-dialog'));
    }

    renderEffectsBar(room, reviewPly);
    renderSetupDeck(room);
    if ($('jujutsu-dialog')?.open) renderCardDialog(reviewPly);

    const promoDlg = $('promote-dialog');
    const pendingPromo = isJJ && reviewPly === null && room.jujutsu?.pendingPromotion;
    if (pendingPromo && pendingPromo.color === room.myColor && !room.winner) {
      if (promoDlg && !promoDlg.open) openDialog(promoDlg);
    } else if (promoDlg?.open) {
      closeDialog(promoDlg);
    }

    if (!room) {
      resetFlashes();
      lastRoomCode = null;
      lastEventSeq = 0;
      lastLivePly = 0;
      lastUnlockRound = null;
      lastStarterSlots = null;
      setupRoomCode = null;
      setupDeck = [];
      return;
    }
    if (room.code !== lastRoomCode) {
      resetFlashes();
      lastRoomCode = room.code;
      lastLivePly = room.history.length;
      lastEventSeq = room.jujutsu?.lastEvent?.seq || 0;
      lastUnlockRound = Number(room.jujutsu?.unlockedRound || 0);
      lastStarterSlots = room.myColor
        ? [...(room.jujutsu?.starterSlots?.[room.myColor] || [])]
        : null;
      return;
    }
    const unlockRound = Number(room.jujutsu?.unlockedRound || 0);
    const currentSlots = room.myColor
      ? [...(room.jujutsu?.starterSlots?.[room.myColor] || [])]
      : null;
    // Only live play advances the cursor. Reviewing old moves never emits a cast.
    if (reviewPly !== null) {
      clearHeldBoard();
      syncFlashPlayback();
      return;
    }
    // A round-20 save from the old schedule can gain a fourth slot at the same milestone.
    if (room.status === 'playing' && room.myColor && unlockRound > 0 && unlockRound >= lastUnlockRound) {
      const deck = room.jujutsu?.decks?.[room.myColor] || [];
      const previousSlots = lastStarterSlots || [];
      const unlocked = currentSlots
        .map((status, index) => status === 'ready' && previousSlots[index] === 'locked'
          ? CARD_MAP.get(deck[index]) : null)
        .filter(Boolean);
      if (unlocked.length) showUnlockNotice(unlockRound, unlocked);
    }
    lastUnlockRound = unlockRound;
    lastStarterSlots = currentSlots;
    if (isJJ) {
      const moveFx = boardMoveVfxSince(room, lastLivePly);
      const newFlashes = cardFlashesSince(room, lastLivePly, lastEventSeq);
      if (newFlashes.length > 0) {
        const firstBoardEv = newFlashes.find(hasBoardActionVfx);
        if (firstBoardEv && previousRoom?.code === room.code && Array.isArray(previousRoom.board)
            && !document.hidden && !document.querySelector('dialog[open]')) {
          clearHeldBoard();
          heldBoard = {
            roomCode: room.code,
            eventSeq: firstBoardEv.seq ?? null,
            board: previousRoom.board.slice(),
            history: previousRoom.history.slice(),
            check: Boolean(previousRoom.check)
          };
        }
        flashQueue.push(...newFlashes);
      } else if (heldBoard && previousRoom?.code === room.code && previousRoom.version !== room.version) {
        clearHeldBoard();
      }
      lastLivePly = room.history.length;
      lastEventSeq = room.jujutsu?.lastEvent?.seq || 0;
      syncFlashPlayback();
      for (const mv of moveFx) {
        playBoardActionOverlay(mv, { delayMs: 0 });
        const delay = boardActionImpactDelayMs(mv.cardId);
        if (delay > 0 && !heldBoard && previousRoom?.code === room.code && Array.isArray(previousRoom.board)
            && !document.hidden && !document.querySelector('dialog[open]')) {
          heldBoard = {
            roomCode: room.code,
            eventSeq: null,
            board: previousRoom.board.slice(),
            history: previousRoom.history.slice(),
            check: Boolean(previousRoom.check)
          };
          clearTimeout(heldRevealTimer);
          heldRevealTimer = setTimeout(() => {
            heldBoard = null;
            heldRevealTimer = null;
            renderBoard();
            onAnimateMove?.(mv);
          }, delay);
        } else {
          requestAnimationFrame(() => onAnimateMove?.(mv));
        }
      }
    }
  }

  function bindEvents() {
    document.addEventListener('visibilitychange', syncFlashPlayback);
    document.addEventListener('toggle', syncFlashPlayback, true);
    document.addEventListener('close', syncFlashPlayback, true);
    $('jujutsu-toggle')?.addEventListener('click', () => {
      const dlg = $('jujutsu-dialog');
      if (!dlg) return;
      if (dlg.open) {
        closeDialog(dlg);
        return;
      }
      onClearSelection?.();
      renderBoard();
      renderCardDialog(lastReviewPly);
      openDialog(dlg);
    });
    $('jujutsu-picker-shop')?.addEventListener('click', () => {
      closeDialog($('jujutsu-dialog'));
      onOpenGachaShop();
    });
    $('setup-deck-shop')?.addEventListener('click', () => {
      closeDialog($('start-confirm-dialog'));
      onOpenGachaShop();
    });
    $('jujutsu-shrine-confirm')?.addEventListener('click', () => {
      if (!targeting?.shrine || targeting.version !== getRoom()?.version) return;
      const { source, starterSlot, firstIndex } = targeting;
      void activateCard({ cardId: 'sukuna', source, starterSlot, shrineCenter: firstIndex });
    });
    $('jujutsu-target-cancel')?.addEventListener('click', () => clearTargeting());
    for (const btn of document.querySelectorAll('[data-promote-type]')) {
      btn.addEventListener('click', () => {
        void submitPromotion(btn.dataset.promoteType);
      });
    }
  }

  bindEvents();

  return {
    afterCardFlashes,
    getHeldBoard,
    isTargeting: () => Boolean(targeting),
    clearTargeting,
    handleBoardClick,
    getBoardOverlay,
    renderEffectsBar,
    renderCardDialog,
    renderSetupDeck,
    getSelectedDeck,
    openPromotionIfPending,
    onRoomSync
  };
}
