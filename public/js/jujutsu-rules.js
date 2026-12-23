import { allLegalMoves, inCheck } from '../rules.js';

export function isOwnHalf(color, index) {
  const row = Math.floor(index / 9);
  return color === 'red' ? row >= 5 : row <= 4;
}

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

export function inJujutsuCheck(board, color, jj) {
  return inCheck(board, color, makiEffectOwners(jj?.effects?.maki));
}

export function enemy(color) {
  return color === 'red' ? 'black' : 'red';
}

export function safeAtTurnEnd(board, color, jj) {
  const settled = boardAfterPuppetExpiry(board, enemy(color));
  return !inJujutsuCheck(board, color, jj) && (settled === board || !inJujutsuCheck(settled, color, jj));
}

export const SUKUNA_MAX_CAPTURES = 2;

export function moveWithCounter(board, from, to, jj) {
  const mark = jj?.effects?.miwa;
  const counter = mark?.index === to && board[to]?.color === mark.owner;
  const next = board.slice();
  next[to] = counter ? null : board[from];
  next[from] = null;
  return next;
}

// Movement, threats and replies all use the same unblocked sides. Instant
// cards may uncover check, but the opponent must get a chance to respond.
export function legalMovesWithJujutsu(board, turn, jj) {
  const eff = jj?.effects || {};
  const opp = enemy(turn);
  const barrier = board.some(piece => piece?.type === 'x' && piece.color === opp);
  const candidates = allLegalMoves(board, turn, makiEffectOwners(eff.maki)).filter(({ from, to }) => {
    if (board[to]?.type === 'k') return false;
    if (!barrier && eff.miwa?.index !== to) return true;
    return safeAtTurnEnd(moveWithCounter(board, from, to, jj), turn, jj);
  });
  // Only freeze and shields can be waived, never king safety.
  const restricted = candidates.filter(({ from, to }) =>
    !isPieceFrozen(jj, turn, from) && !(board[to]?.color === opp && captureProtected(jj, opp, to)));
  return restricted.length ? restricted : candidates;
}

// The client and server use this both before spending the card and on step one.
// Step 1 allows captures, but cannot give check (the opponent must get a reply to check).
export function gojoFirstMoves(board, turn, jj, legal = legalMovesWithJujutsu(board, turn, jj)) {
  return legal.filter(({ from, to }) => !inJujutsuCheck(moveWithCounter(board, from, to, jj), enemy(turn), jj));
}

// Only full 3×3 regions are selectable. Cap eliminations at SUKUNA_MAX_CAPTURES (2);
// when more than 2 eligible victims stand in the 3×3 area, pick 2 safe victims at random.
export function resolveSukunaShrine(board, color, center, jj, { preview = false, rng = Math.random } = {}) {
  if (!Number.isInteger(center) || center < 10 || center > 79 || center % 9 === 0 || center % 9 === 8) return null;
  const area = [];
  const candidates = [];
  for (const offset of [-10, -9, -8, -1, 0, 1, 8, 9, 10]) {
    const index = center + offset;
    area.push(index);
    const piece = board[index];
    if (piece?.color !== enemy(color) || ['k', 'r', 'x'].includes(piece.type)) continue;
    candidates.push({ index, piece });
  }
  if (!candidates.length) return null;

  const trySubset = (subset) => {
    const next = board.slice();
    for (const item of subset) next[item.index] = null;
    return safeAtTurnEnd(next, color, jj) ? { board: next, captures: subset } : null;
  };

  if (candidates.length <= SUKUNA_MAX_CAPTURES) {
    const res = trySubset(candidates);
    if (!res) return null;
    return {
      board: res.board,
      area,
      captures: res.captures,
      candidates,
      random: false,
      maxCaptures: SUKUNA_MAX_CAPTURES
    };
  }

  const validSubsets = [];
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const res = trySubset([candidates[i], candidates[j]]);
      if (res) validSubsets.push(res);
    }
  }
  if (!validSubsets.length) return null;

  if (preview) {
    return {
      board: validSubsets[0].board,
      area,
      captures: candidates,
      candidates,
      random: true,
      maxCaptures: SUKUNA_MAX_CAPTURES
    };
  }

  const raw = typeof rng === 'function' ? rng() : Math.random();
  const pick = Math.min(validSubsets.length - 1, Math.max(0, Math.floor(raw * validSubsets.length)));
  const chosen = validSubsets[pick];
  return {
    board: chosen.board,
    area,
    captures: chosen.captures,
    candidates,
    random: true,
    maxCaptures: SUKUNA_MAX_CAPTURES
  };
}

export function shrineCenters(board, color, jj) {
  const centers = new Set();
  for (let center = 10; center <= 79; center++) {
    if (resolveSukunaShrine(board, color, center, jj, { preview: true })) centers.add(center);
  }
  return centers;
}

export function validSwapBoard(board, color, from, to, jj) {
  const first = board[from], second = board[to];
  if (from === to || first?.color !== color || second?.color !== color
    || first.type === 'x' || second.type === 'x' || isPieceFrozen(jj, color, from) || isPieceFrozen(jj, color, to)
    || !isLegalSquareForPiece(first, to) || !isLegalSquareForPiece(second, from)) return null;
  const next = board.slice();
  next[from] = second;
  next[to] = first;
  if (inJujutsuCheck(next, color, jj) || !legalMovesWithJujutsu(next, color, jj).length) return null;
  return next;
}

function captureProtected(jj, enemyColor, target) {
  const panda = jj?.effects?.panda;
  return panda?.owner === enemyColor && panda.index === target;
}

// Return only valid actions and their immediate boards, without mutating game state.
// A single list drives both highlighted squares and authoritative validation.
export function expansionPlays(cardId, board, color, jj) {
  const opp = enemy(color);
  const plays = [];
  const turnSafe = next => safeAtTurnEnd(next, color, jj);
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
