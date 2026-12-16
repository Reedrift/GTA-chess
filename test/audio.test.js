import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const project = fileURLToPath(new URL('../', import.meta.url));
const password = 'audio-test-password-17';
const mailLine = /:\s*(\d{6})\s*$/;

function wav(sample = 1024, sampleRate = 24000, samples = 240) {
  const body = Buffer.alloc(44 + samples * 2);
  body.write('RIFF', 0);
  body.writeUInt32LE(body.length - 8, 4);
  body.write('WAVEfmt ', 8);
  body.writeUInt32LE(16, 16);
  body.writeUInt16LE(1, 20); // PCM
  body.writeUInt16LE(1, 22); // Mono
  body.writeUInt32LE(sampleRate, 24);
  body.writeUInt32LE(sampleRate * 2, 28);
  body.writeUInt16LE(2, 32);
  body.writeUInt16LE(16, 34);
  body.write('data', 36);
  body.writeUInt32LE(samples * 2, 40);
  if (samples) body.writeInt16LE(sample, 44);
  return body;
}

function session(origin) {
  let cookie;
  return async (route, method = 'GET', value, overrides = {}) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    const binary = Buffer.isBuffer(value);
    if (value !== undefined) headers['content-type'] = binary ? 'audio/wav' : 'application/json';
    const response = await fetch(origin + route, {
      method, headers: { ...headers, ...overrides }, body: binary || value === undefined ? value : JSON.stringify(value),
      signal: AbortSignal.timeout(3000),
    });
    const updatedCookie = response.headers.get('set-cookie');
    if (updatedCookie) cookie = updatedCookie.split(';', 1)[0];
    return response;
  };
}

async function json(response) {
  const data = await response.json();
  assert.ok(response.ok, `${response.url}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

async function wavResponse(response, expected) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^audio\/wav(?:;|$)/i);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
}

test('validates and persists capture sounds without changing clips already used in a game', { timeout: 18000 }, async t => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-audio-test-'));
  const mailPath = path.join(directory, 'mail.log');
  const defaultWinPath = path.join(directory, 'default-win.wav');
  const defaultBackgroundPath = path.join(directory, 'default-background.mp3');
  let server;
  async function stop() {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill();
      await closed;
    }
  }
  t.after(async () => {
    await stop();
    if (path.dirname(directory) === temporaryRoot && path.basename(directory).startsWith('chess-audio-test-')) {
      await rm(directory, { force: true, recursive: true });
    }
  });

  async function start(defaultWinAudio = '', defaultBackgroundAudio = '', extraEnv = {}) {
    let stdout = '', stderr = '';
    server = spawn(process.execPath, ['server.mjs'], {
      cwd: project, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0',
        CHESS_DB: path.join(directory, 'chess.sqlite'), CHESS_MAIL_LOG: mailPath,
        CHESS_PUBLIC_ORIGIN: '', CHESS_SMTP_URL: '', CHESS_DEFAULT_CAPTURE_AUDIO: '',
        CHESS_DEFAULT_CAPTURED_AUDIO: '', CHESS_DEFAULT_WIN_AUDIO: defaultWinAudio,
        CHESS_DEFAULT_LOSS_AUDIO: '', CHESS_DEFAULT_BACKGROUND_AUDIO: defaultBackgroundAudio,
        CHESS_DEFAULT_CAPTURE_LABEL: '', CHESS_DEFAULT_CAPTURED_LABEL: '',
        CHESS_DEFAULT_WIN_LABEL: '', CHESS_DEFAULT_LOSS_LABEL: '',
        CHESS_DEFAULT_BACKGROUND_LABEL: '', ...extraEnv },
    });
    server.on('error', error => { stderr += String(error); });
    server.stdout.setEncoding('utf8').on('data', value => { stdout += value; });
    server.stderr.setEncoding('utf8').on('data', value => { stderr += value; });
    for (let i = 0; i < 100 && server.exitCode === null; i++) {
      const origin = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (origin) return origin;
      await delay(40);
    }
    assert.fail(`Could not start the local chess server: ${stderr}`);
  }

  async function register(request, email, displayName) {
    const delivery = await json(await request('/api/email-code', 'POST', { email }));
    assert.equal(delivery.delivery, 'local');
    const mail = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast(line => line.includes(`${email}:`));
    const code = mail?.match(mailLine)?.[1];
    assert.ok(code);
    return (await json(await request('/api/register', 'POST', { email, displayName, password, code }))).user;
  }

  async function put(request, role, effect, body) {
    const response = await request(`/api/sounds?role=${role}&effect=${effect}`, 'POST', body);
    const user = (await json(response)).user;
    const id = user.sounds[role][effect];
    assert.match(id, /^[0-9a-f]{32}$/);
    return id;
  }

  const origin = await start();
  const anonymous = session(origin);
  const red = session(origin);
  const black = session(origin);
  const redEmail = 'red-audio@example.test';
  await register(red, redEmail, '红方音效');
  await register(black, 'black-audio@example.test', '黑方音效');

  const cannonClip = wav(710);
  const knightClip = wav(-710);
  const winClip = wav(805);
  const capSlot = '/api/sounds?role=c&effect=capture';
  const musicSlot = '/api/sounds?role=music&effect=background';
  const personalMusic = id => `/api/sounds/music/${id}`;
  const mp3 = Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), Buffer.alloc(1024, 0xaa)]);
  const failed = await anonymous(capSlot, 'POST', cannonClip);
  assert.equal(failed.status, 401);
  assert.equal((await anonymous(capSlot, 'DELETE')).status, 401);
  assert.equal((await anonymous('/api/audio-defaults')).status, 200);
  assert.equal((await anonymous('/api/sounds/default/win')).status, 404);
  assert.deepEqual(await json(await red('/api/audio-defaults')),
    { capture: false, captured: false, win: false, loss: false, background: false });
  assert.deepEqual(await json(await red('/api/audio-labels')),
    { capture: '', captured: '', win: '', loss: '', background: '' });
  assert.equal((await red('/api/sounds/default/win')).status, 404);
  assert.equal((await red('/api/sounds/default/background')).status, 404);

  for (const invalid of [Buffer.from('bad data'), wav(0, 48000), wav(0, 24000, 0), wav(0, 24000, 120001)]) {
    const response = await red(capSlot, 'POST', invalid);
    assert.ok(response.status >= 400 && response.status < 500, 'the server rejects an invalid WAV');
  }
  for (const invalidSlot of ['/api/sounds?role=z&effect=capture', '/api/sounds?role=k&effect=other']) {
    const response = await red(invalidSlot, 'POST', cannonClip);
    assert.ok(response.status >= 400 && response.status < 500, 'the server rejects an unknown slot');
  }

  const cannonId = await put(red, 'c', 'capture', cannonClip);
  const irrelevantId = await put(red, 'n', 'captured', wav(300));
  const knightId = await put(black, 'n', 'captured', knightClip);
  const winId = await put(red, 'result', 'win', winClip);
  const asset = id => `/api/sounds/${id}`;
  assert.equal((await anonymous(asset(cannonId))).status, 401);
  assert.equal((await red(asset('0'.repeat(32)))).status, 404);
  await wavResponse(await red(asset(cannonId)), cannonClip);
  await wavResponse(await black(asset(knightId)), knightClip);

  await t.test('a background track accepts native audio and only its owner can stream it', async () => {
    assert.equal((await anonymous(musicSlot, 'POST', mp3)).status, 401);
    assert.equal((await anonymous(musicSlot, 'DELETE')).status, 401);
    assert.equal((await red(musicSlot, 'POST', mp3, { 'content-type': 'text/html' })).status, 415);
    assert.equal((await red(musicSlot, 'POST', Buffer.from('invalid'))).status, 422);
    assert.equal((await red(musicSlot, 'POST', Buffer.alloc(12 * 1024 * 1024 + 1))).status, 413);
    const longWav = wav(808, 48000, 3 * 1024 * 1024);
    const original = await put(red, 'music', 'background', longWav);
    assert.equal((await anonymous(personalMusic(original))).status, 401);
    assert.equal((await black(personalMusic(original))).status, 404);
    assert.equal((await black(personalMusic(original), 'HEAD')).status, 404);
    assert.equal((await red(asset(original))).status, 404);
    assert.equal((await black(asset(original))).status, 404);
    assert.equal((await red(personalMusic(cannonId))).status, 404);
    const clip = await red(personalMusic(original));
    assert.equal(clip.headers.get('cache-control'), 'no-store');
    await wavResponse(clip, longWav);
    assert.equal(await put(red, 'music', 'background', longWav), original);

    const track = (await json(await red(musicSlot, 'POST', mp3, { 'content-type': 'application/octet-stream' }))).user.sounds.music.background;
    assert.notEqual(track, original);
    assert.equal((await red(personalMusic(original))).status, 404);
    const partial = await red(personalMusic(track), 'GET', undefined, { Range: 'bytes=3-22' });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-type'), 'audio/mpeg');
    assert.equal(partial.headers.get('accept-ranges'), 'bytes');
    assert.equal(partial.headers.get('content-range'), `bytes 3-22/${mp3.length}`);
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), mp3.subarray(3, 23));
    const tail = await red(personalMusic(track), 'GET', undefined, { Range: 'bytes=-6' });
    assert.equal(tail.status, 206);
    assert.deepEqual(Buffer.from(await tail.arrayBuffer()), mp3.subarray(-6));
    const invalidRange = await red(personalMusic(track), 'GET', undefined, { Range: `bytes=${mp3.length}-` });
    assert.equal(invalidRange.status, 416);
    assert.equal(invalidRange.headers.get('content-range'), `bytes */${mp3.length}`);
    const head = await red(personalMusic(track), 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(mp3.length));
    assert.deepEqual(await head.text(), '');
  });
  const musicId = (await json(await red('/api/me'))).user.sounds.music?.background;
  assert.match(musicId, /^[0-9a-f]{32}$/);

  const created = (await json(await red('/api/rooms', 'POST', { color: 'red' }))).room;
  const room = `/api/rooms/${created.code}`;
  const joined = (await json(await black(`${room}/join`, 'POST', {}))).room;
  const redReady = (await json(await red(`${room}/controller`, 'POST', { kind: 'human', version: joined.version }))).room;
  const ready = (await json(await black(`${room}/controller`, 'POST', { kind: 'human', version: redReady.version }))).room;
  const played = (await json(await red(`${room}/move`, 'POST', { from: 64, to: 1, version: ready.version }))).room;
  assert.deepEqual(played.history.at(-1).sounds, { capture: cannonId, captured: knightId });

  const replacement = wav(1010);
  const replacementId = await put(red, 'c', 'capture', replacement);
  assert.notEqual(replacementId, cannonId);
  const blackProfile = (await json(await black('/api/sounds?role=n&effect=captured', 'DELETE'))).user;
  assert.equal(blackProfile.sounds?.n?.captured, undefined);
  const redProfile = (await json(await red('/api/sounds?role=n&effect=captured', 'DELETE'))).user;
  assert.equal(redProfile.sounds?.n?.captured, undefined);
  assert.equal((await red(asset(irrelevantId))).status, 404);
  await wavResponse(await red(asset(cannonId)), cannonClip);
  await wavResponse(await black(asset(knightId)), knightClip);

  await stop();
  const defaultWin = wav(1200);
  await writeFile(defaultWinPath, defaultWin);
  await writeFile(defaultBackgroundPath, mp3);
  const reconnected = session(await start(defaultWinPath, defaultBackgroundPath, {
    CHESS_DEFAULT_WIN_LABEL: 'Custom Win Track',
    CHESS_DEFAULT_BACKGROUND_LABEL: 'Lobby BGM'
  }));
  const login = await json(await reconnected('/api/login', 'POST', { email: redEmail, password }));
  assert.equal(login.user.sounds.c.capture, replacementId);
  assert.equal(login.user.sounds.result.win, winId);
  assert.equal(login.user.sounds.music.background, musicId);
  assert.deepEqual(await json(await reconnected('/api/audio-defaults')),
    { capture: false, captured: false, win: true, loss: false, background: true });
  assert.deepEqual(await json(await reconnected('/api/audio-labels')),
    { capture: '', captured: '', win: 'Custom Win Track', loss: '', background: 'Lobby BGM' });
  const background = await reconnected('/api/sounds/default/background');
  assert.equal(background.status, 200);
  assert.equal(background.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(Buffer.from(await background.arrayBuffer()), mp3);
  assert.equal((await json(await reconnected(musicSlot, 'DELETE'))).user.sounds.music, undefined);
  assert.equal((await reconnected(personalMusic(musicId))).status, 404);
  await wavResponse(await reconnected('/api/sounds/default/win'), defaultWin);
  await wavResponse(await reconnected(asset(winId)), winClip);
  const resumed = (await json(await reconnected(room))).room;
  assert.deepEqual(resumed.history.at(-1).sounds, { capture: cannonId, captured: knightId });
  await wavResponse(await reconnected(asset(replacementId)), replacement);
  await wavResponse(await reconnected(asset(cannonId)), cannonClip);
  await wavResponse(await reconnected(asset(knightId)), knightClip);

  await stop();
  const defaultLossMp3Path = path.join(directory, 'default-loss.mp3');
  const fakeMp3 = Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), Buffer.alloc(1024, 0xaa)]);
  await writeFile(defaultLossMp3Path, fakeMp3);
  const mp3Origin = await (async () => {
    let stdout = '', stderr = '';
    server = spawn(process.execPath, ['server.mjs'], {
      cwd: project, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0',
        CHESS_DB: path.join(directory, 'chess.sqlite'), CHESS_MAIL_LOG: mailPath,
        CHESS_PUBLIC_ORIGIN: '', CHESS_SMTP_URL: '', CHESS_DEFAULT_CAPTURE_AUDIO: '',
        CHESS_DEFAULT_CAPTURED_AUDIO: '', CHESS_DEFAULT_WIN_AUDIO: '',
        CHESS_DEFAULT_LOSS_AUDIO: defaultLossMp3Path, CHESS_DEFAULT_BACKGROUND_AUDIO: '' },
    });
    server.stdout.setEncoding('utf8').on('data', value => { stdout += value; });
    server.stderr.setEncoding('utf8').on('data', value => { stderr += value; });
    for (let i = 0; i < 100 && server.exitCode === null; i++) {
      const o = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (o) return o;
      await delay(40);
    }
    assert.fail(`Could not start server with MP3 default: ${stderr}`);
  })();
  const mp3Res = await fetch(mp3Origin + '/api/sounds/default/loss', { headers: { Range: 'bytes=0-15' } });
  assert.equal(mp3Res.status, 206);
  assert.match(mp3Res.headers.get('content-type'), /^audio\/mpeg(?:;|$)/i);
  assert.equal(mp3Res.headers.get('content-range'), `bytes 0-15/${fakeMp3.length}`);
  assert.deepEqual(Buffer.from(await mp3Res.arrayBuffer()), fakeMp3.subarray(0, 16));
});
