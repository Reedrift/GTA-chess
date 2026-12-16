import assert from 'node:assert/strict';
import test from 'node:test';
import { initialBoard, playMove } from '../public/rules.js';

const cell = (row, col) => row * 9 + col;
const layout = placements => {
  const board = Array(90).fill(null);
  for (const [row, col, color, type] of placements) board[cell(row, col)] = { color, type };
  return board;
};

function sequence(start, moves) {
  let board = start, turn = 'red', result;
  const history = [];
  for (const [from, to] of moves) {
    assert.ok(!result?.winner, 'Game should be live before the final move');
    result = playMove(board, turn, from, to, history);
    assert.ok(result, `Move ${from} → ${to} should be legal`);
    const { position, check, captured } = result;
    history.push({ position, check, captured, color: turn });
    ({ board, turn } = result);
  }
  return result;
}

test('in Xiangqi a blocked general loses even when not in check', () => {
  const board = layout([
    [0, 4, 'black', 'k'], [9, 4, 'red', 'k'], [4, 4, 'red', 'p'],
    [2, 2, 'red', 'n'], [2, 6, 'red', 'n'], [2, 0, 'red', 'r']
  ]);
  const result = playMove(board, 'red', cell(2, 0), cell(1, 0));
  assert.equal(result?.check, false);
  assert.equal(result?.winner, 'red');
  assert.equal(result.reason, 'stalemate');
});

test('only post-move positions count towards a repetition draw', () => {
  const cycle = [[82, 63], [1, 18], [63, 82], [18, 1]];
  assert.equal(sequence(initialBoard(), [...cycle, ...cycle]).winner, null);
  const result = sequence(initialBoard(), [...cycle, ...cycle, cycle[0]]);
  assert.equal(result.winner, 'draw');
  assert.equal(result.reason, 'repetition');
});

test('only the player repeatedly giving check loses on a third occurrence', () => {
  const board = layout([
    [0, 4, 'black', 'k'], [9, 4, 'red', 'k'], [4, 4, 'red', 'p'],
    [1, 3, 'red', 'r']
  ]);
  const cycle = [[12, 13], [4, 3], [13, 12], [3, 4]];
  const result = sequence(board, [...cycle, ...cycle, cycle[0]]);
  assert.equal(result.winner, 'black');
  assert.equal(result.reason, 'perpetual_check');
});
