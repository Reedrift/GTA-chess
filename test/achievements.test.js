import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { modelFixture, modelUpload } from './xiaozu-fixture.js';

const project = fileURLToPath(new URL('../', import.meta.url));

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

test('achievements auto-unlock, enforce pin rules, and appear on public profile card', { timeout: 25000 }, async (t) => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-ach-test-'));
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
      CHESS_PIKAFISH: ''
    }
  });
  server.stdout.setEncoding('utf8').on('data', (c) => { stdout += c; });
  server.stderr.setEncoding('utf8').on('data', (c) => { stderr += c; });

  let origin;
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    origin = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) break;
    await delay(40);
  }
  assert.ok(origin, `server failed to start: ${stderr}`);

  const guest = client(origin);
  const req = client(origin);
  const friend = client(origin);
  assert.equal((await guest('/api/achievements')).status, 401);

  async function register(cli, email, displayName) {
    assert.equal((await cli('/api/email-code', 'POST', { email })).status, 200);
    const mail = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast((l) => l.includes(`${email}:`));
    const code = mail?.match(/:\s*(\d{6})\s*$/)?.[1];
    const reg = await cli('/api/register', 'POST', { email, displayName, password: 'ach-password-19', code });
    assert.equal(reg.status, 200);
    return reg.data.user.id;
  }

  const userId = await register(req, 'ach-player@example.test', '成就猎人');
  await register(friend, 'ach-friend@example.test', '棋友甲');

  // Initially 0 unlocked
  const initial = await req('/api/achievements');
  assert.equal(initial.status, 200);
  assert.equal(initial.data.catalog.length, 40);
  assert.equal(Object.keys(initial.data.unlocked).length, 0);

  // Cannot pin a locked achievement
  assert.equal((await req('/api/achievements/pinned', 'PATCH', { pinned: ['first_loss'] })).status, 400);

  // Customize riverName -> unlocks custom_style
  assert.equal((await req('/api/profile', 'PATCH', { displayName: '成就猎人', riverName: '臭棋河', pieces: {}, pieceFont: '' })).status, 200);

  // AI room vs rookie resign -> unlocks lose_rookie ONLY (does NOT count toward human-vs-human first_game/first_loss)
  const aiCreated = (await req('/api/rooms', 'POST', { color: 'red', aiLevel: 'rookie' })).data.room;
  assert.equal(aiCreated.status, 'setup');
  const aiRoom = (await req(`/api/rooms/${aiCreated.code}/controller`, 'POST', { kind: 'human', version: aiCreated.version })).data.room;
  assert.equal(aiRoom.status, 'playing');
  assert.equal((await req(`/api/rooms/${aiRoom.code}/move`, 'POST', { from: 54, to: 45, version: aiRoom.version })).status, 200);
  assert.equal((await req(`/api/rooms/${aiRoom.code}/resign`, 'POST', {})).status, 200);

  const afterAiCard = await req(`/api/users/${userId}/card`);
  assert.equal(afterAiCard.status, 200);
  assert.deepEqual(afterAiCard.data.card.stats, { wins: 0, draws: 0, losses: 0 }, 'AI games do not count toward profile card stats');

  const afterAi = await req('/api/achievements');
  assert.ok(afterAi.data.unlocked.lose_rookie);
  assert.equal(afterAi.data.unlocked.first_game, undefined);
  assert.equal(afterAi.data.unlocked.first_loss, undefined);

  // Human-vs-human friend room resign -> unlocks first_game, first_loss, early_resign
  const pvp = (await req('/api/rooms', 'POST', { color: 'red' })).data.room;
  const joined = (await friend(`/api/rooms/${pvp.code}/join`, 'POST', {})).data.room;
  const ready1 = (await req(`/api/rooms/${pvp.code}/controller`, 'POST', { kind: 'human', version: joined.version })).data.room;
  const ready2 = (await friend(`/api/rooms/${pvp.code}/controller`, 'POST', { kind: 'human', version: ready1.version })).data.room;
  assert.equal((await req(`/api/rooms/${pvp.code}/move`, 'POST', { from: 54, to: 45, version: ready2.version })).status, 200);
  assert.equal((await req(`/api/rooms/${pvp.code}/resign`, 'POST', {})).status, 200);

  const afterHumanCard = await req(`/api/users/${userId}/card`);
  assert.equal(afterHumanCard.status, 200);
  assert.deepEqual(afterHumanCard.data.card.stats, { wins: 0, draws: 0, losses: 1 }, 'only human-vs-human games count toward profile card stats');

  // Upload a Xiaozu-M model -> unlocks first_model
  assert.equal((await req('/api/models?name=AchModel', 'POST', modelUpload(await modelFixture()))).status, 200);

  const after = await req('/api/achievements');
  assert.equal(after.status, 200);
  for (const id of ['first_game', 'first_loss', 'early_resign', 'lose_rookie', 'custom_style', 'first_model']) {
    assert.ok(after.data.unlocked[id], `expected achievement ${id} to be unlocked`);
  }
  assert.deepEqual(after.data.progress.losses_30, { current: 1, target: 30 });
  assert.deepEqual(after.data.progress.games_50, { current: 1, target: 50 });
  assert.deepEqual(after.data.progress.loss_streak_8, { current: 1, target: 8 });
  assert.deepEqual(after.data.progress.win_streak_5, { current: 0, target: 5 });
  assert.deepEqual(after.data.progress.first_loss, { current: 1, target: 1 });

  // Reject pinning more than 3
  assert.equal((await req('/api/achievements/pinned', 'PATCH', {
    pinned: ['first_game', 'first_loss', 'early_resign', 'custom_style']
  })).status, 400);

  // Pin 3 unlocked achievements
  const pinnedRes = await req('/api/achievements/pinned', 'PATCH', {
    pinned: ['first_loss', 'lose_rookie', 'first_model']
  });
  assert.equal(pinnedRes.status, 200);
  assert.deepEqual(pinnedRes.data.pinned, ['first_loss', 'lose_rookie', 'first_model']);

  // Profile card exposes the pinned achievements and total completion ratio
  const cardRes = await req(`/api/users/${userId}/card`);
  assert.equal(cardRes.status, 200);
  assert.equal(cardRes.data.card.achievementTotal, 40);
  assert.ok(cardRes.data.card.achievementUnlocked >= 6);
  assert.deepEqual(
    cardRes.data.card.pinnedAchievements.map((a) => a.id),
    ['first_loss', 'lose_rookie', 'first_model']
  );
  assert.equal(cardRes.data.card.pinnedAchievements[0].name, '胜败乃兵家常事');

  // Grandmaster seal cannot be engraved before unlocking all other 34 achievements
  const earlySeal = await req('/api/achievements/seal', 'POST', { seal: '绝世臭棋' });
  assert.equal(earlySeal.status, 403);

  // Unlock all 34 prerequisite achievements in DB -> all_achievements auto-unlocks, seal can be engraved ONCE
  const { DatabaseSync } = await import('node:sqlite');
  const { ACHIEVEMENTS, GRAND_ACHIEVEMENT_ID } = await import('../lib/achievements.mjs');
  const rawDb = new DatabaseSync(path.join(directory, 'chess.sqlite'));
  const ins = rawDb.prepare('INSERT OR IGNORE INTO user_achievements (user_id, achievement_id, unlocked_at) VALUES (?, ?, ?)');
  const now = Date.now();
  for (const a of ACHIEVEMENTS) {
    if (a.id !== GRAND_ACHIEVEMENT_ID) ins.run(userId, a.id, now);
  }
  rawDb.close();

  const fullSnap = await req('/api/achievements');
  assert.equal(fullSnap.status, 200);
  assert.ok(fullSnap.data.unlocked[GRAND_ACHIEVEMENT_ID]);
  assert.equal(fullSnap.data.canSetSeal, true);

  // Invalid length rejected with 400
  assert.equal((await req('/api/achievements/seal', 'POST', { seal: '单' })).status, 400);
  assert.equal((await req('/api/achievements/seal', 'POST', { seal: '超过六个字的印章' })).status, 400);

  // Valid 4-char seal engraved permanently
  const sealed = await req('/api/achievements/seal', 'POST', { seal: '绝世臭棋' });
  assert.equal(sealed.status, 200);
  assert.equal(sealed.data.customSeal, '绝世臭棋');

  // Cannot be changed once engraved
  const reseal = await req('/api/achievements/seal', 'POST', { seal: '再次修改' });
  assert.equal(reseal.status, 409);
  assert.equal(reseal.data.code, 'seal_locked');

  // Appears on public profile card
  const sealedCard = await friend(`/api/users/${userId}/card`);
  assert.equal(sealedCard.status, 200);
  assert.equal(sealedCard.data.card.customSeal, '绝世臭棋');
  assert.equal(sealedCard.data.card.achievementUnlocked, 40);
});
