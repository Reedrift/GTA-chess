import assert from 'node:assert/strict';
import test from 'node:test';
import { initialBoard, legalMoves, playMove } from '../public/rules.js';

const at = (row, column) => row * 9 + column;

function position(...pieces) {
  const board = Array(90).fill(null);
  for (const [row, column, color, type] of pieces) {
    board[at(row, column)] = { color, type };
  }
  return board;
}

test('starts with all 32 pieces and enforces the side to move', () => {
  const board = initialBoard();
  assert.equal(board.length, 90);
  assert.equal(board.filter(Boolean).length, 32);
  assert.deepEqual(board[at(0, 4)], { color: 'black', type: 'k' });
  assert.deepEqual(board[at(9, 4)], { color: 'red', type: 'k' });
  assert.deepEqual(legalMoves(board, 'red', at(3, 0)), []);
  assert.deepEqual(legalMoves(board, 'red', at(6, 0)), [at(5, 0)]);
});

test('cannons need one screen to capture and cannot move through it to an empty square', () => {
  const board = initialBoard();
  const cannon = at(7, 1);
  const moves = legalMoves(board, 'red', cannon);
  assert.ok(moves.includes(at(4, 1)));
  assert.ok(moves.includes(at(0, 1)));
  assert.ok(!moves.includes(at(1, 1)));
  assert.ok(!moves.includes(at(2, 1)));
  const result = playMove(board, 'red', cannon, at(0, 1));
  assert.deepEqual(result.captured, { color: 'black', type: 'n' });
  assert.deepEqual(result.board[at(0, 1)], { color: 'red', type: 'c' });
  assert.deepEqual(board[cannon], { color: 'red', type: 'c' });
  assert.equal(result.board[cannon], null);
  assert.equal(result.turn, 'black');
});

test('horses observe the leg block and elephants observe their eye and river', () => {
  const openingHorse = legalMoves(initialBoard(), 'red', at(9, 1));
  assert.deepEqual(new Set(openingHorse), new Set([at(7, 0), at(7, 2)]));
  const board = position(
    [0, 4, 'black', 'k'], [9, 4, 'red', 'k'],
    [5, 2, 'red', 'b'], [6, 1, 'red', 'n'], [6, 4, 'red', 'p'],
  );
  assert.deepEqual(legalMoves(board, 'red', at(5, 2)), [at(7, 4)]);
});

test('a crossing soldier may step sideways but may not uncover the two generals', () => {
  const board = position(
    [0, 4, 'black', 'k'], [9, 4, 'red', 'k'],
    [4, 4, 'red', 'p'], [4, 2, 'red', 'p'],
  );
  assert.deepEqual(legalMoves(board, 'red', at(4, 4)), [at(3, 4)]);
  assert.deepEqual(new Set(legalMoves(board, 'red', at(4, 2))),
    new Set([at(3, 2), at(4, 1), at(4, 3)]));
});

test('a protected rook can deliver checkmate; the following player has no reply', () => {
  const board = position(
    [0, 4, 'black', 'k'], [9, 4, 'red', 'k'],
    [1, 0, 'red', 'r'], [1, 8, 'red', 'r'],
    [2, 2, 'red', 'n'], [2, 6, 'red', 'n'], [4, 4, 'red', 'p'],
  );
  const mate = playMove(board, 'red', at(1, 0), at(1, 4));
  assert.equal(mate.check, true);
  assert.equal(mate.winner, 'red');
  assert.deepEqual(legalMoves(mate.board, 'black', at(0, 4)), []);
});
