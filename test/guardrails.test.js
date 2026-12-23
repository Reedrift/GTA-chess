import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadConfig } from '../lib/config.mjs';
import { MODEL_GLOBAL_MAX_STORAGE_BYTES } from '../xiaozu-model.mjs';

const execFileAsync = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.CHESS_MODEL_PYTHON || (process.platform === 'win32' ? 'py' : 'python3');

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
    const isForm = body instanceof FormData;
    if (body !== undefined && !isForm) headers['content-type'] = 'application/json';
    const response = await fetch(`${origin}${route}`, {
      method,
      headers,
      body: isForm || body === undefined ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  };
}

async function buildTinyCustomModel(dir) {
  const specPath = path.join(dir, 'tiny.json');
  const npzPath = path.join(dir, 'tiny.npz');
  const script = `
import json, sys, numpy as np
spec = {
  "version": 1,
  "name": "tiny-guardrail",
  "layers": [
    {"name": "c1", "type": "conv2d", "in": "board_35", "in_channels": 35, "out_channels": 8, "kernel_size": 1, "bias": False},
    {"name": "a1", "type": "relu", "in": "c1"},
    {"name": "hwc", "type": "transpose", "in": "a1", "perm": [1, 2, 0]},
    {"name": "seq", "type": "reshape", "in": "hwc", "shape": [90, 8]},
    {"name": "pq", "type": "linear", "in": "seq", "in_features": 8, "out_features": 8},
    {"name": "pk", "type": "linear", "in": "seq", "in_features": 8, "out_features": 8},
    {"name": "p", "type": "bilinear_policy", "inputs": ["pq", "pk"]}
  ],
  "outputs": {"policy": "p"}
}
with open(sys.argv[1], "w", encoding="utf-8") as f:
  json.dump(spec, f)
rng = np.random.default_rng(7)
np.savez(
  sys.argv[2],
  **{
    "c1.weight": rng.normal(0, 0.1, (8, 35, 1, 1)).astype("<f4"),
    "pq.weight": rng.normal(0, 0.1, (8, 8)).astype("<f4"),
    "pq.bias": np.zeros(8, dtype="<f4"),
    "pk.weight": rng.normal(0, 0.1, (8, 8)).astype("<f4"),
    "pk.bias": np.zeros(8, dtype="<f4"),
  }
)
`;
  const args = process.platform === 'win32' && python === 'py'
    ? ['-3.12', '-B', '-c', script, specPath, npzPath]
    : ['-B', '-c', script, specPath, npzPath];
  await execFileAsync(python, args, { cwd: project });
  return {
    spec: await readFile(specPath),
    weights: await readFile(npzPath)
  };
}

test('default config exposes 200/day mail cap and 10 GiB global model storage cap', () => {
  assert.equal(MODEL_GLOBAL_MAX_STORAGE_BYTES, 10 * 1024 * 1024 * 1024);
  const cfg = loadConfig(project, {}, ['node', 'server.mjs']);
  assert.equal(cfg.dailyMailLimit, 200);
  assert.equal(cfg.modelTotalStorageBytes, 10 * 1024 * 1024 * 1024);
});

test('global daily mail cap persists across restarts and blocks both register and reset codes', { timeout: 30000 }, async (t) => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-mail-cap-'));
  const port = await getPort();
  const origin = `http://127.0.0.1:${port}`;
  const dbPath = path.join(directory, 'chess.sqlite');
  const mailPath = path.join(directory, 'mail.log');
  let server;

  t.after(async () => {
    await stop(server);
    await rm(directory, { force: true, recursive: true });
  });

  async function start() {
    server = spawn(process.execPath, ['server.mjs'], {
      cwd: project,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env,
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: String(port),
        CHESS_DB: dbPath,
        CHESS_MAIL_LOG: mailPath,
        CHESS_PUBLIC_ORIGIN: '',
        CHESS_SMTP_URL: '',
        CHESS_PIKAFISH: '',
        CHESS_DAILY_MAIL_LIMIT: '2'
      }
    });
    const probe = client(origin);
    for (let i = 0; i < 100 && server.exitCode === null; i++) {
      try {
        if ((await probe('/api/health')).status === 200) return;
      } catch { /* Starting up. */ }
      await delay(50);
    }
    assert.fail('Server did not start');
  }

  await start();
  const api = client(origin);

  const first = await api('/api/email-code', { method: 'POST', body: { email: 'one@example.com' } });
  assert.equal(first.status, 200);

  const codeLines = (await readFile(mailPath, 'utf8')).trim().split(/\r?\n/);
  const code = codeLines.at(-1).match(/\b(\d{6})\s*$/)?.[1];
  assert.ok(code);
  const reg = await api('/api/register', {
    method: 'POST',
    body: { email: 'one@example.com', password: 'password-1234', displayName: '测试甲', code }
  });
  assert.equal(reg.status, 200);

  // 2nd mail of the day (password reset) consumes the remaining daily slot.
  const second = await api('/api/password-reset/code', { method: 'POST', body: { email: 'one@example.com' } });
  assert.equal(second.status, 200);

  // 3rd mail of the day is blocked by global daily cap.
  const third = await api('/api/email-code', { method: 'POST', body: { email: 'two@example.com' } });
  assert.equal(third.status, 429);
  assert.match(third.data.error, /今日验证码发送额度已达上限/);

  // Restart server and verify quota persists in SQLite.
  await stop(server);
  await start();
  const afterRestart = await api('/api/email-code', { method: 'POST', body: { email: 'three@example.com' } });
  assert.equal(afterRestart.status, 429);
});

test('global model storage cap rejects uploads across accounts and frees space after deletion', { timeout: 30000 }, async (t) => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-model-cap-'));
  const port = await getPort();
  const origin = `http://127.0.0.1:${port}`;
  const dbPath = path.join(directory, 'chess.sqlite');
  const mailPath = path.join(directory, 'mail.log');
  let server;

  t.after(async () => {
    await stop(server);
    await rm(directory, { force: true, recursive: true });
  });

  const { spec, weights } = await buildTinyCustomModel(directory);
  const singleModelBytes = spec.length + weights.length;
  // Allow room for exactly one model across the entire site.
  const totalCap = singleModelBytes + Math.floor(singleModelBytes / 2);

  server = spawn(process.execPath, ['server.mjs'], {
    cwd: project,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      CHESS_DB: dbPath,
      CHESS_MAIL_LOG: mailPath,
      CHESS_PUBLIC_ORIGIN: '',
      CHESS_SMTP_URL: '',
      CHESS_PIKAFISH: '',
      CHESS_MODEL_TOTAL_STORAGE_BYTES: String(totalCap)
    }
  });

  const probe = client(origin);
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    try {
      if ((await probe('/api/health')).status === 200) break;
    } catch { /* Starting up. */ }
    await delay(50);
  }

  async function registerUser(api, email, displayName) {
    assert.equal((await api('/api/email-code', { method: 'POST', body: { email } })).status, 200);
    const lines = (await readFile(mailPath, 'utf8')).trim().split(/\r?\n/);
    const code = lines.findLast(l => l.includes(`${email}:`))?.match(/\b(\d{6})\s*$/)?.[1];
    assert.ok(code);
    assert.equal((await api('/api/register', {
      method: 'POST',
      body: { email, password: 'password-1234', displayName, code }
    })).status, 200);
  }

  const uploadForm = () => {
    const form = new FormData();
    form.set('spec', new Blob([spec], { type: 'application/json' }), 'tiny.json');
    form.set('weights', new Blob([weights], { type: 'application/octet-stream' }), 'tiny.npz');
    return form;
  };

  const alice = client(origin);
  const bob = client(origin);
  await registerUser(alice, 'alice-cap@example.com', '甲棋手');
  await registerUser(bob, 'bob-cap@example.com', '乙棋手');

  // Alice uploads the 1st model -> fits inside global cap.
  const up1 = await alice('/api/models?name=TinyA', { method: 'POST', body: uploadForm() });
  assert.equal(up1.status, 200);
  const aliceModelId = up1.data.models[0].id;

  // Bob tries to upload a 2nd model -> personal quota is empty, but global cap blocks it with 507.
  const up2 = await bob('/api/models?name=TinyB', { method: 'POST', body: uploadForm() });
  assert.equal(up2.status, 507);
  assert.match(up2.data.error, /全站模型存储空间已满/);

  // Alice deletes her model -> frees global space -> Bob can now upload.
  const del = await alice(`/api/models/${aliceModelId}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const up3 = await bob('/api/models?name=TinyB', { method: 'POST', body: uploadForm() });
  assert.equal(up3.status, 200);
  assert.equal(up3.data.models.length, 1);
});
