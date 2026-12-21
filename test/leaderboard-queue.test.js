import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { openDatabase } from '../lib/db.mjs';
import { fail } from '../lib/http.mjs';
import { createLeaderboardService } from '../lib/leaderboard.mjs';
import { allLegalMoves } from '../public/rules.js';

const id = (n) => n.toString(16).padStart(32, '0');

test('evaluation queue caps pending work, releases slots and pages both lists', async (t) => {
  const store = openDatabase(':memory:');
  const { db } = store;
  const env = { NODE_ENV: 'test', CHESS_LEADERBOARD_GAMES: '2', CHESS_LEADERBOARD_MAX_PLIES: '4' };
  const previous = Object.keys(env).map(key => [key, process.env[key]]);
  Object.assign(process.env, env);
  const gate = Promise.withResolvers();
  const service = createLeaderboardService({
    store,
    auth: { requireUser(user) { if (!user) fail(401, 'Login required'); }, limit() {} },
    modelRuntime: { async predict(id, load, fen, legal) { await gate.promise; return legal[0]; } },
    engine: { async chooseMove(board, turn) { return allLegalMoves(board, turn)[0]; } }
  });
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(async () => {
    service.close();
    gate.resolve();
    await delay(30);
    db.close();
  });
  const users = Array.from({ length: 25 }, (_, n) => ({ id: id(n + 1), model: id(n + 101) }));
  const addUser = db.prepare('INSERT INTO users(id,email,password,display_name) VALUES (?,?,?,?)');
  const addModel = db.prepare('INSERT INTO models(id,owner,name,weights,created_at,architecture) VALUES (?,?,?,?,?,?)');
  const addRank = db.prepare('INSERT INTO leaderboard(model_id,rank,joined_at) VALUES (?,?,?)');
  for (const [n, user] of users.entries()) {
    addUser.run(user.id, 'player'+n+'@example.test', '', 'Player '+n);
    addModel.run(user.model, user.id, 'Model '+n, Buffer.alloc(4), n, 'Xiaozu-M');
    addRank.run(user.model, n + 6, n);
  }
  const request = (path, user = users[0], body) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = body ? 'POST' : 'GET';
    return service.handleLeaderboardRoute(req, new URL(path, 'http://localhost'), user);
  };
  const submit = (user, target = 'ai:rookie') => request('/api/leaderboard/challenges', user, { challengerModelId: user.model, defenderModelId: target });
  const queue = (page = 1) => request('/api/leaderboard/queue?page=' + page);
  const list = (page = 1, u = users[0]) => request('/api/leaderboard?page=' + page, u);
  const pages = (page, count, total) => ({ page, pages: count, total, pageSize: 20 });

  const p1 = await list(1, users.at(-1));
  assert.deepEqual(p1.pagination, pages(1, 2, 30));
  assert.equal(p1.myModels[0].page, 2);
  assert.deepEqual(p1.entries.map(x => x.rank), Array.from({ length: 20 }, (_, n) => n + 1));
  assert.deepEqual((await list(2)).entries.map(x => x.rank), Array.from({ length: 10 }, (_, n) => n + 21));
  assert.equal((await list(800)).pagination.page, 2);
  assert.equal((await queue()).items.length, 0);
  await assert.rejects(() => request('/api/leaderboard/queue', null), { status: 401 });

  const insert = db.prepare('INSERT INTO leaderboard_challenges(id,challenger_id,defender_id,challenger_name,defender_name,challenger_owner,defender_owner,challenger_rank_before,defender_rank_before,total_games,status,seed,created_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 22; i++) {
    insert.run(id(i + 300).slice(8), users[0].model, 'ai:rookie', 'History '+i, 'Rookie', users[0].id, 'system:ai', 6, 5, 20, i === 0 ? 'failed' : 'completed', '00', i, i + 1);
  }
  const { challenge: first } = await submit(users[8], users[0].model);
  assert.equal(first.status, 'running');
  assert.equal((await list()).activeChallengeId, first.id);
  await assert.rejects(() => submit(users[0]), { status: 409, code: 'challenge_in_progress' });
  const outcomes = await Promise.allSettled(users.slice(9, 14).map(user => submit(user)));
  assert.equal(outcomes.filter(x => x.status === 'fulfilled').length, 4);
  const rejected = outcomes.find(x => x.status === 'rejected');
  assert.equal(rejected?.reason.status, 503);
  assert.equal(rejected?.reason.code, 'challenge_queue_full');
  const full = await queue();
  assert.deepEqual(full.usage, { capacity: 5, used: 5, running: 1, queued: 4, full: true });
  assert.deepEqual(full.pagination, pages(1, 2, 27));
  assert.equal(full.items.length, 20);
  assert.equal(full.items[0].id, first.id);
  assert.deepEqual(full.items.slice(1, 5).map(x => x.queuePosition), [1, 2, 3, 4]);
  assert.equal(full.items[0].playedGames, 0);
  assert.equal('games' in full.items[0], false);
  const tail = await queue(2);
  assert.equal(tail.items.length, 7);
  assert.equal(tail.items.at(-1).status, 'failed');
  assert.ok(full.items.every(x => !tail.items.some(y => y.id === x.id)));
  assert.equal((await list()).recent[0].status, 'queued');

  gate.resolve();
  const drained = async () => {
    for (let i = 0; i < 200; i++) {
      if (!(await queue()).usage.used) return;
      await delay(10);
    }
    assert.fail('Evaluation did not finish');
  };
  await drained();
  const result = (await request('/api/leaderboard/challenges/' + first.id)).challenge;
  assert.equal(result.status, 'completed');
  assert.equal((await queue()).items.find(x => x.id === first.id).playedGames, result.games.length);
  assert.equal((await list()).activeChallengeId, null);
  assert.ok((await submit(users[0], 'ai:master')).challenge);
  await drained();
});
