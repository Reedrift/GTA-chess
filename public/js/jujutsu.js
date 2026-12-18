import { inCheck } from '../rules.js';
import { $, other, side, svgNS } from './dom.js';
import { CARD_PLAY_COSTS } from './jujutsu-prices.js';
import { starterSlotStates } from './jujutsu-slots.js';
import { EXPANSION_CARDS, isExpansionCard } from './jujutsu-expansion.js';
import { expansionPlays, isOwnHalf, isPieceFrozen as isFrozen, legalMovesWithJujutsu, safeAtTurnEnd } from './jujutsu-rules.js';

export { isOwnHalf };

export const CARD_TIERS = Object.freeze({
  rare: { id: 'rare', label: '二级', short: '二级', cost: CARD_PLAY_COSTS.rare, dupPropCount: 1 },
  sr: { id: 'sr', label: '一级', short: '一级', cost: CARD_PLAY_COSTS.sr, dupPropCount: 1 },
  ssr: { id: 'ssr', label: '特级', short: '特级', cost: CARD_PLAY_COSTS.ssr, dupPropCount: 3 }
});

export const CARDS = Object.freeze([
  // 二级
  {
    id: 'miwa',
    character: '三轮霞',
    skill: '简易领域',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'own_non_king',
    freeDefault: false,
    description: '己方 1 枚非将帅子挂反斩 1 回合，被吃时反杀吃子敌子。'
  },
  {
    id: 'inumaki',
    character: '狗卷棘',
    skill: '咒言·别动',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'enemy_non_king',
    freeDefault: false,
    description: '定身 1 枚敌方非将帅子 1 回合，不可移动或位移。'
  },
  {
    id: 'nobara',
    character: '钉崎野蔷薇',
    skill: '刍灵咒法',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'enemy_knockback',
    freeDefault: false,
    description: '不占回合：将 1 枚敌方非将帅棋子朝敌方底线击退 1 格，随后己方仍可走子。'
  },
  {
    id: 'panda',
    character: '熊猫',
    skill: '铁躯护体',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'own_non_king',
    freeDefault: false,
    description: '己方 1 枚非将帅子护体 1 回合，对手下回合无法吃掉。'
  },
  {
    id: 'mai',
    character: '禅院真依',
    skill: '构筑术式',
    tier: 'rare',
    consumesTurn: true,
    targetType: 'mai_pawn_spawn',
    freeDefault: false,
    description: '占回合：在己方半场兵线空位构筑 1 枚兵/卒（盘面不足 5 枚可用）。'
  },
  EXPANSION_CARDS.nishimiya,
  EXPANSION_CARDS.mechamaru,
  // 一级
  {
    id: 'maki',
    character: '禅院真希',
    skill: '天与咒缚',
    tier: 'sr',
    consumesTurn: false,
    targetType: 'none',
    freeDefault: false,
    description: '不占走棋权：打出后本局持续生效，己方的马无视蹩马腿，相／象无视塞象眼。'
  },
  {
    id: 'todo',
    character: '东堂葵',
    skill: '不义游戏',
    tier: 'sr',
    consumesTurn: false,
    targetType: 'swap_own_two',
    freeDefault: false,
    description: '不占回合：互换两枚己方棋子位置（须合规则且不自将），随后己方仍可走子。'
  },
  {
    id: 'megumi',
    character: '伏黑惠',
    skill: '影遁',
    tier: 'sr',
    consumesTurn: true,
    targetType: 'own_to_own_half_empty',
    freeDefault: false,
    description: '占回合：将 1 枚己方非将帅子瞬移至己方半场合法空位。'
  },
  EXPANSION_CARDS.higuruma,
  EXPANSION_CARDS.choso,
  // 特级
  {
    id: 'geto',
    character: '夏油杰',
    skill: '咒灵操术',
    tier: 'ssr',
    consumesTurn: false,
    targetType: 'none',
    freeDefault: false,
    description: '本局生效：己方兵/卒过河后可变身为车、马、炮（限 2 次）。'
  },
  {
    id: 'gojo',
    character: '五条悟',
    skill: '无量空处',
    tier: 'ssr',
    consumesTurn: false,
    targetType: 'none',
    freeDefault: false,
    description: '本回合连走 2 步（首步禁将军），且下回合全子免疫被吃。'
  },
  {
    id: 'sukuna',
    character: '两面宿傩',
    skill: '伏魔御厨子',
    tier: 'ssr',
    consumesTurn: true,
    targetType: 'enemy_non_king',
    freeDefault: false,
    description: '占回合：指定 1 枚敌子必杀；其它敌子各有 5% 概率被斩，最多共 3 枚。'
  }
].map(card => ({ ...card, cost: CARD_PLAY_COSTS[card.tier] })));

export const PROPS = Object.freeze([
  { id: 'egg', tier: 'rare', category: 'throw', name: '扔臭鸡蛋', subtitle: '砸向对手将帅' },
  { id: 'tea', tier: 'rare', category: 'cheer', name: '奉清茶', subtitle: '敬对手一杯好茶' },
  { id: 'hourglass', tier: 'rare', category: 'aura', name: '催促沙漏', subtitle: '快点落子啦' },
  { id: 'basket', tier: 'sr', category: 'throw', name: '扣臭棋篓子', subtitle: '喜提草篓一顶' },
  { id: 'firework', tier: 'sr', category: 'cheer', name: '小烟花', subtitle: '这手棋真漂亮' },
  { id: 'blackflash', tier: 'sr', category: 'aura', name: '黑闪火花', subtitle: '黑红闪电震慑' },
  { id: 'toilet', tier: 'ssr', category: 'throw', name: '颁黄金马桶', subtitle: '至尊臭棋荣誉' },
  { id: 'domain', tier: 'ssr', category: 'aura', name: '领域威压', subtitle: '全盘咒力震荡' }
]);

export const PROP_CATEGORIES = Object.freeze({
  throw: '投掷',
  cheer: '喝彩',
  aura: '气势'
});

export const CARD_MAP = new Map(CARDS.map(c => [c.id, c]));
export const PROP_MAP = new Map(PROPS.map(p => [p.id, p]));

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

const RED_ADVISOR_POINTS = new Set([66, 68, 76, 84, 86]);
const BLACK_ADVISOR_POINTS = new Set([3, 5, 13, 21, 23]);
const RED_ELEPHANT_POINTS = new Set([47, 51, 63, 67, 71, 83, 87]);
const BLACK_ELEPHANT_POINTS = new Set([2, 6, 18, 22, 26, 38, 42]);

export function isLegalSquareForPiece(piece, index) {
  if (!piece || !Number.isInteger(index) || index < 0 || index >= 90) return false;
  const row = Math.floor(index / 9);
  const col = index % 9;
  if (piece.type === 'k') {
    if (col < 3 || col > 5) return false;
    return piece.color === 'red' ? row >= 7 && row <= 9 : row >= 0 && row <= 2;
  }
  if (piece.type === 'a') {
    return piece.color === 'red' ? RED_ADVISOR_POINTS.has(index) : BLACK_ADVISOR_POINTS.has(index);
  }
  if (piece.type === 'b') {
    return piece.color === 'red' ? RED_ELEPHANT_POINTS.has(index) : BLACK_ELEPHANT_POINTS.has(index);
  }
  if (piece.type === 'p') {
    if (piece.color === 'red') {
      if (row > 6) return false;
      if (row >= 5 && col % 2 !== 0) return false;
    } else {
      if (row < 3) return false;
      if (row <= 4 && col % 2 !== 0) return false;
    }
    return true;
  }
  return true;
}

function isMaiSpawnSquare(color, index) {
  if (!Number.isInteger(index) || index < 0 || index >= 90) return false;
  const row = Math.floor(index / 9);
  const col = index % 9;
  if (col % 2 !== 0) return false;
  return color === 'red' ? (row === 5 || row === 6) : (row === 3 || row === 4);
}

function nobaraKnockbackDest(oppColor, index) {
  const dest = oppColor === 'red' ? index + 9 : index - 9;
  return dest >= 0 && dest < 90 ? dest : -1;
}

function jujutsuLegalMoves(board, turn, jj) {
  let finalMoves = legalMovesWithJujutsu(board, turn, jj);
  const opp = other(turn);
  const eff = jj?.effects || {};
  const hasMiwa = eff.miwa?.owner === opp;
  if ((jj.extraMovesRemaining || 0) > 0) {
    const nonChecking = finalMoves.filter(m => {
      const sim = board.slice();
      const simHitMiwa = Boolean(hasMiwa && m.to === eff.miwa.index && board[m.to]?.color === opp);
      sim[m.to] = simHitMiwa ? null : sim[m.from];
      sim[m.from] = null;
      return !inCheck(sim, opp);
    });
    if (nonChecking.length) finalMoves = nonChecking;
  }
  return finalMoves;
}

export function jujutsuLegalDestinations(room, fromIndex) {
  return jujutsuLegalMoves(room.board, room.turn, room.jujutsu)
    .filter(m => m.from === fromIndex).map(m => m.to);
}

export function jujutsuHandForSide(room, color, reviewPly = null) {
  const jj = room?.jujutsu;
  const history = room?.history || [];
  const snap = reviewPly === null ? jj : history[reviewPly - 1]?.jjSnap;
  const used = snap?.used?.[color] ?? (reviewPly === null ? [] : history.slice(0, reviewPly)
    .filter(step => step.color === color && step.cardId && step.cardSource !== 'reinforcement')
    .map(step => step.cardId));
  const deck = jj?.decks?.[color] || [];
  const slots = starterSlotStates(deck, snap?.starterSlots?.[color], used, snap?.sealed?.[color]);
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
      && (color === room.myColor || reserve.usedAtPly != null)) {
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
  root.className = `jj-card tier-${card.tier}${owned ? ' is-owned' : ' is-locked'}${compact ? ' is-compact' : ''}${hero ? ' is-hero' : ''}${disabled ? ' is-disabled' : ''}`;
  root.classList.toggle('is-hand-locked', locked);
  root.dataset.cardId = card.id;
  root.title = `${card.character} · ${card.skill}（${tier.label} · ${card.cost} 币）— ${card.description}`;

  const frame = document.createElement('div');
  frame.className = 'jj-card-frame';

  const artWrap = document.createElement('div');
  artWrap.className = 'jj-card-art';

  const img = document.createElement('img');
  img.src = cardImageUrl(card.id, { emblem: !owned });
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
  costPill.className = 'jj-cost-pill';
  costPill.textContent = `${card.cost} 币`;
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

  if (prop.category === 'throw') {
    const proj = document.createElement('div');
    proj.className = 'prop-projectile';
    proj.append(renderPropGraphic(prop.id, 54));
    const impact = document.createElement('div');
    impact.className = 'prop-impact';
    const caption = document.createElement('span');
    caption.className = 'prop-impact-label';
    caption.textContent = prop.id === 'egg' ? '啪！臭鸡蛋' : prop.id === 'basket' ? '扣上臭棋篓子！' : '颁授黄金马桶！';
    impact.append(caption);
    fx.append(proj, impact);
  } else if (prop.category === 'cheer') {
    if (prop.id === 'tea') {
      const cup = document.createElement('div');
      cup.className = 'prop-cheer-center';
      cup.append(renderPropGraphic(prop.id, 68));
      const label = document.createElement('span');
      label.className = 'prop-banner-label';
      label.textContent = `${side(senderColor)}奉上清茶`;
      fx.append(cup, label);
    } else {
      const count = 12;
      for (let i = 0; i < count; i++) {
        const p = document.createElement('span');
        p.className = 'prop-particle';
        const angle = (360 / count) * i + (i % 3) * 7;
        const dist = 56 + (i % 3) * 22;
        p.style.setProperty('--ang', `${angle}deg`);
        p.style.setProperty('--dist', `${dist}px`);
        p.style.setProperty('--hue', String((i * 41) % 360));
        fx.append(p);
      }
      const icon = document.createElement('div');
      icon.className = 'prop-cheer-center';
      icon.append(renderPropGraphic(prop.id, 64));
      const label = document.createElement('span');
      label.className = 'prop-banner-label';
      label.textContent = '小烟花 · 好棋！';
      fx.append(icon, label);
    }
  } else {
    const ring = document.createElement('div');
    ring.className = 'prop-aura-ring';
    const icon = document.createElement('div');
    icon.className = 'prop-aura-icon';
    icon.append(renderPropGraphic(prop.id, 68));
    const label = document.createElement('span');
    label.className = 'prop-banner-label';
    label.textContent = prop.id === 'hourglass' ? '快落子啦…' : prop.id === 'blackflash' ? '黑 闪 ！' : '领 域 威 压';
    fx.append(ring, icon, label);
  }

  layer.append(fx);
  setTimeout(() => fx.remove(), prop.tier === 'ssr' ? 2600 : 2100);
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
  onSetupDeckChange
}) {
  let targeting = null;
  let busyCard = false;
  let lastRoomCode = null;
  let lastEventSeq = 0;
  let lastUnlockRound = null;
  let lastStarterSlots = null;
  let lastReviewPly = null;
  let flashTimer = null;
  let setupRoomCode = null;
  let setupDeck = [];

  function ownedCardSet() {
    const list = getUser()?.economy?.ownedCards || [];
    return new Set(list);
  }

  function validSwapPartners(board, color, firstIdx, jj) {
    const pA = board[firstIdx];
    const out = new Set();
    if (!pA || pA.color !== color || pA.type === 'x' || isFrozen(jj, color, firstIdx)) return out;
    for (let i = 0; i < 90; i++) {
      if (i === firstIdx) continue;
      const pB = board[i];
      if (!pB || pB.color !== color || pB.type === 'x' || isFrozen(jj, color, i)) continue;
      if (!isLegalSquareForPiece(pA, i) || !isLegalSquareForPiece(pB, firstIdx)) continue;
      const copy = board.slice();
      copy[firstIdx] = pB;
      copy[i] = pA;
      if (safeAtTurnEnd(copy, color)) out.add(i);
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
      if (safeAtTurnEnd(copy, color)) out.add(i);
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
          if (card.id === 'sukuna') {
            const copy = board.slice();
            copy[i] = null;
            if (!safeAtTurnEnd(copy, myColor)) continue;
          }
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
        if (inCheck(copy, myColor)) continue;
        const effects = { ...jj?.effects };
        for (const key of ['miwa', 'panda']) {
          const effect = effects[key];
          if (effect?.owner === opp && effect.index === i) effects[key] = { ...effect, index: dest };
        }
        const afterKnockback = { ...jj, effects, cardUsedThisTurn: true, lastEvent: { cardId: card.id, color: myColor } };
        if (jujutsuLegalMoves(copy, myColor, afterKnockback).length) out.add(i);
      }
    } else if (card.targetType === 'mai_pawn_spawn') {
      const pawnCount = board.filter(p => p && p.color === myColor && p.type === 'p').length;
      if (pawnCount < 5) {
        for (let i = 0; i < 90; i++) {
          if (board[i] || !isMaiSpawnSquare(myColor, i)) continue;
          const copy = board.slice();
          copy[i] = { color: myColor, type: 'p' };
          if (safeAtTurnEnd(copy, myColor)) out.add(i);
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
    else if (card.id === 'sukuna') prompt = '选择 1 枚敌方非将帅棋子必杀；其它敌子各有 5% 概率被斩，最多共 3 枚';
    else if (card.id === 'nishimiya') prompt = '点击 1 枚可向前跳两格的己方兵/卒';
    else if (card.id === 'mechamaru') prompt = '点击己方半场高亮空格放置傀儡屏障';
    else if (card.id === 'choso') prompt = step === 1 ? '点击 1 枚己方炮' : '点击三格内可直线吃到的敌子';
    else if (card.id === 'higuruma') prompt = '点击 1 枚被己方两子夹击的敌子';
    else if (card.id === 'todo') prompt = step === 1 ? '点击第 1 枚要换位的己方棋子' : '点击第 2 枚要互换位置的己方棋子';
    else if (card.id === 'megumi') prompt = step === 1 ? '点击 1 枚要瞬移的己方非将帅棋子' : '点击己方半场一处高亮空位完成影遁';
    const textEl = $('jujutsu-target-text');
    if (textEl) textEl.textContent = `${card.character} · ${card.skill}（${card.cost} 币）：${prompt}`;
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
    if (state === 'locked') return '尚未解锁，请等到第 5、10、20 或 30 回合';
    if (state === 'limit') return '特级额度已用';
    if (source === 'reinforcement' && jj.reinforcements?.[myColor]?.cardId !== card.id) return '补充牌未到手';
    if (room.turn !== myColor) return '等待己方回合';
    if (jj.pendingPromotion) return '请先完成升变';
    if (jj.cardUsedThisTurn) return '本回合已发动过卡牌';
    const opp = other(myColor);
    if (card.id === 'sukuna' && jj.effects?.gojo?.owner === opp) return '对方无下限保护中';
    if (card.id === 'mai') {
      const pawnCount = (room.board || []).filter(p => p && p.color === myColor && p.type === 'p').length;
      if (pawnCount >= 5) return '盘面兵/卒已满 5 枚';
    }
    if (isExpansionCard(card.id) && !expansionPlays(card.id, room.board, myColor, jj).length) return '当前无合法目标';
    const coins = Number(getUser()?.economy?.coins ?? 0);
    if (coins < card.cost) return `偷偷币不足 (${coins}/${card.cost})`;
    return '';
  }

  function syncSetupDeck(room) {
    if (!room || room.mode !== 'jujutsu' || !room.myColor) return;
    const owned = ownedCardSet();
    if (room.code !== setupRoomCode) {
      setupRoomCode = room.code;
      const serverDeck = room.jujutsu?.decks?.[room.myColor] || [];
      setupDeck = serverDeck.filter(id => owned.has(id) && CARD_MAP.has(id));
    } else {
      setupDeck = setupDeck.filter(id => owned.has(id) && CARD_MAP.has(id));
    }
  }

  function getSelectedDeck() {
    const owned = ownedCardSet();
    return setupDeck.filter(id => owned.has(id) && CARD_MAP.has(id));
  }

  function changeSetupCardCount(card, delta) {
    const room = getRoom();
    if (!room || room.status !== 'setup' || room.ready?.[room.myColor] || !ownedCardSet().has(card.id)) return;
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
    // Sort: owned cards first, unowned (locked) cards after
    const orderedCards = [
      ...CARDS.filter(c => owned.has(c.id)),
      ...CARDS.filter(c => !owned.has(c.id))
    ];
    const layoutKey = orderedCards.map(c => `${c.id}:${owned.has(c.id) ? 1 : 0}`).join(',');
    if (grid.dataset.layoutKey !== layoutKey) {
      grid.dataset.layoutKey = layoutKey;
      grid.textContent = '';
      for (const card of orderedCards) {
        const isOwned = owned.has(card.id);
        const tile = document.createElement('div');
        tile.className = 'setup-deck-tile';
        tile.dataset.cardId = card.id;
        const el = createFoilCardElement(card, {
          owned: isOwned,
          statusText: isOwned ? '未携带' : '未解锁'
        });
        tile.append(el);
        if (isOwned) {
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
      if (!card || !owned.has(cid)) continue;
      const count = activeDeck.filter(id => id === cid).length;
      const el = tile.firstElementChild;
      el.classList.toggle('is-deck-picked', count > 0);
      el.querySelector('.jj-card-status').textContent = count ? `已携带 ×${count}` : '未携带';
      tile.querySelector('.setup-deck-quantity-value').textContent = String(count);
      tile.querySelector('[data-adjust="remove"]').disabled = myReady || count === 0;
      tile.querySelector('[data-adjust="add"]').disabled = myReady || activeDeck.length >= maxDeck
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
    const key = JSON.stringify([room.code, color, interactive, isReview,
      entries.map(({ card, source, starterSlot, state }) => [card.id, source, starterSlot, state])]);
    const status = ({ card, source, state }) => {
      const prefix = source === 'reinforcement' ? '补充牌 · ' : '';
      if (state === 'played') return prefix + '已打出';
      if (state === 'sealed') return '已被没收封印';
      if (state === 'locked') return '🔒 未解锁';
      if (state === 'limit') return prefix + '特级额度已用';
      if (!interactive) return prefix + (isReview ? '回放只读' : '未打出');
      return prefix + (cardDisabledReason({ card, source, state }, room) || (card.consumesTurn ? '占回合 · 点击打出' : '瞬发 · 点击打出'));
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
        const el = createFoilCardElement(entry.card, {
          statusText: status(entry),
          interactive: playable,
          locked: entry.state === 'locked',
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
    const coins = Number(getUser()?.economy?.coins ?? 0);
    const isReview = reviewPly !== null;
    const interactive = Boolean(myColor && !isReview && room.status === 'playing' && !room.winner);

    const meta = $('jujutsu-picker-meta');
    if (meta) {
      meta.textContent = isReview
        ? `回放第 ${reviewPly} 步 · 双方当时手牌（只读）`
        : room.status === 'setup'
          ? `选牌阶段对方看不到 · 开局后牌组公开 · 每完成第 5、10、20、30 个回合，各随机解锁 1 张已选牌 · 偷偷币 ${coins}`
          : '双方牌组已公开（锁牌仅不能发动）· 每完成第 5、10、20、30 个回合，各随机解锁 1 张已选牌';
    }
    const titles = [
      ['jujutsu-opp-title', myColor ? `对方手牌（${side(oppColor)}）` : `${side(oppColor)}手牌`],
      ['jujutsu-self-title', myColor ? `己方手牌（${side(selfColor)}）` : `${side(selfColor)}手牌`],
      ['jujutsu-opp-count', `公开剩余 ${oppCount} / ${oppHand.length} 张`],
      ['jujutsu-self-count', `${myColor ? '' : '公开'}剩余 ${selfCount} / ${selfHand.length} 张`]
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
      showToast('请选择高亮标出的合法目标，或点取消退出选定');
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

  function showActivationFlash(event) {
    const layer = $('board-jujutsu-flash');
    if (!layer || !event?.cardId) return;
    const card = CARD_MAP.get(event.cardId);
    if (!card) return;
    clearTimeout(flashTimer);
    layer.textContent = '';

    // Minecraft Totem of Undying-inspired card launch + radial burst + particle explosion
    const stage = document.createElement('div');
    stage.className = `jj-totem-stage tier-${card.tier}`;

    const burst = document.createElement('div');
    burst.className = 'jj-totem-burst';
    burst.setAttribute('aria-hidden', 'true');

    const rays = document.createElement('div');
    rays.className = 'jj-totem-rays';
    rays.setAttribute('aria-hidden', 'true');

    const ring = document.createElement('div');
    ring.className = 'jj-totem-ring';
    ring.setAttribute('aria-hidden', 'true');

    const particles = document.createElement('div');
    particles.className = 'jj-totem-particles';
    particles.setAttribute('aria-hidden', 'true');
    const palettes = {
      rare: ['#fef08a', '#38bdf8', '#7dd3fc', '#4ade80', '#ffffff'],
      sr: ['#fef08a', '#c084fc', '#e879f9', '#4ade80', '#ffffff'],
      ssr: ['#fde047', '#f59e0b', '#34d399', '#38bdf8', '#ffffff']
    };
    const colors = palettes[card.tier] || palettes.rare;
    const count = 24;
    for (let i = 0; i < count; i++) {
      const p = document.createElement('span');
      p.className = 'jj-totem-particle';
      const deg = (360 / count) * i + ((i * 19) % 15) - 7;
      const rad = (deg * Math.PI) / 180;
      const dist = 92 + ((i * 37) % 86);
      const dx = Math.cos(rad) * dist;
      const dy = Math.sin(rad) * dist;
      const sz = 6 + (i % 4) * 3;
      p.style.setProperty('--dx', `${dx.toFixed(1)}px`);
      p.style.setProperty('--dy', `${dy.toFixed(1)}px`);
      p.style.setProperty('--sz', `${sz}px`);
      p.style.setProperty('--delay', `${(i % 5) * 28}ms`);
      p.style.setProperty('--pcol', colors[i % colors.length]);
      particles.append(p);
    }

    const cardWrap = document.createElement('div');
    cardWrap.className = 'jj-totem-card-wrap';
    const cardEl = createFoilCardElement(card, {
      owned: true,
      hero: true,
      statusText: `${side(event.color)}发动`
    });
    const flashSheen = document.createElement('div');
    flashSheen.className = 'jj-totem-sheen';
    flashSheen.setAttribute('aria-hidden', 'true');
    cardEl.append(flashSheen);
    cardWrap.append(cardEl);

    const caption = document.createElement('div');
    caption.className = 'jj-totem-caption';
    caption.textContent = event.summary || `${side(event.color)}发动「${card.character} · ${card.skill}」`;

    stage.append(burst, rays, ring, particles, cardWrap, caption);
    layer.append(stage);
    flashTimer = setTimeout(() => {
      stage.remove();
    }, 2250);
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
      chips.push({ cls: 'tier-ssr', text: `${side(activeTurn)} 无量空处 · 连走第一步（禁将军）` });
    }
    if (jj.effects?.gojo) {
      chips.push({ cls: 'tier-ssr', text: `${side(jj.effects.gojo.owner)} 无下限护体` });
    }
    const makiOwners = Array.isArray(jj.effects?.maki?.owners)
      ? jj.effects.maki.owners
      : jj.effects?.maki?.owner ? [jj.effects.maki.owner] : [];
    for (const owner of ['red', 'black'].filter(color => makiOwners.includes(color))) {
      chips.push({ cls: 'tier-sr', text: `${side(owner)} 天与咒缚（本局：马不蹩腿·相不塞眼）` });
    }
    if (jj.effects?.miwa) {
      chips.push({ cls: 'tier-rare', text: `${side(jj.effects.miwa.owner)} 简易领域（反斩）` });
    }
    const freezeEff = jj.effects?.freeze || jj.effects?.nobara;
    if (freezeEff) {
      chips.push({ cls: 'tier-rare', text: `${side(freezeEff.targetColor)} 1 子被定身` });
    }
    if (jj.effects?.panda) {
      chips.push({ cls: 'tier-rare', text: `${side(jj.effects.panda.owner)} 铁躯护体` });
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
    const freezeEff = eff.freeze || eff.nobara;
    return {
      frozenIndex: freezeEff ? freezeEff.index : -1,
      frozenColor: freezeEff ? freezeEff.targetColor : null,
      miwaIndex: eff.miwa ? eff.miwa.index : -1,
      miwaOwner: eff.miwa ? eff.miwa.owner : null,
      pandaIndex: eff.panda ? eff.panda.index : -1,
      pandaOwner: eff.panda ? eff.panda.owner : null,
      gojoOwner: eff.gojo ? eff.gojo.owner : null,
      targeting: !isReview && Boolean(targeting && targeting.card.targetType !== 'none'),
      validTargets: !isReview && targeting && targeting.card.targetType !== 'none' ? computeValidTargetSet() : null,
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

  function onRoomSync(room, reviewPly = null) {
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

    if (!isJJ || room.status !== 'playing' || room.winner || room.turn !== room.myColor) {
      if (targeting) clearTargeting();
    }
    if (!canSeeBtn && $('jujutsu-dialog')?.open) {
      closeDialog($('jujutsu-dialog'));
    }

    renderEffectsBar(room, reviewPly);
    renderSetupDeck(room);
    if ($('jujutsu-dialog')?.open) renderCardDialog(reviewPly);

    const promoDlg = $('promote-dialog');
    const pendingPromo = isJJ && room.jujutsu?.pendingPromotion;
    if (pendingPromo && pendingPromo.color === room.myColor && !room.winner) {
      if (promoDlg && !promoDlg.open) openDialog(promoDlg);
    } else if (promoDlg?.open) {
      closeDialog(promoDlg);
    }

    if (!room) {
      lastRoomCode = null;
      lastEventSeq = 0;
      lastUnlockRound = null;
      lastStarterSlots = null;
      setupRoomCode = null;
      setupDeck = [];
      const flash = $('board-jujutsu-flash');
      if (flash) flash.textContent = '';
      return;
    }
    if (room.code !== lastRoomCode) {
      lastRoomCode = room.code;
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
    if (reviewPly === null && room.myColor && unlockRound > (lastUnlockRound ?? unlockRound)) {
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
    const ev = room.jujutsu?.lastEvent;
    if (ev && ev.seq > lastEventSeq) {
      lastEventSeq = ev.seq;
      showActivationFlash(ev);
    }
  }

  function bindEvents() {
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
    $('jujutsu-target-cancel')?.addEventListener('click', () => clearTargeting());
    for (const btn of document.querySelectorAll('[data-promote-type]')) {
      btn.addEventListener('click', () => {
        void submitPromotion(btn.dataset.promoteType);
      });
    }
  }

  bindEvents();

  return {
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
