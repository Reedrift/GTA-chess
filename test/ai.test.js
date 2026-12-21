import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { MODEL_ARCHITECTURE, MODEL_MAX_BYTES, MODEL_PARAMETERS } from '../xiaozu-model.mjs';
import { initialBoard, playMove } from '../public/rules.js';
import { modelFixture, modelUpload } from './xiaozu-fixture.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const password = 'ai-test-password-17';

function client(origin) {
  let cookie;
  return async (route, method = 'GET', body) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    const binary = Buffer.isBuffer(body);
    const multipart = body instanceof FormData;
    if (body !== undefined && !multipart) headers['content-type'] = binary ? 'application/octet-stream' : 'application/json';
    const response = await fetch(origin + route, {
      method, headers, body: binary || multipart || body === undefined ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(4000)
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
}

test('AI rooms support leveled opponents, spectator view, instant undo, and piece fonts', { timeout: 20000 }, async t => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-ai-test-'));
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
      NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0',
      CHESS_DB: path.join(directory, 'chess.sqlite'),
      CHESS_MAIL_LOG: mailPath,
      CHESS_PUBLIC_ORIGIN: '', CHESS_SMTP_URL: '',
      CHESS_PIKAFISH: ''
    }
  });
  server.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  server.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });

  let origin;
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    origin = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) break;
    await delay(40);
  }
  assert.ok(origin, `server failed to start: ${stderr}`);

  const player = client(origin);
  const spectator = client(origin);
  async function register(req, email, displayName) {
    assert.equal((await req('/api/email-code', 'POST', { email })).status, 200);
    const mail = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast(l => l.includes(`${email}:`));
    const code = mail?.match(/:\s*(\d{6})\s*$/)?.[1];
    assert.ok(code);
    const res = await req('/api/register', 'POST', { email, displayName, password, code });
    assert.equal(res.status, 200);
    return res.data.user;
  }

  await register(player, 'solo@example.test', '单挑棋手');
  await register(spectator, 'watch-ai@example.test', '围观群众');

  const fontUpdated = await player('/api/profile', 'PATCH', { pieceFont: 'xingkai' });
  assert.equal(fontUpdated.status, 200);
  assert.equal(fontUpdated.data.user.pieceFont, 'xingkai');

  const levels = await player('/api/ai-levels');
  assert.equal(levels.status, 200);
  assert.equal(levels.data.levels.length, 5);

  for (const asset of ['/app.js', '/js/api.js', '/js/dom.js', '/js/pieces.js', '/js/board.js', '/js/ai-levels.js', '/js/audio-labels.js', '/js/customize.js']) {
    const res = await fetch(origin + asset, { signal: AbortSignal.timeout(3000) });
    assert.equal(res.status, 200, `${asset} should be served`);
    assert.match(res.headers.get('content-type') || '', /^text\/javascript/i);
  }

  const created = await player('/api/rooms', 'POST', { color: 'red', aiLevel: 'park' });
  assert.equal(created.status, 200);
  const setupRoom = created.data.room;
  assert.equal(setupRoom.status, 'setup');
  assert.equal(setupRoom.ready.red, false);
  assert.equal(setupRoom.ready.black, true);
  assert.equal(setupRoom.myColor, 'red');
  assert.equal(setupRoom.ai.level, 'park');
  assert.equal(setupRoom.black.displayName, '东堂葵');
  assert.equal(setupRoom.red.pieceFont, 'xingkai');
  const confirmed = await player(`/api/rooms/${setupRoom.code}/controller`, 'POST', { kind: 'human', version: setupRoom.version });
  assert.equal(confirmed.status, 200);
  const room = confirmed.data.room;
  assert.equal(room.status, 'playing');

  // Spectator can watch but cannot take AI seat.
  const watched = await spectator(`/api/rooms/${room.code}`);
  assert.equal(watched.status, 200);
  assert.equal(watched.data.room.myColor, null);
  const joinBlocked = await spectator(`/api/rooms/${room.code}/join`, 'POST', {});
  assert.equal(joinBlocked.status, 409);

  // Human plays red pawn forward (54 -> 45); AI automatically replies.
  const moved = await player(`/api/rooms/${room.code}/move`, 'POST', { from: 54, to: 45, version: room.version });
  assert.equal(moved.status, 200);
  assert.equal(moved.data.room.history.length, 1);

  let afterAi;
  for (let i = 0; i < 40; i++) {
    await delay(50);
    const polled = (await player(`/api/rooms/${room.code}`)).data.room;
    if (polled.history.length >= 2) { afterAi = polled; break; }
  }
  assert.ok(afterAi, 'AI should reply with a legal move');
  assert.equal(afterAi.history.length, 2);
  assert.equal(afterAi.turn, 'red');

  // Instant undo rolls back both human move and AI reply immediately.
  const undone = await player(`/api/rooms/${room.code}/undo`, 'POST', { action: 'request', version: afterAi.version });
  assert.equal(undone.status, 200);
  assert.equal(undone.data.room.history.length, 0);
  assert.equal(undone.data.room.turn, 'red');
  assert.equal(undone.data.room.undo, null);

  // Human plays black -> AI opens as red automatically after player confirms start.
  const blackSetup = (await player('/api/rooms', 'POST', { color: 'black', aiLevel: 'rookie' })).data.room;
  assert.equal(blackSetup.status, 'setup');
  assert.equal(blackSetup.ai.color, 'red');
  const blackGame = (await player(`/api/rooms/${blackSetup.code}/controller`, 'POST', { kind: 'human', version: blackSetup.version })).data.room;
  assert.equal(blackGame.status, 'playing');
  let opened;
  for (let i = 0; i < 40; i++) {
    await delay(50);
    const polled = (await player(`/api/rooms/${blackGame.code}`)).data.room;
    if (polled.history.length >= 1) { opened = polled; break; }
  }
  assert.ok(opened, 'AI playing red should open automatically');
  assert.equal(opened.turn, 'black');

  await t.test('uploaded Xiaozu-M plays legal moves as either color and records results', async () => {
    const uploaded = await player('/api/models?name=Rookie%20test', 'POST', modelUpload(await modelFixture()));
    assert.equal(uploaded.status, 200);
    assert.equal(uploaded.data.models[0].architecture, MODEL_ARCHITECTURE);
    assert.equal(uploaded.data.maxBytes, MODEL_MAX_BYTES);
    assert.equal(uploaded.data.models[0].parameters, MODEL_PARAMETERS);
    assert.deepEqual(uploaded.data.formats, ['.json', '.npz']);
    const { id: modelId } = uploaded.data.models[0];
    assert.equal((await spectator('/api/rooms', 'POST', { color: 'red', aiLevel: 'rookie', modelId })).status, 404);
    assert.equal((await player('/api/rooms', 'POST', { color: 'red', modelId })).status, 400);

    const redSetup = (await player('/api/rooms', 'POST', { color: 'red', aiLevel: 'rookie', modelId })).data.room;
    const blackSetup = (await player('/api/rooms', 'POST', { color: 'black', aiLevel: 'rookie', modelId })).data.room;
    assert.equal(redSetup.status, 'setup');
    assert.equal(blackSetup.status, 'setup');
    const red = (await player(`/api/rooms/${redSetup.code}/controller`, 'POST', { kind: 'model', modelId, version: redSetup.version })).data.room;
    const black = (await player(`/api/rooms/${blackSetup.code}/controller`, 'POST', { kind: 'model', modelId, version: blackSetup.version })).data.room;
    assert.equal(red.status, 'playing');
    assert.equal(red.controllers.red.modelId, modelId);
    assert.equal(red.controllers.black.kind, 'ai');
    assert.equal(black.controllers.black.modelId, modelId);
    assert.equal(black.controllers.red.kind, 'ai');
    assert.equal((await player(`/api/rooms/${red.code}/move`, 'POST', { from: 54, to: 45, version: red.version })).status, 409);
    assert.equal((await player(`/api/rooms/${red.code}/undo`, 'POST', { action: 'request', version: red.version })).status, 409);
    async function waitForReply(code) {
      const deadline = Date.now() + 8000;
      do {
        const { status, data } = await player(`/api/rooms/${code}`);
        assert.equal(status, 200);
        assert.equal(data.room.winner, null, data.room.reason);
        if (data.room.history.length >= 2) return data.room;
        await delay(50);
      } while (Date.now() < deadline);
      assert.fail(`Model did not play in ${code}: ${stderr}`);
    }
    const [redAfter, blackAfter] = await Promise.all([waitForReply(red.code), waitForReply(black.code)]);
    assert.deepEqual(redAfter.history.slice(0, 2).map(move => move.color), ['red', 'black']);
    assert.deepEqual(blackAfter.history.slice(0, 2).map(move => move.color), ['red', 'black']);
    for (const game of [redAfter, blackAfter]) {
      let board = initialBoard();
      game.history.slice(0, 2).forEach(({ color, from, to }, ply) => {
        const played = playMove(board, color, from, to, game.history.slice(0, ply));
        assert.ok(played, `Expected a legal ${color} move`);
        board = played.board;
      });
    }
    assert.equal((await player(`/api/rooms/${red.code}/resign`, 'POST', {})).status, 200);
    assert.equal((await player(`/api/rooms/${black.code}/resign`, 'POST', {})).status, 200);
    const stats = (await player('/api/models')).data.models[0].stats;
    assert.deepEqual(stats.red, { wins: 0, draws: 0, losses: 1 });
    assert.deepEqual(stats.black, { wins: 0, draws: 0, losses: 1 });

    // Human plays black against own uploaded model as red opponent (solo model room).
    const solo = await player('/api/rooms', 'POST', { color: 'black', opponentModelId: modelId });
    assert.equal(solo.status, 200);
    assert.equal(solo.data.room.status, 'setup');
    assert.equal(solo.data.room.myColor, 'black');
    assert.equal(solo.data.room.soloModel.color, 'red');
    assert.equal(solo.data.room.soloModel.modelId, modelId);
    assert.equal(solo.data.room.red.isModel, true);
    const soloConfirmed = await player(`/api/rooms/${solo.data.room.code}/controller`, 'POST', { kind: 'human', version: solo.data.room.version });
    assert.equal(soloConfirmed.status, 200);
    assert.equal(soloConfirmed.data.room.status, 'playing');
    assert.equal((await spectator(`/api/rooms/${solo.data.room.code}/join`, 'POST', {})).status, 409);
    const soloOpened = await (async () => {
      const deadline = Date.now() + 8000;
      do {
        const { status, data } = await player(`/api/rooms/${solo.data.room.code}`);
        assert.equal(status, 200);
        if (data.room.history.length >= 1) return data.room;
        await delay(50);
      } while (Date.now() < deadline);
      assert.fail(`Opponent model did not open in ${solo.data.room.code}: ${stderr}`);
    })();
    assert.equal(soloOpened.turn, 'black');
    assert.equal((await player(`/api/rooms/${solo.data.room.code}/resign`, 'POST', { version: soloOpened.version })).status, 200);
  });
});
