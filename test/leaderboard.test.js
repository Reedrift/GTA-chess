import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createEngine } from '../engine.mjs';
import { openDatabase } from '../lib/db.mjs';
import { createEconomyService } from '../lib/economy.mjs';
import { modelFixture, modelUpload } from './xiaozu-fixture.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const password = 'leaderboard-test-pass-17';

function client(origin) {
  let cookie;
  return async (route, method = 'GET', body) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    const binary = Buffer.isBuffer(body);
    const multipart = body instanceof FormData;
    if (body !== undefined && !multipart) headers['content-type'] = binary ? 'application/octet-stream' : 'application/json';
    const response = await fetch(origin + route, {
      method,
      headers,
      body: binary || multipart || body === undefined ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
}

test('model leaderboard enrolls, runs red/black challenges, promotes on higher score, and removes deleted models', { timeout: 30000 }, async (t) => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-lb-test-'));
  const mailPath = path.join(directory, 'mail.log');
  let server, rawDb;
  t.after(async () => {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill();
      await closed;
    }
    rawDb?.close();
    await rm(directory, { force: true, recursive: true });
  });

  let stdout = '', stderr = '';
  server = spawn(process.execPath, ['server.mjs'], {
    cwd: project,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      CHESS_DB: path.join(directory, 'chess.sqlite'),
      CHESS_MAIL_LOG: mailPath,
      CHESS_PUBLIC_ORIGIN: '',
      CHESS_SMTP_URL: '',
      CHESS_PIKAFISH: '',
      CHESS_LEADERBOARD_GAMES: '4',
      CHESS_LEADERBOARD_MAX_PLIES: '16'
    }
  });
  server.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  server.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });

  let origin;
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    origin = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) break;
    await delay(40);
  }
  assert.ok(origin, `server failed to start: ${stderr}`);

  const jsAsset = await fetch(origin + '/js/leaderboard.js', { signal: AbortSignal.timeout(3000) });
  assert.equal(jsAsset.status, 200);
  assert.match(jsAsset.headers.get('content-type') || '', /^text\/javascript/i);

  const guest = client(origin);
  const alice = client(origin);
  const bob = client(origin);

  assert.equal((await guest('/api/leaderboard')).status, 401);

  async function register(req, email, displayName) {
    assert.equal((await req('/api/email-code', 'POST', { email })).status, 200);
    const mail = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast((l) => l.includes(`${email}:`));
    const code = mail?.match(/:\s*(\d{6})\s*$/)?.[1];
    assert.ok(code);
    const res = await req('/api/register', 'POST', { email, displayName, password, code });
    assert.equal(res.status, 200);
    return res.data.user;
  }

  const aliceUser = await register(alice, 'alice-lb@example.test', '棋手甲');
  const bobUser = await register(bob, 'bob-lb@example.test', '棋手乙');

  const weights = await modelFixture();
  const m1 = (await alice('/api/models?name=ModelA', 'POST', modelUpload(weights))).data.models[0].id;
  const m2 = (await bob('/api/models?name=ModelB', 'POST', modelUpload(weights))).data.models[0].id;
  const m3 = (await bob('/api/models?name=ModelC', 'POST', modelUpload(weights))).data.models.find((m) => m.name === 'ModelC').id;

  // Built-in default AI bots are seeded at ranks 1..5 with ownerName '-'.
  const initialBoard = await alice('/api/leaderboard');
  assert.equal(initialBoard.status, 200);
  assert.equal(initialBoard.data.challengeFee, 2);
  assert.equal(initialBoard.data.challengeWinBonus, 10);
  const expectedAiIds = ['ai:master', 'ai:provincial', 'ai:dorm', 'ai:park', 'ai:rookie'];
  assert.deepEqual(initialBoard.data.entries.map((e) => [e.rank, e.modelId, e.ownerName, e.isAi]), [
    [1, 'ai:master', '-', true],
    [2, 'ai:provincial', '-', true],
    [3, 'ai:dorm', '-', true],
    [4, 'ai:park', '-', true],
    [5, 'ai:rookie', '-', true]
  ]);

  // Cannot challenge before enrolling.
  assert.equal((await bob('/api/leaderboard/challenges', 'POST', { challengerModelId: m2, defenderModelId: 'ai:rookie' })).status, 409);

  // Enroll m1 (6), m2 (7), m3 (8).
  const b1 = await alice('/api/leaderboard/enroll', 'POST', { modelId: m1 });
  assert.equal(b1.status, 200);
  assert.deepEqual(b1.data.entries.slice(5).map((e) => [e.rank, e.modelId]), [[6, m1]]);

  const b2 = await bob('/api/leaderboard/enroll', 'POST', { modelId: m2 });
  assert.equal(b2.status, 200);
  assert.deepEqual(b2.data.entries.slice(5).map((e) => [e.rank, e.modelId]), [[6, m1], [7, m2]]);

  const b3 = await bob('/api/leaderboard/enroll', 'POST', { modelId: m3 });
  assert.equal(b3.status, 200);
  assert.deepEqual(b3.data.entries.slice(5).map((e) => [e.rank, e.modelId]), [[6, m1], [7, m2], [8, m3]]);

  assert.equal((await alice('/api/leaderboard/withdraw', 'POST', { modelId: m2 })).status, 404);
  const withdrawn = await bob('/api/leaderboard/withdraw', 'POST', { modelId: m2 });
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.data.models.find((model) => model.id === m2).rank, null);
  assert.deepEqual((await bob('/api/leaderboard')).data.entries.slice(5).map((e) => [e.rank, e.modelId]), [[6, m1], [7, m3]]);
  const relisted = await bob('/api/leaderboard/enroll', 'POST', { modelId: m2 });
  assert.equal(relisted.status, 200);
  assert.deepEqual(relisted.data.entries.slice(5).map((e) => [e.rank, e.modelId]), [[6, m1], [7, m3], [8, m2]]);

  // Validation: cannot challenge self or lower rank.
  assert.equal((await bob('/api/leaderboard/challenges', 'POST', { challengerModelId: m2, defenderModelId: m2 })).status, 400);
  assert.equal((await alice('/api/leaderboard/challenges', 'POST', { challengerModelId: m1, defenderModelId: m2 })).status, 409);

  async function waitChallenge(req, challengeId) {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const polled = await req(`/api/leaderboard/challenges/${challengeId}`);
      assert.equal(polled.status, 200);
      if (polled.data.challenge.status === 'completed' || polled.data.challenge.status === 'failed') {
        return polled.data.challenge;
      }
      await delay(100);
    }
    return null;
  }

  // 8 (m3) challenges 6 (m1) for 4 games (2 red + 2 black); costs 2 偷偷币 entry fee.
  const bobBeforeCoins = (await bob('/api/economy')).data.economy.coins;
  const aliceBeforeCoins = (await alice('/api/economy')).data.economy.coins;
  const started = await bob('/api/leaderboard/challenges', 'POST', { challengerModelId: m3, defenderModelId: m1 });
  assert.equal(started.status, 200);
  assert.equal(started.data.challenge.totalGames, 4);
  assert.equal(started.data.economy.coins, bobBeforeCoins - 2);
  assert.equal((await bob('/api/leaderboard/withdraw', 'POST', { modelId: m3 })).status, 409);

  const finalChallenge = await waitChallenge(bob, started.data.challenge.id);
  assert.ok(finalChallenge, `challenge did not finish in time: ${stderr}`);
  assert.equal(finalChallenge.status, 'completed', finalChallenge.error || 'expected completed challenge');
  assert.equal(finalChallenge.games.length, 4);
  assert.deepEqual(finalChallenge.games.map((g) => g.challengerColor), ['red', 'red', 'black', 'black']);

  // Verify 2/1/0 scoring matches games sum.
  const expectedChallengerPts = finalChallenge.games.reduce((s, g) => s + g.challengerPoints, 0);
  const expectedDefenderPts = finalChallenge.games.reduce((s, g) => s + g.defenderPoints, 0);
  assert.equal(finalChallenge.challengerPoints, expectedChallengerPts);
  assert.equal(finalChallenge.defenderPoints, expectedDefenderPts);
  assert.equal(finalChallenge.challengerPoints + finalChallenge.defenderPoints, 8);
  assert.equal(finalChallenge.succeeded, expectedChallengerPts > expectedDefenderPts);

  // Verify challenge coin settlement ledger entries.
  const bobAfterEcon = (await bob('/api/economy')).data.economy;
  const aliceAfterEcon = (await alice('/api/economy')).data.economy;
  assert.ok(bobAfterEcon.ledger.some((r) => r.kind === 'challenge_fee' && r.delta === -2));
  if (finalChallenge.succeeded) {
    assert.ok(bobAfterEcon.ledger.some((r) => r.kind === 'challenge_win' && r.delta === 12));
  } else {
    assert.equal(bobAfterEcon.ledger.some((r) => r.kind === 'challenge_win'), false);
    assert.ok(aliceAfterEcon.ledger.some((r) => r.kind === 'challenge_defend' && r.delta === 5));
    assert.ok(aliceAfterEcon.coins >= aliceBeforeCoins + 5);
  }

  const afterBoard = (await bob('/api/leaderboard')).data.entries;
  if (finalChallenge.succeeded) {
    assert.deepEqual(afterBoard.slice(5).map((e) => [e.rank, e.modelId]), [[6, m3], [7, m1], [8, m2]]);
  } else {
    assert.deepEqual(afterBoard.slice(5).map((e) => [e.rank, e.modelId]), [[6, m1], [7, m3], [8, m2]]);
  }

  // Completed challenges appear in personal match history for both challenger and defender.
  const bobHistory = await bob('/api/history');
  assert.equal(bobHistory.status, 200);
  const bobEntry = bobHistory.data.matches.find((m) => m.kind === 'challenge' && m.challengeId === finalChallenge.id);
  assert.ok(bobEntry);
  assert.equal(bobEntry.model, 'ModelC');
  assert.equal(bobEntry.opponent, 'ModelA');

  const aliceHistory = await alice('/api/history');
  assert.equal(aliceHistory.status, 200);
  const aliceEntry = aliceHistory.data.matches.find((m) => m.kind === 'challenge' && m.challengeId === finalChallenge.id);
  assert.ok(aliceEntry);
  assert.equal(aliceEntry.model, 'ModelA');
  assert.equal(aliceEntry.opponent, 'ModelC');

  // Personal model stats ("我的模型") include completed leaderboard games split by red/black.
  const bobModels = (await bob('/api/models')).data.models;
  const m3Stats = bobModels.find((m) => m.id === m3).stats;
  assert.equal(m3Stats.red.wins + m3Stats.red.draws + m3Stats.red.losses, 2);
  assert.equal(m3Stats.black.wins + m3Stats.black.draws + m3Stats.black.losses, 2);

  const renamedModel = await bob(`/api/models/${m3}`, 'PATCH', { name: 'ModelC renamed' });
  assert.equal(renamedModel.status, 200);
  assert.equal(renamedModel.data.models.find((model) => model.id === m3).name, 'ModelC renamed');
  const renamedBoard = (await alice('/api/leaderboard')).data.entries;
  const renamedEntry = renamedBoard.find((entry) => entry.modelId === m3);
  assert.equal(renamedEntry.rank, afterBoard.find((entry) => entry.modelId === m3).rank);
  assert.equal(renamedEntry.modelName, 'ModelC renamed');
  const renamedStats = (await bob('/api/models')).data.models.find((model) => model.id === m3).stats;
  assert.deepEqual(renamedStats, m3Stats);

  // User model can challenge built-in default AI (ai:rookie).
  const aiStarted = await alice('/api/leaderboard/challenges', 'POST', { challengerModelId: m1, defenderModelId: 'ai:rookie' });
  assert.equal(aiStarted.status, 200);
  const aiFinal = await waitChallenge(alice, aiStarted.data.challenge.id);
  assert.ok(aiFinal, `AI challenge did not finish in time: ${stderr}`);
  assert.equal(aiFinal.status, 'completed', aiFinal.error || 'expected completed AI challenge');
  assert.equal(aiFinal.games.length, 4);
  assert.equal(aiFinal.defenderName, '三轮霞');

  // Public player profile card exposes safe public identity + ranked models, never private fields.
  assert.equal((await guest(`/api/users/${bobUser.id}/card`)).status, 401);
  const bobCardRes = await alice(`/api/users/${bobUser.id}/card`);
  assert.equal(bobCardRes.status, 200);
  const bobCard = bobCardRes.data.card;
  assert.equal(bobCard.displayName, '棋手乙');
  assert.equal('email' in bobCard, false);
  assert.equal('password' in bobCard, false);
  assert.equal(bobCard.rankedCount, 2);
  assert.ok(Number.isInteger(bobCard.bestRank));
  assert.equal(bobCard.rankedModels.length, 2);
  assert.equal((await alice('/api/users/00000000000000000000000000000000/card')).status, 404);

  // Deleting a ranked model removes its rank but preserves completed challenge history and replay.
  const delRes = await bob(`/api/models/${m3}`, 'DELETE');
  assert.equal(delRes.status, 200);
  const compacted = (await alice('/api/leaderboard')).data.entries;
  assert.equal(compacted.length, expectedAiIds.length + 2);
  assert.deepEqual(compacted.map((e) => e.rank), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(compacted.some((e) => e.modelId === m3), false);
  assert.equal((await bob('/api/models')).data.models.some((model) => model.id === m3), false);
  const retainedChallenge = await bob(`/api/leaderboard/challenges/${finalChallenge.id}`);
  assert.equal(retainedChallenge.status, 200);
  assert.equal(retainedChallenge.data.challenge.status, 'completed');
  assert.deepEqual(retainedChallenge.data.challenge.games, finalChallenge.games);
  const retainedHistory = await bob('/api/history');
  assert.ok(retainedHistory.data.matches.some((match) => match.kind === 'challenge' && match.challengeId === finalChallenge.id));

  // Verify insufficient coins rejects challenge with 409.
  const poor = client(origin);
  await register(poor, 'poor-lb@example.test', '穷棋手');
  const pm = (await poor('/api/models?name=PoorM', 'POST', modelUpload(weights))).data.models[0].id;
  const pm2 = (await poor('/api/models?name=PoorM2', 'POST', modelUpload(weights))).data.models.find((m) => m.name === 'PoorM2').id;
  assert.equal((await poor('/api/leaderboard/enroll', 'POST', { modelId: pm })).status, 200);
  assert.equal((await poor('/api/leaderboard/enroll', 'POST', { modelId: pm2 })).status, 200);
  // Sync existing rewards, then set balance below the 2-coin ticket.
  assert.equal((await poor('/api/economy')).status, 200);
  const { DatabaseSync } = await import('node:sqlite');
  rawDb = new DatabaseSync(path.join(directory, 'chess.sqlite'));
  rawDb.prepare("UPDATE users SET coins = 1 WHERE email = 'poor-lb@example.test'").run();
  const poorAttempt = await poor('/api/leaderboard/challenges', 'POST', { challengerModelId: pm, defenderModelId: 'ai:rookie' });
  assert.equal(poorAttempt.status, 409);
  assert.equal(poorAttempt.data.code, 'insufficient_coins');

  const downAttempt = await poor('/api/leaderboard/challenges', 'POST', { challengerModelId: pm, defenderModelId: pm2 });
  assert.equal(downAttempt.status, 409);
  assert.notEqual(downAttempt.data.code, 'insufficient_coins');
  const ownAttempt = await poor('/api/leaderboard/challenges', 'POST', { challengerModelId: pm2, defenderModelId: pm });
  assert.equal(ownAttempt.status, 200);
  assert.equal(ownAttempt.data.economy.coins, 1);
  const ownId = ownAttempt.data.challenge.id;
  assert.equal((await waitChallenge(poor, ownId))?.status, 'completed');
  assert.equal((await poor('/api/economy')).data.economy.coins, 1);
  assert.equal(rawDb.prepare('SELECT count(*) AS count FROM coin_ledger WHERE ref_id=?').get(ownId).count, 0);
});

test('challenge settlement uses the paid ticket for winnings, refunds and the daily bonus cap', (t) => {
  const store = openDatabase(':memory:');
  const { db } = store;
  t.after(() => db.close());
  const economy = createEconomyService({ store });
  const now = Date.now();
  const insertUser = db.prepare('INSERT INTO users (id, email, password, display_name, coins) VALUES (?, ?, ?, ?, 50)');
  for (const id of ['challenger', 'defender']) insertUser.run(id, `${id}@example.test`, 'unused', id);
  const addLedger = db.prepare("INSERT INTO coin_ledger (user_id, delta, kind, ref_id, note, created_at) VALUES ('challenger', ?, ?, ?, '', ?)");
  const balance = (id) => db.prepare('SELECT coins FROM users WHERE id=?').get(id).coins;
  function settle(challengeId, succeeded, defenderOwner = 'defender', defenderId = 'model-b') {
    return economy.settleChallengeInTx({
      challengeId, challengerOwner: 'challenger', defenderOwner,
      challengerName: 'Model A', defenderName: 'Model B', defenderId, succeeded, now
    });
  }

  const pay = (id) => assert.equal(economy.debitChallengeEntryInTx('challenger', id, 'Model B', now), true);
  pay('win');
  assert.deepEqual(settle('win', true), { challengerPayout: 12, defenderPayout: 0 });
  assert.equal(balance('challenger'), 60);

  pay('loss');
  assert.deepEqual(settle('loss', false), { challengerPayout: 0, defenderPayout: 5 });
  assert.equal(balance('challenger'), 58);

  assert.deepEqual(settle('same-owner', true, 'challenger'), { challengerPayout: 0, defenderPayout: 0 });
  assert.equal(economy.refundChallengeEntry('challenger', 'same-owner', 'Model B', now), 0);
  addLedger.run(-10, 'challenge_fee', 'old-same-owner', now);
  assert.deepEqual(settle('old-same-owner', false, 'challenger'), { challengerPayout: 10, defenderPayout: 0 });
  addLedger.run(-10, 'challenge_fee', 'old-aborted', now);
  assert.equal(economy.refundChallengeEntry('challenger', 'old-aborted', 'Model B', now), 10);
  assert.equal(economy.refundChallengeEntry('challenger', 'old-aborted', 'Model B', now), 0);

  // Today's old win was worth 10 net, so 10 of the 30-coin limit still remains.
  addLedger.run(-10, 'challenge_fee', 'old-win', now);
  addLedger.run(20, 'challenge_win', 'old-win', now);
  pay('last-bonus');
  assert.deepEqual(settle('last-bonus', true, 'system:ai', 'ai:rookie'), { challengerPayout: 12, defenderPayout: 0 });
  pay('capped');
  assert.deepEqual(settle('capped', true, 'system:ai', 'ai:park'), { challengerPayout: 2, defenderPayout: 0 });
});

test('Pikafish engine pool enforces the 4-core cap', () => {
  const capped = createEngine({ maxCores: 16, threads: 1 });
  assert.equal(capped.maxCores, 4);
  assert.equal(capped.poolSize, 4);
  capped.close();

  const twoThread = createEngine({ maxCores: 4, threads: 2 });
  assert.equal(twoThread.maxCores, 4);
  assert.equal(twoThread.poolSize, 2);
  twoThread.close();
});
