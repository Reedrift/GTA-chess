import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fromUci, initialBoard, playMove } from '../public/rules.js';
import { modelFixture, modelUpload } from './xiaozu-fixture.js';

const LEGACY_MODEL_MAGIC = 'XQMLP1\r\n';
const LEGACY_MODEL_BYTES = LEGACY_MODEL_MAGIC.length + 4 * ((144 + 1) * 128 + (128 + 1) * 64 + (64 + 1) * 180);

const project = fileURLToPath(new URL('../', import.meta.url));
const password = 'correct-horse-board-17';

async function getPort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  const closed = once(socket, 'close');
  socket.close();
  await closed;
  return port;
}

async function stop(server) {
  if (server && server.exitCode === null && server.signalCode === null && server.pid) {
    const closed = once(server, 'close');
    server.kill();
    await closed;
  }
}

function client(origin) {
  let cookie;
  return async (route, { method = 'GET', body } = {}) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    const binary = Buffer.isBuffer(body);
    const multipart = body instanceof FormData;
    if (body !== undefined && !multipart) headers['content-type'] = binary ? 'application/octet-stream' : 'application/json';
    const response = await fetch(`${origin}${route}`, {
      method, headers, body: binary || multipart || body === undefined ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
}

async function ok(request, route, options) {
  const { status, data } = await request(route, options);
  assert.ok(status >= 200 && status < 300, `${options?.method ?? 'GET'} ${route} returned ${status}: ${JSON.stringify(data)}`);
  return data;
}

const post = body => ({ method: 'POST', body });

const choose = async (request, route, room, kind = 'human', modelId) =>
  (await ok(request, `${route}/controller`, post({ kind, modelId, version: room.version }))).room;

const allowWatching = async (request, route) =>
  (await ok(request, `${route}/settings`, post({ allowSpectators: true, publicRecruiting: false }))).room;

test('verified accounts can play, customize their pieces, request undo and reconnect', { timeout: 30000 }, async t => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-test-'));
  const port = await getPort();
  const origin = `http://127.0.0.1:${port}`;
  const mailPath = path.join(directory, 'mail.log');
  const guest = client(origin);
  const alice = client(origin);
  const bob = client(origin);
  let server;
  t.after(async () => {
    await stop(server);
    if (path.dirname(directory) === temporaryRoot && path.basename(directory).startsWith('chess-test-')) {
      await rm(directory, { force: true, recursive: true });
    }
  });

  async function start() {
    let diagnostics = '';
    server = spawn(process.execPath, ['server.mjs'], {
      cwd: project,
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port),
        CHESS_DB: path.join(directory, 'chess.sqlite'), CHESS_MAIL_LOG: mailPath },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    server.on('error', error => { diagnostics += String(error); });
    server.stderr.on('data', chunk => { diagnostics += chunk; });
    for (let n = 0; n < 100 && server.exitCode === null; n++) {
      try {
        if ((await guest('/api/me')).status === 200) return;
      } catch { /* The listener has not started yet. */ }
      await delay(50);
    }
    assert.fail(`Local chess server did not start: ${diagnostics}`);
  }

  async function register(request, email, displayName, rejectWrongCode = false) {
    const ticket = await ok(request, '/api/email-code', post({ email }));
    assert.equal(ticket.delivery, 'local');
    assert.equal('code' in ticket, false);
    const lines = (await readFile(mailPath, 'utf8')).trim().split(/\r?\n/);
    const mail = lines.findLast(line => line.includes(`${email}:`));
    const code = mail?.match(/\b(\d{6})\s*$/)?.[1];
    assert.ok(code, 'a verification code appeared in the local inbox');
    if (rejectWrongCode) {
      const wrong = code === '000000' ? '000001' : '000000';
      const attempt = await request('/api/register', post({ email, password, displayName, code: wrong }));
      assert.ok(attempt.status >= 400 && attempt.status < 500, 'wrong verification code is rejected');
      assert.equal((await ok(request, '/api/me')).user, null);
    }
    const result = await ok(request, '/api/register', post({ email, password, displayName, code }));
    assert.equal(result.user.email, email);
    return result.user;
  }

  await start();
  assert.equal((await ok(guest, '/api/me')).user, null);
  const aliceEmail = 'alice@example.test';
  const aliceAccount = await register(alice, aliceEmail, '课桌一号', true);
  await register(bob, 'bob@example.test', '课桌二号');
  const spectator = client(origin);
  await register(spectator, 'viewer@example.test', '观战棋友');

  const glyph = '\u{1F69A}';
  const profile = await ok(alice, '/api/profile', { method: 'PATCH', body: {
    riverName: '冠军', pieces: { r: glyph },
  } });
  assert.equal(profile.user.riverName, '冠军');
  assert.equal(profile.user.pieces.r, glyph);

  const created = (await ok(alice, '/api/rooms', post({ color: 'red' }))).room;
  const route = `/api/rooms/${created.code}`;
  assert.ok(created.code);
  assert.equal(created.myColor, 'red');

  assert.equal((await guest(route)).status, 401);
  await allowWatching(alice, route);
  const viewed = (await ok(spectator, route)).room;
  assert.equal(viewed.myColor, null);
  assert.equal(viewed.red.riverName, '冠军');
  assert.equal(viewed.red.pieces.r, glyph);
  assert.equal(viewed.red.email, undefined);

  const joined = (await ok(bob, `${route}/join`, post({}))).room;
  assert.equal(joined.myColor, 'black');
  assert.equal(joined.red.displayName, '课桌一号');
  assert.equal(joined.black.displayName, '课桌二号');
  assert.equal(joined.turn, 'red');
  assert.equal(joined.status, 'setup');
  assert.equal((await alice(`${route}/move`, post({ from: 54, to: 45, version: joined.version }))).status, 409);
  const redReady = await choose(alice, route, joined);
  assert.equal(redReady.status, 'setup');
  const bothReady = await choose(bob, route, redReady);
  assert.equal(bothReady.status, 'playing');

  const opening = { from: 54, to: 45, version: bothReady.version };
  const guestMove = await guest(`${route}/move`, post(opening));
  assert.ok(guestMove.status >= 400 && guestMove.status < 500);
  const wrongTurn = await bob(`${route}/move`, post(opening));
  assert.ok(wrongTurn.status >= 400 && wrongTurn.status < 500);

  const first = (await ok(alice, `${route}/move`, post(opening))).room;
  assert.equal(first.turn, 'black');
  assert.deepEqual(first.board[45], { type: 'p', color: 'red' });
  assert.equal(first.board[54], null);
  assert.equal(first.history.length, 1);
  assert.deepEqual((await ok(bob, route)).room.board, first.board);

  const stale = await bob(`${route}/move`, post({ from: 27, to: 36, version: joined.version }));
  assert.equal(stale.status, 409);
  const second = (await ok(bob, `${route}/move`, post({ from: 27, to: 36, version: first.version }))).room;
  assert.equal(second.history.length, 2);

  const asked = (await ok(alice, `${route}/undo`, post({ action: 'request', version: second.version }))).room;
  assert.ok(asked.undo);
  const moveWhilePending = await alice(`${route}/move`, post({ from: 45, to: 36, version: asked.version }));
  assert.ok(moveWhilePending.status >= 400 && moveWhilePending.status < 500);
  const ownApproval = await alice(`${route}/undo`, post({ action: 'accept', version: asked.version }));
  assert.ok(ownApproval.status >= 400 && ownApproval.status < 500);
  const undone = (await ok(bob, `${route}/undo`, post({ action: 'accept', version: asked.version }))).room;
  assert.equal(undone.undo, null);
  assert.equal(undone.turn, 'red');
  assert.equal(undone.history.length, 0);
  assert.deepEqual(undone.board, joined.board);

  await ok(alice, '/api/logout', post({}));
  assert.equal((await ok(alice, '/api/me')).user, null);
  await stop(server);
  await start();

  const restored = (await ok(alice, '/api/login', post({ email: aliceEmail, password }))).user;
  assert.equal(restored.id, aliceAccount.id);
  assert.equal(restored.pieces.r, glyph);
  const reopened = (await ok(alice, route)).room;
  assert.equal(reopened.version, undone.version);
  assert.equal(reopened.myColor, 'red');
  const ended = (await ok(alice, `${route}/resign`, post({ version: reopened.version }))).room;
  assert.equal(ended.winner, 'black');
  assert.equal((await ok(bob, route)).room.winner, 'black');

  await t.test('a draw needs the other player’s consent and leaves the final board unchanged', async () => {
    const created = (await ok(alice, '/api/rooms', post({}))).room;
    const game = `/api/rooms/${created.code}`;
    const waiting = await allowWatching(alice, game);
    const draw = (request, action, room) => request(`${game}/draw`, post({ action, version: room.version }));
    const changed = async (request, action, room) =>
      (await ok(request, `${game}/draw`, post({ action, version: room.version }))).room;
    assert.equal((await draw(alice, 'request', waiting)).status, 409);
    const seated = (await ok(bob, `${game}/join`, post({}))).room;
    assert.equal((await draw(bob, 'request', seated)).status, 409);
    const ready = await choose(bob, game, await choose(alice, game, seated));
    assert.equal(ready.drawOffer, null);
    assert.equal((await draw(bob, 'accept', ready)).status, 409);
    assert.equal((await draw(spectator, 'request', ready)).status, 403);

    const offered = await changed(alice, 'request', ready);
    assert.deepEqual(offered.drawOffer, { requestedBy: 'red' });
    assert.equal(offered.winner, null);
    assert.equal((await draw(alice, 'accept', offered)).status, 403);
    assert.equal((await draw(bob, 'cancel', offered)).status, 403);
    assert.equal((await draw(bob, 'request', offered)).status, 409);
    assert.equal((await draw(spectator, 'accept', offered)).status, 403);
    const rejected = await changed(bob, 'reject', offered);
    assert.equal(rejected.drawOffer, null);
    assert.equal(rejected.status, 'playing');

    const again = await changed(alice, 'request', rejected);
    const withdrawn = await changed(alice, 'cancel', again);
    assert.equal(withdrawn.drawOffer, null);
    assert.equal((await draw(bob, 'accept', again)).data.code, 'stale');
    const retry = await changed(alice, 'request', withdrawn);
    const moved = (await ok(alice, `${game}/move`, post({ from: 54, to: 45, version: retry.version }))).room;
    assert.deepEqual(moved.drawOffer, retry.drawOffer);
    assert.equal((await alice(`${game}/undo`, post({ action: 'request', version: moved.version }))).status, 409);

    const agreed = await changed(bob, 'accept', moved);
    assert.equal(agreed.drawOffer, null);
    assert.equal(agreed.status, 'finished');
    assert.equal(agreed.winner, 'draw');
    assert.equal(agreed.reason, 'agreed_draw');
    assert.deepEqual(agreed.board, moved.board);
    assert.deepEqual(agreed.history, moved.history);
    assert.equal((await ok(spectator, game)).room.winner, 'draw');
    assert.equal((await draw(alice, 'request', agreed)).status, 409);
    assert.equal((await bob(`${game}/move`, post({ from: 27, to: 36, version: agreed.version }))).status, 409);

    const ai = (await ok(alice, '/api/rooms', post({ aiLevel: 'rookie' }))).room;
    assert.equal((await alice(`/api/rooms/${ai.code}/draw`, post({ action: 'request', version: ai.version }))).status, 409);
  });

  await t.test('Xiaozu server rules count opening repeats only after the first actual move', async () => {
    const created = (await ok(alice, '/api/rooms', post({}))).room;
    const game = `/api/rooms/${created.code}`;
    const seated = (await ok(bob, `${game}/join`, post({}))).room;
    let room = await choose(bob, game, await choose(alice, game, seated));
    const cycle = ['b0c2', 'b9c7', 'c2b0', 'c7b9'];
    for (const [i, move] of [...cycle, ...cycle, cycle[0]].entries()) {
      room = (await ok(i % 2 ? bob : alice, `${game}/move`, post({ ...fromUci(move), version: room.version }))).room;
      assert.equal(room.history.length, i + 1);
      assert.equal(room.winner, i === 8 ? 'draw' : null);
    }
    assert.equal(room.reason, 'repetition');
  });

  await t.test('Xiaozu models have private ownership, paced legal turns, and color-specific results', async () => {
    const url = name => `/api/models?name=${encodeURIComponent(name)}`;
    const save = async (request, name, bytes) => {
      const response = await ok(request, url(name), post(modelUpload(bytes)));
      assert.equal(response.limit, 5);
      assert.equal(response.maxBytes, 134_217_728);
      const candidate = response.models.find(model => model.name === name);
      assert.ok(candidate);
      assert.match(candidate.id, /^[a-f0-9]{32}$/);
      assert.equal('weights' in candidate, false);
      return candidate.id;
    };
    const good = await modelFixture();
    assert.equal((await guest('/api/models')).status, 401);
    assert.equal((await guest(url('anonymous'), post(good))).status, 401);
    assert.equal((await alice(url('json'), post({}))).status, 415);
    const legacy = Buffer.alloc(LEGACY_MODEL_BYTES);
    legacy.write(LEGACY_MODEL_MAGIC, 'ascii');
    assert.equal((await alice(url('legacy'), post(legacy))).status, 415);
    assert.equal((await alice(url('invalid-max'), post(modelUpload(Buffer.alloc(64))))).status, 422);
    assert.equal((await alice(url('名'.repeat(21)), post(good))).status, 400);
    assert.equal((await alice(url('missing-spec'), post(new FormData()))).status, 400);
    const modelId = await save(alice, '棋'.repeat(20), good);
    const modelPath = `/api/models/${modelId}`;
    const rename = name => ({ method: 'PATCH', body: { name } });
    assert.equal((await guest(modelPath, rename('游客'))).status, 401);
    assert.equal((await bob(modelPath, rename('他人'))).status, 404);
    assert.equal((await alice(modelPath, rename('   '))).status, 400);
    assert.equal((await alice(modelPath, rename('棋'.repeat(21)))).status, 400);
    const newName = '马'.repeat(19) + '🐴';
    const renamed = await ok(alice, modelPath, rename(` ${newName} `));
    assert.equal(renamed.models[0].id, modelId);
    assert.equal(renamed.models[0].name, newName);
    assert.deepEqual((await ok(alice, '/api/models')).models, renamed.models);
    assert.equal((await ok(alice, modelPath, { method: 'DELETE' })).models.length, 0);
    assert.equal((await alice(modelPath, rename('已删除'))).status, 404);
    const redModel = await save(alice, 'Red opening', good);
    let spare;
    for (let i = 1; i <= 4; i++) spare = await save(alice, `Spare ${i}`, good);
    assert.equal((await alice(url('Sixth'), post(modelUpload(good)))).status, 409);
    const reduced = await ok(alice, `/api/models/${spare}`, { method: 'DELETE' });
    assert.equal(reduced.models.length, 4);
    await save(alice, 'Replacement', good);
    const blackModel = await save(bob, 'Black model', good);
    assert.deepEqual((await ok(bob, '/api/models')).models.map(model => model.id), [blackModel]);
    assert.equal((await bob(`/api/models/${redModel}`, { method: 'DELETE' })).status, 404);

    const clientSeed = '00'.repeat(32);
    const readSeed = code => {
      const db = new DatabaseSync(path.join(directory, 'chess.sqlite'), { readOnly: true });
      try { return JSON.parse(db.prepare('SELECT state FROM rooms WHERE code=?').get(code).state).modelSeed; }
      finally { db.close(); }
    };
    const created = (await ok(alice, '/api/rooms', post({ modelSeed: clientSeed }))).room;
    const seed = readSeed(created.code);
    assert.match(seed, /^[a-f0-9]{64}$/);
    assert.notEqual(seed, clientSeed);
    assert.equal(Object.hasOwn(created, 'modelSeed'), false);
    const game = `/api/rooms/${created.code}`;
    await allowWatching(alice, game);
    const seated = (await ok(bob, `${game}/join`, post({}))).room;
    const selectModel = (request, modelId) => request(`${game}/controller`, post({ kind: 'model', modelId, version: seated.version }));
    assert.equal((await selectModel(spectator, redModel)).status, 403);
    assert.equal((await selectModel(bob, redModel)).status, 404);
    const redReady = await choose(alice, game, seated, 'model', redModel);
    assert.equal(redReady.status, 'setup');
    assert.equal((await alice(`/api/models/${redModel}`, { method: 'DELETE' })).status, 409);
    const modelStart = performance.now();
    const started = await choose(bob, game, redReady, 'model', blackModel);
    assert.equal(started.status, 'playing');
    assert.equal(started.history.length, 0);
    assert.equal((await alice(`${game}/controller`, post({ kind: 'human', version: started.version }))).status, 409);
    assert.equal((await alice(`${game}/move`, post({ from: 54, to: 45, version: started.version }))).status, 409);

    const waitFor = async predicate => {
      const deadline = performance.now() + 8000;
      while (performance.now() < deadline) {
        const room = (await ok(spectator, game)).room;
        if (predicate(room)) return room;
        await delay(75);
      }
      assert.fail('room did not reach expected model state');
    };
    const replyPending = await waitFor(room => room.history.length === 1);
    assert.ok(performance.now() - modelStart >= 2950, 'model opening waited approximately three seconds');
    assert.equal(replyPending.turn, 'black');
    const [opening] = replyPending.history;
    assert.equal(opening.color, 'red');
    const afterOpening = playMove(initialBoard(), 'red', opening.from, opening.to);
    assert.ok(afterOpening);
    const replied = await waitFor(room => room.history.length === 2);
    assert.ok(performance.now() - modelStart >= 5950, 'both model turns had separate three-second budgets');
    const reply = replied.history[1];
    assert.equal(reply.color, 'black');
    assert.ok(playMove(afterOpening.board, 'black', reply.from, reply.to, [opening]));
    assert.equal(Object.hasOwn(replied, 'modelSeed'), false);
    const undo = (await ok(alice, `${game}/undo`, post({ action: 'request', version: replied.version }))).room;
    await stop(server);
    await start();
    assert.equal(readSeed(created.code), seed);
    const rewound = (await ok(bob, `${game}/undo`, post({ action: 'accept', version: undo.version }))).room;
    assert.equal(rewound.history.length, 0);
    const repeated = await waitFor(room => room.history.length === 2);
    assert.deepEqual(repeated.history, replied.history);
    const decided = (await ok(bob, `${game}/resign`, post({ version: repeated.version }))).room;
    assert.equal(decided.winner, 'red');
    assert.equal(decided.reason, 'resigned');
    assert.deepEqual(decided.history, replied.history);

    const zero = { wins: 0, draws: 0, losses: 0 };
    const wins = { ...zero, wins: 1 };
    const stats = async (request, modelId) => (await ok(request, '/api/models')).models.find(model => model.id === modelId).stats;
    assert.deepEqual(await stats(alice, redModel), { red: wins, black: zero });
    assert.deepEqual(await stats(bob, blackModel), { red: zero, black: { ...zero, losses: 1 } });

    const inverse = (await ok(alice, '/api/rooms', post({ color: 'black' }))).room;
    assert.match(readSeed(inverse.code), /^[a-f0-9]{64}$/);
    assert.notEqual(readSeed(inverse.code), seed);
    const inverseGame = `/api/rooms/${inverse.code}`;
    const inverseSeated = (await ok(bob, `${inverseGame}/join`, post({}))).room;
    const modelReady = await choose(alice, inverseGame, inverseSeated, 'model', redModel);
    const mixed = await choose(bob, inverseGame, modelReady);
    assert.equal((await ok(bob, `${inverseGame}/resign`, post({ version: mixed.version }))).room.winner, 'black');
    assert.deepEqual(await stats(alice, redModel), { red: wins, black: wins });
    assert.deepEqual(await stats(bob, blackModel), { red: zero, black: { ...zero, losses: 1 } });

    // Model name uniqueness across users, reserved AI names, unique numeric modelNo, and clean stat reset on delete + re-upload
    const beforeDeleteModel = (await ok(alice, '/api/models')).models.find(m => m.id === redModel);
    assert.ok(Number.isInteger(beforeDeleteModel.modelNo) && beforeDeleteModel.modelNo >= 1);
    assert.equal((await bob(url('red opening'), post(modelUpload(good)))).status, 409);
    assert.equal((await bob(url('东堂葵'), post(modelUpload(good)))).status, 409);
    assert.equal((await bob(`/api/models/${blackModel}`, rename('RED OPENING'))).status, 409);
    assert.equal((await ok(alice, `/api/models/${redModel}`, { method: 'DELETE' })).models.some(m => m.id === redModel), false);
    const reuploadedId = await save(alice, 'Red opening', good);
    assert.notEqual(reuploadedId, redModel);
    const reuploadedModel = (await ok(alice, '/api/models')).models.find(m => m.id === reuploadedId);
    assert.ok(reuploadedModel.modelNo > beforeDeleteModel.modelNo, 're-uploaded model gets a strictly new unique numeric ID');
    assert.deepEqual(reuploadedModel.stats, { red: zero, black: zero }, 're-uploaded model starts with fresh zeroed stats');
    assert.ok((await ok(alice, '/api/history')).matches.length >= 2, 'historical match records remain preserved after model deletion');
  });

  await t.test('unique user display names and email-code password reset', async () => {
    const dup = client(origin);
    assert.equal((await dup('/api/email-code', post({ email: 'dup-name@example.test' }))).status, 200);
    const mail1 = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast(l => l.includes('dup-name@example.test:'));
    const dupCode = mail1?.match(/:\s*(\d{6})\s*$/)?.[1];
    assert.equal((await dup('/api/register', post({
      email: 'dup-name@example.test', displayName: '课桌一号', password: 'password-unique-1', code: dupCode
    }))).status, 409);
    // Profile rename to another user's displayName is also rejected
    assert.equal((await bob('/api/profile', { method: 'PATCH', body: { displayName: '课桌一号' } })).status, 409);

    // Password reset via email verification code invalidates old sessions and updates password
    const resetter = client(origin);
    assert.equal((await resetter('/api/password-reset/code', post({ email: 'nobody@example.test' }))).status, 404);
    assert.equal((await resetter('/api/password-reset/code', post({ email: 'bob@example.test' }))).status, 200);
    const mail2 = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast(l => l.includes('重置密码验证码 bob@example.test:'));
    const resetCode = mail2?.match(/:\s*(\d{6})\s*$/)?.[1];
    assert.ok(resetCode, 'reset verification code written to mail log');
    assert.equal((await resetter('/api/password-reset', post({
      email: 'bob@example.test', code: resetCode === '000000' ? '111111' : '000000', password: 'new-bob-password-99'
    }))).status, 400);
    const resetRes = await ok(resetter, '/api/password-reset', post({
      email: 'bob@example.test', code: resetCode, password: 'new-bob-password-99'
    }));
    assert.equal(resetRes.user.displayName, '课桌二号');
    // Old bob session must be revoked after password reset
    assert.equal((await bob('/api/models')).status, 401);
    // Old password rejected, new password accepted
    const loginCheck = client(origin);
    assert.equal((await loginCheck('/api/login', post({ email: 'bob@example.test', password }))).status, 401);
    assert.equal((await loginCheck('/api/login', post({ email: 'bob@example.test', password: 'new-bob-password-99' }))).status, 200);
  });
});
