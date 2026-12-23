import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));

function client(origin) {
  let cookie;
  return async (route, method = 'GET', body, binaryType) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    const isBuf = Buffer.isBuffer(body);
    if (body !== undefined) headers['content-type'] = isBuf ? (binaryType || 'application/octet-stream') : 'application/json';
    const response = await fetch(origin + route, {
      method,
      headers,
      body: body === undefined ? undefined : isBuf ? body : JSON.stringify(body),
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
  const send = await call('/api/email-code', 'POST', { email });
  assert.equal(send.status, 200);
  const mail = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast((l) => l.includes(`${email}:`));
  const code = mail?.match(/:\s*(\d{6})\s*$/)?.[1];
  assert.ok(code, `missing verification code for ${email}`);
  const reg = await call('/api/register', 'POST', {
    email,
    displayName,
    password: 'password123',
    code
  });
  assert.equal(reg.status, 200);
  return reg.data.user;
}

test('economy check-in, achievement rewards, shop purchase/equip, and room emotes work end-to-end', { timeout: 25000 }, async (t) => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-econ-test-'));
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

  const emotesDir = path.join(directory, 'private-emotes');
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
      CHESS_EMOTES_DIR: emotesDir,
      CHESS_PUBLIC_ORIGIN: '',
      CHESS_SMTP_URL: '',
      CHESS_PIKAFISH: ''
    }
  });
  server.stdout.setEncoding('utf8').on('data', (c) => { stdout += c; });
  server.stderr.setEncoding('utf8').on('data', (c) => { stderr += c; });

  let origin;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (match) { origin = match[0]; break; }
    if (server.exitCode !== null) throw new Error(`server exited early: ${stderr}`);
    await delay(50);
  }
  assert.ok(origin, `server did not report origin: ${stderr}`);

  const alice = client(origin);
  const bob = client(origin);

  const userA = await registerUser(alice, mailPath, 'alice@example.com', '爱丽丝');
  const userB = await registerUser(bob, mailPath, 'bob@example.com', '鲍勃');

  // 1. Starter coins = 100, not checked in yet
  assert.equal(userA.economy.coins, 100);
  assert.equal(userA.economy.checkedInToday, false);

  // 2. Daily check-in grants +10 and rejects duplicate check-in with 409
  const ci1 = await alice('/api/economy/checkin', 'POST', {});
  assert.equal(ci1.status, 200);
  assert.equal(ci1.data.reward, 10);
  assert.equal(ci1.data.economy.coins, 110);
  assert.equal(ci1.data.economy.checkedInToday, true);
  assert.equal(ci1.data.economy.checkinStreak, 1);

  const ci2 = await alice('/api/economy/checkin', 'POST', {});
  assert.equal(ci2.status, 409);

  // 3. Removed board themes fail with 400
  const removedThemeBuy = await alice('/api/economy/buy', 'POST', { itemType: 'theme', itemId: 'celadon' });
  assert.equal(removedThemeBuy.status, 400);

  // 4. Completing a 7-day check-in streak unlocks checkin_streak_7 achievement (+40 coins -> 150)
  const dbStreak = new DatabaseSync(path.join(directory, 'chess.sqlite'));
  dbStreak.prepare('UPDATE users SET checkin_streak = 7 WHERE id = ?').run(userA.id);
  dbStreak.close();

  const econAfterAch = await alice('/api/economy');
  assert.equal(econAfterAch.status, 200);
  assert.equal(econAfterAch.data.economy.coins, 150);
  assert.ok(econAfterAch.data.economy.ledger.some((e) => e.kind === 'achievement' && e.delta === 40));

  // 5. Room emotes: free emote works without bumping room.version; unowned emote returns 403; cooldown returns 429
  const created = await alice('/api/rooms', 'POST', { color: 'red' });
  assert.equal(created.status, 200);
  const code = created.data.room.code;
  const joinB = await bob(`/api/rooms/${code}/join`, 'POST', {});
  assert.equal(joinB.status, 200);
  const versionBefore = joinB.data.room.version;

  // Unowned emote rejected with 403
  const unownedEmote = await alice(`/api/rooms/${code}/emote`, 'POST', { emoteId: 'golden_cup' });
  assert.equal(unownedEmote.status, 403);

  // Free emote succeeds and does NOT bump room.version
  const freeEmote = await alice(`/api/rooms/${code}/emote`, 'POST', { emoteId: 'salute' });
  assert.equal(freeEmote.status, 200);
  assert.equal(freeEmote.data.emote.id, 'salute');
  assert.equal(freeEmote.data.emote.color, 'red');
  assert.equal(freeEmote.data.room.version, versionBefore);

  // Opponent sees the emote when polling GET /api/rooms/:code
  const pollB = await bob(`/api/rooms/${code}`);
  assert.equal(pollB.status, 200);
  assert.equal(pollB.data.room.emote.id, 'salute');
  assert.equal(pollB.data.room.emote.color, 'red');
  assert.equal(pollB.data.room.version, versionBefore);

  // Immediate repeat triggers 429 cooldown
  const rapidEmote = await alice(`/api/rooms/${code}/emote`, 'POST', { emoteId: 'nice' });
  assert.equal(rapidEmote.status, 429);

  // Opponent (Bob) has his own independent cooldown and can send right away
  const bobEmote = await bob(`/api/rooms/${code}/emote`, 'POST', { emoteId: 'think' });
  assert.equal(bobEmote.status, 200);
  assert.equal(bobEmote.data.emote.color, 'black');
  assert.ok(userB.id);

  // 6. Check the catalogue, then buy an emote and two fixed-price custom slots
  assert.equal(econAfterAch.data.economy.themes, undefined);
  const catalogue = econAfterAch.data.economy.emotes;
  assert.equal(catalogue.length, 11);
  assert.equal(catalogue.filter(e => e.price === 0).length, 3);
  const paidPrices = catalogue.filter(e => e.price > 0).map(e => e.price);
  assert.equal(Math.min(...paidPrices), 50);
  assert.equal(Math.max(...paidPrices), 100);
  assert.equal(econAfterAch.data.economy.customSlotCount, 0);
  assert.equal(econAfterAch.data.economy.nextSlotPrice, 50);
  const dbPath = path.join(directory, 'chess.sqlite');
  const testDb = new DatabaseSync(dbPath);
  testDb.prepare('UPDATE users SET coins = 150 WHERE id = ?').run(userA.id);
  testDb.close();

  const buyEmote = await alice('/api/economy/buy', 'POST', { itemType: 'emote', itemId: 'sweat' });
  assert.equal(buyEmote.status, 200);
  assert.equal(buyEmote.data.economy.coins, 100);

  const buyEmoteAgain = await alice('/api/economy/buy', 'POST', { itemType: 'emote', itemId: 'sweat' });
  assert.equal(buyEmoteAgain.status, 409);

  // Upload to locked slot 1 fails with 403
  const tinyGif = Buffer.from('47494638396101000100800000ffffff0000002c00000000010001000002024401003b', 'hex');
  const lockedUpload = await alice('/api/custom-emotes/1?label=冲呀', 'POST', tinyGif, 'image/gif');
  assert.equal(lockedUpload.status, 403);

  // Both custom slots cost 50 coins; the next quoted price stays the same.
  const buySlot1 = await alice('/api/economy/buy', 'POST', { itemType: 'slot', itemId: 'next' });
  assert.equal(buySlot1.status, 200);
  assert.equal(buySlot1.data.economy.customSlotCount, 1);
  assert.equal(buySlot1.data.economy.nextSlotPrice, 50);
  assert.equal(buySlot1.data.economy.coins, 50);

  const buySlot2 = await alice('/api/economy/buy', 'POST', { itemType: 'slot', itemId: 'next' });
  assert.equal(buySlot2.status, 200);
  assert.equal(buySlot2.data.economy.customSlotCount, 2);
  assert.equal(buySlot2.data.economy.nextSlotPrice, 50);
  assert.equal(buySlot2.data.economy.coins, 0);

  const tooPoor = await alice('/api/economy/buy', 'POST', { itemType: 'emote', itemId: 'golden_cup' });
  assert.equal(tooPoor.status, 409);
  const buyGoldenCup = await bob('/api/economy/buy', 'POST', { itemType: 'emote', itemId: 'golden_cup' });
  assert.equal(buyGoldenCup.status, 200);
  assert.equal(buyGoldenCup.data.economy.coins, 0);

  const uploaded = await alice('/api/custom-emotes/2?label=%E5%86%B2%E5%91%80', 'POST', tinyGif, 'image/gif');
  assert.equal(uploaded.status, 200);
  assert.equal(uploaded.data.customEmote.label, '冲呀');
  const relabeled = await alice('/api/custom-emotes/2', 'PATCH', { label: '无辜' });
  assert.equal(relabeled.status, 200);
  assert.equal(relabeled.data.economy.customEmotes.find(c => c.slot === 2)?.label, '无辜');

  const hideEmote = await alice('/api/economy/emotes', 'PATCH', { emoteId: 'think', enabled: false });
  assert.equal(hideEmote.status, 200);
  assert.ok(hideEmote.data.hiddenEmotes.includes('think'));
  const showEmote = await alice('/api/economy/emotes', 'PATCH', { emoteId: 'think', enabled: true });
  assert.equal(showEmote.status, 200);
  assert.ok(!showEmote.data.hiddenEmotes.includes('think'));

  const fetchedByBob = await bob(uploaded.data.customEmote.url);
  assert.equal(fetchedByBob.status, 200);
  assert.equal(fetchedByBob.contentType, 'image/gif');
  assert.ok(Buffer.isBuffer(fetchedByBob.data) && fetchedByBob.data.equals(tinyGif));

  const room2 = await alice('/api/rooms', 'POST', { color: 'red' });
  assert.equal(room2.status, 200);
  const customSent = await alice(`/api/rooms/${room2.data.room.code}/emote`, 'POST', { emoteId: 'custom:2' });
  assert.equal(customSent.status, 200);
  assert.equal(customSent.data.emote.customUrl, uploaded.data.customEmote.url);
  assert.equal(customSent.data.emote.label, '无辜');

  const delCustom = await alice('/api/custom-emotes/2', 'DELETE');
  assert.equal(delCustom.status, 200);
  assert.equal(delCustom.data.economy.customEmotes.length, 0);

  // 7. Scheme A private emote override directory (supports animated GIF)
  const { mkdir } = await import('node:fs/promises');
  await mkdir(emotesDir, { recursive: true });
  await writeFile(path.join(emotesDir, 'salute.gif'), tinyGif);
  const econOverride = await alice('/api/economy');
  assert.equal(econOverride.data.economy.emoteOverrides.salute, '/assets/emotes/salute');
  const overridden = await alice('/assets/emotes/salute');
  assert.equal(overridden.status, 200);
  assert.equal(overridden.contentType, 'image/gif');
  assert.ok(Buffer.isBuffer(overridden.data) && overridden.data.equals(tinyGif));

  // 8. Friend-room wager match (彩头局): escrow on join, winner takes 2x, draw refunds both, insufficient coins rejected
  const poorWager = await alice('/api/rooms', 'POST', { color: 'red', wager: 10 });
  assert.equal(poorWager.status, 409);
  assert.equal(poorWager.data.code, 'insufficient_coins');

  const dbWager = new DatabaseSync(dbPath);
  dbWager.prepare('UPDATE users SET coins = 50 WHERE id = ?').run(userA.id);
  dbWager.prepare('UPDATE users SET coins = 50 WHERE id = ?').run(userB.id);
  dbWager.close();

  const wagerRoom = await alice('/api/rooms', 'POST', { color: 'red', wager: 10 });
  assert.equal(wagerRoom.status, 200);
  assert.equal(wagerRoom.data.room.wager, 10);
  assert.equal(wagerRoom.data.room.wagerLocked, false);

  // Joining enters 'setup' for two-party confirmation; coins are NOT deducted yet
  const wagerJoin = await bob(`/api/rooms/${wagerRoom.data.room.code}/join`, 'POST', {});
  assert.equal(wagerJoin.status, 200);
  assert.equal(wagerJoin.data.room.status, 'setup');
  assert.equal(wagerJoin.data.room.wagerLocked, false);
  assert.equal((await alice('/api/economy')).data.economy.coins, 50);
  assert.equal((await bob('/api/economy')).data.economy.coins, 50);

  // Opponent cannot pick a model in a wager room
  const modelBlocked = await bob(`/api/rooms/${wagerRoom.data.room.code}/controller`, 'POST', {
    kind: 'model',
    modelId: '00000000000000000000000000000000',
    version: wagerJoin.data.room.version
  });
  assert.equal(modelBlocked.status, 400);

  // Both sides explicitly confirm -> wager is escrowed and game starts
  const redConfirm = await alice(`/api/rooms/${wagerRoom.data.room.code}/controller`, 'POST', {
    kind: 'human',
    version: wagerJoin.data.room.version
  });
  assert.equal(redConfirm.status, 200);
  assert.equal(redConfirm.data.room.status, 'setup');
  assert.equal(redConfirm.data.room.ready.red, true);
  assert.equal(redConfirm.data.room.ready.black, false);
  assert.equal(redConfirm.data.room.wagerLocked, false);

  const blackConfirm = await bob(`/api/rooms/${wagerRoom.data.room.code}/controller`, 'POST', {
    kind: 'human',
    version: redConfirm.data.room.version
  });
  assert.equal(blackConfirm.status, 200);
  assert.equal(blackConfirm.data.room.status, 'playing');
  assert.equal(blackConfirm.data.room.wagerLocked, true);
  assert.equal((await alice('/api/economy')).data.economy.coins, 40);
  assert.equal((await bob('/api/economy')).data.economy.coins, 40);

  // Bob resigns -> Alice wins +20 (net +10 -> 60, plus achievements synced)
  const resignWager = await bob(`/api/rooms/${wagerRoom.data.room.code}/resign`, 'POST', {});
  assert.equal(resignWager.status, 200);
  const aliceAfterWin = (await alice('/api/economy')).data.economy;
  assert.ok(aliceAfterWin.ledger.some((e) => e.kind === 'wager_escrow' && e.delta === -10));
  assert.ok(aliceAfterWin.ledger.some((e) => e.kind === 'wager_win' && e.delta === 20));

  // Draw refunds both sides
  const drawRoom = await alice('/api/rooms', 'POST', { color: 'red', wager: 5 });
  assert.equal(drawRoom.status, 200);
  const drawJoin = await bob(`/api/rooms/${drawRoom.data.room.code}/join`, 'POST', {});
  assert.equal(drawJoin.status, 200);
  const drawC1 = await alice(`/api/rooms/${drawRoom.data.room.code}/controller`, 'POST', { kind: 'human', version: drawJoin.data.room.version });
  const drawC2 = await bob(`/api/rooms/${drawRoom.data.room.code}/controller`, 'POST', { kind: 'human', version: drawC1.data.room.version });
  assert.equal(drawC2.data.room.status, 'playing');
  const offer = await alice(`/api/rooms/${drawRoom.data.room.code}/draw`, 'POST', { action: 'request', version: drawC2.data.room.version });
  assert.equal(offer.status, 200);
  const accept = await bob(`/api/rooms/${drawRoom.data.room.code}/draw`, 'POST', { action: 'accept', version: offer.data.room.version });
  assert.equal(accept.status, 200);
  const bobAfterDraw = (await bob('/api/economy')).data.economy;
  assert.ok(bobAfterDraw.ledger.some((e) => e.kind === 'wager_refund' && e.delta === 5));
});
