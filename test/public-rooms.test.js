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
const lobby = '/api/rooms';
const lookup = (code) => `${lobby}?lookup=${encodeURIComponent(code)}`;
const closed = { allowSpectators: false, publicRecruiting: false };
const watchersOnly = { allowSpectators: true, publicRecruiting: false };
const recruitingOnly = { allowSpectators: false, publicRecruiting: true };
const publicSettings = { allowSpectators: true, publicRecruiting: true };

function client(origin) {
  let cookie;
  return async (route, input) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    if (input !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(origin + route, { method: input === undefined ? 'GET' : 'POST', headers,
      body: input === undefined ? undefined : JSON.stringify(input), signal: AbortSignal.timeout(4000) });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
}

async function ok(request, route, input) {
  const { status, data } = await request(route, input);
  assert.equal(status, 200, `${route} returned ${status}: ${JSON.stringify(data)}`);
  return data;
}

async function start(t) {
  const directory = await mkdtemp(path.join(await realpath(tmpdir()), 'chess-public-rooms-test-'));
  const mail = path.join(directory, 'mail.log');
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: project, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', CHESS_LOCAL_PREVIEW: '0',
      CHESS_DB: path.join(directory, 'chess.sqlite'), CHESS_MAIL_LOG: mail, CHESS_ROOM_TIMEOUT_MS: '30000',
      CHESS_PUBLIC_ORIGIN: '', CHESS_SMTP_URL: '', CHESS_MAIL_FROM: '', CHESS_PIKAFISH: '' },
  });
  const stopped = once(server, 'close');
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await stopped;
    await rm(directory, { recursive: true, force: true });
  });
  let stdout = '', stderr = '', origin;
  server.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  server.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
    origin = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) break;
    await delay(30);
  }
  assert.ok(origin, `Public rooms test server did not start: ${stdout}${stderr}`);

  async function register(name) {
    const request = client(origin);
    const email = `${name.toLowerCase()}-room@example.test`;
    await ok(request, '/api/email-code', { email });
    const line = (await readFile(mail, 'utf8')).split(/\r?\n/).findLast(row => row.includes(`${email}:`));
    const code = line?.match(/\b(\d{6})\s*$/)?.[1];
    assert.ok(code, 'verification mail was captured locally');
    await ok(request, '/api/register', { email, code, displayName: name, password: 'public-room-test-board-17' });
    return request;
  }
  return { host: await register('Host'), opponent: await register('Opponent'), viewer: await register('Viewer'), guest: client(origin) };
}

async function assertWatchBlocked(request, route) {
  const denied = await request(route);
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'spectators_disabled');
}

test('public friend rooms separate discovery, invite joining and spectator access', { timeout: 15000 }, async t => {
  const { host, opponent, viewer, guest } = await start(t);
  const empty = { rooms: [], next: null };
  const discover = () => ok(viewer, lobby);
  assert.equal((await guest(lobby)).status, 401);
  assert.deepEqual(await discover(), empty);
  const { room: created } = await ok(host, lobby, { color: 'black' });
  const route = `${lobby}/${created.code}`;
  const configure = settings => ok(host, `${route}/settings`, settings);
  assert.equal(created.myColor, 'black');
  assert.equal(created.isHost, true);
  assert.equal(created.status, 'waiting');
  assert.deepEqual(created.settings, closed);
  assert.deepEqual(await discover(), empty);
  assert.equal((await guest(lookup(created.code))).status, 401);
  assert.equal((await viewer(lookup('invalid room'))).status, 400);
  const hostId = created.black.id;
  assert.deepEqual(await ok(viewer, lookup(created.code.toUpperCase())), { room: {
    code: created.code, hostId, hostName: 'Host', status: 'waiting', canJoin: true, canWatch: false,
  } });
  const invite = `${lookup(created.code)}&resume=1`;
  assert.deepEqual(await ok(viewer, invite), await ok(viewer, lookup(created.code)));
  assert.deepEqual(await ok(host, invite), { seated: true });
  await assertWatchBlocked(opponent, route);
  await assertWatchBlocked(viewer, route);
  assert.equal((await guest(`${route}/settings`, publicSettings)).status, 401);
  assert.equal((await viewer(`${route}/settings`, publicSettings)).status, 403);
  assert.equal((await host(`${route}/settings`, { allowSpectators: 'true', publicRecruiting: true })).status, 400);
  assert.deepEqual((await ok(host, route)).room.settings, closed);

  assert.deepEqual((await configure(watchersOnly)).room.settings, watchersOnly);
  assert.deepEqual(await discover(), empty);
  const { room: watching } = await ok(viewer, route);
  assert.equal(watching.myColor, null);
  assert.equal(watching.isHost, false);
  assert.deepEqual(watching.settings, watchersOnly);

  assert.deepEqual((await configure(recruitingOnly)).room.settings, recruitingOnly);
  await assertWatchBlocked(viewer, route);
  assert.deepEqual(await discover(), { rooms: [
    { code: created.code, hostId, hostName: 'Host', status: 'waiting', canJoin: true, canWatch: false },
  ], next: null });
  assert.deepEqual((await configure(closed)).room.settings, closed);
  assert.deepEqual(await discover(), empty);
  await assertWatchBlocked(opponent, route);
  const { room: joined } = await ok(opponent, `${route}/join`, {});
  assert.equal(joined.myColor, 'red');
  assert.equal(joined.isHost, false);
  assert.equal(joined.status, 'setup');
  assert.deepEqual(joined.settings, closed);
  assert.equal((await opponent(`${route}/settings`, publicSettings)).status, 403);
  assert.equal((await ok(opponent, route)).room.myColor, 'red');
  assert.deepEqual(await ok(opponent, invite), { seated: true });

  const { room: opened } = await configure(publicSettings);
  assert.deepEqual(await discover(), { rooms: [
    { code: created.code, hostId, hostName: 'Host', status: 'waiting', canJoin: false, canWatch: true },
  ], next: null });
  const { room: ready } = await ok(opponent, `${route}/controller`, { kind: 'human', version: opened.version });
  const { room: full } = await ok(host, `${route}/controller`, { kind: 'human', version: ready.version });
  assert.equal(full.status, 'playing');
  assert.deepEqual(await discover(), { rooms: [
    { code: created.code, hostId, hostName: 'Host', status: 'playing', canJoin: false, canWatch: true },
  ], next: null });
  assert.deepEqual(await ok(viewer, lookup(created.code)), { room: {
    code: created.code, hostId, hostName: 'Host', status: 'playing', canJoin: false, canWatch: true,
  } });
  assert.equal((await viewer(`${route}/join`, {})).status, 409);
  assert.equal((await ok(viewer, route)).room.status, 'playing');
  await configure(recruitingOnly);
  await assertWatchBlocked(viewer, route);
  assert.deepEqual(await discover(), { rooms: [
    { code: created.code, hostId, hostName: 'Host', status: 'playing', canJoin: false, canWatch: false },
  ], next: null });
  assert.equal((await ok(host, route)).room.status, 'playing');
  assert.equal((await ok(opponent, route)).room.status, 'playing');
  await configure(publicSettings);
  const { room: ended } = await ok(opponent, `${route}/resign`, {});
  assert.equal(ended.status, 'finished');
  assert.equal(ended.winner, 'black');
  assert.deepEqual(await discover(), empty);
  assert.equal((await viewer(lookup(created.code))).status, 404);
  assert.equal((await viewer(invite)).status, 404);
  assert.deepEqual(await ok(opponent, invite), { seated: true });
  assert.equal((await viewer(`${route}/join`, {})).status, 409);

  const { room: ai } = await ok(host, lobby, { color: 'red', aiLevel: 'rookie' });
  const aiRoute = `${lobby}/${ai.code}`;
  assert.equal((await host(`${aiRoute}/settings`, publicSettings)).status, 409);
  assert.equal((await ok(viewer, aiRoute)).room.myColor, null);
  assert.equal((await opponent(`${aiRoute}/join`, {})).status, 409);
  assert.deepEqual(await discover(), empty);
});
