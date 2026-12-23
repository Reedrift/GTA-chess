import { randomInt } from 'node:crypto';
import { describeMove, judgeSettledMove, positionKey } from '../public/rules.js';
import { CARD_MAP, CARD_TIERS, CARDS, CARD_UNLOCK_ROUNDS, FIRST_SSR_ROUND, PROP_MAP, PROPS } from '../public/js/jujutsu-catalog.js';
import { starterSlotStates } from '../public/js/jujutsu-slots.js';
import { isExpansionCard } from '../public/js/jujutsu-expansion.js';
import {
  boardAfterPuppetExpiry, enemy, expansionPlays, gojoFirstMoves, inJujutsuCheck, isCrossedRiver,
  isLegalSquareForPiece, isMaiSpawnSquare, isOwnHalf, isPieceFrozen, legalMovesWithJujutsu,
  makiEffectOwners, moveWithCounter, nobaraKnockbackDest, resolveSukunaShrine, safeAtTurnEnd, validSwapBoard
} from '../public/js/jujutsu-rules.js';

export { CARD_MAP, CARD_TIERS, CARDS, PROP_MAP, PROPS };
export { isCrossedRiver, isLegalSquareForPiece, isMaiSpawnSquare, isOwnHalf, isPieceFrozen, legalMovesWithJujutsu, nobaraKnockbackDest };

export const GACHA_SINGLE_PRICE = 10;
export const GACHA_TEN_PRICE = 90;
export const GACHA_PITY_RARE = 10;
export const GACHA_PITY_SR = 25;
export const GACHA_PITY_SSR = 80;
export const GACHA_ROLL_RANGE = 2000;
export const GACHA_TRIAL_DENOM = 5; // Exact 1/5 (20%) of every non-permanent-card pull, uniform across unowned cards
export const MAX_DECK_SIZE = 4;
export const MAX_DECK_SSR = 1;
export { CARD_UNLOCK_ROUNDS, resolveSukunaShrine };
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

export function selectGachaTier({
  roll,
  pityRare = 0,
  pitySr = 0,
  pitySsr = 0,
  hasUnownedRare = true,
  hasUnownedSr = true,
  hasUnownedSsr = true
}) {
  if ((hasUnownedSsr && pitySsr + 1 >= GACHA_PITY_SSR) || roll < 25) return 'ssr';
  if ((hasUnownedSr && pitySr + 1 >= GACHA_PITY_SR) || roll < 105) return 'sr';
  if ((hasUnownedRare && pityRare + 1 >= GACHA_PITY_RARE) || roll < 305) return 'rare';
  return null;
}

export function advanceGachaPity(
  { pityRare = 0, pitySr = 0, pitySsr = 0 },
  awardedCardTier,
  { hasUnownedRare = true, hasUnownedSr = true, hasUnownedSsr = true } = {}
) {
  return {
    nextRare: !hasUnownedRare ? 0 : (awardedCardTier === 'rare' ? 0 : Math.min(GACHA_PITY_RARE, pityRare + 1)),
    nextSr: !hasUnownedSr ? 0 : (awardedCardTier === 'sr' ? 0 : Math.min(GACHA_PITY_SR, pitySr + 1)),
    nextSsr: !hasUnownedSsr ? 0 : (awardedCardTier === 'ssr' ? 0 : Math.min(GACHA_PITY_SSR, pitySsr + 1))
  };
}

export function rollSingleGacha({ ownedCardSet, pityRare = 0, pitySr = 0, pitySsr = 0, randomIntFn = randomInt }) {
  const unownedByTier = {
    rare: CARDS_BY_TIER.rare.filter(c => !ownedCardSet.has(c.id)),
    sr: CARDS_BY_TIER.sr.filter(c => !ownedCardSet.has(c.id)),
    ssr: CARDS_BY_TIER.ssr.filter(c => !ownedCardSet.has(c.id))
  };
  const hasUnownedRare = unownedByTier.rare.length > 0;
  const hasUnownedSr = unownedByTier.sr.length > 0;
  const hasUnownedSsr = unownedByTier.ssr.length > 0;

  // Each tier can drop from the first pull: 特级 1/80 (25/2000), 一级 1/25 (80/2000), 二级 1/10 (200/2000).
  // Pities are strictly independent (10 / 25 / 80) and only fire while that tier still has unowned cards.
  const roll = randomIntFn(GACHA_ROLL_RANGE);
  const rolledTier = selectGachaTier({
    roll, pityRare, pitySr, pitySsr, hasUnownedRare, hasUnownedSr, hasUnownedSsr
  });

  if (rolledTier && unownedByTier[rolledTier].length > 0) {
    const unowned = unownedByTier[rolledTier];
    const card = unowned[randomIntFn(unowned.length)];
    const { nextRare, nextSr, nextSsr } = advanceGachaPity(
      { pityRare, pitySr, pitySsr },
      rolledTier,
      {
        hasUnownedRare: rolledTier === 'rare' ? unowned.length > 1 : hasUnownedRare,
        hasUnownedSr: rolledTier === 'sr' ? unowned.length > 1 : hasUnownedSr,
        hasUnownedSsr: rolledTier === 'ssr' ? unowned.length > 1 : hasUnownedSsr
      }
    );
    return {
      kind: 'card',
      tier: rolledTier,
      card,
      isNew: true,
      trialCount: 0,
      prop: null,
      propCount: 0,
      nextRare,
      nextSr,
      nextSsr
    };
  }

  // Non-permanent-card pull (either missed permanent roll, or hit an already-completed tier):
  // All remaining incomplete tier pities increment independently.
  const { nextRare, nextSr, nextSsr } = advanceGachaPity(
    { pityRare, pitySr, pitySsr },
    null,
    { hasUnownedRare, hasUnownedSr, hasUnownedSsr }
  );

  // Exact 1/5 of all non-permanent-card pulls drop a trial card (uniform across all unowned cards, never resets pity).
  const allUnowned = [...unownedByTier.rare, ...unownedByTier.sr, ...unownedByTier.ssr];
  if (allUnowned.length > 0 && randomIntFn(GACHA_TRIAL_DENOM) === 0) {
    const card = allUnowned[randomIntFn(allUnowned.length)];
    return {
      kind: 'trial',
      tier: card.tier,
      card,
      isNew: false,
      trialCount: 1,
      prop: null,
      propCount: 0,
      nextRare,
      nextSr,
      nextSsr
    };
  }

  // Remaining 4/5 (or full collection): interactive prop.
  const propTier = rolledTier || (() => {
    const pRoll = randomIntFn(100);
    return pRoll < 6 ? 'ssr' : pRoll < 30 ? 'sr' : 'rare';
  })();
  const propPool = PROPS_BY_TIER[propTier];
  const prop = propPool[randomIntFn(propPool.length)];
  const propCount = rolledTier ? CARD_TIERS[rolledTier].dupPropCount : 1;
  return {
    kind: 'prop',
    tier: propTier,
    card: null,
    isNew: false,
    trialCount: 0,
    prop,
    propCount,
    nextRare,
    nextSr,
    nextSsr
  };
}

export function validateDeck(ownedCardSet, rawDeck, trialCards = null) {
  if (!Array.isArray(rawDeck)) return { error: `请选择 ${MAX_DECK_SIZE} 个有效的起手牌位。` };
  if (rawDeck.length !== MAX_DECK_SIZE) {
    return { error: `请正好选择 ${MAX_DECK_SIZE} 个起手牌位；同名卡牌可以重复选择。` };
  }
  const deck = [];
  const trialUsed = Object.create(null);
  let ssrCount = 0;
  for (const id of rawDeck) {
    if (typeof id !== 'string' || !CARD_MAP.has(id)) return { error: '包含未知的卡牌。' };
    const card = CARD_MAP.get(id);
    if (!ownedCardSet.has(id)) {
      const available = Number(trialCards?.[id] || 0);
      if (available <= 0) return { error: '只能携带已解锁或持有体验卡的卡牌。' };
      trialUsed[id] = (trialUsed[id] || 0) + 1;
      if (trialUsed[id] > available) {
        return { error: `「${card.character}·${card.skill}」体验卡数量不足（仅有 ${available} 张）。` };
      }
    }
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
    extraMovesRemaining: 0, // Gojo's first step may neither capture nor give check.
    // Active 1-turn / persistent effects
    effects: {
      // { owner: 'red'|'black', index: 0..89 } — expires at start of owner's next turn
      miwa: null,
      panda: null,
      // { targetColor: 'red'|'black', index: 0..89 } — Inumaki freeze, expires after targetColor completes their turn
      freeze: null,
      // { owners: ['red'|'black', ...] } — Maki Heavenly Restriction, active until the match ends
      maki: null
    },
    getoActive: { red: false, black: false },
    getoUses: { red: 0, black: 0 },
    pendingPromotion: null, // { color, index }
    lastEvent: null,
    eventSeq: 0
  };
}

export function grantJujutsuReinforcements(state, finishedTurnColor, pickIndex = randomInt) {
  const jj = state.jujutsu;
  if (!jj || state.winner || finishedTurnColor !== 'black' || state.turn !== 'red') return;
  const rounds = state.history.reduce((n, action, i) =>
    n + Number(action.color === 'black' && (state.history[i + 1]?.color ?? state.turn) === 'red'), 0);
  for (const [index, round] of CARD_UNLOCK_ROUNDS.entries()) {
    if (round > rounds) break;
    for (const color of ['red', 'black']) {
      const slots = jj.starterSlots?.[color];
      if (!Array.isArray(slots)) continue;
      // Count spent slots too. A game from the old schedule may still be
      // missing its fourth unlock even though its last milestone was 20.
      if (slots.filter(status => status !== 'locked').length > index) continue;
      const eligible = slots.flatMap((status, slot) => {
        const card = getCard(jj.decks[color][slot]);
        if (status !== 'locked' || !card || (round < FIRST_SSR_ROUND && card.tier === 'ssr')) return [];
        return [slot];
      });
      if (eligible.length) slots[eligible[pickIndex(eligible.length)]] = 'ready';
    }
    jj.unlockedRound = round;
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

export function recordJujutsuEvent(jujutsu, color, cardId, summary, fx = null) {
  jujutsu.eventSeq = (jujutsu.eventSeq || 0) + 1;
  jujutsu.lastEvent = {
    seq: jujutsu.eventSeq,
    color,
    cardId,
    summary,
    ...(fx && typeof fx === 'object' ? { fx } : {}),
    at: Date.now()
  };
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
      maki: eff.maki ? { owners: makiEffectOwners(eff.maki) } : null
    },
    getoActive: { red: Boolean(jj.getoActive?.red), black: Boolean(jj.getoActive?.black) },
    getoUses: { red: jj.getoUses?.red || 0, black: jj.getoUses?.black || 0 }
  };
}

export function restorePersistentJujutsuEffects(state) {
  const jj = state?.mode === 'jujutsu' ? state.jujutsu : null;
  if (!jj || state.winner) return state;
  // Retire shields on live boards without rewriting any historical snapshot.
  if (jj.effects?.gojo) delete jj.effects.gojo;
  if (jj.effects?.next?.gojo) delete jj.effects.next.gojo;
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

export function applyJujutsuCard(state, color, { cardId, source = 'starter', starterSlot, target, shrineCenter, from, to, ownedCardSet, trialCards = null, rng }) {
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
  let usesTrial = false;
  if (!isReinforcement) {
    const hasConfiguredDeck = Boolean(jj.deckConfirmed?.[color]) || (jj.decks?.[color]?.length > 0);
    const deck = jj.decks?.[color] || [];
    const allowedPool = ownedCardSet || new Set(FREE_CARD_IDS);
    const ownsCard = allowedPool.has(cardId);
    const trialCount = Number(trialCards?.[cardId] || 0);
    usesTrial = !ownsCard && trialCount > 0;
    if (hasConfiguredDeck && !deck.includes(cardId)) {
      return { ok: false, status: 403, error: '本局未携带这张卡牌。' };
    }
    if ((!hasConfiguredDeck || ownedCardSet) && !ownsCard && !usesTrial) {
      return { ok: false, status: 403, error: '你尚未解锁这张卡牌，也没有对应体验卡，可前往小卖部抽取。' };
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
    from = target;
    to = dest;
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
    if (!gojoFirstMoves(board, color, jj).length) {
      return { ok: false, status: 409, error: '没有不将军的合法首步，无法发动无量空处。' };
    }
    jj.extraMovesRemaining = 1;
    summary = '五条悟 · 无量空处（连走两步，两步均可吃子，首步不能将军）';
  } else if (cardId === 'sukuna') {
    // Older pages send a single victim immediately, before any area preview.
    if (shrineCenter === undefined && target !== undefined) {
      return { ok: false, status: 409, error: '伏魔御厨子已改为范围斩除，请刷新页面后重新选区。' };
    }
    const shrine = resolveSukunaShrine(board, color, shrineCenter, jj, { rng });
    if (!shrine) {
      return { ok: false, status: 400, error: '请选择能斩除敌子且不会自将的完整 3×3 区域。' };
    }
    state.board = shrine.board;
    const [first, ...rest] = shrine.captures;
    capturedPiece = first.piece;
    additionalCaptures = rest;
    from = to = first.index;
    // All victims are removed at once, bypassing Panda, Gojo shield, and Miwa.
    for (const { index } of shrine.captures) {
      for (const key of ['miwa', 'panda', 'gojo', 'freeze', 'nobara']) {
        if (jj.effects[key]?.index === index) jj.effects[key] = null;
      }
    }
    summary = shrine.random
      ? `两面宿傩 · 伏魔御厨子（随机斩除 ${shrine.captures.length} 子）`
      : `两面宿傩 · 伏魔御厨子（斩除 ${shrine.captures.length} 子）`;
  }

  if (isReinforcement) reinforcement.usedAtPly = state.history.length + 1;
  else {
    spendStarterSlot(jj, color, spentSlot, 'played');
    jj.used[color].push(cardId);
  }
  jj.cardUsedThisTurn = true;
  const fxPayload = {
    ...(Number.isInteger(from) ? { from } : {}),
    ...(Number.isInteger(to) ? { to } : Number.isInteger(target) ? { to: target } : {}),
    ...(cardId === 'sukuna' && Number.isInteger(shrineCenter) ? {
      shrineCenter,
      hitIndices: [
        ...(Number.isInteger(from) ? [from] : []),
        ...additionalCaptures.map(item => item.index).filter(Number.isInteger)
      ]
    } : {}),
    ...(counterCaptured ? { counterSlash: true } : {})
  };
  recordJujutsuEvent(jj, color, cardId, summary, Object.keys(fxPayload).length ? fxPayload : null);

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
    ...(cardId === 'sukuna' ? { shrineCenter } : {}),
    ...(additionalCaptures.length ? { additionalCaptures } : {}),
    ...(counterCaptured ? { counterCaptured } : {}),
    notation: cardId === 'sukuna'
      ? `「${card.skill}」（斩除 ${1 + additionalCaptures.length} 子）`
      : `「${card.skill}」`,
    position: `card:${jj.eventSeq}`,
    check: state.check,
    cardId,
    ...(isReinforcement ? { cardSource: source } : {}),
    ...(spentSlot !== null ? { starterSlot: spentSlot } : {}),
    snap: encodeBoardSnap(state.board),
    jjSnap: snapshotJujutsuEffects(jj)
  });

  return { ok: true, card, summary, consumesTurn: card.consumesTurn, usesTrial };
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
  if (jj.extraMovesRemaining && !gojoFirstMoves(state.board, color, jj, legal).includes(move)) {
    return { ok: false, error: '「无量空处」第一步不能将军。', status: 422, code: 'gojo_first_move' };
  }

  const board = moveWithCounter(state.board, from, to, jj);
  const captured = state.board[to];
  const counterCaptured = board[to] ? null : state.board[from];
  let notation = describeMove(state.board, from, to);
  if (bypassedBlock(state.board, from, to)) notation += '·咒缚';
  if (counterCaptured) {
    notation += '·反斩';
    recordJujutsuEvent(jj, enemy(color), 'miwa', '三轮霞 · 简易领域触发反斩，双方同归于尽！', { to, counterSlash: true });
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
    recordJujutsuEvent(jj, color, 'geto', `夏油杰 · 咒灵操术：过河兵升变为【${names[pieceType]}】`, { to: index, promoteType: pieceType });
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
