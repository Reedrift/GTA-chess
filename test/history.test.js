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
import { allLegalMoves } from '../public/rules.js';
import { modelFixture, modelUpload } from './xiaozu-fixture.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const historyRoute = '/api/history';
const roomRoute = (code) => `/api/rooms/${code}`;

async function start(t) {
  const directory = await mkdtemp(path.join(await realpath(tmpdir()), 'chess-history-test-'));
  const dbPath = path.join(directory, 'chess.sqlite');
  const mailPath = path.join(directory, 'mail.log');
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: project, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', CHESS_DB: dbPath,
      CHESS_MAIL_LOG: mailPath, CHESS_PUBLIC_ORIGIN: '', CHESS_SMTP_URL: '', CHESS_MAIL_FROM: '',
      CHESS_LOCAL_PREVIEW: '0', CHESS_PIKAFISH: '' },
  });
  const closed = once(server, 'close');
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  let stdout = '', stderr = '';
  server.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  server.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
    const origin = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) return { origin, dbPath, mailPath };
    await delay(30);
  }
  assert.fail(`History test server did not start: ${stdout}${stderr}`);
}

function client(origin) {
  let cookie;
  return async (route, body, method = body === undefined ? 'GET' : 'POST') => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    const binary = Buffer.isBuffer(body);
    const multipart = body instanceof FormData;
    if (body !== undefined && !multipart) headers['content-type'] = binary ? 'application/octet-stream' : 'application/json';
    const response = await fetch(origin + route, {
      headers, method, signal: AbortSignal.timeout(6000),
      body: body === undefined || binary || multipart ? body : JSON.stringify(body),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
}

async function ok(request, route, body) {
  const { status, data } = await request(route, body);
  assert.equal(status, 200, `${route} returned ${status}: ${JSON.stringify(data)}`);
  return data;
}

async function register(request, mailPath, id, displayName) {
  const email = `${id}@example.test`;
  await ok(request, '/api/email-code', { email });
  const line = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast(row => row.includes(`${email}:`));
  const code = line?.match(/\b(\d{6})\s*$/)?.[1];
  assert.ok(code, 'verification mail was captured locally');
  return (await ok(request, '/api/register', { email, code, displayName, password: 'history-test-account-123' })).user;
}

async function friendRoom(red, black, redController = { kind: 'human' }, blackController = { kind: 'human' }) {
  const { room: created } = await ok(red, '/api/rooms', { color: 'red' });
  const route = roomRoute(created.code);
  const { room: joined } = await ok(black, `${route}/join`, {});
  const { room: ready } = await ok(red, `${route}/controller`, { ...redController, version: joined.version });
  const { room } = await ok(black, `${route}/controller`, { ...blackController, version: ready.version });
  assert.equal(room.status, 'playing');
  return { route, room };
}

function assertEntry(page, expected) {
  const entry = page.matches.find(({ code }) => code === expected.code);
  assert.ok(entry, `missing completed game ${expected.code}`);
  assert.ok(Number.isInteger(entry.finishedAt) && entry.finishedAt > 0, 'a newly completed game records its finish time');
  assert.deepEqual(entry, { ...expected, finishedAt: entry.finishedAt });
}

function seedHistory(dbPath, playedCode, modelCode, outsiderId) {
  const db = new DatabaseSync(dbPath);
  try {
    const read = db.prepare('SELECT red_id, black_id, state FROM rooms WHERE code = ?');
    const played = read.get(playedCode), model = read.get(modelCode);
    const insert = db.prepare('INSERT INTO rooms (code, red_id, black_id, state, finished_at) VALUES (?,?,?,?,?)');
    const fixtures = Array.from({ length: 24 }, (_, i) => `a${String(i).padStart(11, '0')}`);
    const older = Date.now() - 3600000;
    for (const code of fixtures) insert.run(code, played.red_id, played.black_id, played.state, older);
    const legacy = 'b00000000000';
    insert.run(legacy, played.red_id, played.black_id, played.state, 0);
    const technical = 'c00000000000';
    const error = { ...JSON.parse(model.state), winner: 'draw', reason: 'model_error' };
    insert.run(technical, model.red_id, model.black_id, JSON.stringify(error), Date.now());
    const foreign = 'd00000000000';
    insert.run(foreign, outsiderId, null, model.state, Date.now());
    return { fixtures, legacy, technical, foreign };
  } finally { db.close(); }
}

test('history and replays survive model deletion while model ranking and data are removed', { timeout: 25000 }, async t => {
  const { origin, dbPath, mailPath } = await start(t);
  const guest = client(origin), alice = client(origin), bob = client(origin), spectator = client(origin);
  await register(alice, mailPath, 'alice-history', 'Alice Board');
  await register(bob, mailPath, 'bob-history', 'Bob Board');
  const outsider = await register(spectator, mailPath, 'spectator-history', 'Viewer Board');
  assert.equal((await guest(historyRoute)).status, 401);
  assert.deepEqual(await ok(alice, historyRoute), { matches: [], next: null });
  for (const cursor of ['', 'invalid', '9007199254740992.aaaaaaaaaaaa']) {
    assert.equal((await alice(`${historyRoute}?before=${encodeURIComponent(cursor)}`)).status, 400);
  }

  const played = await friendRoom(alice, bob);
  const { room: watchable } = await ok(alice, `${played.route}/settings`, { allowSpectators: true, publicRecruiting: false });
  assert.equal((await ok(spectator, played.route)).room.myColor, null);
  assert.deepEqual(await ok(alice, historyRoute), { matches: [], next: null });
  const { room: opening } = await ok(alice, `${played.route}/move`, { from: 58, to: 49, version: watchable.version });
  await ok(bob, `${played.route}/resign`, { version: opening.version });

  const drawn = await friendRoom(bob, alice);
  const { room: offer } = await ok(alice, `${drawn.route}/draw`, { action: 'request', version: drawn.room.version });
  const { room: agreed } = await ok(bob, `${drawn.route}/draw`, { action: 'accept', version: offer.version });
  assert.equal(agreed.winner, 'draw');

  const { room: aiSetup } = await ok(alice, '/api/rooms', { color: 'red', aiLevel: 'park' });
  const { room: ai } = await ok(alice, `${roomRoute(aiSetup.code)}/controller`, { kind: 'human', version: aiSetup.version });
  await ok(alice, `${roomRoute(ai.code)}/resign`, {});
  const weights = process.env.CHESS_XIAOZU_TEST_WEIGHTS
    ? await readFile(process.env.CHESS_XIAOZU_TEST_WEIGHTS) : await modelFixture();
  const modelName = 'Replay Model';
  const { models: [{ id: modelId }] } = await ok(alice, `/api/models?name=${encodeURIComponent(modelName)}`, modelUpload(weights));
  const { room: modelSetup } = await ok(alice, '/api/rooms', { color: 'red', aiLevel: 'rookie', modelId });
  const { room: model } = await ok(alice, `${roomRoute(modelSetup.code)}/controller`, { kind: 'model', modelId, version: modelSetup.version });
  await ok(alice, `${roomRoute(model.code)}/resign`, {});

  const modelFriend = await friendRoom(bob, alice, { kind: 'human' }, { kind: 'model', modelId });
  assert.equal((await alice(`/api/models/${modelId}`, undefined, 'DELETE')).status, 409);
  const { room: humanMove } = await ok(bob, `${modelFriend.route}/move`, {
    from: 64, to: 67, version: modelFriend.room.version,
  });
  const deadline = Date.now() + 7500;
  let answer;
  do {
    await delay(50);
    answer = (await ok(bob, modelFriend.route)).room;
  } while (answer.history.length === 1 && !answer.winner && Date.now() < deadline);
  assert.equal(answer.history.length, 2, `model did not make a move: ${answer.reason}`);
  const move = answer.history[1];
  assert.equal(move.color, 'black');
  assert.ok(allLegalMoves(humanMove.board, 'black').some(({ from, to }) => from === move.from && to === move.to));
  await ok(bob, `${modelFriend.route}/resign`, { version: answer.version });
  const live = await friendRoom(alice, bob);
  const waiting = (await ok(alice, '/api/rooms', { color: 'red' })).room;
  const a = await ok(alice, historyRoute), b = await ok(bob, historyRoute);
  assert.equal(a.next, null);
  assert.equal(b.next, null);
  assert.equal(a.matches.length, 5);
  assert.equal(b.matches.length, 3);
  assertEntry(a, { code: played.room.code, outcome: 'win', color: 'red', opponent: 'Bob Board', model: null });
  assertEntry(b, { code: played.room.code, outcome: 'loss', color: 'black', opponent: 'Alice Board', model: null });
  assertEntry(a, { code: drawn.room.code, outcome: 'draw', color: 'black', opponent: 'Bob Board', model: null });
  assertEntry(b, { code: drawn.room.code, outcome: 'draw', color: 'red', opponent: 'Alice Board', model: null });
  assertEntry(a, { code: ai.code, outcome: 'loss', color: 'red', opponent: ai.ai.name, model: null });
  assertEntry(a, { code: model.code, outcome: 'loss', color: 'red', opponent: model.ai.name, model: modelName });
  assertEntry(a, { code: modelFriend.room.code, outcome: 'win', color: 'black', opponent: 'Bob Board', model: modelName });
  assertEntry(b, { code: modelFriend.room.code, outcome: 'loss', color: 'red', opponent: modelName, model: null });
  assert.deepEqual(await ok(spectator, historyRoute), { matches: [], next: null });

  const match = a.matches.find(({ code }) => code === played.room.code);
  const { room: replay } = await ok(alice, roomRoute(match.code));
  assert.equal(replay.status, 'finished');
  assert.equal(replay.winner, 'red');
  assert.equal(replay.myColor, 'red');
  assert.deepEqual(replay.history.map(({ from, to }) => [from, to]), [[58, 49]]);

  const seeded = seedHistory(dbPath, played.room.code, model.code, outsider.id);
  assert.equal((await ok(alice, roomRoute(seeded.technical))).room.reason, 'model_error');
  const first = await ok(alice, historyRoute);
  const nextPage = (page) => {
    assert.ok(typeof page.next === 'string' && page.next.length > 0, 'a page with older results provides a cursor');
    return ok(alice, `${historyRoute}?before=${encodeURIComponent(page.next)}`);
  };
  const second = await nextPage(first);
  const third = await nextPage(second);
  assert.deepEqual([first, second, third].map(({ matches }) => matches.length), [10, 10, 10]);
  assert.equal(third.next, null, 'a full final page has no cursor');
  const all = [...first.matches, ...second.matches, ...third.matches];
  assert.deepEqual(all.map(({ code }) => code).sort(), [...a.matches.map(({ code }) => code), ...seeded.fixtures, seeded.legacy].sort());
  assert.deepEqual(all.map(({ finishedAt }) => finishedAt ?? 0), all.map(({ finishedAt }) => finishedAt ?? 0).sort((x, y) => y - x));
  assert.deepEqual(all.at(-1), { code: seeded.legacy, outcome: 'win', color: 'red', opponent: 'Bob Board', model: null, finishedAt: null });
  for (const excluded of [live.room.code, waiting.code, seeded.technical, seeded.foreign]) {
    assert.ok(all.every(({ code }) => code !== excluded), `${excluded} should not be in this history`);
  }

  for (const request of [alice, bob]) {
    assert.equal((await ok(request, modelFriend.route)).room.history.length, 2);
  }
  const enrolled = await ok(alice, '/api/leaderboard/enroll', { modelId });
  assert.ok(enrolled.entries.some((entry) => entry.modelId === modelId));
  assert.equal((await bob(`/api/models/${modelId}`, undefined, 'DELETE')).status, 404);
  assert.equal((await alice(`/api/models/${modelId}`, undefined, 'DELETE')).status, 200);
  const aliceHistoryAfterDelete = await ok(alice, '/api/history');
  assertEntry(aliceHistoryAfterDelete, { code: model.code, outcome: 'loss', color: 'red', opponent: model.ai.name, model: modelName });
  assertEntry(aliceHistoryAfterDelete, { code: modelFriend.room.code, outcome: 'win', color: 'black', opponent: 'Bob Board', model: modelName });
  const bobHistoryAfterDelete = await ok(bob, '/api/history');
  assertEntry(bobHistoryAfterDelete, { code: modelFriend.room.code, outcome: 'loss', color: 'red', opponent: modelName, model: null });
  for (const request of [alice, bob]) {
    const replay = await ok(request, modelFriend.route);
    assert.equal(replay.room.status, 'finished');
    assert.equal(replay.room.history.length, 2, 'the saved model match remains replayable');
  }
  assert.equal((await alice(roomRoute(model.code))).status, 200, 'the model vs AI game remains replayable');
  const afterDeleteBoard = await ok(alice, '/api/leaderboard');
  assert.ok(afterDeleteBoard.entries.every((entry) => entry.modelId !== modelId));
  assert.ok(afterDeleteBoard.myModels.every((entry) => entry.id !== modelId));
  const afterDeleteAchievements = await ok(alice, '/api/achievements');
  assert.ok(afterDeleteAchievements.unlocked.first_model, 'deleting the model does not erase its upload achievement');
  assert.ok(afterDeleteAchievements.unlocked.lose_rookie, 'deleting the model does not erase achievements earned from its games');
  assert.equal((await alice(`/api/models/${modelId}`, undefined, 'DELETE')).status, 404);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM model_results WHERE model=?').get(modelId).n, 0);
  } finally { db.close(); }
});
