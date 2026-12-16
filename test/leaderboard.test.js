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
import { modelFixture } from './xiaozu-fixture.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const password = 'leaderboard-test-pass-17';

function client(origin) {
  let cookie;
  return async (route, method = 'GET', body) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    const binary = Buffer.isBuffer(body);
    if (body !== undefined) headers['content-type'] = binary ? 'application/octet-stream' : 'application/json';
    const response = await fetch(origin + route, {
      method,
      headers,
      body: binary || body === undefined ? body : JSON.stringify(body),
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
  let server;
  t.after(async () => {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill();
      await closed;
    }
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
  const m1 = (await alice('/api/models?name=ModelA', 'POST', weights)).data.models[0].id;
  const m2 = (await bob('/api/models?name=ModelB', 'POST', weights)).data.models[0].id;
  const m3 = (await bob('/api/models?name=ModelC', 'POST', weights)).data.models.find((m) => m.name === 'ModelC').id;

  // Built-in default AI bots are seeded at ranks 1..5 with ownerName '-'.
  const initialBoard = await alice('/api/leaderboard');
  assert.equal(initialBoard.status, 200);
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

  // 8 (m3) challenges 6 (m1) for 4 games (2 red + 2 black); costs 10 偷偷币 entry fee.
  const bobBeforeCoins = (await bob('/api/economy')).data.economy.coins;
  const aliceBeforeCoins = (await alice('/api/economy')).data.economy.coins;
  const started = await bob('/api/leaderboard/challenges', 'POST', { challengerModelId: m3, defenderModelId: m1 });
  assert.equal(started.status, 200);
  assert.equal(started.data.challenge.totalGames, 4);
  assert.equal(started.data.economy.coins, bobBeforeCoins - 10);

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
  assert.ok(bobAfterEcon.ledger.some((r) => r.kind === 'challenge_fee' && r.delta === -10));
  if (finalChallenge.succeeded) {
    assert.ok(bobAfterEcon.ledger.some((r) => r.kind === 'challenge_win' && r.delta === 20));
  } else {
    assert.ok(aliceAfterEcon.ledger.some((r) => r.kind === 'challenge_defend' && r.delta === 5));
    assert.ok(aliceAfterEcon.coins >= aliceBeforeCoins + 5);
  }

  const afterBoard = (await bob('/api/leaderboard')).data.entries;
  if (finalChallenge.succeeded) {
    assert.deepEqual(afterBoard.slice(5).map((e) => [e.rank, e.modelId]), [[6, m3], [7, m1], [8, m2]]);
  } else {
    assert.deepEqual(afterBoard.slice(5).map((e) => [e.rank, e.modelId]), [[6, m1], [7, m2], [8, m3]]);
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

  // Deleting a ranked model automatically removes it from the leaderboard and compacts ranks.
  const delRes = await bob(`/api/models/${m2}`, 'DELETE');
  assert.equal(delRes.status, 200);
  const compacted = (await alice('/api/leaderboard')).data.entries;
  assert.equal(compacted.length, expectedAiIds.length + 2);
  assert.deepEqual(compacted.map((e) => e.rank), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(compacted.some((e) => e.modelId === m2), false);

  // Verify insufficient coins rejects challenge with 409.
  const poor = client(origin);
  await register(poor, 'poor-lb@example.test', '穷棋手');
  const pm = (await poor('/api/models?name=PoorM', 'POST', weights)).data.models[0].id;
  await poor('/api/leaderboard/enroll', 'POST', { modelId: pm });
  // Sync welcome + first_model achievement coins first, then set balance below 10.
  assert.equal((await poor('/api/economy')).status, 200);
  const { DatabaseSync } = await import('node:sqlite');
  const rawDb = new DatabaseSync(path.join(directory, 'chess.sqlite'));
  rawDb.prepare("UPDATE users SET coins = 5 WHERE email = 'poor-lb@example.test'").run();
  rawDb.close();
  const poorAttempt = await poor('/api/leaderboard/challenges', 'POST', { challengerModelId: pm, defenderModelId: 'ai:rookie' });
  assert.equal(poorAttempt.status, 409);
  assert.equal(poorAttempt.data.code, 'insufficient_coins');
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
