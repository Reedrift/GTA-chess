import { allLegalMoves, inCheck } from '../rules.js';

export function isOwnHalf(color, index) {
  const row = Math.floor(index / 9);
  return color === 'red' ? row >= 5 : row <= 4;
}

export function boardAfterPuppetExpiry(board, nextColor) {
  const index = board.findIndex(piece => piece?.type === 'x' && piece.color === nextColor);
  if (index < 0) return board;
  const copy = board.slice();
  copy[index] = null;
  return copy;
}

export function isPieceFrozen(jujutsu, color, index) {
  const f = jujutsu?.effects?.freeze || jujutsu?.effects?.nobara;
  return Boolean(f && f.targetColor === color && f.index === index);
}

export function makiEffectOwners(maki) {
  const owners = new Set(Array.isArray(maki?.owners) ? maki.owners : []);
  if (maki?.owner) owners.add(maki.owner);
  return ['red', 'black'].filter(color => owners.has(color));
}

export function hasMakiEffect(effects, color) {
  return makiEffectOwners(effects?.maki).includes(color);
}

function makiUnblockedMoves(board, turn) {
  const out = [];
  const horseDeltas = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const elephantDeltas = [[-2, -2], [-2, 2], [2, -2], [2, 2]];
  for (let from = 0; from < 90; from++) {
    const p = board[from];
    if (!p || p.color !== turn) continue;
    if (p.type !== 'n' && p.type !== 'b') continue;
    const r = Math.floor(from / 9);
    const c = from % 9;
    const deltas = p.type === 'n' ? horseDeltas : elephantDeltas;
    for (const [dr, dc] of deltas) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr > 9 || nc < 0 || nc > 8) continue;
      const to = nr * 9 + nc;
      if (p.type === 'b' && !isOwnHalf(turn, to)) continue;
      if (board[to]?.color === turn || board[to]?.type === 'x') continue;
      const copy = board.slice();
      copy[to] = p;
      copy[from] = null;
      if (!inCheck(copy, turn)) {
        out.push({ from, to, captured: board[to]?.type ?? null, makiBypass: true });
      }
    }
  }
  return out;
}

export function enemy(color) {
  return color === 'red' ? 'black' : 'red';
}

// Check if capturing a Miwa-countered piece would expose attacker's own general (check or flying generals)
function miwaCounterLeavesAttackerSafe(board, turn, from, to) {
  const copy = board.slice();
  copy[from] = null;
  copy[to] = null; // Both target and attacker removed by counter-slash
  return !inCheck(copy, turn);
}

/**
 * Filter standard legal moves according to active Jujutsu effects (Nobara, Panda, Gojo, Miwa).
 * Temporary barriers still block movement; freeze and shields yield if no moves remain.
 */
export function legalMovesWithJujutsu(board, turn, jujutsu) {
  let base = allLegalMoves(board, turn);
  if (hasMakiEffect(jujutsu?.effects, turn)) {
    const seen = new Set(base.map(m => m.from * 90 + m.to));
    for (const extra of makiUnblockedMoves(board, turn)) {
      const key = extra.from * 90 + extra.to;
      if (!seen.has(key)) {
        seen.add(key);
        base.push(extra);
      }
    }
  }
  // A knockback may uncover check, but the opponent must get a chance to answer it.
  if (jujutsu?.cardUsedThisTurn && jujutsu.lastEvent?.cardId === 'nobara' && jujutsu.lastEvent.color === turn) {
    base = base.filter(m => board[m.to]?.type !== 'k');
  }
  if (board.some(piece => piece?.type === 'x' && piece.color !== turn)) {
    base = base.filter(({ from, to }) => {
      const copy = board.slice();
      const target = board[to];
      const counter = jujutsu?.effects?.miwa;
      const hitMiwa = target && counter?.owner === enemy(turn) && counter.index === to && target.color === counter.owner;
      copy[to] = hitMiwa ? null : copy[from];
      copy[from] = null;
      return !inCheck(boardAfterPuppetExpiry(copy, enemy(turn)), turn);
    });
  }
  if (!jujutsu || !base.length) return base;
  const eff = jujutsu.effects || {};
  const opp = enemy(turn);

  const freezeEff = eff.freeze || eff.nobara;
  const hasGojo = eff.gojo && eff.gojo.owner === opp;
  const hasPanda = eff.panda && eff.panda.owner === opp;
  const hasFreeze = freezeEff && freezeEff.targetColor === turn;
  const hasMiwa = eff.miwa && eff.miwa.owner === opp;

  // First apply Miwa counter self-check safety (never exempted: you can't self-expose your general)
  let candidates = hasMiwa
    ? base.filter(m => !(m.to === eff.miwa.index && board[m.to]?.color === opp && !miwaCounterLeavesAttackerSafe(board, turn, m.from, m.to)))
    : base;

  // Apply Inumaki freeze, Gojo limitless shield, and Panda shield
  const restricted = candidates.filter(m => {
    if (hasFreeze && m.from === freezeEff.index) return false;
    if (hasGojo && board[m.to]?.color === opp) return false;
    if (hasPanda && m.to === eff.panda.index && board[m.to]?.color === opp) return false;
    return true;
  });

  // Deadlock exemption: if in check (or no moves left) and relaxing defense/freeze unlocks valid moves, exempt!
  if (!restricted.length && candidates.length) {
    return candidates;
  }
  return restricted;
}


export function safeAtTurnEnd(board, color) {
  const settled = boardAfterPuppetExpiry(board, enemy(color));
  return !inCheck(board, color) && (settled === board || !inCheck(settled, color));
}

function captureProtected(jj, enemyColor, target) {
  const { gojo, panda } = jj?.effects || {};
  return gojo?.owner === enemyColor || (panda?.owner === enemyColor && panda.index === target);
}

// Return only valid actions and their immediate boards, without mutating game state.
// A single list drives both highlighted squares and authoritative validation.
export function expansionPlays(cardId, board, color, jj) {
  const opp = enemy(color);
  const plays = [];
  const turnSafe = next => safeAtTurnEnd(next, color);
  const displace = (from, to, counter = false) => {
    const next = board.slice();
    next[to] = counter ? null : board[from];
    next[from] = null;
    return next;
  };

  if (cardId === 'nishimiya') {
    const stride = color === 'red' ? -18 : 18;
    for (let from = 0; from < 90; from++) {
      if (board[from]?.type !== 'p' || board[from].color !== color || !isOwnHalf(color, from)
        || isPieceFrozen(jj, color, from)) continue;
      const to = from + stride;
      if (to < 0 || to >= 90 || board[to]) continue;
      const next = displace(from, to);
      if (turnSafe(next)) plays.push({ target: from, from, to, board: next });
    }
  } else if (cardId === 'mechamaru') {
    for (let target = color === 'red' ? 45 : 0; target < (color === 'red' ? 90 : 45); target++) {
      if (board[target]) continue;
      const next = board.slice();
      next[target] = { color, type: 'x' };
      if (turnSafe(next)) plays.push({ target, board: next });
    }
  } else if (cardId === 'choso') {
    const ray = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (let from = 0; from < 90; from++) {
      if (board[from]?.type !== 'c' || board[from].color !== color || isPieceFrozen(jj, color, from)) continue;
      for (const [dr, dc] of ray) {
        for (let n = 1; n <= 3; n++) {
          const r = Math.floor(from / 9) + n * dr, c = from % 9 + n * dc;
          if (r < 0 || r > 9 || c < 0 || c > 8) break;
          const to = r * 9 + c, victim = board[to];
          if (!victim) continue;
          if (victim.color === opp && victim.type !== 'k' && victim.type !== 'x' && !captureProtected(jj, opp, to)) {
            const miwa = jj?.effects?.miwa;
            const counterCaptured = miwa?.owner === opp && miwa.index === to ? board[from] : null;
            const next = displace(from, to, Boolean(counterCaptured));
            if (turnSafe(next) && (!counterCaptured || turnSafe(displace(from, to)))) {
              plays.push({ from, to, board: next, captured: victim, counterCaptured });
            }
          }
          break;
        }
      }
    }
  } else if (cardId === 'higuruma') {
    const attackers = new Map();
    for (const { from, to } of legalMovesWithJujutsu(board, color, jj)) {
      const victim = board[to];
      if (!victim || victim.color !== opp || victim.type === 'k' || victim.type === 'x'
        || isPieceFrozen(jj, color, from) || captureProtected(jj, opp, to)) continue;
      if (!attackers.has(to)) attackers.set(to, new Set());
      attackers.get(to).add(from);
    }
    for (const [target, origins] of attackers) {
      if (origins.size < 2) continue;
      const next = board.slice();
      next[target] = null;
      if (turnSafe(next)) plays.push({ target, board: next, captured: board[target] });
    }
  }
  return plays;
}
