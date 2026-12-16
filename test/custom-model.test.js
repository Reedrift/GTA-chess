import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CUSTOM_MODEL_ARCHITECTURE, MODEL_MAX_BYTES } from '../xiaozu-model.mjs';

const execFileAsync = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.CHESS_MODEL_PYTHON || (process.platform === 'win32' ? 'py' : 'python3');

async function buildCustomFixture(dir) {
  const specPath = path.join(dir, 'custom.json');
  const npzPath = path.join(dir, 'custom.npz');
  const script = `
import json, sys, numpy as np
spec = {
  "version": 1,
  "name": "tiny-cnn",
  "layers": [
    {"name": "c1", "type": "conv2d", "in": "board_35", "in_channels": 35, "out_channels": 16, "kernel_size": 3, "padding": 1, "bias": False},
    {"name": "bn1", "type": "batch_norm2d", "in": "c1", "num_features": 16},
    {"name": "a1", "type": "relu", "in": "bn1"},
    {"name": "hwc", "type": "transpose", "in": "a1", "perm": [1, 2, 0]},
    {"name": "seq", "type": "reshape", "in": "hwc", "shape": [90, 16]},
    {"name": "pq", "type": "linear", "in": "seq", "in_features": 16, "out_features": 16},
    {"name": "pk", "type": "linear", "in": "seq", "in_features": 16, "out_features": 16},
    {"name": "p", "type": "bilinear_policy", "inputs": ["pq", "pk"]}
  ],
  "outputs": {"policy": "p"}
}
with open(sys.argv[1], "w", encoding="utf-8") as f:
  json.dump(spec, f)
rng = np.random.default_rng(123)
np.savez(
  sys.argv[2],
  **{
    "c1.weight": rng.normal(0, 0.1, (16, 35, 3, 3)).astype("<f4"),
    "bn1.running_mean": np.zeros(16, dtype="<f4"),
    "bn1.running_var": np.ones(16, dtype="<f4"),
    "bn1.weight": np.ones(16, dtype="<f4"),
    "bn1.bias": np.zeros(16, dtype="<f4"),
    "pq.weight": rng.normal(0, 0.1, (16, 16)).astype("<f4"),
    "pq.bias": np.zeros(16, dtype="<f4"),
    "pk.weight": rng.normal(0, 0.1, (16, 16)).astype("<f4"),
    "pk.bias": np.zeros(16, dtype="<f4"),
  }
)
`;
  const args = process.platform === 'win32' && python === 'py' ? ['-3.12', '-B', '-c', script, specPath, npzPath] : ['-B', '-c', script, specPath, npzPath];
  await execFileAsync(python, args, { cwd: project });
  return {
    spec: await readFile(specPath),
    weights: await readFile(npzPath)
  };
}

function client(origin) {
  let cookie;
  return async (route, method = 'GET', body) => {
    const headers = { origin };
    if (cookie) headers.cookie = cookie;
    const isForm = body instanceof FormData;
    const isBuf = Buffer.isBuffer(body);
    if (body !== undefined && !isForm) {
      headers['content-type'] = isBuf ? 'application/octet-stream' : 'application/json';
    }
    const response = await fetch(origin + route, {
      method,
      headers,
      body: isForm || isBuf || body === undefined ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
}

test('custom JSON + NPZ model uploads, validates, plays AI room, and challenges leaderboard', { timeout: 30000 }, async (t) => {
  assert.equal(MODEL_MAX_BYTES, 10 * 1024 * 1024);
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-custom-model-'));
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

  const { spec, weights } = await buildCustomFixture(directory);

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
      CHESS_LEADERBOARD_GAMES: '2',
      CHESS_LEADERBOARD_MAX_PLIES: '12'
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

  const req = client(origin);
  const email = 'custom-arch@example.test';
  assert.equal((await req('/api/email-code', 'POST', { email })).status, 200);
  const mail = (await readFile(mailPath, 'utf8')).split(/\r?\n/).findLast((l) => l.includes(`${email}:`));
  const code = mail?.match(/:\s*(\d{6})\s*$/)?.[1];
  assert.equal((await req('/api/register', 'POST', { email, displayName: '架构师', password: 'custom-password-19', code })).status, 200);

  // Reject malformed custom JSON
  const badForm = new FormData();
  badForm.append('spec', new Blob([JSON.stringify({ version: 99, layers: [], outputs: { policy: 'x' } })], { type: 'application/json' }), 'bad.json');
  badForm.append('weights', new Blob([weights], { type: 'application/octet-stream' }), 'custom.npz');
  const badRes = await req('/api/models?name=BadModel&architecture=custom', 'POST', badForm);
  assert.equal(badRes.status, 422);
  assert.match(badRes.data.error, /校验失败/);

  // Upload valid custom JSON + NPZ
  const form = new FormData();
  form.append('spec', new Blob([spec], { type: 'application/json' }), 'custom.json');
  form.append('weights', new Blob([weights], { type: 'application/octet-stream' }), 'custom.npz');
  const up = await req('/api/models?name=TinyCNN&architecture=custom', 'POST', form);
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const model = up.data.models[0];
  assert.equal(model.name, 'TinyCNN');
  assert.equal(model.architecture, CUSTOM_MODEL_ARCHITECTURE);

  // Play a solo AI room with the custom model
  const roomRes = await req('/api/rooms', 'POST', { color: 'red', aiLevel: 'rookie', modelId: model.id });
  assert.equal(roomRes.status, 200);
  assert.equal(roomRes.data.room.status, 'setup');
  const startRes = await req(`/api/rooms/${roomRes.data.room.code}/controller`, 'POST', { kind: 'model', modelId: model.id, version: roomRes.data.room.version });
  assert.equal(startRes.status, 200);
  assert.equal(startRes.data.room.status, 'playing');
  let playedMove = false;
  for (let i = 0; i < 60; i++) {
    await delay(100);
    const polled = (await req(`/api/rooms/${roomRes.data.room.code}`)).data.room;
    if (polled.history.length >= 1) {
      playedMove = true;
      break;
    }
  }
  assert.ok(playedMove, 'Custom model should play a legal move in AI room');

  // Resign solo room so model can be tested cleanly on leaderboard & deleted later
  const latestRoom = (await req(`/api/rooms/${roomRes.data.room.code}`)).data.room;
  if (!latestRoom.winner) {
    await req(`/api/rooms/${latestRoom.code}/resign`, 'POST', { version: latestRoom.version });
  }

  // Enroll in leaderboard & challenge ai:rookie
  const enrolled = await req('/api/leaderboard/enroll', 'POST', { modelId: model.id });
  assert.equal(enrolled.status, 200);
  const customEntry = enrolled.data.entries.at(-1);
  assert.equal(customEntry.modelId, model.id);
  assert.ok(Number.isInteger(customEntry.parameters) && customEntry.parameters > 5000);
  assert.equal(enrolled.data.entries[0].parameters, null);

  const started = await req('/api/leaderboard/challenges', 'POST', { challengerModelId: model.id, defenderModelId: 'ai:rookie' });
  assert.equal(started.status, 200);
  let finished;
  for (let i = 0; i < 120; i++) {
    await delay(100);
    const polled = (await req(`/api/leaderboard/challenges/${started.data.challenge.id}`)).data.challenge;
    if (polled.status === 'completed' || polled.status === 'failed') {
      finished = polled;
      break;
    }
  }
  assert.ok(finished, `Custom model challenge timed out: ${stderr}`);
  assert.equal(finished.status, 'completed', finished.error || 'expected completed');
  assert.equal(finished.games.length, 2);

  // Delete custom model cleanly
  assert.equal((await req(`/api/models/${model.id}`, 'DELETE')).status, 200);
});
