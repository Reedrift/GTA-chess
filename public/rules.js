import { Position, RED, moveToUci, uciToMove } from './vendor/xiaozu-rules.js';

export const RULES_VERSION = 'xiaozu-native-6c507e0';

const glyphs = {
  red: { k: '帅', a: '仕', b: '相', n: '马', r: '车', c: '炮', p: '兵' },
  black: { k: '将', a: '士', b: '象', n: '马', r: '车', c: '炮', p: '卒' }
};
const rank = x => Math.floor(x / 9);
const file = x => x % 9;
const square = x => String.fromCharCode(97 + file(x)) + (9 - rank(x));
const index = s => (9 - Number(s[1])) * 9 + s.charCodeAt(0) - 97;
const numbered = (color, n) => (color === 'red' ? '〇一二三四五六七八九' : '０１２３４５６７８９')[n];
const fileNumber = (color, x) => color === 'red' ? 9 - file(x) : 1 + file(x);
const validIndex = x => Number.isInteger(x) && x >= 0 && x < 90;
const types = ['', 'k', 'a', 'b', 'n', 'r', 'c', 'p', 'x'];
const flipRank = x => (9 - rank(x)) * 9 + file(x);
const readBoard = game => Array.from({ length: 90 }, (_, i) => {
  const p = game.board[flipRank(i)];
  return p ? { type: types[Math.abs(p)], color: p > 0 ? 'red' : 'black' } : null;
});

export const initialBoard = () => readBoard(new Position());

export function positionKey(board, turn) {
  const rows = [];
  for (let row = 0; row < 10; row++) {
    let segment = '', empty = 0;
    for (let col = 0; col < 9; col++) {
      const p = board[row * 9 + col];
      if (!p) { empty++; continue; }
      if (empty) segment += empty;
      empty = 0;
      segment += p.color === 'red' ? p.type.toUpperCase() : p.type;
    }
    rows.push(segment + (empty || ''));
  }
  return rows.join('/') + (turn === 'red' ? ' r' : ' b');
}

export function positionFen(board, turn, history = []) {
  const halfmove = history.length - 1 - history.findLastIndex(step => step.captured);
  return positionKey(board, turn).replace(/ r$/, ' w') + ` - - ${halfmove} ${1 + Math.floor(history.length / 2)}`;
}

export function describeMove(board, from, to) {
  const { color, type } = board[from];
  const face = glyphs[color][type];
  const same = board.flatMap((what, i) => what?.color === color && what.type === type && file(i) === file(from) ? [i] : []);
  if (color === 'black') same.reverse();
  const offset = same.indexOf(from);
  const prefix = same.length > 1
    ? (offset === 0 ? '前' : offset === same.length - 1 ? '后' : same.length === 3 ? '中' : numbered(color, offset + 1)) + face
    : face + numbered(color, fileNumber(color, from));
  const delta = rank(to) - rank(from);
  const direction = delta === 0 ? '平' : (delta < 0) === (color === 'red') ? '进' : '退';
  const destination = delta === 0 || 'nab'.includes(type) ? fileNumber(color, to) : Math.abs(delta);
  return prefix + direction + numbered(color, destination);
}

export const toUci = (from, to) => validIndex(from) && validIndex(to) ? square(from) + square(to) : null;
export const fromUci = move => typeof move === 'string' && /^[a-i]\d[a-i]\d$/.test(move)
  ? { from: index(move.slice(0, 2)), to: index(move.slice(2, 4)) }
  : null;

export function legalMoves(board, turn, from) {
  if (!validIndex(from) || board[from]?.color !== turn) return [];
  return allLegalMoves(board, turn).filter(move => move.from === from).map(move => move.to);
}

export function inCheck(board, color, unblockedSides) {
  return new Position(positionFen(board, color), unblockedSides).inCheck();
}

export function allLegalMoves(board, turn, unblockedSides) {
  return new Position(positionFen(board, turn), unblockedSides).legalMoves().map(m => {
    const move = fromUci(moveToUci(m));
    return { ...move, captured: board[move.to]?.type ?? null };
  });
}

const reasons = {
  'perpetual check': 'perpetual_check',
  '60-move rule': 'no_progress',
  'insufficient material': 'insufficient_material',
};

export function playMove(board, turn, from, to, history = []) {
  if (!validIndex(from) || !validIndex(to) || board[from]?.color !== turn) return null;
  const game = new Position(positionFen(board, turn, history));
  const move = uciToMove(toUci(from, to));
  if (!game.legalMoves().includes(move)) return null;
  game.push(move);
  const next = turn === 'red' ? 'black' : 'red';
  const nextBoard = readBoard(game);
  const captured = board[to];
  return { board: nextBoard, turn: next, captured, notation: describeMove(board, from, to),
    ...judgeMove(game, nextBoard, next, captured, history) };
}

// Judge the final board and the actual replies after all card effects resolve.
export function judgeSettledMove(board, turn, captured, history, { unblockedSides, legal } = {}) {
  const game = new Position(positionFen(board, turn, history), unblockedSides);
  game.halfmove = captured ? 0 : game.halfmove + 1;
  return judgeMove(game, board, turn, captured, history, legal);
}

function judgeMove(game, board, turn, captured, history, legal) {
  const check = game.inCheck();
  const position = positionKey(board, turn);
  // Rule keys are only compared for equality by the upstream repetition judge.
  // Stored post-move position strings include the next player and omit clocks.
  game.history = [...history.map(step =>
    [step.position, step.color === 'red' ? RED : -RED, Boolean(step.check), Boolean(step.captured)]),
    [position, turn === 'black' ? RED : -RED, check, Boolean(captured)]];
  const outcome = game.outcome(legal);
  const winner = outcome ? (outcome.result === RED ? 'red' : outcome.result === -RED ? 'black' : 'draw') : null;
  const reason = outcome ? reasons[outcome.reason] ?? outcome.reason : null;
  return { check, winner, reason, position };
}
