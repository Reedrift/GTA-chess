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
  assert.equal(initial.data.catalog.length, 38);
  assert.equal(Object.keys(initial.data.unlocked).length, 0);

  // Cannot pin a locked achievement
  assert.equal((await req('/api/achievements/pinned', 'PATCH', { pinned: ['revenge_win'] })).status, 400);

  // AI room vs rookie resign -> does NOT count toward human-vs-human games_50 / friends_5 / stats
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
  assert.equal(afterAi.data.progress.games_50.current, 0);
  assert.equal(afterAi.data.progress.friends_5.current, 0);

  // Human-vs-human game 1: user resigns (loss) -> does not unlock revenge_win yet
  const pvp1 = (await req('/api/rooms', 'POST', { color: 'red' })).data.room;
  const joined1 = (await friend(`/api/rooms/${pvp1.code}/join`, 'POST', {})).data.room;
  const ready1a = (await req(`/api/rooms/${pvp1.code}/controller`, 'POST', { kind: 'human', version: joined1.version })).data.room;
  const ready1b = (await friend(`/api/rooms/${pvp1.code}/controller`, 'POST', { kind: 'human', version: ready1a.version })).data.room;
  assert.equal((await req(`/api/rooms/${pvp1.code}/move`, 'POST', { from: 54, to: 45, version: ready1b.version })).status, 200);
  assert.equal((await req(`/api/rooms/${pvp1.code}/resign`, 'POST', {})).status, 200);

  // Human-vs-human game 2 (20-coin wager): friend resigns -> user wins -> unlocks revenge_win, high_wager_win, no_major_loss!
  const pvp2 = (await req('/api/rooms', 'POST', { color: 'red', wager: 20 })).data.room;
  const joined2 = (await friend(`/api/rooms/${pvp2.code}/join`, 'POST', {})).data.room;
  const ready2a = (await req(`/api/rooms/${pvp2.code}/controller`, 'POST', { kind: 'human', version: joined2.version })).data.room;
  const ready2b = (await friend(`/api/rooms/${pvp2.code}/controller`, 'POST', { kind: 'human', version: ready2a.version })).data.room;
  const m2a = (await req(`/api/rooms/${pvp2.code}/move`, 'POST', { from: 54, to: 45, version: ready2b.version })).data.room;
  assert.equal((await friend(`/api/rooms/${pvp2.code}/move`, 'POST', { from: 27, to: 36, version: m2a.version })).status, 200);
  assert.equal((await friend(`/api/rooms/${pvp2.code}/resign`, 'POST', {})).status, 200);

  // Human-vs-human game 3: agreed draw -> unlocks long_game (棋逢对手)
  const pvp3 = (await req('/api/rooms', 'POST', { color: 'red' })).data.room;
  const joined3 = (await friend(`/api/rooms/${pvp3.code}/join`, 'POST', {})).data.room;
  const ready3a = (await req(`/api/rooms/${pvp3.code}/controller`, 'POST', { kind: 'human', version: joined3.version })).data.room;
  const ready3b = (await friend(`/api/rooms/${pvp3.code}/controller`, 'POST', { kind: 'human', version: ready3a.version })).data.room;
  const m3 = (await req(`/api/rooms/${pvp3.code}/move`, 'POST', { from: 54, to: 45, version: ready3b.version })).data.room;
  const offer3 = await req(`/api/rooms/${pvp3.code}/draw`, 'POST', { action: 'request', version: m3.version });
  assert.equal(offer3.status, 200);
  assert.equal((await friend(`/api/rooms/${pvp3.code}/draw`, 'POST', { action: 'accept', version: offer3.data.room.version })).status, 200);

  const afterHumanCard = await req(`/api/users/${userId}/card`);
  assert.equal(afterHumanCard.status, 200);
  assert.deepEqual(afterHumanCard.data.card.stats, { wins: 1, draws: 1, losses: 1 }, 'only human-vs-human games count toward profile card stats');

  // Seed tactical classic checkmate room + entertainment room in DB to verify new tactical & jujutsu achievements
  const { DatabaseSync } = await import('node:sqlite');
  const { ACHIEVEMENTS, GRAND_ACHIEVEMENT_ID, GRAND_UNLOCK_TARGET } = await import('../lib/achievements.mjs');
  const rawDb = new DatabaseSync(path.join(directory, 'chess.sqlite'));
  const friendId = rawDb.prepare("SELECT id FROM users WHERE display_name = '棋友甲'").get().id;
  const tacBoard = Array(90).fill(null);
  tacBoard[4] = { color: 'black', type: 'k' }; // (0,4)
  tacBoard[84] = { color: 'red', type: 'k' };  // (9,3) -> wait: 9*9+3 = 84!
  tacBoard[13] = { color: 'red', type: 'c' };  // (1,4) cannon checking black king, no red rooks on board!
  const tacState = {
    mode: 'classic',
    board: tacBoard,
    turn: 'black',
    winner: 'red',
    reason: 'checkmate',
    controllers: { red: { kind: 'human' }, black: { kind: 'human' } },
    history: [
      { color: 'black', from: 0, to: 9, captured: { color: 'red', type: 'r' }, check: false },
      { color: 'red', from: 22, to: 13, captured: null, check: true },
      { color: 'black', from: 3, to: 4, captured: null, check: false },
      { color: 'red', from: 22, to: 13, captured: null, check: true },
      { color: 'black', from: 5, to: 4, captured: null, check: false },
      { color: 'red', from: 22, to: 13, captured: null, check: true }
    ]
  };
  const jjState = {
    mode: 'jujutsu',
    board: tacBoard,
    turn: 'black',
    winner: 'red',
    reason: 'checkmate',
    controllers: { red: { kind: 'human' }, black: { kind: 'human' } },
    jujutsu: {
      used: { red: ['todo', 'geto', 'sukuna', 'miwa'], black: ['panda'] },
      getoUses: { red: 1, black: 0 }
    },
    history: [
      { color: 'red', cardId: 'sukuna', captured: { color: 'black', type: 'p' }, additionalCaptures: [{ index: 12, piece: { color: 'black', type: 'n' } }] },
      { color: 'red', cardId: 'todo', captured: null },
      { color: 'red', from: 22, to: 13, captured: null, check: true }
    ]
  };
  const jjNoCardState = {
    mode: 'jujutsu',
    board: tacBoard,
    turn: 'black',
    winner: 'red',
    reason: 'resigned',
    controllers: { red: { kind: 'human' }, black: { kind: 'human' } },
    jujutsu: { used: { red: [], black: ['panda', 'miwa'] }, getoUses: { red: 0, black: 0 } },
    history: [
      { color: 'black', cardId: 'panda' },
      { color: 'black', cardId: 'miwa' }
    ]
  };
  const nowSeed = Date.now() + 5000;
  const insRoom = rawDb.prepare('INSERT INTO rooms (code, red_id, black_id, state, version, finished_at) VALUES (?, ?, ?, ?, 1, ?)');
  insRoom.run('TAC001', userId, friendId, JSON.stringify(tacState), nowSeed);
  insRoom.run('JUJ001', userId, friendId, JSON.stringify(jjState), nowSeed + 1);
  insRoom.run('JUJ002', userId, friendId, JSON.stringify(jjNoCardState), nowSeed + 2);
  rawDb.prepare('UPDATE users SET checkin_streak = 7 WHERE id = ?').run(userId);
  rawDb.close();

  const after = await req('/api/achievements');
  assert.equal(after.status, 200);
  for (const id of [
    'revenge_win', 'high_wager_win', 'no_major_loss', 'long_game', 'checkin_streak_7',
    'check_streak_mate', 'face_to_face_mate', 'no_rook_mate', 'underdog_mate', 'cannon_mate', 'fast_mate',
    'jj_first_win', 'jj_full_hand_win', 'jj_sukuna_multi', 'jj_geto_promote_win', 'jj_card_turn_mate', 'jj_no_card_win'
  ]) {
    assert.ok(after.data.unlocked[id], `expected achievement ${id} to be unlocked`);
  }
  assert.deepEqual(after.data.progress.games_50, { current: 4, target: 25 });
  assert.deepEqual(after.data.progress.friends_5, { current: 1, target: 4 });
  assert.deepEqual(after.data.progress.win_streak_5, { current: 1, target: 4 });

  // Reject pinning more than 3
  assert.equal((await req('/api/achievements/pinned', 'PATCH', {
    pinned: ['revenge_win', 'high_wager_win', 'no_major_loss', 'long_game']
  })).status, 400);

  // Pin 3 unlocked achievements
  const pinnedRes = await req('/api/achievements/pinned', 'PATCH', {
    pinned: ['revenge_win', 'face_to_face_mate', 'jj_no_card_win']
  });
  assert.equal(pinnedRes.status, 200);
  assert.deepEqual(pinnedRes.data.pinned, ['revenge_win', 'face_to_face_mate', 'jj_no_card_win']);

  // Profile card exposes the pinned achievements and total completion ratio
  const cardRes = await req(`/api/users/${userId}/card`);
  assert.equal(cardRes.status, 200);
  assert.equal(cardRes.data.card.achievementTotal, 38);
  assert.ok(cardRes.data.card.achievementUnlocked >= 17);
  assert.deepEqual(
    cardRes.data.card.pinnedAchievements.map((a) => a.id),
    ['revenge_win', 'face_to_face_mate', 'jj_no_card_win']
  );
  assert.equal(cardRes.data.card.pinnedAchievements[0].name, '君子报仇');

  // Grandmaster seal cannot be engraved before unlocking 32 prerequisite achievements
  const earlySeal = await req('/api/achievements/seal', 'POST', { seal: '绝世臭棋' });
  assert.equal(earlySeal.status, 403);

  // Unlock up to 31 prerequisites -> still locked; unlock 32nd -> all_achievements auto-unlocks!
  const rawDb2 = new DatabaseSync(path.join(directory, 'chess.sqlite'));
  const ins = rawDb2.prepare('INSERT OR IGNORE INTO user_achievements (user_id, achievement_id, unlocked_at) VALUES (?, ?, ?)');
  const already = new Set(Object.keys(after.data.unlocked));
  const remaining = ACHIEVEMENTS.filter((a) => a.id !== GRAND_ACHIEVEMENT_ID && !already.has(a.id));
  const needTo31 = Math.max(0, GRAND_UNLOCK_TARGET - 1 - already.size);
  const now = Date.now();
  for (const a of remaining.slice(0, needTo31)) ins.run(userId, a.id, now);
  rawDb2.close();

  const at31 = await req('/api/achievements');
  assert.equal(at31.data.unlocked[GRAND_ACHIEVEMENT_ID], undefined, '31 achievements must not unlock grandmaster');
  assert.equal(at31.data.canSetSeal, false);

  const rawDb3 = new DatabaseSync(path.join(directory, 'chess.sqlite'));
  rawDb3.prepare('INSERT OR IGNORE INTO user_achievements (user_id, achievement_id, unlocked_at) VALUES (?, ?, ?)')
    .run(userId, remaining[needTo31].id, now);
  rawDb3.close();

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
  assert.equal(sealedCard.data.card.achievementUnlocked, 33);
});
