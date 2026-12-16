import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const post = (body) => ({ method: 'POST', body });
const routeFor = (code) => `/api/rooms/${code}`;

function client(origin) {
  let cookie;
  return async (route, { method = 'GET', body } = {}) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(origin + route, { method, headers, signal: AbortSignal.timeout(4000),
      body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
}

async function ok(request, route, options) {
  const { status, data } = await request(route, options);
  assert.equal(status, 200, `${options?.method ?? 'GET'} ${route} returned ${status}: ${JSON.stringify(data)}`);
  return data;
}

async function start(t, timeout) {
  const directory = await mkdtemp(path.join(await realpath(tmpdir()), 'chess-departure-test-'));
  const mail = path.join(directory, 'mail.log');
  const env = { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', CHESS_LOCAL_PREVIEW: '0',
    CHESS_PUBLIC_ORIGIN: '', CHESS_SMTP_URL: '', CHESS_MAIL_FROM: '', CHESS_PIKAFISH: '',
    CHESS_DB: path.join(directory, 'chess.sqlite'), CHESS_MAIL_LOG: mail };
  if (timeout === undefined) delete env.CHESS_ROOM_TIMEOUT_MS;
  else env.CHESS_ROOM_TIMEOUT_MS = String(timeout);
  const server = spawn(process.execPath, ['server.mjs'], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(server, 'close');
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  let stdout = '', stderr = '';
  server.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  server.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  let origin;
  for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
    origin = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) break;
    await delay(30);
  }
  assert.ok(origin, `Departure test server did not start: ${stdout}${stderr}`);

  async function register(name) {
    const request = client(origin);
    const email = `${name.toLowerCase()}-departure@example.test`;
    await ok(request, '/api/email-code', post({ email }));
    const line = (await readFile(mail, 'utf8')).split(/\r?\n/).findLast(row => row.includes(`${email}:`));
    const code = line?.match(/\b(\d{6})\s*$/)?.[1];
    assert.ok(code, 'verification mail was captured locally');
    await ok(request, '/api/register', post({ email, code, displayName: name, password: 'departure-test-board-17' }));
    return request;
  }
  const alice = await register('Alice'), bob = await register('Bob'), spectator = await register('Viewer');
  return { alice, bob, spectator, guest: client(origin) };
}

async function seated(red, black) {
  const { room: waiting } = await ok(red, '/api/rooms', post({ color: 'red' }));
  const route = routeFor(waiting.code);
  const { room } = await ok(black, `${route}/join`, post({}));
  assert.equal(room.status, 'setup');
  return { route, room };
}

async function playing(red, black) {
  const { route } = await seated(red, black);
  const { room: watchable } = await ok(red, `${route}/settings`, post({ allowSpectators: true, publicRecruiting: false }));
  const { room: redReady } = await ok(red, `${route}/controller`, post({ kind: 'human', version: watchable.version }));
  const { room } = await ok(black, `${route}/controller`, post({ kind: 'human', version: redReady.version }));
  assert.equal(room.status, 'playing');
  return { route, room };
}

async function assertHistory(request, code, outcome) {
  const { matches, next } = await ok(request, '/api/history');
  assert.equal(next, null);
  assert.deepEqual(matches.map(match => [match.code, match.outcome]), [[code, outcome]]);
}

test('leaving forfeits a game in progress and discards games that never started', { timeout: 15000 }, async t => {
  const { alice, bob, spectator, guest } = await start(t);
  const { route, room } = await playing(alice, bob);
  const leave = `${route}/leave`;
  assert.equal((await guest(leave, post())).status, 401);
  assert.equal((await ok(spectator, route)).room.myColor, null);
  assert.equal((await spectator(leave, post())).status, 403);
  assert.equal((await ok(bob, route)).room.status, 'playing');

  const { room: moved } = await ok(alice, `${route}/move`, post({ from: 58, to: 49, version: room.version }));
  const { room: offer } = await ok(alice, `${route}/draw`, post({ action: 'request', version: moved.version }));
  assert.ok(offer.drawOffer);
  const { room: left } = await ok(bob, leave, post());
  assert.equal(left.status, 'finished');
  assert.equal(left.winner, 'red');
  assert.equal(left.reason, 'left');
  assert.equal(left.myColor, 'black');
  assert.equal(left.drawOffer, null);
  assert.deepEqual(left.history.map(({ from, to }) => [from, to]), [[58, 49]]);
  const { room: retry } = await ok(bob, leave, post());
  assert.deepEqual(retry, left);
  const { room: survivor } = await ok(alice, route);
  assert.equal(survivor.version, left.version);
  assert.equal(survivor.reason, 'left');
  assert.equal((await spectator(leave, post())).status, 403);

  const { room: waiting } = await ok(alice, '/api/rooms', post({ color: 'red', hostKind: 'human' }));
  assert.equal(waiting.status, 'waiting');
  const waitingRoute = routeFor(waiting.code);
  assert.deepEqual(await ok(alice, `${waitingRoute}/leave`, post()), { room: null });
  assert.equal((await alice(waitingRoute)).status, 404);

  const setup = await seated(alice, bob);
  assert.equal((await spectator(`${setup.route}/leave`, post())).status, 403);
  assert.deepEqual(await ok(bob, `${setup.route}/leave`, post()), { room: null });
  assert.equal((await alice(setup.route)).status, 404);
  assert.equal((await bob(setup.route)).status, 404);
  await assertHistory(alice, room.code, 'win');
  await assertHistory(bob, room.code, 'loss');
  assert.deepEqual(await ok(spectator, '/api/history'), { matches: [], next: null });
});

test('an absent player times out even while the opponent and a spectator poll', { timeout: 15000 }, async t => {
  const timeout = 1000;
  const { alice, bob, spectator } = await start(t, timeout);
  const { route, room } = await playing(alice, bob);
  const view = async request => (await ok(request, route)).room;
  // Regular contact keeps both seats active for longer than a full timeout.
  const keepAliveUntil = Date.now() + timeout + 150;
  do {
    const [red, black] = await Promise.all([view(alice), view(bob)]);
    assert.equal(red.status, 'playing');
    assert.equal(black.status, 'playing');
    await delay(100);
  } while (Date.now() < keepAliveUntil);

  // Red now stops polling; neither of these two sessions may refresh that seat.
  const deadline = Date.now() + 5500;
  let result;
  do {
    const [black, audience] = await Promise.all([view(bob), view(spectator)]);
    assert.equal(audience.myColor, null);
    if (black.status === 'finished') { result = black; break; }
    assert.equal(black.status, 'playing');
    await delay(100);
  } while (Date.now() < deadline);

  assert.ok(result, 'continuous opponent and spectator polling must not postpone the absent seat timeout');
  assert.equal(result.winner, 'black');
  assert.equal(result.reason, 'disconnected');
  const returned = await view(alice);
  assert.equal(returned.status, 'finished');
  assert.equal(returned.winner, 'black');
  assert.equal(returned.reason, 'disconnected');
  assert.equal(returned.version, result.version);
  await assertHistory(bob, room.code, 'win');
  await assertHistory(alice, room.code, 'loss');
  assert.deepEqual(await ok(spectator, '/api/history'), { matches: [], next: null });

  // Solo AI games should not forfeit the human player due to brief inactivity or network hiccups.
  const { room: aiSetup } = await ok(alice, '/api/rooms', post({ color: 'red', aiLevel: 'rookie' }));
  const { room: aiRoom } = await ok(alice, `${routeFor(aiSetup.code)}/controller`, post({ kind: 'human', version: aiSetup.version }));
  await delay(timeout + 400);
  const { room: aiStillActive } = await ok(alice, routeFor(aiRoom.code));
  assert.equal(aiStillActive.status, 'playing');
  assert.equal(aiStillActive.winner, null);
});
