import { randomInt } from 'node:crypto';
import { allLegalMoves, inCheck, judgeSettledMove, playMove, positionFen } from '../public/rules.js';
import { CARD_PLAY_COSTS } from '../public/js/jujutsu-prices.js';
import { starterSlotStates } from '../public/js/jujutsu-slots.js';
import { EXPANSION_CARDS, isExpansionCard } from '../public/js/jujutsu-expansion.js';
import { boardAfterPuppetExpiry, enemy, expansionPlays, hasMakiEffect, isOwnHalf, isPieceFrozen, legalMovesWithJujutsu, makiEffectOwners, safeAtTurnEnd } from '../public/js/jujutsu-rules.js';

export { isOwnHalf, isPieceFrozen, legalMovesWithJujutsu };

export const GACHA_SINGLE_PRICE = 10;
export const GACHA_TEN_PRICE = 90;
export const GACHA_PITY_SR = 30;
export const GACHA_PITY_SSR = 100;
export const GACHA_ROLL_RANGE = 400;
export const MAX_DECK_SIZE = 4;
export const MAX_DECK_SSR = 1;
export const CARD_UNLOCK_ROUNDS = Object.freeze([5, 10, 20, 30]);
export const REINFORCEMENT_ROUND = CARD_UNLOCK_ROUNDS.at(-1);
export const MAX_CARDS_PER_MATCH = MAX_DECK_SIZE;
export const MAX_SSR_PER_MATCH = 1;
export const MAX_GETO_PROMOTIONS = 2;

export const CARD_TIERS = Object.freeze({
  rare: { id: 'rare', label: '二级', short: '二级', cost: CARD_PLAY_COSTS.rare, dupPropCount: 1 },
  sr: { id: 'sr', label: '一级', short: '一级', cost: CARD_PLAY_COSTS.sr, dupPropCount: 2 },
  ssr: { id: 'ssr', label: '特级', short: '特级', cost: CARD_PLAY_COSTS.ssr, dupPropCount: 3 }
});

export const CARDS = Object.freeze([
  // 二级
  {
    id: 'miwa',
    character: '三轮霞',
    grade: '二级',
    skill: '简易领域',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'own_non_king',
    freeDefault: false,
    description: '不占走棋权：给 1 枚己方非将帅棋子挂反斩 1 回合，对手下回合吃掉它时吃子敌子一并出局。'
  },
  {
    id: 'inumaki',
    character: '狗卷棘',
    grade: '二级',
    skill: '咒言·别动',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'enemy_non_king',
    freeDefault: false,
    description: '不占走棋权：指定 1 枚敌方非将帅棋子，对手下回合不可移动或位移它（唯一解将时豁免）。'
  },
  {
    id: 'nobara',
    character: '钉崎野蔷薇',
    grade: '二级',
    skill: '刍灵咒法',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'enemy_knockback',
    freeDefault: false,
    description: '不占走棋权：将 1 枚敌方非将帅棋子朝敌方底线击退 1 格，发动后己方仍可正常走棋。'
  },
  {
    id: 'panda',
    character: '熊猫',
    grade: '二级',
    skill: '铁躯护体',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'own_non_king',
    freeDefault: false,
    description: '不占走棋权：给 1 枚己方非将帅棋子护体 1 回合，对手下回合无法吃掉它（唯一解将时豁免）。'
  },
  {
    id: 'mai',
    character: '禅院真依',
    grade: '二级',
    skill: '构筑术式',
    tier: 'rare',
    consumesTurn: true,
    targetType: 'mai_pawn_spawn',
    freeDefault: false,
    description: '消耗走棋权：在己方半场兵线空位构筑 1 枚己方兵/卒（盘面己方兵/卒少于 5 枚时可用，不可自将）。'
  },

  { ...EXPANSION_CARDS.nishimiya, grade: '二级' },
  { ...EXPANSION_CARDS.mechamaru, grade: '二级' },
  // 一级
  {
    id: 'maki',
    character: '禅院真希',
    grade: '一级',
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
    grade: '一级',
    skill: '不义游戏',
    tier: 'sr',
    consumesTurn: false,
    targetType: 'swap_own_two',
    freeDefault: false,
    description: '不占走棋权：互换两枚己方棋子位置（将帅、士、相须在合法位置，且不得导致己方被将军）。'
  },
  {
    id: 'megumi',
    character: '伏黑惠',
    grade: '一级',
    skill: '影遁',
    tier: 'sr',
    consumesTurn: true,
    targetType: 'own_to_own_half_empty',
    freeDefault: false,
    description: '消耗走棋权：将 1 枚己方非将帅棋子瞬移至己方半场任意合法空位（不得导致己方被将军）。'
  },
  { ...EXPANSION_CARDS.higuruma, grade: '一级' },
  { ...EXPANSION_CARDS.choso, grade: '一级' },
  // 特级
  {
    id: 'geto',
    character: '夏油杰',
    grade: '特级',
    skill: '咒灵操术',
    tier: 'ssr',
    consumesTurn: false,
    targetType: 'none',
    freeDefault: false,
    description: '不占走棋权（本局生效）：己方兵/卒过河后可选择变身为车、马、炮之一（本局最多 2 次）。'
  },
  {
    id: 'gojo',
    character: '五条悟',
    grade: '特级',
    skill: '无量空处',
    tier: 'ssr',
    consumesTurn: false,
    targetType: 'none',
    freeDefault: false,
    description: '不占走棋权：本回合可连续走 2 步（第一步不可将军），且对手下回合无法吃掉己方任何棋子（唯一解将时豁免）。'
  },
  {
    id: 'sukuna',
    character: '两面宿傩',
    grade: '特级',
    skill: '伏魔御厨子',
    tier: 'ssr',
    consumesTurn: true,
    targetType: 'enemy_non_king',
    freeDefault: false,
    description: '占回合：指定 1 枚敌子必杀；其它敌子各有 5% 概率被斩，最多共 3 枚。'
  }
].map(card => ({ ...card, cost: CARD_PLAY_COSTS[card.tier] })));

export const PROPS = Object.freeze([
  // 二级（蓝）
  { id: 'egg', tier: 'rare', category: 'throw', name: '扔臭鸡蛋', subtitle: '砸向对手将帅' },
  { id: 'tea', tier: 'rare', category: 'cheer', name: '奉清茶', subtitle: '敬对手一杯好茶' },
  { id: 'hourglass', tier: 'rare', category: 'aura', name: '催促沙漏', subtitle: '快点落子啦' },
  // 一级（紫）
  { id: 'basket', tier: 'sr', category: 'throw', name: '扣臭棋篓子', subtitle: '喜提草篓一顶' },
  { id: 'firework', tier: 'sr', category: 'cheer', name: '小烟花', subtitle: '这手棋真漂亮' },
  { id: 'blackflash', tier: 'sr', category: 'aura', name: '黑闪火花', subtitle: '黑红闪电震慑' },
  // 特级（金）
  { id: 'toilet', tier: 'ssr', category: 'throw', name: '颁黄金马桶', subtitle: '至尊臭棋荣誉' },
  { id: 'domain', tier: 'ssr', category: 'aura', name: '领域威压', subtitle: '全盘咒力震荡' }
]);

export const CARD_MAP = new Map(CARDS.map(c => [c.id, c]));
export const PROP_MAP = new Map(PROPS.map(p => [p.id, p]));
export const CARDS_BY_TIER = {
  rare: CARDS.filter(c => c.tier === 'rare'),
  sr: CARDS.filter(c => c.tier === 'sr'),
  ssr: CARDS.filter(c => c.tier === 'ssr')
};
export const PROPS_BY_TIER = {
  rare: PROPS.filter(p => p.tier === 'rare'),
  sr: PROPS.filter(p => p.tier === 'sr'),
  ssr: PROPS.filter(p => p.tier === 'ssr')
};
export const FREE_CARD_IDS = CARDS.filter(c => c.freeDefault).map(c => c.id);

export function getCard(id) {
  return typeof id === 'string' && CARD_MAP.has(id) ? CARD_MAP.get(id) : null;
}

export function getProp(id) {
  return typeof id === 'string' && PROP_MAP.has(id) ? PROP_MAP.get(id) : null;
}

export function selectGachaTier({ roll, pitySr, pitySsr }) {
  if (pitySsr + 1 >= GACHA_PITY_SSR || roll < 5) return 'ssr';
  if (pitySr + 1 >= GACHA_PITY_SR || roll < 21) return 'sr';
  if (roll < 71) return 'rare';
  return null;
}

export function advanceGachaPity({ pitySr, pitySsr }, tier) {
  if (tier === 'ssr') return { nextSr: 0, nextSsr: 0 };
  if (tier === 'sr') return { nextSr: 0, nextSsr: pitySsr + 1 };
  return { nextSr: pitySr + 1, nextSsr: pitySsr + 1 };
}

export function rollSingleGacha({ ownedCardSet, pitySr = 0, pitySsr = 0 }) {
  let cardTier = null;

  // Each tier can drop from the first pull: 特级 1/80, 一级 1/25, 二级 1/8.
  const roll = randomInt(GACHA_ROLL_RANGE);
  cardTier = selectGachaTier({ roll, pitySr, pitySsr });
  const { nextSr, nextSsr } = advanceGachaPity({ pitySr, pitySsr }, cardTier);

  if (cardTier) {
    const pool = CARDS_BY_TIER[cardTier];
    const unowned = pool.filter(c => !ownedCardSet.has(c.id));
    if (unowned.length > 0) {
      const card = unowned[randomInt(unowned.length)];
      return {
        kind: 'card',
        tier: cardTier,
        card,
        isNew: true,
        prop: null,
        propCount: 0,
        nextSr,
        nextSsr
      };
    }
    // All cards in this tier are already unlocked -> directly award matching-tier interactive prop
    const propPool = PROPS_BY_TIER[cardTier];
    const prop = propPool[randomInt(propPool.length)];
    const propCount = CARD_TIERS[cardTier].dupPropCount;
    return {
      kind: 'prop',
      tier: cardTier,
      card: null,
      isNew: false,
      prop,
      propCount,
      nextSr,
      nextSsr
    };
  }

  // Direct interactive prop pull (weighted: 70% rare, 24% sr, 6% ssr)
  const pRoll = randomInt(100);
  const propTier = pRoll < 6 ? 'ssr' : pRoll < 30 ? 'sr' : 'rare';
  const propPool = PROPS_BY_TIER[propTier];
  const prop = propPool[randomInt(propPool.length)];
  return {
    kind: 'prop',
    tier: propTier,
    card: null,
    isNew: false,
    prop,
    propCount: 1,
    nextSr,
    nextSsr
  };
}

export function validateDeck(ownedCardSet, rawDeck) {
  if (!Array.isArray(rawDeck)) return { error: `请选择 ${MAX_DECK_SIZE} 个有效的起手牌位。` };
  if (rawDeck.length !== MAX_DECK_SIZE) {
    return { error: `请正好选择 ${MAX_DECK_SIZE} 个起手牌位；同名卡牌可以重复选择。` };
  }
  const deck = [];
  let ssrCount = 0;
  for (const id of rawDeck) {
    if (typeof id !== 'string' || !CARD_MAP.has(id)) return { error: '包含未知的卡牌。' };
    if (!ownedCardSet.has(id)) return { error: '只能携带已解锁的卡牌。' };
    const card = CARD_MAP.get(id);
    if (card.tier === 'ssr') {
      ssrCount += 1;
      if (ssrCount > MAX_DECK_SSR) return { error: `单局最多携带 ${MAX_DECK_SSR} 张特级卡牌。` };
    }
    deck.push(id);
  }
  return { deck };
}

export function createInitialJujutsuState() {
  return {
    decks: { red: [], black: [] },
    deckConfirmed: { red: false, black: false },
    starterSlots: { red: [], black: [] },
    unlockedRound: 0,
    used: { red: [], black: [] },
    sealed: { red: [], black: [] },
    cardUsedThisTurn: false,
    extraMovesRemaining: 0, // Set to 1 by Gojo's Unlimited Void (allows 2 moves this turn; 1st move cannot give check)
    // Active 1-turn / persistent effects
    effects: {
      // { owner: 'red'|'black', index: 0..89 } — expires at start of owner's next turn
      miwa: null,
      panda: null,
      // { targetColor: 'red'|'black', index: 0..89 } — Inumaki freeze, expires after targetColor completes their turn
      freeze: null,
      // { owner: 'red'|'black' } — Maki Heavenly Restriction, active until the match ends
      maki: null,
      // { owner: 'red'|'black' } — Gojo's Limitless shield, expires at start of owner's next turn
      gojo: null
    },
    getoActive: { red: false, black: false },
    getoUses: { red: 0, black: 0 },
    pendingPromotion: null, // { color, index }
    lastEvent: null,
    eventSeq: 0
  };
}

export function grantJujutsuReinforcements(state, finishedTurnColor) {
  const jj = state.jujutsu;
  if (!jj || state.winner || finishedTurnColor !== 'black' || state.turn !== 'red') return;
  const rounds = state.history.reduce((n, action, i) =>
    n + Number(action.color === 'black' && (state.history[i + 1]?.color ?? state.turn) === 'red'), 0);
  let nextRound = CARD_UNLOCK_ROUNDS.find(round => round > (jj.unlockedRound || 0) && round <= rounds);
  while (nextRound !== undefined) {
    for (const color of ['red', 'black']) {
      const slots = jj.starterSlots?.[color];
      if (!Array.isArray(slots)) continue;
      const locked = slots.map((status, index) => status === 'locked' ? index : -1).filter(index => index >= 0);
      if (locked.length) slots[locked[randomInt(locked.length)]] = 'ready';
    }
    jj.unlockedRound = nextRound;
    nextRound = CARD_UNLOCK_ROUNDS.find(round => round > nextRound && round <= rounds);
  }
}

export function visibleJujutsuReinforcements(jj, viewerColor) {
  return Object.fromEntries(['red', 'black'].map(color => {
    const card = jj.reinforcements?.[color];
    return [color, card && (color === viewerColor || card.usedAtPly != null) ? card : null];
  }));
}

function liveStarterSlotStates(jj, color, deck) {
  return starterSlotStates(deck, jj.starterSlots?.[color], jj.used?.[color], jj.sealed?.[color]);
}

function spendStarterSlot(jj, color, index, status) {
  if (index === null) return;
  const slots = liveStarterSlotStates(jj, color, jj.decks[color]);
  slots[index] = status;
  (jj.starterSlots ??= {})[color] = slots;
}

// ============================================================================
// Xiangqi Square Legality Helpers for Displacement Cards (Todo / Megumi)
// ============================================================================
const RED_ADVISOR_POINTS = new Set([66, 68, 76, 84, 86]);
const BLACK_ADVISOR_POINTS = new Set([3, 5, 13, 21, 23]);
const RED_ELEPHANT_POINTS = new Set([47, 51, 63, 67, 71, 83, 87]);
const BLACK_ELEPHANT_POINTS = new Set([2, 6, 18, 22, 26, 38, 42]);

export function isCrossedRiver(color, index) {
  const row = Math.floor(index / 9);
  return color === 'red' ? row <= 4 : row >= 5;
}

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
    // Pawns may only occupy squares reachable in Xiangqi (not behind starting rank; on own half only odd/even starting files)
    if (piece.color === 'red') {
      if (row > 6) return false;
      if (row >= 5 && col % 2 !== 0) return false;
    } else {
      if (row < 3) return false;
      if (row <= 4 && col % 2 !== 0) return false;
    }
    return true;
  }
  return true; // r, n, c can stand on any intersection
}

export function isMaiSpawnSquare(color, index) {
  if (!Number.isInteger(index) || index < 0 || index >= 90) return false;
  const row = Math.floor(index / 9);
  const col = index % 9;
  if (col % 2 !== 0) return false;
  return color === 'red' ? (row === 5 || row === 6) : (row === 3 || row === 4);
}

export function nobaraKnockbackDest(oppColor, index) {
  if (!Number.isInteger(index) || index < 0 || index >= 90) return -1;
  const dest = oppColor === 'red' ? index + 9 : index - 9;
  return dest >= 0 && dest < 90 ? dest : -1;
}

export function expireEffectsOnTurnEnd(jujutsu, finishedTurnColor) {
  if (!jujutsu) return;
  const nextTurn = enemy(finishedTurnColor);
  const eff = jujutsu.effects;
  // Effects placed by nextTurn on their previous turn expire now at the start of nextTurn's turn
  if (eff.miwa && eff.miwa.owner === nextTurn) eff.miwa = null;
  if (eff.panda && eff.panda.owner === nextTurn) eff.panda = null;
  if (eff.gojo && eff.gojo.owner === nextTurn) eff.gojo = null;
  // Freeze placed on finishedTurnColor expires once finishedTurnColor finishes their turn
  if (eff.freeze && eff.freeze.targetColor === finishedTurnColor) eff.freeze = null;
  if (eff.nobara && eff.nobara.targetColor === finishedTurnColor) eff.nobara = null;
  jujutsu.cardUsedThisTurn = false;
  jujutsu.extraMovesRemaining = 0;
}

export function recordJujutsuEvent(jujutsu, color, cardId, summary) {
  jujutsu.eventSeq = (jujutsu.eventSeq || 0) + 1;
  jujutsu.lastEvent = {
    seq: jujutsu.eventSeq,
    color,
    cardId,
    summary,
    at: Date.now()
  };
}

const SUKUNA_BONUS_KILL_CHANCE = 5;
const SUKUNA_MAX_KILLS = 3;

export function rollSukunaBonusTargets(candidates, canCapture = () => true, roll = randomInt) {
  const shuffled = [...candidates];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const swap = roll(i + 1);
    [shuffled[i], shuffled[swap]] = [shuffled[swap], shuffled[i]];
  }

  const targets = [];
  for (const target of shuffled) {
    if (roll(100) >= SUKUNA_BONUS_KILL_CHANCE || !canCapture(target)) continue;
    targets.push(target);
    if (targets.length >= SUKUNA_MAX_KILLS - 1) break;
  }
  return targets;
}

export function resolveSukunaShrine(board, color, target, jujutsu, roll = randomInt) {
  const victim = board[target];
  const opp = enemy(color);
  if (!victim || victim.color !== opp || victim.type === 'k' || victim.type === 'x') return null;

  const nextBoard = board.slice();
  nextBoard[target] = null;
  if (!safeAtTurnEnd(nextBoard, color)) return null;

  const additionalCaptures = [];
  const candidates = [];
  for (let index = 0; index < board.length; index++) {
    const piece = board[index];
    if (index !== target && piece?.color === opp && piece.type !== 'k' && piece.type !== 'x') {
      candidates.push(index);
    }
  }
  rollSukunaBonusTargets(candidates, index => {
    const piece = nextBoard[index];
    const afterSlash = nextBoard.slice();
    afterSlash[index] = null;
    if (!safeAtTurnEnd(afterSlash, color)) return false;
    nextBoard[index] = null;
    additionalCaptures.push({ index, piece });
    return true;
  }, roll);

  return { board: nextBoard, captured: victim, additionalCaptures };
}

/**
 * Validate and apply a Jujutsu card activation on `state` (mutates `state` in place on success).
 * Returns `{ ok: true, card, summary, consumesTurn }` or `{ ok: false, status, error }`.
 */
export function encodeBoardSnap(board) {
  let out = '';
  for (let i = 0; i < 90; i++) {
    const p = board[i];
    if (!p) out += '.';
    else out += p.color === 'red' ? p.type.toUpperCase() : p.type;
  }
  return out;
}

export function snapshotJujutsuEffects(jj) {
  if (!jj) return null;
  const eff = jj.effects || {};
  return {
    extraMovesRemaining: jj.extraMovesRemaining || 0,
    used: {
      red: [...(jj.used?.red || [])],
      black: [...(jj.used?.black || [])]
    },
    sealed: {
      red: [...(jj.sealed?.red || [])],
      black: [...(jj.sealed?.black || [])]
    },
    ...(jj.starterSlots ? { starterSlots: Object.fromEntries(
      Object.entries(jj.starterSlots).map(([color, slots]) => [color, [...slots]])
    ) } : {}),
    unlockedRound: jj.unlockedRound || 0,
    effects: {
      miwa: eff.miwa ? { ...eff.miwa } : null,
      panda: eff.panda ? { ...eff.panda } : null,
      freeze: eff.freeze ? { ...eff.freeze } : null,
      maki: eff.maki ? { owners: makiEffectOwners(eff.maki) } : null,
      gojo: eff.gojo ? { ...eff.gojo } : null
    },
    getoActive: { red: Boolean(jj.getoActive?.red), black: Boolean(jj.getoActive?.black) },
    getoUses: { red: jj.getoUses?.red || 0, black: jj.getoUses?.black || 0 }
  };
}

export function restorePersistentJujutsuEffects(state) {
  const jj = state?.mode === 'jujutsu' ? state.jujutsu : null;
  if (!jj || state.winner) return state;
  const owners = new Set(makiEffectOwners(jj.effects?.maki));
  for (const color of ['red', 'black']) {
    if (jj.used?.[color]?.includes('maki')) owners.add(color);
  }
  if (owners.size) {
    (jj.effects ??= {}).maki = { owners: ['red', 'black'].filter(color => owners.has(color)) };
  }
  return state;
}

export function applyJujutsuCard(state, color, { cardId, source = 'starter', starterSlot, target, from, to, ownedCardSet }) {
  const jj = state.jujutsu;
  if (!jj) return { ok: false, status: 400, error: '当前房间不是咒术娱乐模式。' };
  if (state.winner) return { ok: false, status: 409, error: '这盘棋已经结束。' };
  if (state.turn !== color) return { ok: false, status: 409, error: '还没轮到你。' };
  if (jj.pendingPromotion) return { ok: false, status: 409, error: '请先完成兵/卒升变选择。' };
  if (jj.cardUsedThisTurn) return { ok: false, status: 409, error: '每回合最多只能发动 1 张卡牌。' };

  const card = getCard(cardId);
  if (!card) return { ok: false, status: 400, error: '未知的卡牌。' };
  if (source !== 'starter' && source !== 'reinforcement') return { ok: false, status: 400, error: '未知的卡牌来源。' };
  const reinforcement = jj.reinforcements?.[color];
  const isReinforcement = source === 'reinforcement';
  if (isReinforcement && reinforcement?.cardId !== cardId) {
    return { ok: false, status: 403, error: '本局没有这张补充牌。' };
  }
  if (isReinforcement && reinforcement.usedAtPly != null) {
    return { ok: false, status: 409, error: '这张补充牌已经发动过了。' };
  }
  const myUsed = jj.used[color] || [];
  if (myUsed.length + Number(reinforcement?.usedAtPly != null) >= MAX_CARDS_PER_MATCH) {
    return { ok: false, status: 409, error: `每局最多发动 ${MAX_CARDS_PER_MATCH} 张术式卡牌。` };
  }
  if (card.tier === 'ssr') {
    const usedSsr = myUsed.filter(id => CARD_MAP.get(id)?.tier === 'ssr').length
      + Number(reinforcement?.usedAtPly != null && getCard(reinforcement.cardId)?.tier === 'ssr');
    if (usedSsr >= MAX_SSR_PER_MATCH) {
      return { ok: false, status: 409, error: `每局最多发动 ${MAX_SSR_PER_MATCH} 张特级术式卡牌。` };
    }
  }
  let spentSlot = null;
  if (!isReinforcement) {
    const hasConfiguredDeck = Boolean(jj.deckConfirmed?.[color]) || (jj.decks?.[color]?.length > 0);
    const deck = jj.decks?.[color] || [];
    const allowedPool = ownedCardSet || new Set(FREE_CARD_IDS);
    if (hasConfiguredDeck && !deck.includes(cardId)) {
      return { ok: false, status: 403, error: '本局未携带这张卡牌。' };
    }
    if ((!hasConfiguredDeck || ownedCardSet) && !allowedPool.has(cardId)) {
      return { ok: false, status: 403, error: '你尚未解锁这张卡牌，可前往小卖部抽取。' };
    }
    if (hasConfiguredDeck) {
      const slots = liveStarterSlotStates(jj, color, deck);
      spentSlot = starterSlot === undefined ? deck.findIndex((id, index) => id === cardId && slots[index] === 'ready') : starterSlot;
      if (starterSlot !== undefined && (!Number.isInteger(spentSlot) || deck[spentSlot] !== cardId)) {
        return { ok: false, status: 400, error: '所选起手牌位置无效。' };
      }
      if (slots[spentSlot] === 'sealed') return { ok: false, status: 409, error: '这张卡牌已被「没收」封印，本局无法发动。' };
      if (slots[spentSlot] === 'locked') return { ok: false, status: 409, error: '这张卡牌尚未解锁，请等到对应回合。' };
      if (spentSlot < 0 && slots.some((status, index) => deck[index] === cardId && status === 'locked')) {
        return { ok: false, status: 409, error: '这张卡牌尚未解锁，请等到对应回合。' };
      }
      if (spentSlot < 0 || slots[spentSlot] !== 'ready') return { ok: false, status: 409, error: '这张起手牌已用完或被封印。' };
    } else {
      if (myUsed.includes(cardId)) return { ok: false, status: 409, error: '这张起手牌本局已经发动过了。' };
      if ((jj.sealed[color] || []).includes(cardId)) return { ok: false, status: 409, error: '这张卡牌已被「没收」封印，本局无法发动。' };
    }
  }

  const opp = enemy(color);
  const board = state.board;
  let summary = '';
  let capturedPiece = null;
  let additionalCaptures = [];
  let counterCaptured = null;
  let promotionIndex = null;

  if (isExpansionCard(cardId)) {
    const play = expansionPlays(cardId, board, color, jj).find(legal =>
      cardId === 'choso' ? legal.from === from && legal.to === to : legal.target === target);
    if (!play) return { ok: false, status: 400, error: '所选术式目标不合法、受保护或会导致自将。' };
    state.board = play.board;
    capturedPiece = play.captured ?? null;
    counterCaptured = play.counterCaptured ?? null;
    from = play.from;
    to = play.to;
    target = play.target;
    summary = card.character + ' · ' + card.skill;
    if (counterCaptured) summary += '（触发反斩，双方出局）';
    if (capturedPiece) {
      const capturedIndex = to ?? target;
      for (const key of ['miwa', 'panda', 'freeze', 'nobara']) {
        if (jj.effects[key]?.index === capturedIndex) jj.effects[key] = null;
      }
    }
    if (cardId === 'nishimiya' && isCrossedRiver(color, to)
      && jj.getoActive[color] && (jj.getoUses[color] || 0) < MAX_GETO_PROMOTIONS) {
      promotionIndex = to;
    }
  } else if (cardId === 'miwa') {
    if (!Number.isInteger(target) || target < 0 || target >= 90) return { ok: false, status: 400, error: '请选择一枚己方棋子。' };
    const p = board[target];
    if (!p || p.color !== color || p.type === 'k' || p.type === 'x') return { ok: false, status: 400, error: '简易领域只能对己方非将帅棋子发动。' };
    jj.effects.miwa = { owner: color, index: target };
    summary = '三轮霞 · 简易领域（反斩 1 回合）';
  } else if (cardId === 'inumaki') {
    if (!Number.isInteger(target) || target < 0 || target >= 90) return { ok: false, status: 400, error: '请选择一枚敌方棋子。' };
    const p = board[target];
    if (!p || p.color !== opp || p.type === 'k' || p.type === 'x') return { ok: false, status: 400, error: '咒言「别动」只能指定敌方非将帅棋子。' };
    jj.effects.freeze = { targetColor: opp, index: target };
    summary = '狗卷棘 · 咒言「别动」（定身 1 回合）';
  } else if (cardId === 'nobara') {
    if (!Number.isInteger(target) || target < 0 || target >= 90) return { ok: false, status: 400, error: '请选择一枚敌方非将帅棋子。' };
    const p = board[target];
    if (!p || p.color !== opp || p.type === 'k' || p.type === 'x') return { ok: false, status: 400, error: '刍灵咒法只能指定敌方非将帅棋子。' };
    if (isPieceFrozen(jj, opp, target)) return { ok: false, status: 409, error: '被定身的棋子无法击退。' };
    const dest = nobaraKnockbackDest(opp, target);
    if (dest < 0 || board[dest] || !isLegalSquareForPiece(p, dest)) {
      return { ok: false, status: 400, error: '该棋子后方无合法空位，无法击退。' };
    }
    const nextBoard = board.slice();
    nextBoard[dest] = p;
    nextBoard[target] = null;
    if (inCheck(nextBoard, color)) {
      return { ok: false, status: 400, error: '击退后己方处于被将军状态，无法发动。' };
    }
    const effects = { ...jj.effects };
    for (const key of ['miwa', 'panda']) {
      const effect = effects[key];
      if (effect?.owner === opp && effect.index === target) effects[key] = { ...effect, index: dest };
    }
    const afterKnockback = { ...jj, effects, cardUsedThisTurn: true, lastEvent: { cardId, color } };
    if (!legalMovesWithJujutsu(nextBoard, color, afterKnockback).length) {
      return { ok: false, status: 400, error: '击退后己方没有合法走法，无法发动。' };
    }
    state.board = nextBoard;
    state.check = false; // The current player remains on turn and passed the self-check test above.
    jj.effects = effects;
    summary = '钉崎野蔷薇 · 刍灵咒法（击退敌子 1 格）';
  } else if (cardId === 'panda') {
    if (!Number.isInteger(target) || target < 0 || target >= 90) return { ok: false, status: 400, error: '请选择一枚己方棋子。' };
    const p = board[target];
    if (!p || p.color !== color || p.type === 'k' || p.type === 'x') return { ok: false, status: 400, error: '铁躯护体只能对己方非将帅棋子发动。' };
    jj.effects.panda = { owner: color, index: target };
    summary = '熊猫 · 铁躯护体（免被吃 1 回合）';
  } else if (cardId === 'mai') {
    if (!isMaiSpawnSquare(color, target)) {
      return { ok: false, status: 400, error: '请选择己方半场兵线的合法空位。' };
    }
    if (board[target]) return { ok: false, status: 400, error: '目标点位已有棋子，无法构筑。' };
    const pawnCount = board.filter(p => p && p.color === color && p.type === 'p').length;
    if (pawnCount >= 5) {
      return { ok: false, status: 409, error: '盘面己方兵/卒已满 5 枚，无法再构筑。' };
    }
    const nextBoard = board.slice();
    nextBoard[target] = { color, type: 'p' };
    if (!safeAtTurnEnd(nextBoard, color)) {
      return { ok: false, status: 400, error: '构筑后己方仍处于被将军状态，无法发动。' };
    }
    state.board = nextBoard;
    summary = '禅院真依 · 构筑术式（构筑 1 枚兵/卒）';
  } else if (cardId === 'maki') {
    const owners = new Set(makiEffectOwners(jj.effects.maki));
    owners.add(color);
    jj.effects.maki = { owners: ['red', 'black'].filter(side => owners.has(side)) };
    summary = '禅院真希 · 天与咒缚（打出后本局持续：马不蹩腿、相不塞眼）';
  } else if (cardId === 'todo') {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= 90 || to < 0 || to >= 90 || from === to) {
      return { ok: false, status: 400, error: '请选择两枚不同的己方棋子进行换位。' };
    }
    const pA = board[from];
    const pB = board[to];
    if (!pA || !pB || pA.color !== color || pB.color !== color || pA.type === 'x' || pB.type === 'x') {
      return { ok: false, status: 400, error: '不义游戏只能互换两枚己方棋子。' };
    }
    if (isPieceFrozen(jj, color, from) || isPieceFrozen(jj, color, to)) {
      return { ok: false, status: 409, error: '被「咒言·别动」定身的棋子本回合不可换位。' };
    }
    if (!isLegalSquareForPiece(pA, to) || !isLegalSquareForPiece(pB, from)) {
      return { ok: false, status: 400, error: '换位后存在将帅、士、相或兵卒处于规则禁止的位置。' };
    }
    const nextBoard = board.slice();
    nextBoard[from] = pB;
    nextBoard[to] = pA;
    if (!safeAtTurnEnd(nextBoard, color)) {
      return { ok: false, status: 400, error: '换位后己方将/帅处于被将军或照面状态，无法发动。' };
    }
    state.board = nextBoard;
    summary = '东堂葵 · 不义游戏（双子换位）';
  } else if (cardId === 'megumi') {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= 90 || to < 0 || to >= 90 || from === to) {
      return { ok: false, status: 400, error: '请选择己方一枚非将帅棋子与己方半场一处空位。' };
    }
    const p = board[from];
    if (!p || p.color !== color || p.type === 'k' || p.type === 'x') return { ok: false, status: 400, error: '影遁只能移动己方非将帅棋子。' };
    if (board[to]) return { ok: false, status: 400, error: '影遁的目标点位必须为空。' };
    if (!isOwnHalf(color, to) || !isLegalSquareForPiece(p, to)) {
      return { ok: false, status: 400, error: '影遁只能落于己方半场的合法空位。' };
    }
    if (isPieceFrozen(jj, color, from)) {
      return { ok: false, status: 409, error: '被「咒言·别动」定身的棋子本回合不可影遁。' };
    }
    const nextBoard = board.slice();
    nextBoard[to] = p;
    nextBoard[from] = null;
    if (!safeAtTurnEnd(nextBoard, color)) {
      return { ok: false, status: 400, error: '影遁后己方将/帅处于被将军状态，无法发动。' };
    }
    state.board = nextBoard;
    summary = '伏黑惠 · 影遁（回撤瞬移）';
  } else if (cardId === 'geto') {
    jj.getoActive[color] = true;
    summary = '夏油杰 · 咒灵操术（本局过河兵可变身 2 次）';
  } else if (cardId === 'gojo') {
    jj.extraMovesRemaining = 1;
    jj.effects.gojo = { owner: color };
    summary = '五条悟 · 领域展开「无量空处」（连走两步 + 下回合无下限护体）';
  } else if (cardId === 'sukuna') {
    if (jj.effects.gojo && jj.effects.gojo.owner === opp) {
      return { ok: false, status: 409, error: '对手正处于「五条悟 · 无下限」保护中，本回合无法发动伏魔御厨子。' };
    }
    if (!Number.isInteger(target) || target < 0 || target >= 90) return { ok: false, status: 400, error: '请选择一枚敌方非将帅棋子。' };
    const shrine = resolveSukunaShrine(board, color, target, jj);
    if (!shrine) {
      const victim = board[target];
      if (!victim || victim.color !== opp || victim.type === 'k' || victim.type === 'x') {
        return { ok: false, status: 400, error: '伏魔御厨子只能斩除敌方非将帅棋子。' };
      }
      return { ok: false, status: 400, error: '斩除后己方仍处于被将军状态，无法发动。' };
    }
    capturedPiece = shrine.captured;
    additionalCaptures = shrine.additionalCaptures;
    state.board = shrine.board;
    // Sukuna ignores Panda protection and does not trigger Miwa's counter-slash.
    for (const { index } of [{ index: target }, ...additionalCaptures]) {
      if (jj.effects.miwa?.index === index) jj.effects.miwa = null;
      if (jj.effects.panda?.index === index) jj.effects.panda = null;
      if (jj.effects.freeze?.index === index && jj.effects.freeze.targetColor === opp) jj.effects.freeze = null;
    }
    summary = `两面宿傩 · 伏魔御厨子（必杀 1 子，额外斩杀 ${additionalCaptures.length} 子）`;
  }

  if (isReinforcement) reinforcement.usedAtPly = state.history.length + 1;
  else {
    spendStarterSlot(jj, color, spentSlot, 'played');
    jj.used[color].push(cardId);
  }
  jj.cardUsedThisTurn = true;
  recordJujutsuEvent(jj, color, cardId, summary);

  if (card.consumesTurn) {
    // Turn passes to opponent; evaluate check / stalemate / checkmate after board mutation
    state.undo = null;
    state.drawOffer = null;
    if (promotionIndex !== null) {
      jj.pendingPromotion = { color, index: promotionIndex };
      state.check = false;
    } else {
      state.turn = opp;
      expireEffectsOnTurnEnd(jj, color);
      state.board = boardAfterPuppetExpiry(state.board, opp);
      state.check = inCheck(state.board, opp);
      const oppMoves = legalMovesWithJujutsu(state.board, opp, jj);
      if (!oppMoves.length) {
        state.winner = color;
        state.reason = state.check ? 'checkmate' : 'stalemate';
      }
    }
  }

  // Always record every card activation (both instant and turn-consuming) in history for 棋谱 & replay
  state.history.push({
    from: Number.isInteger(from) ? from : (Number.isInteger(target) ? target : 0),
    to: Number.isInteger(to) ? to : (Number.isInteger(target) ? target : 0),
    color,
    captured: capturedPiece,
    ...(additionalCaptures.length ? { additionalCaptures } : {}),
    ...(counterCaptured ? { counterCaptured } : {}),
    notation: cardId === 'sukuna'
      ? `「${card.skill}」（必杀 1 子，额外斩杀 ${additionalCaptures.length} 子）`
      : `「${card.skill}」`,
    position: `card:${jj.eventSeq}`,
    check: state.check,
    cardId,
    ...(isReinforcement ? { cardSource: source } : {}),
    ...(spentSlot !== null ? { starterSlot: spentSlot } : {}),
    snap: encodeBoardSnap(state.board),
    jjSnap: snapshotJujutsuEffects(jj)
  });

  return { ok: true, card, summary, consumesTurn: card.consumesTurn };
}

function settledChessHistory(history) {
  // A capture by a spell also starts a new no-progress/repetition window.
  const lastCardCapture = history.findLastIndex(step => step.cardId && step.captured);
  return history.slice(lastCardCapture + 1).filter(step => !step.cardId);
}

/**
 * Play a regular Xiangqi move inside a Jujutsu entertainment match, applying:
 * - legalMovesWithJujutsu validation (Nobara, Panda, Gojo, Miwa self-check guard)
 * - Miwa counter-slash (removes attacker if capturing the countered piece)
 * - Geto pawn-crossing promotion trigger
 */
export function playJujutsuMove(state, from, to) {
  const jj = state.jujutsu;
  const color = state.turn;
  const opp = enemy(color);
  if (jj.pendingPromotion) return { ok: false, error: '请先完成兵/卒升变选择。', status: 409 };

  const legal = legalMovesWithJujutsu(state.board, color, jj);
  if (!legal.some(m => m.from === from && m.to === to)) {
    return { ok: false, error: '这一步不符合当前规则或受术式限制。', status: 422, code: 'illegal_move' };
  }

  const movingPiece = state.board[from];
  const wasCrossedBefore = movingPiece?.type === 'p' && isCrossedRiver(color, from);
  const hitMiwa = Boolean(jj.effects.miwa && jj.effects.miwa.owner === opp && jj.effects.miwa.index === to && state.board[to]?.color === opp);

  const chessHistory = settledChessHistory(state.history);
  const hasExpiringBarrier = boardAfterPuppetExpiry(state.board, opp) !== state.board;
  let next = playMove(state.board, color, from, to, chessHistory);
  if (!next) {
    // Allow Maki's Heavenly Restriction unblocked horse/elephant moves that bypass standard leg/eye checks
    if (hasMakiEffect(jj.effects, color) && (movingPiece?.type === 'n' || movingPiece?.type === 'b')) {
      const nextBoard = state.board.slice();
      const captured = state.board[to];
      nextBoard[to] = movingPiece;
      nextBoard[from] = null;
      const check = inCheck(nextBoard, opp);
      const face = movingPiece.type === 'n' ? '马' : (color === 'red' ? '相' : '象');
      const fFrom = color === 'red' ? 9 - (from % 9) : 1 + (from % 9);
      const fTo = color === 'red' ? 9 - (to % 9) : 1 + (to % 9);
      const dir = (Math.floor(to / 9) < Math.floor(from / 9)) === (color === 'red') ? '进' : '退';
      const nums = color === 'red' ? '〇一二三四五六七八九' : '0123456789';
      next = {
        board: nextBoard,
        turn: opp,
        check,
        winner: null,
        reason: null,
        captured,
        notation: `${face}${nums[fFrom]}${dir}${nums[fTo]}·咒缚`,
        position: positionFen(nextBoard, opp, chessHistory)
      };
    } else {
      return { ok: false, error: '这一步不符合象棋规则。', status: 422, code: 'illegal_move' };
    }
  }

  // The barrier is still needed for move geometry, but it must not decide the
  // outcome before the next turn starts (or during a Gojo/promotion continuation).
  if (hasExpiringBarrier) {
    next.winner = null;
    next.reason = null;
  }
  let notation = next.notation;
  let counterCaptured = null;
  if (hitMiwa) {
    // Preview board after Miwa counter-slash before committing effects
    const boardAfterCounter = next.board.slice();
    boardAfterCounter[to] = null;
    next.board = boardAfterCounter;
    next.check = inCheck(next.board, opp);
    counterCaptured = movingPiece;
  }

  // Gojo's Unlimited Void: first move of the double-move turn cannot give check (prevents unblockable king capture).
  // Deadlock exemption: if EVERY legal move gives check, allow the move and end the turn immediately (no 2nd move).
  let gojoDeadlockChecked = false;
  if ((jj.extraMovesRemaining || 0) > 0 && next.check) {
    const hasNonCheckingReply = legal.some(m => {
      const sim = state.board.slice();
      const simHitMiwa = Boolean(jj.effects.miwa && jj.effects.miwa.owner === opp && jj.effects.miwa.index === m.to && state.board[m.to]?.color === opp);
      sim[m.to] = simHitMiwa ? null : sim[m.from];
      sim[m.from] = null;
      return !inCheck(sim, opp);
    });
    if (hasNonCheckingReply) {
      return { ok: false, error: '「无量空处」连续走棋的第一步不可将军，请在第二步再将军。', status: 422, code: 'gojo_first_move_check' };
    }
    gojoDeadlockChecked = true;
  }

  if (hitMiwa) {
    jj.effects.miwa = null;
    notation = `${notation}·反斩`;
    recordJujutsuEvent(jj, opp, 'miwa', '三轮霞 · 简易领域触发反斩，双方同归于尽！');
    // Re-evaluate checkmate / stalemate after both pieces are removed
    const oppMovesAfter = allLegalMoves(next.board, opp);
    if (!hasExpiringBarrier && !oppMovesAfter.length) {
      next.winner = color;
      next.reason = next.check ? 'checkmate' : 'stalemate';
    } else if (next.winner === color && (next.reason === 'checkmate' || next.reason === 'stalemate')) {
      next.winner = null;
      next.reason = null;
    }
  }

  // Keep own non-turn-consuming piece effects (Miwa / Panda) attached if the owner moves that piece on the same turn!
  if (jj.effects.miwa && jj.effects.miwa.owner === color && jj.effects.miwa.index === from) {
    jj.effects.miwa = hitMiwa ? null : { owner: color, index: to };
  }
  if (jj.effects.panda && jj.effects.panda.owner === color && jj.effects.panda.index === from) {
    jj.effects.panda = hitMiwa ? null : { owner: color, index: to };
  }
  // If the opponent's Panda shield piece or frozen piece at `to` was captured, clear that effect immediately
  if (jj.effects.panda && jj.effects.panda.owner === opp && jj.effects.panda.index === to) {
    jj.effects.panda = null;
  }
  if (jj.effects.freeze && jj.effects.freeze.targetColor === opp && jj.effects.freeze.index === to) {
    jj.effects.freeze = null;
  }

  // Check Geto promotion: pawn just crossed river (not counter-killed, game not over, under max uses)
  const shouldPromote = Boolean(
    !hitMiwa
    && !next.winner
    && movingPiece?.type === 'p'
    && !wasCrossedBefore
    && isCrossedRiver(color, to)
    && jj.getoActive[color]
    && (jj.getoUses[color] || 0) < MAX_GETO_PROMOTIONS
  );

  if (shouldPromote) {
    // Hold turn until mover selects r/n/c/skip
    if (gojoDeadlockChecked) jj.extraMovesRemaining = 0;
    next.turn = color;
    jj.pendingPromotion = { color, index: to };
  } else if (!next.winner && !gojoDeadlockChecked && (jj.extraMovesRemaining || 0) > 0
      && legalMovesWithJujutsu(next.board, color, { ...jj, extraMovesRemaining: jj.extraMovesRemaining - 1 }).length > 0) {
    // Gojo's Unlimited Void: consume extra move and keep turn on mover!
    jj.extraMovesRemaining -= 1;
    next.turn = color;
    next.check = inCheck(next.board, color);
  } else if (!next.winner) {
    expireEffectsOnTurnEnd(jj, color);
    if (hasExpiringBarrier) {
      next.board = boardAfterPuppetExpiry(next.board, opp);
      Object.assign(next, judgeSettledMove(next.board, opp, next.captured, chessHistory));
    }
    // Re-evaluate checkmate/stalemate with opponent's jujutsu constraints
    const oppLegal = legalMovesWithJujutsu(next.board, opp, jj);
    if (!oppLegal.length) {
      next.winner = color;
      next.reason = next.check ? 'checkmate' : 'stalemate';
    }
  }

  return { ok: true, next: { ...next, notation, ...(counterCaptured ? { counterCaptured } : {}) } };
}

export function applyGetoPromotion(state, color, pieceType) {
  const jj = state.jujutsu;
  if (!jj?.pendingPromotion || jj.pendingPromotion.color !== color) {
    return { ok: false, status: 409, error: '当前没有待升变的兵/卒。' };
  }
  if (!['r', 'n', 'c', 'skip'].includes(pieceType)) {
    return { ok: false, status: 400, error: '请选择变身为车、马、炮或保持不变。' };
  }
  const { index } = jj.pendingPromotion;
  const opp = enemy(color);
  if (pieceType !== 'skip') {
    const p = state.board[index];
    if (p && p.color === color && p.type === 'p') {
      state.board[index] = { color, type: pieceType };
      jj.getoUses[color] = (jj.getoUses[color] || 0) + 1;
      const names = { r: '车', n: '马', c: '炮' };
      recordJujutsuEvent(jj, color, 'geto', `夏油杰 · 咒灵操术：过河兵升变为【${names[pieceType]}】`);
      if (state.history.length) {
        state.history[state.history.length - 1].notation += `→${names[pieceType]}`;
        state.history[state.history.length - 1].snap = encodeBoardSnap(state.board);
      }
    }
  }
  jj.pendingPromotion = null;
  if ((jj.extraMovesRemaining || 0) > 0 && !inCheck(state.board, opp)
      && legalMovesWithJujutsu(state.board, color, { ...jj, extraMovesRemaining: jj.extraMovesRemaining - 1 }).length > 0) {
    jj.extraMovesRemaining -= 1;
    state.turn = color;
    state.check = inCheck(state.board, color);
    if (state.history.length) {
      state.history[state.history.length - 1].jjSnap = snapshotJujutsuEffects(jj);
    }
    return { ok: true };
  }
  state.turn = opp;
  expireEffectsOnTurnEnd(jj, color);
  const settled = boardAfterPuppetExpiry(state.board, opp);
  const last = state.history.at(-1);
  if (settled !== state.board && last && !last.cardId) {
    const judged = judgeSettledMove(settled, opp, last.captured, settledChessHistory(state.history.slice(0, -1)));
    last.position = judged.position;
    state.winner = judged.winner;
    state.reason = judged.reason;
  }
  state.board = settled;
  state.check = inCheck(state.board, opp);
  if (last) {
    last.check = state.check;
    last.snap = encodeBoardSnap(state.board);
    last.jjSnap = snapshotJujutsuEffects(jj);
  }
  const oppLegal = legalMovesWithJujutsu(state.board, opp, jj);
  if (!oppLegal.length) {
    state.winner = color;
    state.reason = state.check ? 'checkmate' : 'stalemate';
  }
  return { ok: true };
}
