import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { capturesForSide } from '../public/js/board.js';
import { initialBoard, inCheck, positionKey } from '../public/rules.js';
import { CARDS as BROWSER_CARDS, cardFlashesSince, cardImageUrl, decodeBoardSnap, jujutsuHandForSide, jujutsuLegalDestinations } from '../public/js/jujutsu.js';
import {
  applyGetoPromotion,
  applyJujutsuCard,
  advanceGachaPity,
  CARDS,
  createInitialJujutsuState,
  encodeBoardSnap,
  GACHA_ROLL_RANGE,
  GACHA_TRIAL_DENOM,
  legalMovesWithJujutsu,
  playJujutsuMove,
  resolveSukunaShrine,
  rollSingleGacha,
  selectGachaTier,
  restorePersistentJujutsuEffects,
  snapshotJujutsuEffects,
  validateDeck
} from '../lib/jujutsu.mjs';
import { grantJujutsuReinforcements } from '../lib/jujutsu.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));

function makeState(board = initialBoard(), turn = 'red') {
  return {
    mode: 'jujutsu',
    board,
    turn,
    history: [],
    check: false,
    winner: null,
    reason: null,
    undo: null,
    drawOffer: null,
    jujutsu: createInitialJujutsuState()
  };
}

function emptyBoard() {
  return new Array(90).fill(null);
}

const ALL_CARDS = new Set(CARDS.map(c => c.id));

test('legacy sealed starter slots preserve same-name copies and historical replay', () => {
  const state = makeState();
  state.jujutsu.decks.red = ['maki', 'maki', 'maki'];
  const cast = (color, cardId, starterSlot) => applyJujutsuCard(state, color, {
    cardId, starterSlot, ownedCardSet: ALL_CARDS
  });
  const move = (from, to) => {
    const result = playJujutsuMove(state, from, to);
    assert.equal(result.ok, true);
    Object.assign(state, result.next);
    state.history.push({ snap: encodeBoardSnap(state.board), jjSnap: snapshotJujutsuEffects(state.jujutsu) });
  };
  const display = ply => jujutsuHandForSide({ ...state, myColor: 'red' }, 'red', ply);

  assert.equal(cast('red', 'maki', 2).ok, true);
  assert.deepEqual(display().map(entry => entry.state), ['ready', 'ready', 'played']);
  move(54, 45);
  // Legacy matches could seal a specific slot before Higuruma was reworked.
  state.jujutsu.starterSlots.red[0] = 'sealed';
  state.jujutsu.sealed.red.push('maki');
  const afterConfiscation = display();
  assert.equal(afterConfiscation.filter(entry => entry.state === 'sealed').length, 1);
  const sealed = afterConfiscation.find(entry => entry.state === 'sealed');
  const open = afterConfiscation.find(entry => entry.state === 'ready');
  assert.equal(afterConfiscation[2].state, 'played');
  move(27, 36);
  assert.equal(cast('red', 'maki', sealed.starterSlot).ok, false);
  assert.equal(cast('red', 'maki', 2).ok, false);
  // Older clients may omit the slot: the only remaining copy is selected.
  assert.equal(cast('red', 'maki').ok, true);
  assert.equal(display()[open.starterSlot].state, 'played');
  assert.deepEqual(display(1).map(entry => entry.state), ['ready', 'ready', 'played']);
  assert.equal(display(2)[open.starterSlot].state, 'ready');
  assert.equal(display(3)[sealed.starterSlot].state, 'sealed');
});

function cardBoard(pieces = {}) {
  const board = emptyBoard();
  board[85] = { type: 'k', color: 'red' };
  board[3] = { type: 'k', color: 'black' };
  for (const [at, [color, type]] of Object.entries(pieces)) board[at] = { color, type };
  return board;
}

const castCard = (st, cardId, selection = {}) => applyJujutsuCard(st, st.turn, {
  cardId, ...selection, ownedCardSet: ALL_CARDS
});

test('card catalog exposes 15 playable cards with matching client rules and tier fees', () => {
  assert.equal(CARDS.length, 15);
  assert.equal(new Set(CARDS.map(card => card.id)).size, 15);
  assert.deepEqual(CARDS.map(({ id, tier, cost, targetType, consumesTurn }) => [id, tier, cost, targetType, consumesTurn]),
    BROWSER_CARDS.map(({ id, tier, cost, targetType, consumesTurn }) => [id, tier, cost, targetType, consumesTurn]));
  assert.equal(CARDS.find(card => card.id === 'sukuna').description, BROWSER_CARDS.find(card => card.id === 'sukuna').description);
  assert.match(CARDS.find(card => card.id === 'sukuna').description, /3×3.*将帅、车/);
  assert.equal(CARDS.find(card => card.id === 'maki').description, BROWSER_CARDS.find(card => card.id === 'maki').description);
  assert.match(CARDS.find(card => card.id === 'maki').description, /打出后本局持续生效/);
  assert.doesNotMatch(CARDS.find(card => card.id === 'maki').description, /本回合/);
  for (const [id, cost] of [['nishimiya', 1], ['mechamaru', 1], ['choso', 2], ['higuruma', 2], ['gojo', 3], ['sukuna', 3]]) {
    const card = CARDS.find(card => card.id === id);
    assert.equal(card.cost, cost);
    if (['nishimiya', 'mechamaru', 'choso', 'higuruma'].includes(id)) {
      assert.equal(card.consumesTurn, true);
    }
    assert.equal(card.freeDefault, false);
  }
});

test('published entertainment rules describe deck visibility, unlock timing, and Sukuna accurately', async () => {
  const rules = await readFile(path.join(project, 'public/rules-doc.html'), 'utf8');
  const readme = await readFile(path.join(project, 'README.md'), 'utf8');
  const ruleIds = [...rules.matchAll(/data-card-rule="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ruleIds, CARDS.map(card => card.id), 'the shop detail dialog must have a full rule for all 15 cards');
  assert.match(rules, /必须从已解锁卡牌里<strong>选满 4 个起手牌位<\/strong>/);
  assert.match(rules, /同名卡可以重复选择，但特级总数最多 1 张/);
  assert.match(rules, /选牌阶段双方各自只能看到自己的牌组/);
  assert.match(rules, /双方确认开局后，完整选牌会同时向双方公开，尚未解锁的牌也会显示卡面和名称/);
  assert.match(rules, /第 <strong>5、10、15、20 个完整回合<\/strong>/);
  assert.match(rules, /data-card-rule="maki">不占走棋权。打出后效果持续整局/);
  assert.match(rules, /前两次只解锁二级或一级，特级只可能在第 15 或 20 回合解锁/);
  assert.match(rules, /两步均可吃子，但第一步不能将军；第二步正常走棋/);
  assert.match(rules, /3×3 区域.*除将帅、车以外.*最多斩除 2 枚.*随机斩除其中 2 枚/);
  assert.doesNotMatch(rules, /无下限/);
  assert.match(readme, /5、10、15、20 个完整回合/);
  assert.match(readme, /必须选满 4 个已解锁起手牌位，同名卡可以重复选择，但特级最多 1 张/);
  assert.match(readme, /双方确认开局后，双方所选牌组（包括尚未解锁的牌）全部公开/);
});

for (const ssr of CARDS.filter(card => card.tier === 'ssr')) {
  test(`unlock only selected slots, excluding ${ssr.id} until the third draw regardless of deck order`, () => {
    for (const ssrAt of [0, 1, 2, 3]) {
      for (const pickLast of [true, false]) {
        const state = makeState();
        const jj = state.jujutsu;
        jj.decks.red = Array(4).fill('miwa');
        jj.decks.red[ssrAt] = ssr.id;
        jj.decks.black = ['maki', 'maki', 'todo', 'panda'];
        jj.starterSlots = { red: Array(4).fill('locked'), black: Array(4).fill('locked') };
        for (let round = 1; round <= 20; round++) {
          state.history.push({ color: 'red' }, { color: 'black' });
          grantJujutsuReinforcements(state, 'black', n => pickLast ? n - 1 : 0);
          for (const color of ['red', 'black']) {
            assert.equal(jj.starterSlots[color].filter(x => x !== 'locked').length, Math.floor(round / 5));
          }
          if (round < 15) {
            assert.equal(jj.starterSlots.red[ssrAt], 'locked');
            assert.equal(castCard(state, ssr.id, { starterSlot: ssrAt }).ok, false);
          }
          if (round === 5) jj.starterSlots.red[jj.starterSlots.red.indexOf('ready')] = 'played';
          if (round === 15 && ssrAt === 0) assert.equal(jj.starterSlots.red[ssrAt], pickLast ? 'locked' : 'ready');
        }
        assert.equal(jj.starterSlots.red[ssrAt], 'ready');
        assert.equal(jj.starterSlots.red.filter(x => x === 'played').length, 1);
      }
    }
  });
}

test('an old round-20 save catches up once without rewriting spent slots or the historical Gojo shield', () => {
  const state = makeState();
  const jj = state.jujutsu;
  jj.decks.red = ['gojo', 'miwa', 'todo', 'maki'];
  jj.starterSlots.red = ['played', 'locked', 'played', 'ready'];
  jj.unlockedRound = 20;
  jj.effects.gojo = { owner: 'red' };
  state.history = Array.from({ length: 40 }, (_, i) => ({ color: i % 2 ? 'black' : 'red' }));
  state.history.at(-1).jjSnap = structuredClone(jj);
  const snapshot = structuredClone(state.history.at(-1).jjSnap);
  restorePersistentJujutsuEffects(state);
  assert.equal(jj.effects.gojo, undefined);
  grantJujutsuReinforcements(state, 'black');
  assert.deepEqual(jj.starterSlots.red, ['played', 'ready', 'played', 'ready']);
  grantJujutsuReinforcements(state, 'black', () => assert.fail('no second draw'));
  assert.deepEqual(state.history.at(-1).jjSnap, snapshot);
});

test('Gojo allows captures on both steps while still forbidding check on step one', () => {
  const state = makeState(cardBoard({
    49: ['red', 'r'], 40: ['black', 'n'], 41: ['black', 'r'], 47: ['red', 'r'], 54: ['red', 'p']
  }));
  // Step 1: capturing black knight at 40 does NOT give check -> allowed; moving rook 47->48 checks black king at 3 -> forbidden!
  assert.equal(castCard(state, 'gojo').ok, true);
  assert.equal(jujutsuLegalDestinations(state, 49).includes(40), true, 'step 1 may capture non-checking piece');
  assert.equal(jujutsuLegalDestinations(state, 47).includes(48), false, 'step 1 still cannot give check');
  assert.equal(playJujutsuMove(state, 47, 48).ok, false);
  assert.equal(state.jujutsu.extraMovesRemaining, 1);
  const step1 = playJujutsuMove(state, 49, 40);
  assert.equal(step1.ok, true);
  Object.assign(state, step1.next);
  assert.equal(state.turn, 'red');
  assert.equal(state.jujutsu.extraMovesRemaining, 0);
  // Step 2: may now capture again or give check
  assert.equal(jujutsuLegalDestinations(state, 40).includes(41), true);
  assert.equal(jujutsuLegalDestinations(state, 47).includes(48), true);
  Object.assign(state, playJujutsuMove(state, 40, 41).next);
  assert.equal(state.turn, 'black');
});

test('a forced check-only opening cannot spend Gojo or strand the player', () => {
  // Black king at 3 (col 3), Black rook at 48 (col 3) checking Red king at 84 (col 3).
  // Black rook at 76 (row 8 col 4) covers both 75 and 85, so Red king has no move.
  // Red's ONLY legal move is Red rook 49 -> 48, which immediately checks Black king at 3!
  const forcedCheckBoard = emptyBoard();
  forcedCheckBoard[3] = { color: 'black', type: 'k' };
  forcedCheckBoard[48] = { color: 'black', type: 'r' };
  forcedCheckBoard[76] = { color: 'black', type: 'r' };
  forcedCheckBoard[84] = { color: 'red', type: 'k' };
  forcedCheckBoard[49] = { color: 'red', type: 'r' };
  const state = makeState(forcedCheckBoard);
  assert.deepEqual(jujutsuLegalDestinations(state, 49), [48]);
  assert.deepEqual(jujutsuLegalDestinations(state, 84), []);
  const before = structuredClone(state);
  assert.equal(castCard(state, 'gojo').ok, false);
  assert.deepEqual(state, before);
});

test('Sukuna caps 3x3 strikes at 2 random victims, bypasses shields, spares rooks and generals and records actual hits', () => {
  const state = makeState(cardBoard({
    2: ['black', 'b'], 4: ['black', 'a'], 11: ['red', 'n'], 13: ['black', 'r'],
    20: ['black', 'c'], 21: ['black', 'n'], 22: ['black', 'x'], 23: ['black', 'p']
  }));
  state.jujutsu.effects.miwa = { owner: 'black', index: 20 };
  state.jujutsu.effects.panda = { owner: 'black', index: 21 };
  // The barrier at 22 expires before Black replies, exposing Red to the rook at 13.
  assert.equal(castCard(state, 'sukuna', { shrineCenter: 12 }).ok, false);
  state.board[49] = { color: 'red', type: 'p' };
  const before = structuredClone(state);
  const preview = resolveSukunaShrine(state.board, 'red', 12, state.jujutsu, { preview: true });
  assert.deepEqual(preview.area, [2,3,4,11,12,13,20,21,22]);
  assert.equal(preview.random, true);
  assert.deepEqual(preview.captures.map(hit => hit.index), [2,4,20,21]);
  assert.deepEqual(state, before);
  assert.equal(preview.board[22].type, 'x');

  // With rng = () => 0.99, picks the last valid 2-subset ([20, 21] = Miwa + Panda shielded victims!)
  assert.equal(castCard(state, 'sukuna', { shrineCenter: 12, rng: () => 0.99 }).ok, true);
  for (const index of [2,3,4,11,13,23,85]) assert.deepEqual(state.board[index], before.board[index]);
  for (const index of [20,21]) assert.equal(state.board[index], null);
  assert.equal(state.jujutsu.effects.miwa, null);
  assert.equal(state.jujutsu.effects.panda, null);
  assert.equal(state.turn, 'black');
  assert.equal(state.history[0].shrineCenter, 12);
  assert.equal(state.history[0].to, 20);
  assert.match(state.history[0].notation, /斩除 2 子/);
  assert.deepEqual(capturesForSide(state.history, 'red').map(piece => piece.type), ['c','n']);
  assert.deepEqual(capturesForSide(state.history, 'black'), []);
  assert.deepEqual(decodeBoardSnap(state.history[0].snap), state.board);

  // Verify a different rng value picks a different 2-subset ([2, 4])
  const state2 = structuredClone(before);
  assert.equal(castCard(state2, 'sukuna', { shrineCenter: 12, rng: () => 0 }).ok, true);
  assert.equal(state2.board[2], null);
  assert.equal(state2.board[4], null);
  assert.ok(state2.board[20] && state2.board[21], 'unchosen victims survive');
});

test('Sukuna rejects edges, empty targets and self-check without consuming a card', () => {
  const state = makeState(cardBoard({ 4: ['black', 'r'], 40: ['black', 'p'], 7: ['black', 'c'] }));
  const before = structuredClone(state);
  for (const shrineCenter of [0, 8, 17, 18, 89, 20.5, '40', 60, 40, 13]) {
    assert.equal(castCard(state, 'sukuna', { shrineCenter }).ok, false);
    assert.deepEqual(state, before);
  }
  assert.equal(castCard(state, 'sukuna', { shrineCenter: 16 }).ok, true);
  assert.equal(state.board[7], null);
});

test('Maki effect persists for both players and restores legacy active matches without changing replay snapshots', () => {
  const board = emptyBoard();
  board[85] = { color: 'red', type: 'k' };
  board[3] = { color: 'black', type: 'k' };
  board[82] = { color: 'red', type: 'n' };
  board[73] = { color: 'red', type: 'p' };
  board[0] = { color: 'black', type: 'b' };
  board[10] = { color: 'black', type: 'p' };
  const state = makeState(board);
  state.jujutsu.used = { red: ['maki'], black: ['maki'] };
  state.jujutsu.effects.maki = null;
  const historicalSnapshot = { effects: { maki: { owner: 'red' } } };
  const originalSnapshot = structuredClone(historicalSnapshot);
  state.history.push({ jjSnap: historicalSnapshot });

  restorePersistentJujutsuEffects(state);
  assert.deepEqual(state.jujutsu.effects.maki, { owners: ['red', 'black'] });
  assert.equal(legalMovesWithJujutsu(state.board, 'red', state.jujutsu).some(move => move.from === 82 && move.to === 65), true);
  assert.equal(legalMovesWithJujutsu(state.board, 'black', state.jujutsu).some(move => move.from === 0 && move.to === 20), true);
  assert.deepEqual(state.history[0].jjSnap, originalSnapshot);

  const snapshot = snapshotJujutsuEffects(state.jujutsu);
  state.jujutsu.effects.maki.owners.push('red');
  assert.deepEqual(snapshot.effects.maki, { owners: ['red', 'black'] });

  const finished = makeState(board);
  finished.winner = 'red';
  finished.jujutsu.used.red = ['maki'];
  restorePersistentJujutsuEffects(finished);
  assert.equal(finished.jujutsu.effects.maki, null);
});

test('Maki changes check, self-check and legal replies for both clients and the arbiter', () => {
  const state = makeState(cardBoard({
    20: ['red', 'n'], 11: ['red', 'c'], 54: ['red', 'p'], 27: ['black', 'p']
  }));
  assert.equal(inCheck(state.board, 'black'), false);
  assert.equal(castCard(state, 'maki').ok, true);
  assert.equal(jujutsuLegalDestinations(state, 20).includes(3), false);
  const move = playJujutsuMove(state, 54, 45);
  assert.equal(move.ok, true);
  Object.assign(state, move.next);
  assert.equal(state.check, true);
  assert.equal(state.winner, null);
  assert.deepEqual(jujutsuLegalDestinations(state, 27), []);
  assert.equal(playJujutsuMove(state, 27, 36).ok, false);
  assert.equal(castCard(state, 'mai', { target: 29 }).ok, false);
  assert.equal(playJujutsuMove(state, 3, 12).ok, true);
});

test('an already active Maki allows the sole reply to an otherwise forced mate', () => {
  const board = cardBoard({
    4: ['black', 'k'], 9: ['red', 'r'], 17: ['red', 'r'], 20: ['red', 'n'],
    24: ['red', 'n'], 40: ['red', 'p'], 32: ['black', 'n'], 23: ['black', 'c']
  });
  board[3] = null;
  assert.equal(playJujutsuMove(makeState(board), 9, 13).next.reason, 'checkmate');
  const state = makeState(board);
  state.jujutsu.effects.maki = { owner: 'black' };
  const attack = playJujutsuMove(state, 9, 13);
  assert.equal(attack.next.check, true);
  assert.equal(attack.next.winner, null);
  Object.assign(state, attack.next);
  assert.deepEqual(jujutsuLegalDestinations(state, 32), [13]);
  assert.equal(playJujutsuMove(state, 32, 13).ok, true);
});

test('casting Maki on both sides preserves the first player’s bonus and earlier snapshots', () => {
  const state = makeState(cardBoard({
    82: ['red', 'n'], 73: ['red', 'p'], 2: ['black', 'b'], 12: ['black', 'c'], 54: ['red', 'p']
  }));
  assert.equal(castCard(state, 'maki').ok, true);
  Object.assign(state, playJujutsuMove(state, 54, 45).next);
  assert.equal(jujutsuLegalDestinations(state, 2).includes(22), false);
  assert.equal(castCard(state, 'maki').ok, true);
  assert.deepEqual(state.history[0].jjSnap.effects.maki.owners, ['red']);
  const jump = playJujutsuMove(state, 2, 22);
  assert.equal(jump.ok, true);
  Object.assign(state, jump.next);
  assert.equal(playJujutsuMove(state, 82, 65).ok, true);
});

test('Todo cannot take a general before the opponent can answer, and resolves check immediately', () => {
  const state = makeState(cardBoard({ 36: ['red', 'r'], 21: ['red', 'n'] }));
  assert.equal(castCard(state, 'todo', { from: 36, to: 21 }).ok, true);
  assert.equal(inCheck(state.board, 'black'), true);
  assert.equal(jujutsuLegalDestinations(state, 21).includes(3), false);
  assert.equal(playJujutsuMove(state, 21, 3).ok, false);
  assert.equal(playJujutsuMove(state, 21, 12).next.check, true);

  const escape = makeState(cardBoard({ 22: ['black', 'r'], 86: ['red', 'r'] }));
  escape.check = true;
  assert.equal(castCard(escape, 'todo', { from: 85, to: 86 }).ok, true);
  assert.equal(escape.turn, 'red');
  assert.equal(escape.check, false);
  assert.equal(escape.history[0].check, false);
});

test('back-to-back Panda and Inumaki casts keep the earlier restriction through the entire reply', () => {
  for (const card of ['panda', 'inumaki']) {
    const state = makeState(cardBoard({
      49: ['red', 'r'], 40: ['black', 'r'], 54: ['red', 'p'], 27: ['black', 'p']
    }));
    const advance = (from, to) => {
      const move = playJujutsuMove(state, from, to);
      assert.equal(move.ok, true, card);
      Object.assign(state, move.next);
    };
    assert.equal(castCard(state, card, { target: card === 'inumaki' ? 40 : 49 }).ok, true);
    advance(54, 45);
    assert.equal(castCard(state, card, { target: card === 'inumaki' ? 49 : 40 }).ok, true);
    assert.equal(jujutsuLegalDestinations(state, 40).includes(49), false);
    assert.equal(playJujutsuMove(state, 40, 49).ok, false);
    advance(27, 36);
    assert.equal(state.turn, 'red');
    assert.equal(playJujutsuMove(state, 49, 40).ok, false);
    assert.equal(state.jujutsu.effects.next, undefined);
  }
});

test('back-to-back Miwa marks resolve on the actual final board, including insufficient material', () => {
  const state = makeState(cardBoard({ 49: ['red', 'r'], 40: ['black', 'r'] }));
  assert.equal(castCard(state, 'miwa', { target: 49 }).ok, true);
  Object.assign(state, playJujutsuMove(state, 85, 86).next);
  assert.equal(castCard(state, 'miwa', { target: 40 }).ok, true);
  const attack = playJujutsuMove(state, 40, 49);
  assert.equal(attack.ok, true);
  assert.equal(attack.next.board[49], null);
  assert.equal(attack.next.winner, 'draw');
  assert.equal(attack.next.reason, 'insufficient_material');
  assert.equal(state.jujutsu.effects.miwa, null);
  assert.equal(state.history.at(-1).jjSnap.effects.next.miwa.index, 40);
});

test('Geto can promote a pawn moved across the river by Todo without spending the normal move', () => {
  const state = makeState(cardBoard({ 54: ['red', 'p'], 36: ['red', 'n'] }));
  state.jujutsu.getoActive.red = true;
  assert.equal(castCard(state, 'todo', { from: 36, to: 54 }).ok, true);
  assert.deepEqual(state.jujutsu.pendingPromotion, { color: 'red', index: 36 });
  assert.equal(playJujutsuMove(state, 36, 27).ok, false);
  assert.equal(applyGetoPromotion(state, 'red', 'r').ok, true);
  assert.equal(state.turn, 'red');
  assert.equal(state.jujutsu.getoUses.red, 1);
  assert.equal(decodeBoardSnap(state.history.at(-1).snap)[36].type, 'r');
  assert.equal(playJujutsuMove(state, 36, 27).ok, true);
});

test('both players see each new cast once, even when a counter replaces the latest event', () => {
  const state = makeState(cardBoard({
    50: ['red', 'r'], 41: ['black', 'r'], 49: ['red', 'p']
  }));
  assert.equal(castCard(state, 'miwa', { target: 50 }).ok, true);
  const firstSeq = state.jujutsu.lastEvent.seq;
  Object.assign(state, playJujutsuMove(state, 49, 40).next);
  state.history.push({ color: 'red', from: 49, to: 40 });
  const ply = state.history.length;
  assert.equal(castCard(state, 'maki').ok, true);
  const castSeq = state.jujutsu.lastEvent.seq;
  const capture = playJujutsuMove(state, 41, 50);
  assert.equal(capture.ok, true);
  state.history.push({ color: 'black', from: 41, to: 50, counterCaptured: capture.next.counterCaptured });
  assert.equal(state.jujutsu.lastEvent.cardId, 'miwa');
  const before = structuredClone(state);
  for (const myColor of ['red', 'black']) {
    const room = { ...state, myColor };
    const events = cardFlashesSince(room, ply, firstSeq);
    assert.deepEqual(events.map(e => [e.color, e.cardId]), [['black', 'maki'], ['red', 'miwa']]);
    assert.deepEqual(cardFlashesSince(room, ply + 1, castSeq), [room.jujutsu.lastEvent]);
    assert.deepEqual(cardFlashesSince(room, room.history.length, room.jujutsu.lastEvent.seq), []);
  }
  assert.deepEqual(state, before);
});

test('a selected card stays unavailable until its slot unlocks', () => {
  const state = makeState();
  state.jujutsu.decks.red = ['miwa'];
  state.jujutsu.starterSlots.red = ['locked'];
  const blocked = applyJujutsuCard(state, 'red', { cardId: 'miwa', target: 54, ownedCardSet: ALL_CARDS });
  assert.equal(blocked.status, 409);
  assert.match(blocked.error, /尚未解锁/);
  state.jujutsu.starterSlots.red[0] = 'ready';
  assert.equal(applyJujutsuCard(state, 'red', { cardId: 'miwa', target: 54, ownedCardSet: ALL_CARDS }).ok, true);
});

test('an unused card does not delay checkmate in entertainment mode', () => {
  const board = emptyBoard();
  board[4] = { color: 'black', type: 'k' };
  board[85] = { color: 'red', type: 'k' };
  board[9] = { color: 'red', type: 'r' };
  board[17] = { color: 'red', type: 'r' };
  board[20] = { color: 'red', type: 'n' };
  board[24] = { color: 'red', type: 'n' };
  board[40] = { color: 'red', type: 'p' };
  const state = makeState(board, 'red');
  state.jujutsu.decks.black = ['sukuna'];

  const mate = playJujutsuMove(state, 9, 13);
  assert.equal(mate.ok, true);
  assert.equal(mate.next.check, true);
  assert.equal(mate.next.winner, 'red');
  const response = applyJujutsuCard({ ...state, ...mate.next }, 'black', {
    cardId: 'sukuna', shrineCenter: 13, ownedCardSet: ALL_CARDS
  });
  assert.equal(response.ok, false);
  assert.match(response.error, /已经结束/);
});

test('Nishimiya jumps forward over an obstacle, cannot capture, and triggers Geto on river crossing', () => {
  for (const [color, from, blocker, to] of [['red', 54, 45, 36], ['black', 27, 36, 45]]) {
    const st = makeState(cardBoard({ [from]: [color, 'p'], [blocker]: [color, 'r'] }), color);
    st.jujutsu.getoActive[color] = true;
    st.jujutsu.effects.freeze = { targetColor: color, index: from };
    assert.equal(castCard(st, 'nishimiya', { target: from }).ok, false);
    assert.equal(st.history.length, 0);
    st.jujutsu.effects.freeze = null;
    st.board[to] = { color: color === 'red' ? 'black' : 'red', type: 'p' };
    assert.equal(castCard(st, 'nishimiya', { target: from }).ok, false);
    st.board[to] = null;
    assert.equal(castCard(st, 'nishimiya', { target: from }).ok, true);
    assert.equal(st.board[from], null);
    assert.deepEqual(st.board[blocker], { color, type: 'r' });
    assert.deepEqual(st.jujutsu.pendingPromotion, { color, index: to });
    assert.equal(st.turn, color);
    assert.equal(st.history[0].to, to);
    assert.equal(applyGetoPromotion(st, color, 'n').ok, true);
    assert.equal(st.board[to].type, 'n');
    assert.notEqual(st.turn, color);
    assert.equal(decodeBoardSnap(st.history[0].snap)[to].type, 'n');
  }
  const crossed = makeState(cardBoard({ 36: ['red', 'p'] }));
  assert.equal(castCard(crossed, 'nishimiya', { target: 36 }).ok, false);
});

test('Choso has a three-square clear capture ray and respects shields and Miwa counter', () => {
  const st = makeState(cardBoard({ 55: ['red', 'c'], 58: ['black', 'p'], 59: ['black', 'r'] }));
  assert.equal(castCard(st, 'choso', { from: 55, to: 59 }).ok, false);
  assert.equal(castCard(st, 'choso', { from: 55, to: 56 }).ok, false);
  st.board[57] = { color: 'red', type: 'p' };
  assert.equal(castCard(st, 'choso', { from: 55, to: 58 }).ok, false);
  st.board[57] = null;
  st.jujutsu.effects.panda = { owner: 'black', index: 58 };
  assert.equal(castCard(st, 'choso', { from: 55, to: 58 }).ok, false);
  st.jujutsu.effects.panda = null;
  st.jujutsu.effects.miwa = { owner: 'black', index: 58 };
  assert.equal(castCard(st, 'choso', { from: 55, to: 58 }).ok, true);
  assert.equal(st.board[55], null);
  assert.equal(st.board[58], null);
  assert.equal(st.history[0].captured.type, 'p');
  assert.equal(st.history[0].counterCaptured.type, 'c');
  assert.equal(st.turn, 'black');
  assert.equal(st.jujutsu.effects.miwa, null);
  const pinned = makeState(cardBoard({ 58: ['red', 'c'], 55: ['black', 'p'], 22: ['black', 'r'] }));
  assert.equal(castCard(pinned, 'choso', { from: 58, to: 55 }).ok, false);
});

test('Higuruma needs two distinct legal attackers, keeps both in place and never seals cards', () => {
  const st = makeState(cardBoard({ 36: ['red', 'r'], 21: ['red', 'n'], 40: ['black', 'r'], 17: ['black', 'r'] }));
  st.jujutsu.decks.black = ['miwa', 'gojo'];
  assert.equal(castCard(st, 'higuruma', { target: 17 }).ok, false);
  st.jujutsu.effects.freeze = { targetColor: 'red', index: 21 };
  assert.equal(castCard(st, 'higuruma', { target: 40 }).ok, false);
  st.jujutsu.effects.freeze = null;
  st.jujutsu.effects.panda = { owner: 'black', index: 40 };
  assert.equal(castCard(st, 'higuruma', { target: 40 }).ok, false);
  st.jujutsu.effects.panda = null;
  st.jujutsu.effects.miwa = { owner: 'black', index: 40 };
  assert.equal(castCard(st, 'higuruma', { target: 40 }).ok, true);
  assert.equal(st.board[40], null);
  assert.equal(st.board[36].type, 'r');
  assert.equal(st.board[21].type, 'n');
  assert.equal(st.history[0].captured.type, 'r');
  assert.equal(st.history[0].counterCaptured, undefined);
  assert.deepEqual(st.jujutsu.sealed.black, []);
  assert.deepEqual(st.jujutsu.decks.black, ['miwa', 'gojo']);
  assert.equal(st.turn, 'black');
});

test('Mechamaru creates an uncapturable screen, never a movable piece, and preserves replay', () => {
  const st = makeState(cardBoard({ 18: ['black', 'c'], 46: ['black', 'r'], 63: ['red', 'r'] }));
  assert.equal(castCard(st, 'mechamaru', { target: 36 }).ok, false);
  assert.equal(castCard(st, 'mechamaru', { target: 63 }).ok, false);
  assert.equal(castCard(st, 'mechamaru', { target: 45 }).ok, true);
  const planted = st.history[0].snap;
  assert.deepEqual(decodeBoardSnap(planted)[45], { type: 'x', color: 'red' });
  assert.deepEqual(decodeBoardSnap(encodeBoardSnap(st.board)), st.board);
  assert.equal(jujutsuLegalDestinations(st, 46).includes(45), false);
  assert.equal(jujutsuLegalDestinations(st, 18).includes(63), true);
  assert.equal(legalMovesWithJujutsu(st.board, 'red', st.jujutsu).some(m => m.from === 45 || m.to === 45), false);
  assert.equal(castCard(st, 'sukuna', { shrineCenter: 46 }).ok, false);
  assert.equal(castCard(st, 'nobara', { target: 45 }).ok, false);
  assert.equal(playJujutsuMove(st, 46, 45).ok, false);
  const capture = playJujutsuMove(st, 18, 63);
  assert.equal(capture.ok, true);
  assert.equal(capture.next.captured.type, 'r');
  assert.equal(capture.next.board[45], null);
  assert.equal(capture.next.board[63].type, 'c');
  assert.equal(decodeBoardSnap(planted)[45].type, 'x');
});

test('barrier expiry updates check and disallows self-check through an expiring screen', () => {
  const shield = makeState(cardBoard({ 22: ['black', 'r'], 27: ['black', 'p'] }));
  assert.equal(inCheck(shield.board, 'red'), true);
  assert.equal(castCard(shield, 'mechamaru', { target: 49 }).ok, true);
  const revealed = playJujutsuMove(shield, 27, 36);
  assert.equal(revealed.ok, true);
  assert.equal(revealed.next.board[49], null);
  assert.equal(revealed.next.check, true);
  assert.equal(revealed.next.turn, 'red');

  const danger = makeState(cardBoard({ 84: ['red', 'k'], 85: ['red', 'r'], 4: ['black', 'k'], 27: ['black', 'p'] }), 'black');
  danger.board[3] = null;
  danger.board[49] = { color: 'red', type: 'x' };
  assert.equal(inCheck(danger.board, 'black'), false);
  assert.equal(jujutsuLegalDestinations(danger, 27).includes(36), false);
  assert.equal(playJujutsuMove(danger, 27, 36).ok, false);
  const escape = playJujutsuMove(danger, 4, 5);
  assert.equal(escape.ok, true);
  assert.equal(escape.next.board[49], null);
});

test('starter and reinforcement copies share one SSR allowance in either activation order', () => {
  for (const [first, second] of [['starter', 'reinforcement'], ['reinforcement', 'starter']]) {
    const state = makeState();
    state.jujutsu.decks.red = ['gojo'];
    state.jujutsu.reinforcements = { red: { cardId: 'gojo', grantedAtPly: 0, usedAtPly: null } };
    const play = source => applyJujutsuCard(state, 'red', { cardId: 'gojo', source, ownedCardSet: ALL_CARDS });
    assert.equal(play(first).ok, true);
    assert.deepEqual(jujutsuHandForSide({ ...state, myColor: 'red' }, 'red').map(entry => entry.state),
      first === 'starter' ? ['played', 'limit'] : ['limit', 'played']);
    state.jujutsu.cardUsedThisTurn = false;
    assert.match(play(second).error, /特级/);
  }
});

test('Nobara can uncover check but cannot take the enemy general before it can respond', () => {
  const board = emptyBoard();
  board[86] = { color: 'red', type: 'k' };
  board[13] = { color: 'black', type: 'k' };
  board[9] = { color: 'red', type: 'r' };
  board[11] = { color: 'black', type: 'r' };
  const state = makeState(board);
  assert.equal(inCheck(state.board, 'black'), false);

  const cast = applyJujutsuCard(state, 'red', { cardId: 'nobara', target: 11, ownedCardSet: ALL_CARDS });
  assert.equal(cast.ok, true);
  assert.equal(inCheck(state.board, 'black'), true);
  assert.equal(playJujutsuMove(state, 9, 13).ok, false);
  assert.equal(jujutsuLegalDestinations(state, 9).includes(13), false);

  const move = playJujutsuMove(state, 9, 10);
  assert.equal(move.ok, true);
  assert.equal(move.next.turn, 'black');
  assert.equal(move.next.check, true);
  assert.equal(move.next.winner, null);
  assert.equal(playJujutsuMove({ ...state, ...move.next }, 2, 11).ok, true);
});

test('gacha makes every tier available from the first pull and honors independent 10/25/80 guarantees', () => {
  const counts = { ssr: 0, sr: 0, rare: 0, prop: 0 };
  for (let roll = 0; roll < GACHA_ROLL_RANGE; roll++) {
    const tier = selectGachaTier({ roll, pityRare: 0, pitySr: 0, pitySsr: 0 });
    counts[tier ?? 'prop']++;
  }
  assert.deepEqual(counts, { ssr: 25, sr: 80, rare: 200, prop: 1695 });
  assert.equal(selectGachaTier({ roll: 0, pityRare: 0, pitySr: 0, pitySsr: 0 }), 'ssr');
  assert.equal(selectGachaTier({ roll: 25, pityRare: 0, pitySr: 0, pitySsr: 0 }), 'sr');
  assert.equal(selectGachaTier({ roll: 105, pityRare: 0, pitySr: 0, pitySsr: 0 }), 'rare');
  assert.equal(selectGachaTier({ roll: GACHA_ROLL_RANGE - 1, pityRare: 9, pitySr: 0, pitySsr: 0 }), 'rare');
  assert.equal(selectGachaTier({ roll: GACHA_ROLL_RANGE - 1, pityRare: 9, pitySr: 0, pitySsr: 0, hasUnownedRare: false }), null, 'completed rare tier does not fire empty pity');
  assert.equal(selectGachaTier({ roll: GACHA_ROLL_RANGE - 1, pityRare: 9, pitySr: 24, pitySsr: 0 }), 'sr');
  assert.equal(selectGachaTier({ roll: GACHA_ROLL_RANGE - 1, pityRare: 9, pitySr: 24, pitySsr: 79 }), 'ssr', 'SSR pity takes precedence when multiple guarantees are ready');
  assert.deepEqual(advanceGachaPity({ pityRare: 7, pitySr: 24, pitySsr: 12 }, 'sr'), { nextRare: 8, nextSr: 0, nextSsr: 13 });
  assert.deepEqual(advanceGachaPity({ pityRare: 9, pitySr: 24, pitySsr: 79 }, 'ssr'), { nextRare: 10, nextSr: 25, nextSsr: 0 });
  assert.deepEqual(advanceGachaPity({ pityRare: 9, pitySr: 5, pitySsr: 10 }, 'rare'), { nextRare: 0, nextSr: 6, nextSsr: 11 });
});

test('jujutsu unit rules: existing card effects, conflict safeguards, and 10/25/80 gacha pity', () => {

  // 1. Miwa Simple Domain counter-slash removes attacker
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[4] = { color: 'black', type: 'k' };
    b[50] = { color: 'red', type: 'r' };
    b[41] = { color: 'black', type: 'r' };
    b[49] = { color: 'red', type: 'p' };
    const st = makeState(b, 'red');
    const r1 = applyJujutsuCard(st, 'red', { cardId: 'miwa', target: 50, ownedCardSet: ALL_CARDS });
    assert.equal(r1.ok, true);
    assert.equal(st.turn, 'red');
    const m1 = playJujutsuMove(st, 49, 40);
    assert.equal(m1.ok, true);
    Object.assign(st, { board: m1.next.board, turn: m1.next.turn, check: m1.next.check });
    const m2 = playJujutsuMove(st, 41, 50);
    assert.equal(m2.ok, true);
    assert.equal(m2.next.board[50], null);
    assert.equal(m2.next.board[41], null);
  }

  // 2. Inumaki Cursed Speech "Don't Move" freezes piece (blocks move, Todo, Megumi, Nobara)
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[4] = { color: 'black', type: 'k' };
    b[22] = { color: 'black', type: 'r' };
    b[13] = { color: 'black', type: 'a' };
    const st = makeState(b, 'red');
    const r1 = applyJujutsuCard(st, 'red', { cardId: 'inumaki', target: 22, ownedCardSet: ALL_CARDS });
    assert.equal(r1.ok, true);
    st.turn = 'black';
    st.jujutsu.cardUsedThisTurn = false;
    const blackMoves = legalMovesWithJujutsu(st.board, 'black', st.jujutsu);
    assert.equal(blackMoves.some(m => m.from === 22), false);
    assert.equal(applyJujutsuCard(st, 'black', { cardId: 'todo', from: 22, to: 13, ownedCardSet: ALL_CARDS }).ok, false);
    assert.equal(applyJujutsuCard(st, 'black', { cardId: 'megumi', from: 22, to: 20, ownedCardSet: ALL_CARDS }).ok, false);
  }

  // 3. Nobara Hairpin knockback pushes enemy piece 1 rank toward enemy back rank, rejecting illegal/blocked squares
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[4] = { color: 'black', type: 'k' };
    b[49] = { color: 'red', type: 'p' };
    b[31] = { color: 'black', type: 'r' }; // row 3 col 4 -> knocks back to row 2 col 4 (22)
    b[0] = { color: 'black', type: 'r' };  // row 0 col 0 -> already at back rank, cannot knock back
    const st = makeState(b, 'red');
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'nobara', target: 0, ownedCardSet: ALL_CARDS }).ok, false);
    const ok = applyJujutsuCard(st, 'red', { cardId: 'nobara', target: 31, ownedCardSet: ALL_CARDS });
    assert.equal(ok.ok, true);
    assert.equal(st.board[31], null);
    assert.equal(st.board[22]?.type, 'r');
    assert.equal(st.turn, 'red');
  }

  // 4. Panda shield blocks capture next turn
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[4] = { color: 'black', type: 'k' };
    b[49] = { color: 'red', type: 'r' };
    b[40] = { color: 'black', type: 'r' };
    const st = makeState(b, 'red');
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'panda', target: 49, ownedCardSet: ALL_CARDS }).ok, true);
    st.turn = 'black';
    const blackMoves = legalMovesWithJujutsu(st.board, 'black', st.jujutsu);
    assert.equal(blackMoves.some(m => m.from === 40 && m.to === 49), false);
  }

  // 5. Mai Construction spawns a pawn on own-half pawn line when < 5 pawns, rejects >= 5 or invalid squares
  {
    const stFull = makeState(initialBoard(), 'red');
    // Already has 5 red pawns on starting board -> rejected!
    assert.equal(applyJujutsuCard(stFull, 'red', { cardId: 'mai', target: 45, ownedCardSet: ALL_CARDS }).ok, false);

    const b = initialBoard();
    b[54] = null; // remove 1 red pawn -> now 4 pawns
    const st = makeState(b, 'red');
    // Invalid square (col 1 odd file on own half: idx 55) -> rejected
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'mai', target: 55, ownedCardSet: ALL_CARDS }).ok, false);
    // Valid empty pawn-line square (idx 45, row 5 col 0) -> spawns red pawn & consumes turn
    const ok = applyJujutsuCard(st, 'red', { cardId: 'mai', target: 45, ownedCardSet: ALL_CARDS });
    assert.equal(ok.ok, true);
    assert.deepEqual(st.board[45], { color: 'red', type: 'p' });
    assert.equal(st.turn, 'black');
  }

  // 6. Maki Heavenly Restriction permanently unlocks horse and elephant moves for the rest of the match.
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[4] = { color: 'black', type: 'k' };
    b[49] = { color: 'red', type: 'p' };
    b[82] = { color: 'red', type: 'n' }; // row 9 col 1
    b[73] = { color: 'red', type: 'p' }; // row 8 col 1 -> blocks horse upward leg!
    b[83] = { color: 'red', type: 'b' }; // row 9 col 2
    b[75] = { color: 'red', type: 'p' }; // row 8 col 3 -> blocks elephant eye to 67 (row 7 col 4)!
    const st = makeState(b, 'red');
    // Without Maki: horse at 82 CANNOT jump to 65 (row 7 col 2), elephant at 83 CANNOT jump to 67
    const before = legalMovesWithJujutsu(st.board, 'red', st.jujutsu);
    assert.equal(before.some(m => m.from === 82 && m.to === 65), false);
    assert.equal(before.some(m => m.from === 83 && m.to === 67), false);

    // Activate Maki (non-turn-consuming)
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'maki', ownedCardSet: ALL_CARDS }).ok, true);
    assert.equal(st.turn, 'red');
    const during = legalMovesWithJujutsu(st.board, 'red', st.jujutsu);
    assert.equal(during.some(m => m.from === 82 && m.to === 65), true);
    assert.equal(during.some(m => m.from === 83 && m.to === 67), true);

    // Execute the leg-blocked horse jump 82 -> 65 via playJujutsuMove!
    const mv = playJujutsuMove(st, 82, 65);
    assert.equal(mv.ok, true);
    assert.equal(mv.next.board[65]?.type, 'n');
    assert.equal(mv.next.board[82], null);
    assert.equal(mv.next.turn, 'black');
    assert.deepEqual(st.jujutsu.effects.maki, { owners: ['red'] });

    // The effect remains through Black's turn and is still available on Red's next turn.
    Object.assign(st, mv.next);
    const blackMove = playJujutsuMove(st, 4, 3);
    assert.equal(blackMove.ok, true);
    Object.assign(st, blackMove.next);
    assert.deepEqual(st.jujutsu.effects.maki, { owners: ['red'] });
    const redMovesAgain = legalMovesWithJujutsu(st.board, 'red', st.jujutsu);
    assert.equal(redMovesAgain.some(m => m.from === 83 && m.to === 67), true);
  }

  // 7. Todo swap checks piece legality without consuming the turn
  {
    const st = makeState(initialBoard(), 'red');
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'todo', from: 84, to: 81, ownedCardSet: ALL_CARDS }).ok, false);
    const ok = applyJujutsuCard(st, 'red', { cardId: 'todo', from: 81, to: 82, ownedCardSet: ALL_CARDS });
    assert.equal(ok.ok, true);
    assert.equal(ok.consumesTurn, false);
    assert.equal(st.turn, 'red');
    assert.equal(st.board[81].type, 'n');
    assert.equal(st.board[82].type, 'r');
    assert.equal(st.turn, 'red');
  }

  // 8. Megumi teleport to own half empty legal square
  {
    const st = makeState(initialBoard(), 'red');
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'megumi', from: 81, to: 20, ownedCardSet: ALL_CARDS }).ok, false);
    const ok = applyJujutsuCard(st, 'red', { cardId: 'megumi', from: 81, to: 46, ownedCardSet: ALL_CARDS });
    assert.equal(ok.ok, true);
    assert.equal(st.board[81], null);
    assert.equal(st.board[46].type, 'r');
    assert.equal(st.turn, 'black');
  }

  // 10. Geto pawn crossing river promotes to Rook/Horse/Cannon
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[3] = { color: 'black', type: 'k' };
    b[45] = { color: 'red', type: 'p' };
    const st = makeState(b, 'red');
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'geto', ownedCardSet: ALL_CARDS }).ok, true);
    const mv = playJujutsuMove(st, 45, 36);
    assert.equal(mv.ok, true);
    assert.equal(mv.next.turn, 'red');
    Object.assign(st, { board: mv.next.board, turn: mv.next.turn, check: mv.next.check });
    st.history.push({ from: 45, to: 36, color: 'red', notation: '兵九进一' });
    assert.equal(applyGetoPromotion(st, 'red', 'r').ok, true);
    assert.equal(st.board[36].type, 'r');
    assert.equal(st.jujutsu.getoUses.red, 1);
    assert.equal(st.turn, 'black');
  }

  // 11. Gojo cannot open with check and grants no immunity to Sukuna.
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[4] = { color: 'black', type: 'k' };
    b[49] = { color: 'red', type: 'p' };
    b[50] = { color: 'red', type: 'r' };
    b[42] = { color: 'black', type: 'r' };
    b[47] = { color: 'red', type: 'p' };
    const st = makeState(b, 'red');
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'gojo', ownedCardSet: ALL_CARDS }).ok, true);
    const badCheck = playJujutsuMove(st, 50, 5);
    assert.equal(badCheck.ok, false);
    assert.equal(badCheck.code, 'gojo_first_move');
    const m1 = playJujutsuMove(st, 50, 51);
    assert.equal(m1.ok, true);
    assert.equal(m1.next.turn, 'red');
    Object.assign(st, { board: m1.next.board, turn: m1.next.turn, check: m1.next.check });
    const m2 = playJujutsuMove(st, 51, 42);
    assert.equal(m2.ok, true);
    assert.equal(m2.next.turn, 'black');
    Object.assign(st, { board: m2.next.board, turn: m2.next.turn, check: m2.next.check });
    // Removing the pawn on file five would expose the generals. Other regions remain legal.
    assert.equal(castCard(st, 'sukuna', { shrineCenter: 49 }).ok, false);
    assert.equal(castCard(st, 'sukuna', { shrineCenter: 46 }).ok, true);
    assert.equal(st.board[47], null);
  }

  // 13. Direct-prop gacha & exact independent 10 / 20 / 80 pity guarantees
  {
    const emptyOwned = new Set();
    const hitRare = rollSingleGacha({ ownedCardSet: emptyOwned, pityRare: 9, pitySr: 0, pitySsr: 0, randomIntFn: (n) => n - 1 });
    assert.equal(hitRare.kind, 'card');
    assert.equal(hitRare.tier, 'rare');
    assert.equal(hitRare.nextRare, 0);
    assert.equal(hitRare.nextSr, 1);

    const hitSr = rollSingleGacha({ ownedCardSet: emptyOwned, pityRare: 4, pitySr: 24, pitySsr: 0, randomIntFn: (n) => n - 1 });
    assert.equal(hitSr.kind, 'card');
    assert.equal(hitSr.tier, 'sr');
    assert.equal(hitSr.nextRare, 5, 'SR does not reset rare pity');
    assert.equal(hitSr.nextSr, 0);

    const hitSsr = rollSingleGacha({ ownedCardSet: emptyOwned, pityRare: 9, pitySr: 24, pitySsr: 79, randomIntFn: (n) => n - 1 });
    assert.equal(hitSsr.kind, 'card');
    assert.equal(hitSsr.tier, 'ssr');
    assert.equal(hitSsr.nextRare, 10, 'SSR preserves rare pity for next pull');
    assert.equal(hitSsr.nextSr, 25, 'SSR preserves SR pity for next pull');
    assert.equal(hitSsr.nextSsr, 0);

    // When all cards are owned, rolling the SSR bracket grants 3 SSR interactive props directly
    const fullOwned = new Set(ALL_CARDS);
    const fullSsr = rollSingleGacha({ ownedCardSet: fullOwned, pityRare: 0, pitySr: 0, pitySsr: 0, randomIntFn: () => 0 });
    assert.equal(fullSsr.kind, 'prop');
    assert.equal(fullSsr.tier, 'ssr');
    assert.equal(fullSsr.propCount, 3);
  }

  // 14. Own Miwa / Panda follows the piece if moved on the same turn; Inumaki freeze clears if captured
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[3] = { color: 'black', type: 'k' };
    b[81] = { color: 'red', type: 'r' };
    b[54] = { color: 'black', type: 'r' };
    const st = makeState(b, 'red');
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'panda', target: 81, ownedCardSet: ALL_CARDS }).ok, true);
    const mv = playJujutsuMove(st, 81, 72);
    assert.equal(mv.ok, true);
    assert.deepEqual(st.jujutsu.effects.panda, { owner: 'red', index: 72 });
    // Black's rook at 54 cannot capture Red's shielded rook at 72!
    const blackMoves = legalMovesWithJujutsu(mv.next.board, 'black', st.jujutsu);
    assert.equal(blackMoves.some(m => m.from === 54 && m.to === 72), false);

    // Inumaki freeze cleared if the frozen enemy piece is captured on the same turn
    const b2 = emptyBoard();
    b2[85] = { color: 'red', type: 'k' };
    b2[3] = { color: 'black', type: 'k' };
    b2[54] = { color: 'red', type: 'r' };
    b2[27] = { color: 'black', type: 'r' };
    const st2 = makeState(b2, 'red');
    assert.equal(applyJujutsuCard(st2, 'red', { cardId: 'inumaki', target: 27, ownedCardSet: ALL_CARDS }).ok, true);
    assert.deepEqual(st2.jujutsu.effects.freeze, { targetColor: 'black', index: 27 });
    const cap = playJujutsuMove(st2, 54, 27);
    assert.equal(cap.ok, true);
    assert.equal(st2.jujutsu.effects.freeze, null);
  }

  // 15. Miwa counter-slash records counterCaptured AND blocks Gojo 1st-move discovered check
  {
    const b = emptyBoard();
    b[85] = { color: 'red', type: 'k' };
    b[4] = { color: 'black', type: 'k' };
    b[40] = { color: 'black', type: 'p' }; // Black Miwa pawn shielding Black King from Red Rook at 67!
    b[41] = { color: 'red', type: 'r' };   // Capturing 40 triggers Miwa counter-slash, leaving 40 EMPTY -> discovered check from 67!
    b[67] = { color: 'red', type: 'r' };
    b[81] = { color: 'red', type: 'p' };   // Non-checking alternative move exists
    const st = makeState(b, 'red');
    st.jujutsu.effects.miwa = { owner: 'black', index: 40 };
    assert.equal(applyJujutsuCard(st, 'red', { cardId: 'gojo', ownedCardSet: ALL_CARDS }).ok, true);
    const badDiscovered = playJujutsuMove(st, 41, 40);
    assert.equal(badDiscovered.ok, false);
    assert.equal(badDiscovered.code, 'gojo_first_move');

    // Without Gojo, capturing Miwa removes both pieces and populates counterCaptured
    const stNormal = makeState(b, 'red');
    stNormal.jujutsu.effects.miwa = { owner: 'black', index: 40 };
    const resNormal = playJujutsuMove(stNormal, 41, 40);
    assert.equal(resNormal.ok, true);
    assert.equal(resNormal.next.board[40], null);
    assert.deepEqual(resNormal.next.counterCaptured, { color: 'red', type: 'r' });
  }
});

function client(origin) {
  let cookie;
  return async (route, method = 'GET', body) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(origin + route, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    const ct = response.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, contentType: ct, data };
  };
}

async function registerUser(call, mailPath, email, displayName) {
  assert.equal((await call('/api/email-code', 'POST', { email })).status, 200);
  const mail = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast((l) => l.includes(`${email}:`));
  const code = mail?.match(/:\s*(\d{6})\s*$/)?.[1];
  const reg = await call('/api/register', 'POST', { email, displayName, password: 'password123', code });
  assert.equal(reg.status, 200);
  return reg.data.user;
}

test('jujutsu end-to-end: direct-prop gacha, card activation, achievements, and undo block', { timeout: 25000 }, async (t) => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-jj-test-'));
  const mailPath = path.join(directory, 'mail.log');
  const dbPath = path.join(directory, 'chess.sqlite');
  let server;
  t.after(async () => {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill();
      await closed;
    }
    await rm(directory, { force: true, recursive: true });
  });

  const cardsDir = path.join(directory, 'private-cards');
  let stdout = '';
  server = spawn(process.execPath, ['server.mjs'], {
    cwd: project,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      CHESS_DB: dbPath,
      CHESS_MAIL_LOG: mailPath,
      CHESS_CARDS_DIR: cardsDir,
      CHESS_PUBLIC_ORIGIN: '',
      CHESS_SMTP_URL: '',
      CHESS_PIKAFISH: ''
    }
  });
  server.stdout.setEncoding('utf8').on('data', (c) => { stdout += c; });

  let origin;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (match) { origin = match[0]; break; }
    await delay(40);
  }
  assert.ok(origin, 'server failed to start');

  const red = client(origin);
  const black = client(origin);
  for (const [module, symbol] of [['jujutsu-catalog', 'CARD_TIERS'], ['jujutsu-expansion', 'EXPANSION_CARDS'], ['jujutsu-rules', 'expansionPlays']]) {
    const response = await red('/js/' + module + '.js');
    assert.equal(response.status, 200);
    assert.match(response.contentType, /javascript/);
    assert.ok(response.data.includes(symbol));
  }
  const slotsModule = await red('/js/jujutsu-slots.js');
  assert.equal(slotsModule.status, 200);
  assert.match(slotsModule.contentType, /javascript/);
  for (const [route, typePattern] of [
    ['/card-tutorial.html', /text\/html/],
    ['/card-tutorial.css', /text\/css/],
    ['/js/card-tutorial-scenarios.js', /javascript/],
    ['/js/card-tutorial.js', /javascript/]
  ]) {
    const res = await red(route);
    assert.equal(res.status, 200, `${route} should return 200`);
    assert.match(res.contentType, typePattern);
  }
  const pricesModule = await red('/js/jujutsu-prices.js');
  assert.equal(pricesModule.status, 200);
  assert.match(pricesModule.contentType, /javascript/);
  const redUser = await registerUser(red, mailPath, 'jjred@example.com', '五条红');
  await registerUser(black, mailPath, 'jjblack@example.com', '宿傩黑');

  // Verify card assets serve cleanly with copyright-free SVG fallback when CHESS_CARDS_DIR is empty,
  // and serve private JPG override when present in CHESS_CARDS_DIR
  const fallbackRes = await red(cardImageUrl('gojo'));
  assert.equal(fallbackRes.status, 200);
  assert.ok(fallbackRes.contentType.includes('image/svg+xml'));
  const { mkdir, writeFile } = await import('node:fs/promises');
  await mkdir(cardsDir, { recursive: true });
  await writeFile(path.join(cardsDir, 'gojo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
  const overrideRes = await red(cardImageUrl('gojo'));
  assert.equal(overrideRes.status, 200);
  assert.ok(overrideRes.contentType.includes('image/jpeg'));
  const lockedRes = await red(cardImageUrl('gojo', { emblem: true }));
  assert.equal(lockedRes.status, 200);
  assert.ok(lockedRes.contentType.startsWith('image/svg+xml'));
  assert.deepEqual(lockedRes.data, fallbackRes.data, 'locked cards use the emblem even when character art is configured');

  // Fresh account starts with 0 cards (no free Miwa!)
  const initEcon = await red('/api/economy');
  assert.equal(initEcon.status, 200);
  assert.deepEqual(initEcon.data.economy.ownedCards, []);
  assert.equal(initEcon.data.economy.gachaSinglePrice, 10);
  assert.equal(initEcon.data.economy.gachaTenPrice, 90);

  // Grant Red & Black 200 coins + unlock cards for 4-card deck & Higuruma testing
  const db = new DatabaseSync(dbPath);
  db.prepare('UPDATE users SET coins = 200').run();
  db.prepare('UPDATE users SET gacha_pity_sr = 24 WHERE id = ?').run(redUser.id);
  const blackUserRow = db.prepare('SELECT id FROM users WHERE email = ?').get('jjblack@example.com');
  for (const cardId of ['gojo', 'geto', 'sukuna', 'maki', 'higuruma', 'inumaki', 'panda', 'mechamaru']) {
    db.prepare('INSERT OR IGNORE INTO user_cards (user_id, card_id, acquired_at) VALUES (?, ?, ?)').run(redUser.id, cardId, Date.now());
  }
  for (const cardId of ['sukuna', 'geto', 'miwa', 'nobara']) {
    db.prepare('INSERT OR IGNORE INTO user_cards (user_id, card_id, acquired_at) VALUES (?, ?, ?)').run(blackUserRow.id, cardId, Date.now());
  }
  db.close();

  // Ten-pull gacha charges the catalog price and returns ten draws.
  const gacha = await red('/api/economy/gacha', 'POST', { count: 10 });
  assert.equal(gacha.status, 200);
  assert.equal(gacha.data.pulls.length, 10);
  assert.ok(gacha.data.pulls.some(p => p.kind === 'card'));
  assert.ok(gacha.data.pulls.some(p => p.kind === 'prop'));
  const coinsAfterGacha = gacha.data.economy.coins;
  // Pulling a new card may also unlock a collection achievement reward.
  assert.ok(gacha.data.economy.ledger.some(r => r.kind === 'gacha' && r.delta === -90));

  // Create Jujutsu entertainment room
  const created = await red('/api/rooms', 'POST', { color: 'red', mode: 'jujutsu' });
  assert.equal(created.status, 200);
  const code = created.data.room.code;
  assert.equal(created.data.room.mode, 'jujutsu');

  // Black joins & both confirm with chosen decks (max 4 cards, max 1 SSR)
  const joined = await black(`/api/rooms/${code}/join`, 'POST', {});
  // 5-card deck must be rejected (400)
  const tooMany = await red(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, deck: ['gojo', 'maki', 'higuruma', 'inumaki', 'panda'], version: joined.data.room.version
  });
  assert.equal(tooMany.status, 400);
  const repeatedOverflow = await red(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, deck: Array(5).fill('maki'), version: joined.data.room.version
  });
  assert.equal(repeatedOverflow.status, 400);
  for (const pair of [['gojo', 'gojo'], ['gojo', 'geto'], ['sukuna', 'geto'], ['sukuna', 'gojo']]) {
    const repeatedSsr = await red(`/api/rooms/${code}/controller`, 'POST', {
      kind: 'human', confirm: true, deck: [...pair, 'maki', 'higuruma'], version: joined.data.room.version
    });
    assert.equal(repeatedSsr.status, 400);
    assert.match(repeatedSsr.data.error, /特级/);
  }
  const incomplete = await red(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, deck: ['maki', 'higuruma', 'mechamaru'], version: joined.data.room.version
  });
  assert.equal(incomplete.status, 400);
  assert.match(incomplete.data.error, /正好选择 4/);

  const c1 = await red(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, deck: ['gojo', 'maki', 'higuruma', 'mechamaru'], version: joined.data.room.version
  });
  assert.equal(c1.status, 200);
  assert.deepEqual(c1.data.room.jujutsu.decks.red, ['gojo', 'maki', 'higuruma', 'mechamaru']);
  assert.deepEqual(c1.data.room.jujutsu.decks.black, []);
  // Before game starts, opponent's deck must stay hidden during setup!
  const blackPeek = await black(`/api/rooms/${code}`);
  assert.deepEqual(blackPeek.data.room.jujutsu.decks.red, []);

  const missingDeck = await black(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, version: c1.data.room.version
  });
  assert.equal(missingDeck.status, 400);
  assert.match(missingDeck.data.error, /4 个有效的起手牌位/);

  const c2 = await black(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, deck: ['sukuna', 'miwa', 'nobara', 'miwa'], version: c1.data.room.version
  });
  assert.equal(c2.data.room.status, 'playing');
  // Once playing, both players' chosen decks are visible!
  assert.deepEqual(c2.data.room.jujutsu.decks.red, ['gojo', 'maki', 'higuruma', 'mechamaru']);
  assert.deepEqual(c2.data.room.jujutsu.decks.black, ['sukuna', 'miwa', 'nobara', 'miwa']);
  const startedRedView = await red(`/api/rooms/${code}`);
  assert.deepEqual(startedRedView.data.room.jujutsu.decks.black, ['sukuna', 'miwa', 'nobara', 'miwa']);
  // This integration flow focuses on card effects; unlock the selected slots
  // directly so it does not spend 5 rounds before testing them.
  const unlockDb = new DatabaseSync(dbPath);
  const unlockState = JSON.parse(unlockDb.prepare('SELECT state FROM rooms WHERE code=?').get(code).state);
  unlockState.jujutsu.starterSlots.red = unlockState.jujutsu.decks.red.map(() => 'ready');
  unlockState.jujutsu.starterSlots.black = unlockState.jujutsu.decks.black.map(() => 'ready');
  unlockDb.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(unlockState), code);
  unlockDb.close();

  // Owned card NOT in Red's chosen 4-card deck ('panda') must be rejected (403)!
  const notInDeck = await red(`/api/rooms/${code}/card`, 'POST', { cardId: 'panda', target: 54, version: c2.data.room.version });
  assert.equal(notInDeck.status, 403);

  // Red activates Gojo (3 coins, two moves)
  const cast = await red(`/api/rooms/${code}/card`, 'POST', { cardId: 'gojo', version: c2.data.room.version });
  assert.equal(cast.status, 200);
  assert.equal(cast.data.room.jujutsu.extraMovesRemaining, 1);
  assert.equal(cast.data.economy.coins, coinsAfterGacha - 3);
  // Instant card activations are recorded in history with board + jujutsu effect snapshots for 棋谱 replay
  assert.equal(cast.data.room.history.length, 1);
  assert.equal(cast.data.room.history[0].cardId, 'gojo');
  assert.ok(cast.data.room.history[0].notation.includes('无量空处'));
  assert.equal(cast.data.room.history[0].jjSnap.effects.gojo, undefined);
  assert.equal(cast.data.room.history[0].jjSnap?.extraMovesRemaining, 1);
  assert.deepEqual(cast.data.room.history[0].jjSnap?.used?.red, ['gojo']);

  // Second card same turn is blocked
  const cast2 = await red(`/api/rooms/${code}/card`, 'POST', { cardId: 'maki', version: cast.data.room.version });
  assert.equal(cast2.status, 409);

  // Move 1 of Gojo: still Red's turn!
  const mv1 = await red(`/api/rooms/${code}/move`, 'POST', { from: 64, to: 67, version: cast.data.room.version });
  assert.equal(mv1.status, 200);
  assert.equal(mv1.data.room.turn, 'red');

  // Undo blocked in entertainment mode
  const undo = await red(`/api/rooms/${code}/undo`, 'POST', { action: 'request', version: mv1.data.room.version });
  assert.equal(undo.status, 409);

  // Move 2 of Gojo: turn passes to Black
  const mv2 = await red(`/api/rooms/${code}/move`, 'POST', { from: 54, to: 45, version: mv1.data.room.version });
  assert.equal(mv2.status, 200);
  assert.equal(mv2.data.room.turn, 'black');
  const blackView = (await black(`/api/rooms/${code}`)).data.room;
  assert.deepEqual(cardFlashesSince(blackView, 0, 0), [cast.data.room.jujutsu.lastEvent]);
  assert.deepEqual(cardFlashesSince(blackView, 1, cast.data.room.jujutsu.lastEvent.seq), []);

  // Black knocks a red pawn back and still gets a normal move before Red can respond.
  const blackCoins = (await black('/api/economy')).data.economy.coins;
  const knockback = await black(`/api/rooms/${code}/card`, 'POST', {
    cardId: 'nobara', target: 45, version: mv2.data.room.version
  });
  assert.equal(knockback.status, 200);
  assert.equal(knockback.data.economy.coins, blackCoins - 1);
  assert.equal(knockback.data.room.turn, 'black');
  assert.equal(knockback.data.room.board[45], null);
  assert.deepEqual(knockback.data.room.board[54], { type: 'p', color: 'red' });
  assert.equal(knockback.data.room.jujutsu.cardUsedThisTurn, true);
  const redView = (await red(`/api/rooms/${code}`)).data.room;
  assert.deepEqual(cardFlashesSince(redView, blackView.history.length, blackView.jujutsu.lastEvent.seq),
    [knockback.data.room.jujutsu.lastEvent]);
  assert.deepEqual(cardFlashesSince(redView, 0, 0).map(e => [e.color, e.cardId]),
    [['red', 'gojo'], ['black', 'nobara']]);
  const tooSoon = await red(`/api/rooms/${code}/move`, 'POST', {
    from: 54, to: 45, version: knockback.data.room.version
  });
  assert.equal(tooSoon.status, 409);
  const bMv1 = await black(`/api/rooms/${code}/move`, 'POST', {
    from: 27, to: 36, version: knockback.data.room.version
  });
  assert.equal(bMv1.status, 200);
  assert.equal(bMv1.data.room.turn, 'red');
  // The new Higuruma cannot confiscate an undefended target or seal a hand slot.
  const hig = await red('/api/rooms/' + code + '/card', 'POST', {
    cardId: 'higuruma', target: 36, version: bMv1.data.room.version
  });
  assert.equal(hig.status, 400);
  assert.equal((await red('/api/economy')).data.economy.coins, cast.data.economy.coins);
  const barrier = await red('/api/rooms/' + code + '/card', 'POST', {
    cardId: 'mechamaru', target: 45, version: bMv1.data.room.version
  });
  assert.equal(barrier.status, 200);
  assert.equal(barrier.data.economy.coins, cast.data.economy.coins - 1);
  assert.equal(barrier.data.room.turn, 'black');
  assert.deepEqual(barrier.data.room.jujutsu.sealed.black, []);
  assert.deepEqual(barrier.data.room.board[45], { type: 'x', color: 'red' });
  assert.deepEqual(decodeBoardSnap(barrier.data.room.history.at(-1).snap)[45], barrier.data.room.board[45]);
  const attemptedCapture = await black('/api/rooms/' + code + '/move', 'POST', {
    from: 36, to: 45, version: barrier.data.room.version
  });
  assert.equal(attemptedCapture.status, 422);
  const afterBarrier = await black('/api/rooms/' + code + '/move', 'POST', {
    from: 29, to: 38, version: barrier.data.room.version
  });
  assert.equal(afterBarrier.status, 200);
  assert.equal(afterBarrier.data.room.turn, 'red');
  assert.equal(afterBarrier.data.room.board[45], null);
  assert.equal(decodeBoardSnap(afterBarrier.data.room.history.at(-1).snap)[45], null);

  // Test consuming an interactive prop directly drawn from gacha
  const propsMap = gacha.data.economy.props || {};
  const ownedPropEntry = Object.entries(propsMap).find(([, qty]) => qty > 0);
  assert.ok(ownedPropEntry, 'expected at least 1 prop from 10-pull');
  const [propId, qtyBefore] = ownedPropEntry;
  const usedProp = await red(`/api/rooms/${code}/prop`, 'POST', { propId });
  assert.equal(usedProp.status, 200);
  assert.equal(usedProp.data.prop.id, propId);
  assert.equal(usedProp.data.economy.props[propId] || 0, qtyBefore - 1);

  // Black resigns -> Red wins entertainment mode -> unlocks jj_first_win ONLY!
  const resigned = await black(`/api/rooms/${code}/resign`, 'POST', { version: afterBarrier.data.room.version });
  assert.equal(resigned.status, 200);
  assert.equal(resigned.data.room.winner, 'red');

  const ach = await red('/api/achievements');
  assert.equal(ach.status, 200);
  assert.ok(ach.data.unlocked.jj_first_win, 'expected jj_first_win unlocked');
  // Entertainment mode MUST NOT unlock or progress ANY regular/tactical achievement for winner
  for (const forbidden of ['long_game', 'revenge_win', 'no_major_loss', 'fast_mate']) {
    assert.equal(ach.data.unlocked[forbidden], undefined, `entertainment win must not unlock ${forbidden}`);
  }
  assert.equal(ach.data.progress.games_50.current, 0);
  assert.equal(ach.data.progress.win_streak_5.current, 0);
  assert.equal(ach.data.progress.friends_5.current, 0);

  // Entertainment mode MUST NOT unlock or progress ANY regular/tactical achievement for loser
  const blackAch = await black('/api/achievements');
  assert.equal(blackAch.status, 200);
  for (const forbidden of ['long_game', 'revenge_win', 'jj_first_win']) {
    assert.equal(blackAch.data.unlocked[forbidden], undefined, `entertainment loss must not unlock ${forbidden}`);
  }
  assert.equal(blackAch.data.progress.games_50.current, 0);
  assert.equal(blackAch.data.progress.win_streak_5.current, 0);
  assert.equal(blackAch.data.progress.friends_5.current, 0);

  // Start late in a separate match and cross the round-20 unlock threshold.
  const spectator = client(origin);
  await registerUser(spectator, mailPath, 'jjwatch@example.com', '观棋');
  const late = (await red('/api/rooms', 'POST', { color: 'red', mode: 'jujutsu' })).data.room;
  const route = `/api/rooms/${late.code}`;
  assert.equal((await red(`${route}/settings`, 'POST', { allowSpectators: true, publicRecruiting: false })).status, 200);
  const lateJoin = (await black(`${route}/join`, 'POST', {})).data.room;
  const lateRed = (await red(`${route}/controller`, 'POST', {
    kind: 'human', deck: ['maki', 'higuruma', 'maki', 'higuruma'], version: lateJoin.version
  })).data.room;
  const lateDb = new DatabaseSync(dbPath);
  const lateBlack = (await black(`${route}/controller`, 'POST', {
    kind: 'human', deck: ['sukuna', 'miwa', 'nobara', 'miwa'], version: lateRed.version
  })).data.room;
  assert.equal(lateBlack.status, 'playing');
  assert.deepEqual(lateBlack.jujutsu.starterSlots, {
    red: ['locked', 'locked', 'locked', 'locked'], black: ['locked', 'locked', 'locked', 'locked']
  });
  const readState = lateDb.prepare('SELECT state FROM rooms WHERE code=?');
  const writeState = lateDb.prepare('UPDATE rooms SET state=? WHERE code=?');
  const nearRound20 = JSON.parse(readState.get(late.code).state);
  nearRound20.history = Array.from({ length: 39 }, (_, i) => ({
    color: i % 2 ? 'black' : 'red', position: `fixture:${i}`, check: false, captured: null
  }));
  nearRound20.turn = 'black';
  nearRound20.jujutsu.unlockedRound = 15;
  for (const color of ['red', 'black']) {
    nearRound20.jujutsu.starterSlots[color] = ['locked', 'played', 'played', 'played'];
  }
  writeState.run(JSON.stringify(nearRound20), late.code);

  const before = await black(route);
  assert.deepEqual(jujutsuHandForSide(before.data.room, 'black').map(entry => entry.state), ['locked', 'played', 'played', 'played']);
  const first = await black(`${route}/move`, 'POST', { from: 27, to: 36, version: before.data.room.version });
  assert.equal(first.status, 200);
  assert.equal(first.data.room.turn, 'red');
  assert.equal(first.data.room.jujutsu.unlockedRound, 20);
  assert.equal(first.data.room.jujutsu.starterSlots.red.filter(status => status === 'ready').length, 1);
  assert.equal(first.data.room.jujutsu.starterSlots.black.filter(status => status === 'ready').length, 1);
  assert.equal(jujutsuHandForSide(first.data.room, 'black').filter(entry => entry.state === 'ready').length, 1);

  const firstRedView = await red(route);
  assert.equal(jujutsuHandForSide(firstRedView.data.room, 'red').filter(entry => entry.state === 'ready').length, 1);
  const firstSpectatorView = await spectator(route);
  assert.equal(firstSpectatorView.status, 200);
  assert.deepEqual(firstSpectatorView.data.room.jujutsu.reinforcements, { red: null, black: null });
  assert.deepEqual(first.data.room.history.at(-1).jjSnap.starterSlots.red,
    first.data.room.jujutsu.starterSlots.red);
  assert.deepEqual(first.data.room.history.at(-1).jjSnap.starterSlots.black,
    first.data.room.jujutsu.starterSlots.black);
  assert.deepEqual(jujutsuHandForSide(first.data.room, 'black', 0).map(e => e.state), Array(4).fill('locked'));

  // Use the actual fourth unlock. Invalid regions must not charge or consume the slot.
  const redReply = await red(`${route}/move`, 'POST', { from: 54, to: 45, version: first.data.room.version });
  assert.equal(redReply.status, 200);
  const beforeShrine = (await black('/api/economy')).data.economy.coins;
  const oldClient = await black(`${route}/card`, 'POST', {
    cardId: 'sukuna', starterSlot: 0, target: 64, version: redReply.data.room.version
  });
  assert.equal(oldClient.status, 409);
  assert.match(oldClient.data.error, /刷新页面/);
  const castShrine = shrineCenter => black(`${route}/card`, 'POST', {
    cardId: 'sukuna', starterSlot: 0, shrineCenter, version: redReply.data.room.version
  });
  assert.equal((await castShrine(0)).status, 400);
  assert.equal((await black('/api/economy')).data.economy.coins, beforeShrine);
  const shrine = await castShrine(73);
  assert.equal(shrine.status, 200);
  assert.equal(shrine.data.economy.coins, beforeShrine - 3);
  const struck = shrine.data.room;
  assert.equal(struck.turn, 'red');
  assert.equal(struck.jujutsu.starterSlots.black[0], 'played');
  assert.equal(struck.board[81].type, 'r');
  assert.equal([64, 82, 83].filter(index => struck.board[index] === null).length, 2, 'Sukuna caps 3x3 strikes at 2 random victims');
  assert.equal(struck.history.at(-1).shrineCenter, 73);
  assert.deepEqual(decodeBoardSnap(struck.history.at(-1).snap), struck.board);
  assert.equal((await castShrine(73)).status, 409);
  assert.equal((await black('/api/economy')).data.economy.coins, beforeShrine - 3);

  // On an unlock boundary, Black's promotion finishes the round, not the pawn advance.
  const pending = structuredClone(nearRound20);
  pending.board = cardBoard({ 36: ['black', 'p'] });
  pending.jujutsu.decks.black = ['miwa', 'geto', 'nobara', 'miwa'];
  pending.jujutsu.used.black = ['geto', 'nobara', 'miwa'];
  pending.jujutsu.getoActive.black = true;
  writeState.run(JSON.stringify(pending), late.code);
  const advance = await black(`${route}/move`, 'POST', { from: 36, to: 45, version: struck.version });
  assert.equal(advance.status, 200);
  assert.equal(advance.data.room.turn, 'black');
  assert.equal(advance.data.room.jujutsu.unlockedRound, 15);
  const promoted = await black(`${route}/promote`, 'POST', { pieceType: 'n', version: advance.data.room.version });
  assert.equal(promoted.status, 200);
  const final = promoted.data.room;
  assert.equal(final.turn, 'red');
  assert.equal(final.jujutsu.unlockedRound, 20);
  assert.equal(final.history.length, 40);
  assert.equal(final.history.at(-1).position, positionKey(final.board, 'red'));
  assert.deepEqual(final.history.at(-1).jjSnap.starterSlots, final.jujutsu.starterSlots);
  assert.equal(final.history.at(-1).jjSnap.unlockedRound, 20);
  assert.equal(jujutsuHandForSide(final, 'black', 40).filter(e => e.state === 'ready').length, 1);
  lateDb.close();
});

test('trial cards: exact 1/5 of non-card rolls, uniform across unowned cards, deck counts, and unlock refund', () => {
  // Verify exact probability partition across all 2000 roll slots × 5 trial outcomes (pity = 0, empty collection):
  // Permanent SSR = 25/2000 (1/80), SR = 80/2000 (1/25), Rare = 200/2000 (1/10)
  // Non-card slots = 1695/2000 -> Trial = exact 1/5, Prop = exact 4/5
  const counts = { ssr: 0, sr: 0, rare: 0, trial: 0, prop: 0 };
  for (let roll = 0; roll < GACHA_ROLL_RANGE; roll++) {
    for (let t = 0; t < GACHA_TRIAL_DENOM; t++) {
      const seq = [roll, t, 0, 0];
      let idx = 0;
      const res = rollSingleGacha({
        ownedCardSet: new Set(),
        pityRare: 0,
        pitySr: 0,
        pitySsr: 0,
        randomIntFn: () => seq[idx++] ?? 0
      });
      if (res.kind === 'card') counts[res.tier] += 1;
      else if (res.kind === 'trial') counts.trial += 1;
      else counts.prop += 1;
    }
  }
  assert.deepEqual(counts, { ssr: 125, sr: 400, rare: 1000, trial: 1695, prop: 6780 });
  assert.equal(counts.trial * 5, counts.trial + counts.prop, 'trial cards must be exactly 1/5 of non-card pulls');

  // Completed rare tier also routes into the exact 1/5 trial card vs 4/5 matching-tier prop branch!
  const allRareOwned = new Set(CARDS.filter(c => c.tier === 'rare').map(c => c.id));
  let rareBracketTrials = 0;
  let rareBracketProps = 0;
  for (let t = 0; t < GACHA_TRIAL_DENOM; t++) {
    const seq = [200, t, 0]; // roll=200 hits rare bracket (125..524)
    let idx = 0;
    const res = rollSingleGacha({ ownedCardSet: allRareOwned, pityRare: 0, pitySr: 5, pitySsr: 10, randomIntFn: () => seq[idx++] ?? 0 });
    assert.equal(res.nextRare, 0, 'completed rare tier stays at 0 pity');
    assert.equal(res.nextSr, 6);
    assert.equal(res.nextSsr, 11);
    if (res.kind === 'trial') {
      assert.ok(res.card.tier !== 'rare', 'trial card must only pick unowned SR/SSR cards');
      rareBracketTrials += 1;
    } else {
      assert.equal(res.kind, 'prop');
      assert.equal(res.tier, 'rare');
      rareBracketProps += 1;
    }
  }
  assert.equal(rareBracketTrials, 1);
  assert.equal(rareBracketProps, 4);

  // Uniform across all unowned cards regardless of tier (no tier weighting): pick each unowned index once
  const ownedOne = new Set(['miwa']);
  const unownedList = CARDS.filter(c => !ownedOne.has(c.id));
  const pickedIds = unownedList.map((_, pickIdx) => {
    const seq = [GACHA_ROLL_RANGE - 1, 0, pickIdx];
    let idx = 0;
    const pull = rollSingleGacha({ ownedCardSet: ownedOne, pityRare: 3, pitySr: 12, pitySsr: 45, randomIntFn: () => seq[idx++] ?? 0 });
    assert.equal(pull.kind, 'trial');
    assert.equal(pull.trialCount, 1);
    assert.equal(pull.nextRare, 4, 'trial drop must not reset rare pity');
    assert.equal(pull.nextSr, 13, 'trial drop must not reset SR pity');
    assert.equal(pull.nextSsr, 46, 'trial drop must not reset SSR pity');
    return pull.card.id;
  });
  assert.deepEqual(pickedIds, unownedList.map(c => c.id), 'trial selection must be strictly uniform over all unowned cards');

  // Full collection falls back to prop instead of dropping a trial card
  const seqFull = [GACHA_ROLL_RANGE - 1, 0, 50, 0];
  let idxFull = 0;
  const fullPull = rollSingleGacha({ ownedCardSet: ALL_CARDS, pityRare: 0, pitySr: 0, pitySsr: 0, randomIntFn: () => seqFull[idxFull++] ?? 0 });
  assert.equal(fullPull.kind, 'prop');

  // Deck validation allows unowned cards up to trial card count
  const owned = new Set(['miwa']);
  const trials = { gojo: 1, panda: 2 };
  assert.ok(validateDeck(owned, ['gojo', 'panda', 'panda', 'miwa'], trials).deck);
  assert.match(validateDeck(owned, ['panda', 'panda', 'panda', 'miwa'], trials).error, /体验卡数量不足/);
  assert.match(validateDeck(owned, ['todo', 'miwa', 'miwa', 'miwa'], trials).error, /只能携带已解锁或持有体验卡/);

  // Casting with trial card succeeds and flags usesTrial = true
  const state = makeState();
  state.jujutsu.decks.red = ['gojo', 'panda', 'panda', 'miwa'];
  state.jujutsu.starterSlots.red = ['ready', 'ready', 'ready', 'ready'];
  const okTrial = applyJujutsuCard(state, 'red', { cardId: 'gojo', starterSlot: 0, ownedCardSet: owned, trialCards: trials });
  assert.equal(okTrial.ok, true);
  assert.equal(okTrial.usesTrial, true);

  const noTrial = applyJujutsuCard(makeState(), 'red', { cardId: 'gojo', ownedCardSet: owned, trialCards: {} });
  assert.equal(noTrial.ok, false);
  assert.equal(noTrial.status, 403);
});

test('openDatabase reconciles historical card_use costs in place without adding ledger rows', async (t) => {
  const { openDatabase } = await import('../lib/db.mjs');
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-card-refund-'));
  const dbPath = path.join(directory, 'chess.sqlite');
  t.after(() => rm(directory, { force: true, recursive: true }));

  const first = openDatabase(dbPath);
  first.db.prepare("INSERT INTO users (id, email, password, display_name, coins, coins_init) VALUES ('u1', 'u1@t.test', '', 'U1', 10, 1)").run();
  // Seed legacy overcharged card_use ledger rows: miwa (-2 -> -1, +1), todo (-3 -> -2, +1), gojo (-5 -> -3, +2) => total +4
  first.db.prepare("INSERT INTO coin_ledger (user_id, delta, kind, ref_id, note, created_at) VALUES ('u1', -2, 'card_use', 'room1:1:miwa', '咒术发动：三轮霞·简易领域', 1)").run();
  first.db.prepare("INSERT INTO coin_ledger (user_id, delta, kind, ref_id, note, created_at) VALUES ('u1', -3, 'card_use', 'room1:2:todo', '咒术发动：东堂葵·不义游戏', 2)").run();
  first.db.prepare("INSERT INTO coin_ledger (user_id, delta, kind, ref_id, note, created_at) VALUES ('u1', -5, 'card_use', 'room1:3:gojo', '咒术发动：五条悟·无量空处', 3)").run();
  first.db.close();

  const second = openDatabase(dbPath);
  assert.equal(second.db.prepare("SELECT coins FROM users WHERE id='u1'").get().coins, 14);
  const rows = second.db.prepare("SELECT delta, ref_id FROM coin_ledger WHERE user_id='u1' ORDER BY id").all();
  assert.equal(rows.length, 3, 'no extra ledger entries added');
  assert.deepEqual(rows.map(r => r.delta), [-1, -2, -3]);
  second.db.close();

  // Idempotent on subsequent restart
  const third = openDatabase(dbPath);
  assert.equal(third.db.prepare("SELECT coins FROM users WHERE id='u1'").get().coins, 14);
  third.db.close();
});

test('trial cards end-to-end: free cast with 0 coins and automatic coin refund on permanent unlock', { timeout: 25000 }, async (t) => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-jj-trial-'));
  const mailPath = path.join(directory, 'mail.log');
  const dbPath = path.join(directory, 'chess.sqlite');
  let server;
  t.after(async () => {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill();
      await closed;
    }
    await rm(directory, { force: true, recursive: true });
  });

  let stdout = '';
  server = spawn(process.execPath, ['server.mjs'], {
    cwd: project,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      CHESS_DB: dbPath,
      CHESS_MAIL_LOG: mailPath,
      CHESS_PUBLIC_ORIGIN: '',
      CHESS_SMTP_URL: '',
      CHESS_PIKAFISH: ''
    }
  });
  server.stdout.setEncoding('utf8').on('data', (c) => { stdout += c; });

  let origin;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (match) { origin = match[0]; break; }
    await delay(40);
  }
  assert.ok(origin, 'server failed to start');

  const red = client(origin);
  const black = client(origin);
  const redUser = await registerUser(red, mailPath, 'trialred@example.com', '体验红');
  const blackUser = await registerUser(black, mailPath, 'trialblack@example.com', '体验黑');

  // Seed Red with 0 coins, permanent miwa/geto/sukuna, and trial cards: gojo x3 (SSR=3), todo x1 (SR=2)
  const db = new DatabaseSync(dbPath);
  db.prepare('UPDATE users SET coins = 0, coins_init = 1 WHERE id = ?').run(redUser.id);
  for (const cid of ['miwa', 'geto', 'sukuna']) {
    db.prepare('INSERT OR IGNORE INTO user_cards (user_id, card_id, acquired_at) VALUES (?, ?, ?)').run(redUser.id, cid, Date.now());
  }
  db.prepare('INSERT INTO user_card_trials (user_id, card_id, count) VALUES (?, ?, ?)').run(redUser.id, 'gojo', 3);
  db.prepare('INSERT INTO user_card_trials (user_id, card_id, count) VALUES (?, ?, ?)').run(redUser.id, 'todo', 1);
  for (const cid of ['miwa', 'panda', 'nobara', 'inumaki']) {
    db.prepare('INSERT OR IGNORE INTO user_cards (user_id, card_id, acquired_at) VALUES (?, ?, ?)').run(blackUser.id, cid, Date.now());
  }
  db.close();

  const econ0 = await red('/api/economy');
  assert.equal(econ0.status, 200);
  assert.equal(econ0.data.economy.coins, 0);
  assert.deepEqual(econ0.data.economy.trialCards, { gojo: 3, todo: 1 });
  assert.equal(econ0.data.economy.cards.find(c => c.id === 'gojo').trialCount, 3);

  const created = await red('/api/rooms', 'POST', { color: 'red', mode: 'jujutsu' });
  const code = created.data.room.code;
  const joined = await black(`/api/rooms/${code}/join`, 'POST', {});

  // Exceeding trial card count (2 todo when only 1 trial) is rejected
  const overTrial = await red(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, deck: ['gojo', 'todo', 'todo', 'miwa'], version: joined.data.room.version
  });
  assert.equal(overTrial.status, 400);
  assert.match(overTrial.data.error, /体验卡数量不足/);

  const c1 = await red(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, deck: ['gojo', 'todo', 'miwa', 'miwa'], version: joined.data.room.version
  });
  assert.equal(c1.status, 200);
  const c2 = await black(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'human', confirm: true, deck: ['miwa', 'panda', 'nobara', 'inumaki'], version: c1.data.room.version
  });
  assert.equal(c2.data.room.status, 'playing');

  // Unlock starter slots and cast Gojo via trial card while holding 0 coins!
  const unlockDb = new DatabaseSync(dbPath);
  const st = JSON.parse(unlockDb.prepare('SELECT state FROM rooms WHERE code=?').get(code).state);
  st.jujutsu.starterSlots.red = ['ready', 'ready', 'ready', 'ready'];
  unlockDb.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(st), code);
  unlockDb.close();

  const freeCast = await red(`/api/rooms/${code}/card`, 'POST', {
    cardId: 'gojo', starterSlot: 0, version: c2.data.room.version
  });
  assert.equal(freeCast.status, 200);
  assert.equal(freeCast.data.economy.coins, 0, 'casting with trial card must cost 0 coins');
  assert.equal(freeCast.data.economy.trialCards.gojo, 2, '1 trial card consumed (3 -> 2)');

  // Now trigger guaranteed SSR pull (geto & sukuna already owned -> MUST unlock gojo!)
  const pityDb = new DatabaseSync(dbPath);
  pityDb.prepare('UPDATE users SET coins = 10, gacha_pity_ssr = 79 WHERE id = ?').run(redUser.id);
  pityDb.close();

  const unlockPull = await red('/api/economy/gacha', 'POST', { count: 1 });
  assert.equal(unlockPull.status, 200);
  assert.equal(unlockPull.data.pulls.length, 1);
  assert.equal(unlockPull.data.pulls[0].kind, 'card');
  assert.equal(unlockPull.data.pulls[0].cardId, 'gojo');
  assert.equal(unlockPull.data.pulls[0].trialRefundCount, 2);
  assert.equal(unlockPull.data.pulls[0].trialRefundCoins, 6, '2 remaining Gojo trials * 3 coins = 6 coins');
  assert.equal(unlockPull.data.economy.trialCards.gojo, undefined, 'refunded trial cards are cleared');
  assert.equal(unlockPull.data.economy.trialCards.todo, 1, 'other trial cards remain untouched');
  const refundEntry = unlockPull.data.economy.ledger.find(r => r.kind === 'trial_refund');
  assert.ok(refundEntry, 'expected trial_refund ledger entry');
  assert.equal(refundEntry.delta, 6);
  assert.match(refundEntry.note, /五条悟.*2 张体验卡返还/);
});

test('static card tutorial scenarios cover all 15 cards with legal, verified steps', async () => {
  const {
    allCardIdsMatchCatalog,
    CARD_TUTORIALS,
    createTutorialState,
    executeTutorialStep,
    sq
  } = await import('../public/js/card-tutorial-scenarios.js');

  assert.equal(CARD_TUTORIALS.length, 15);
  assert.equal(allCardIdsMatchCatalog(), true);

  for (const scenario of CARD_TUTORIALS) {
    const state = createTutorialState(scenario.cardId);
    assert.equal(state.completed, false);

    for (const step of scenario.steps) {
      if (scenario.cardId === 'inumaki' && step.type === 'opponent_demo') {
        const blackMoves = legalMovesWithJujutsu(state.board, 'black', state.jujutsu);
        assert.equal(blackMoves.some(m => m.from === sq(2, 5)), false, 'frozen black rook must have no legal moves');
      }
      if (scenario.cardId === 'panda' && step.type === 'opponent_demo') {
        const blackMoves = legalMovesWithJujutsu(state.board, 'black', state.jujutsu);
        assert.equal(blackMoves.some(m => m.to === sq(1, 3)), false, 'shielded red rook cannot be captured');
      }
      if (scenario.cardId === 'mechamaru' && step.type === 'opponent_demo') {
        assert.deepEqual(state.board[sq(5, 4)], { color: 'red', type: 'x' }, 'puppet barrier must stand during black turn');
        const blackMoves = legalMovesWithJujutsu(state.board, 'black', state.jujutsu);
        assert.equal(blackMoves.some(m => m.from === sq(5, 1) && m.to === sq(5, 4)), false, 'black rook cannot capture puppet barrier');
      }
      executeTutorialStep(state, step);
    }

    assert.equal(state.completed, true, `${scenario.cardId} must complete cleanly`);
    assert.equal(state.cardUsed, true, `${scenario.cardId} must spend the featured card`);

    if (scenario.cardId === 'miwa') {
      assert.equal(state.board[sq(3, 4)], null, 'both rook and horse vanish on Miwa counter-slash');
      assert.equal(state.board[sq(3, 1)], null);
      assert.deepEqual(state.board[sq(3, 6)], { color: 'red', type: 'r' });
    } else if (scenario.cardId === 'nobara') {
      assert.deepEqual(state.board[sq(2, 4)], { color: 'black', type: 'n' });
      assert.deepEqual(state.board[sq(2, 3)], { color: 'red', type: 'n' });
      assert.equal(legalMovesWithJujutsu(state.board, 'black', state.jujutsu).length, 0, 'nobara puzzle must deliver checkmate');
    } else if (scenario.cardId === 'mai') {
      assert.deepEqual(state.board[sq(5, 4)], { color: 'red', type: 'p' });
      assert.equal(legalMovesWithJujutsu(state.board, 'black', state.jujutsu).length, 0, 'mai puzzle must deliver checkmate');
    } else if (scenario.cardId === 'nishimiya') {
      assert.deepEqual(state.board[sq(3, 4)], { color: 'red', type: 'p' });
      assert.equal(state.board[sq(5, 4)], null);
    } else if (scenario.cardId === 'mechamaru') {
      assert.equal(state.board[sq(5, 4)], null, 'puppet barrier auto-expires when red turn returns');
    } else if (scenario.cardId === 'maki') {
      assert.deepEqual(state.board[sq(1, 6)], { color: 'red', type: 'n' });
      assert.equal(legalMovesWithJujutsu(state.board, 'black', state.jujutsu).length, 0, 'maki puzzle must deliver checkmate');
    } else if (scenario.cardId === 'todo') {
      assert.deepEqual(state.board[sq(6, 2)], { color: 'red', type: 'p' });
      assert.deepEqual(state.board[sq(0, 5)], { color: 'red', type: 'r' });
      assert.equal(legalMovesWithJujutsu(state.board, 'black', state.jujutsu).length, 0, 'todo puzzle must deliver checkmate');
    } else if (scenario.cardId === 'megumi') {
      assert.equal(state.board[sq(1, 1)], null);
      assert.deepEqual(state.board[sq(6, 4)], { color: 'red', type: 'r' });
    } else if (scenario.cardId === 'higuruma') {
      assert.equal(state.board[sq(2, 4)], null);
      assert.deepEqual(state.board[sq(6, 4)], { color: 'red', type: 'r' });
      assert.deepEqual(state.board[sq(4, 5)], { color: 'red', type: 'n' });
    } else if (scenario.cardId === 'choso') {
      assert.equal(state.board[sq(5, 4)], null);
      assert.deepEqual(state.board[sq(2, 4)], { color: 'red', type: 'c' });
    } else if (scenario.cardId === 'geto') {
      assert.deepEqual(state.board[sq(4, 3)], { color: 'red', type: 'r' });
      assert.equal(state.jujutsu.getoUses.red, 1);
      assert.equal(legalMovesWithJujutsu(state.board, 'black', state.jujutsu).length, 0, 'geto puzzle must deliver checkmate');
    } else if (scenario.cardId === 'gojo') {
      assert.equal(state.board[sq(5, 6)], null);
      assert.deepEqual(state.board[sq(1, 6)], { color: 'red', type: 'n' });
      assert.equal(legalMovesWithJujutsu(state.board, 'black', state.jujutsu).length, 0, 'gojo puzzle must deliver checkmate');
    } else if (scenario.cardId === 'sukuna') {
      assert.equal(state.board[sq(1, 4)], null);
      assert.equal(state.board[sq(2, 4)], null);
      assert.deepEqual(state.board[sq(1, 5)], { color: 'black', type: 'r' }, 'black rook must survive Sukuna shrine');
    }
  }
});
