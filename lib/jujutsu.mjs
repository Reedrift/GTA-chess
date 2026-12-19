import { randomInt } from 'node:crypto';
import { describeMove, judgeSettledMove, positionKey } from '../public/rules.js';
import { CARD_MAP, CARD_TIERS, CARDS, PROP_MAP, PROPS } from '../public/js/jujutsu-catalog.js';
import { starterSlotStates } from '../public/js/jujutsu-slots.js';
import { isExpansionCard } from '../public/js/jujutsu-expansion.js';
import {
  boardAfterPuppetExpiry, enemy, expansionPlays, gojoFirstMoves, inJujutsuCheck, isCrossedRiver,
  isLegalSquareForPiece, isMaiSpawnSquare, isOwnHalf, isPieceFrozen, legalMovesWithJujutsu,
  makiEffectOwners, moveWithCounter, nobaraKnockbackDest, safeAtTurnEnd, validSwapBoard
} from '../public/js/jujutsu-rules.js';

export { CARD_MAP, CARD_TIERS, CARDS, PROP_MAP, PROPS };
export { isCrossedRiver, isLegalSquareForPiece, isMaiSpawnSquare, isOwnHalf, isPieceFrozen, legalMovesWithJujutsu, nobaraKnockbackDest };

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
      // { owners: ['red'|'black', ...] } — Maki Heavenly Restriction, active until the match ends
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

// Both players can cast the same card on consecutive turns. Keep the
// opponent's restriction in force until the current player finishes moving.
function addTurnEffect(effects, key, effect) {
  if (effects[key]) (effects.next ??= {})[key] = effect;
  else effects[key] = effect;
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
  if (eff.next) {
    Object.assign(eff, eff.next);
    delete eff.next;
  }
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
  if (!safeAtTurnEnd(nextBoard, color, jujutsu)) return null;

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
    if (!safeAtTurnEnd(afterSlash, color, jujutsu)) return false;
    nextBoard[index] = null;
    additionalCaptures.push({ index, piece });
    return true;
  }, roll);

  return { board: nextBoard, captured: victim, additionalCaptures };
}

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
      ...(eff.next ? { next: structuredClone(eff.next) } : {}),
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
    const reserve = jj.reinforcements?.[color];
    if (jj.used?.[color]?.includes('maki') || (reserve?.cardId === 'maki' && reserve.usedAtPly != null)) owners.add(color);
  }
  if (owners.size) {
    (jj.effects ??= {}).maki = { owners: ['red', 'black'].filter(color => owners.has(color)) };
    if (!jj.pendingPromotion) state.check = inJujutsuCheck(state.board, state.turn, jj);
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
    if (cardId === 'nishimiya' && canPromote(jj, color, board[from], from, to)) {
      promotionIndex = to;
    }
  } else if (cardId === 'miwa') {
    if (!Number.isInteger(target) || target < 0 || target >= 90) return { ok: false, status: 400, error: '请选择一枚己方棋子。' };
    const p = board[target];
    if (!p || p.color !== color || p.type === 'k' || p.type === 'x') return { ok: false, status: 400, error: '简易领域只能对己方非将帅棋子发动。' };
    addTurnEffect(jj.effects, 'miwa', { owner: color, index: target });
    summary = '三轮霞 · 简易领域（反斩 1 回合）';
  } else if (cardId === 'inumaki') {
    if (!Number.isInteger(target) || target < 0 || target >= 90) return { ok: false, status: 400, error: '请选择一枚敌方棋子。' };
    const p = board[target];
    if (!p || p.color !== opp || p.type === 'k' || p.type === 'x') return { ok: false, status: 400, error: '咒言「别动」只能指定敌方非将帅棋子。' };
    addTurnEffect(jj.effects, 'freeze', { targetColor: opp, index: target });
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
    if (inJujutsuCheck(nextBoard, color, jj)) {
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
    addTurnEffect(jj.effects, 'panda', { owner: color, index: target });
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
    if (!safeAtTurnEnd(nextBoard, color, jj)) {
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
    const nextBoard = validSwapBoard(board, color, from, to, jj);
    if (!nextBoard) {
      return { ok: false, status: 400, error: '换位须选择两枚未定身的己方棋子，且站位合法、将帅安全、换位后仍有棋可走。' };
    }
    state.board = nextBoard;
    state.check = false;
    if (canPromote(jj, color, board[from], from, to)) promotionIndex = to;
    if (canPromote(jj, color, board[to], to, from)) promotionIndex = from;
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
    if (!safeAtTurnEnd(nextBoard, color, jj)) {
      return { ok: false, status: 400, error: '影遁后己方将/帅处于被将军状态，无法发动。' };
    }
    state.board = nextBoard;
    summary = '伏黑惠 · 影遁（回撤瞬移）';
  } else if (cardId === 'geto') {
    jj.getoActive[color] = true;
    summary = '夏油杰 · 咒灵操术（本局过河兵可变身 2 次）';
  } else if (cardId === 'gojo') {
    jj.extraMovesRemaining = 1;
    addTurnEffect(jj.effects, 'gojo', { owner: color });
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

  if (promotionIndex !== null) {
    jj.pendingPromotion = { color, index: promotionIndex };
    state.check = false;
  }
  if (card.consumesTurn) {
    state.undo = null;
    state.drawOffer = null;
    if (!jj.pendingPromotion) {
      const { board, turn, check, winner, reason } = finishTurn(state.board, color, jj, capturedPiece, []);
      Object.assign(state, { board, turn, check, winner, reason });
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

// Only the final board can decide the result. A card activation itself is not
// a regular move for the repetition and no-capture clocks.
function finishTurn(board, color, jj, captured, history) {
  const turn = enemy(color);
  expireEffectsOnTurnEnd(jj, color);
  board = boardAfterPuppetExpiry(board, turn);
  const legal = legalMovesWithJujutsu(board, turn, jj);
  const result = judgeSettledMove(board, turn, captured, history, {
    unblockedSides: makiEffectOwners(jj.effects.maki), legal
  });
  return { board, turn, ...result };
}

function canPromote(jj, color, piece, from, to) {
  return piece?.type === 'p' && jj.getoActive[color] && (jj.getoUses[color] || 0) < MAX_GETO_PROMOTIONS
    && !isCrossedRiver(color, from) && isCrossedRiver(color, to);
}

function continueGojo(board, color, jj) {
  if (!jj.extraMovesRemaining || inJujutsuCheck(board, enemy(color), jj)) return false;
  jj.extraMovesRemaining -= 1;
  return legalMovesWithJujutsu(board, color, jj).length > 0;
}

function movePieceEffects(effects, color, from, to, counter) {
  // The current and next turn may each have a mark of the same type.
  for (const set of [effects, effects.next]) {
    if (!set) continue;
    for (const key of ['miwa', 'panda']) {
      const mark = set[key];
      if (mark?.owner === color && mark.index === from) {
        set[key] = counter ? null : { ...mark, index: to };
      } else if (mark?.index === to) {
        set[key] = null;
      }
    }
    if (set.freeze?.index === to) set.freeze = null;
  }
}

function bypassedBlock(board, from, to) {
  const type = board[from].type;
  if (type === 'b') return Boolean(board[(from + to) / 2]);
  if (type !== 'n') return false;
  const delta = to - from;
  const step = Math.abs(delta) > 11 ? 9 * Math.sign(delta) : Math.sign(to % 9 - from % 9);
  return Boolean(board[from + step]);
}

export function playJujutsuMove(state, from, to) {
  const jj = state.jujutsu;
  const color = state.turn;
  if (state.winner) return { ok: false, status: 409, error: '这盘棋已经结束。' };
  if (jj.pendingPromotion) return { ok: false, error: '请先完成兵/卒升变选择。', status: 409 };

  const legal = legalMovesWithJujutsu(state.board, color, jj);
  const move = legal.find(m => m.from === from && m.to === to);
  if (!move) {
    return { ok: false, error: '这一步不符合当前规则或受术式限制。', status: 422, code: 'illegal_move' };
  }
  if (!gojoFirstMoves(state.board, color, jj, legal).includes(move)) {
    return { ok: false, error: '「无量空处」连续走棋的第一步不可将军，请在第二步再将军。', status: 422, code: 'gojo_first_move_check' };
  }

  const board = moveWithCounter(state.board, from, to, jj);
  const captured = state.board[to];
  const counterCaptured = board[to] ? null : state.board[from];
  let notation = describeMove(state.board, from, to);
  if (bypassedBlock(state.board, from, to)) notation += '·咒缚';
  if (counterCaptured) {
    notation += '·反斩';
    recordJujutsuEvent(jj, enemy(color), 'miwa', '三轮霞 · 简易领域触发反斩，双方同归于尽！');
  }
  movePieceEffects(jj.effects, color, from, to, counterCaptured);

  if (canPromote(jj, color, board[to], from, to)) {
    jj.pendingPromotion = { color, index: to };
  }
  const next = jj.pendingPromotion || continueGojo(board, color, jj)
    ? { board, turn: color, check: false, winner: null, reason: null, position: positionKey(board, color) }
    : finishTurn(board, color, jj, captured, settledChessHistory(state.history));

  return { ok: true, next: { ...next, captured, notation, ...(counterCaptured ? { counterCaptured } : {}) } };
}

export function applyGetoPromotion(state, color, pieceType) {
  const jj = state.jujutsu;
  if (state.winner || state.turn !== color || !jj?.pendingPromotion || jj.pendingPromotion.color !== color) {
    return { ok: false, status: 409, error: '当前没有待升变的兵/卒。' };
  }
  if (!['r', 'n', 'c', 'skip'].includes(pieceType)) {
    return { ok: false, status: 400, error: '请选择变身为车、马、炮或保持不变。' };
  }
  const { index } = jj.pendingPromotion;
  if (state.board[index]?.color !== color || state.board[index].type !== 'p') {
    return { ok: false, status: 409, error: '待升变的兵/卒已不在原位。' };
  }
  const last = state.history.at(-1);
  if (pieceType !== 'skip') {
    state.board[index] = { color, type: pieceType };
    jj.getoUses[color] = (jj.getoUses[color] || 0) + 1;
    const names = { r: '车', n: '马', c: '炮' };
    recordJujutsuEvent(jj, color, 'geto', `夏油杰 · 咒灵操术：过河兵升变为【${names[pieceType]}】`);
    if (last) last.notation += `→${names[pieceType]}`;
  }
  jj.pendingPromotion = null;
  if (last?.cardId === 'todo' || continueGojo(state.board, color, jj)) {
    state.turn = color;
    state.check = false;
  } else {
    const prior = last?.cardId ? [] : settledChessHistory(state.history.slice(0, -1));
    const { board, turn, check, winner, reason } = finishTurn(state.board, color, jj, last?.captured, prior);
    Object.assign(state, { board, turn, check, winner, reason });
  }
  if (last) {
    if (!last.cardId) last.position = positionKey(state.board, state.turn);
    last.check = state.check;
    last.snap = encodeBoardSnap(state.board);
    last.jjSnap = snapshotJujutsuEffects(jj);
  }
  return { ok: true };
}
