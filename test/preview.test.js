import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, realpath, rm } from 'node:fs/promises';
import { get, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { MODEL_ARCHITECTURE, MODEL_MAX_BYTES } from '../xiaozu-model.mjs';
import { initialBoard, playMove } from '../public/rules.js';
import { modelFixture, modelUpload } from './xiaozu-fixture.js';

const project = fileURLToPath(new URL('../', import.meta.url));

function launch(env) {
  let stdout = '', stderr = '';
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: project, env: { ...process.env, PORT: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(server, 'close');
  server.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  server.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  return {
    closed,
    output: () => stdout + stderr,
    async origin() {
      for (let i = 0; i < 130 && server.exitCode === null; i++) {
        const url = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (url) return url;
        await delay(40);
      }
      assert.fail(`Local loopback server did not start: ${stdout}${stderr}`);
    },
    async stop() {
      if (server.exitCode === null && server.signalCode === null) server.kill();
      await closed;
    },
  };
}

function client(origin, restoredCookie) {
  let cookie = restoredCookie;
  return {
    cookie: () => cookie,
    async request(route, method = 'GET', body) {
      const headers = { origin };
      if (cookie) headers.cookie = cookie;
      const binary = Buffer.isBuffer(body);
      const multipart = body instanceof FormData;
      if (body !== undefined && !multipart) headers['content-type'] = binary ? 'application/octet-stream' : 'application/json';
      const response = await fetch(origin + route, {
        method, headers, body: binary || multipart || body === undefined ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';', 1)[0];
      return { status: response.status, data: await response.json(), setCookie };
    },
  };
}

test('loopback preview guests stay separate, persist settings, and leave the regular database untouched', { timeout: 18000 }, async t => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-preview-test-'));
  const previewDir = path.join(directory, 'preview');
  const regularFile = path.join(directory, 'ordinary.sqlite');
  const mail = path.join(directory, 'unused-mail.log');
  const local = { NODE_ENV: 'test', CHESS_DB: regularFile, CHESS_MAIL_LOG: mail,
    CHESS_PREVIEW_DATA_DIR: previewDir, CHESS_PUBLIC_ORIGIN: '', CHESS_MAIL_FROM: '' };
  const preview = { ...local, HOST: '0.0.0.0', CHESS_LOCAL_PREVIEW: '1', CHESS_SMTP_URL: 'ignored-preview-smtp-setting' };
  const servers = [];
  function start(env) {
    const server = launch(env);
    servers.push(server);
    return server;
  }
  t.after(async () => {
    await Promise.all(servers.map(server => server.stop()));
    if (path.dirname(directory) === temporaryRoot && path.basename(directory).startsWith('chess-preview-test-')) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  const initial = start(preview);
  const origin = await initial.origin();
  const foreignHost = await new Promise((resolve, reject) => {
    const request = get(`${origin}/api/me`, { headers: { host: 'preview.example.test' }, timeout: 3000 }, response => {
      response.resume();
      resolve(response);
    });
    request.on('error', reject);
    request.on('timeout', () => request.destroy(new Error('Preview Host check timed out')));
  });
  assert.equal(foreignHost.statusCode, 403);
  assert.equal(foreignHost.headers['set-cookie'], undefined);
  const first = client(origin);
  const second = client(origin);
  const identity = await first.request('/api/me');
  const other = await second.request('/api/me');
  for (const info of [identity, other]) {
    assert.equal(info.status, 200, initial.output());
    assert.equal(info.data.localPreview, true);
    assert.ok(info.data.user?.id);
    assert.match(info.setCookie, /^chess_preview=/);
    assert.match(info.setCookie, /HttpOnly/i);
  }
  assert.notEqual(first.cookie(), second.cookie());
  assert.notEqual(identity.data.user.id, other.data.user.id);

  const profile = { displayName: 'Preview User', riverName: 'Guest River', pieces: { r: 'R' } };
  const updated = await first.request('/api/profile', 'PATCH', profile);
  assert.equal(updated.status, 200);
  assert.equal(updated.data.user.displayName, profile.displayName);
  assert.equal(updated.data.user.riverName, profile.riverName);
  assert.equal(updated.data.user.pieces.r, 'R');
  assert.notEqual((await second.request('/api/me')).data.user.displayName, profile.displayName);

  const upload = await first.request('/api/models?name=Guest-model', 'POST', modelUpload(await modelFixture()));
  assert.equal(upload.status, 200);
  const [model] = upload.data.models;
  assert.ok(model?.id);
  assert.deepEqual((await second.request('/api/models')).data.models, []);

  for (const route of ['email-code', 'register', 'login', 'logout']) {
    const response = await first.request(`/api/${route}`, 'POST', { email: 'no-mail@example.test' });
    assert.ok(response.status >= 400 && response.status < 500, `${route} is unavailable in preview`);
  }
  assert.equal((await first.request('/api/me')).data.user.id, identity.data.user.id);
  await access(path.join(previewDir, 'guest-preview.sqlite'));
  await assert.rejects(access(regularFile), { code: 'ENOENT' });
  await assert.rejects(access(mail), { code: 'ENOENT' });

  await initial.stop();
  const newOrigin = await start(preview).origin();
  const restored = client(newOrigin, first.cookie());
  const persisted = (await restored.request('/api/me')).data.user;
  assert.equal(persisted.id, identity.data.user.id);
  assert.equal(persisted.displayName, profile.displayName);
  assert.equal((await restored.request('/api/models')).data.models[0].id, model.id);

  const normal = await start({ ...local, HOST: '127.0.0.1', CHESS_LOCAL_PREVIEW: '0', CHESS_SMTP_URL: '' }).origin();
  const regular = client(normal, first.cookie());
  const ordinaryIdentity = await regular.request('/api/me');
  assert.equal(ordinaryIdentity.status, 200);
  assert.equal(ordinaryIdentity.data.user, null);
  assert.notEqual(ordinaryIdentity.data.localPreview, true);
  assert.equal(ordinaryIdentity.setCookie, null);
  assert.equal((await regular.request('/api/models')).status, 401);
  await access(regularFile);
});

test('production cannot start with guest preview enabled', { timeout: 4500 }, async t => {
  const server = launch({ NODE_ENV: 'production', CHESS_LOCAL_PREVIEW: '1', CHESS_DB: ':memory:',
    CHESS_PUBLIC_ORIGIN: 'https://example.test', CHESS_SMTP_URL: 'smtps://localhost:465',
    CHESS_MAIL_FROM: 'unused@example.test' });
  t.after(() => server.stop());
  const [exitCode] = await server.closed;
  assert.notEqual(exitCode, 0);
  assert.match(server.output(), /CHESS_LOCAL_PREVIEW|preview|预览/i);
});

test('preview models always use legal moves and remain private to their owner', { timeout: 15000 }, async t => {
  const temporaryRoot = await realpath(tmpdir());
  const directory = await mkdtemp(path.join(temporaryRoot, 'chess-preview-model-test-'));
  const server = launch({ NODE_ENV: 'test', CHESS_LOCAL_PREVIEW: '1', CHESS_PREVIEW_DATA_DIR: directory,
    CHESS_PUBLIC_ORIGIN: '', CHESS_SMTP_URL: '', CHESS_PIKAFISH: '' });
  t.after(async () => {
    await server.stop();
    if (path.dirname(directory) === temporaryRoot && path.basename(directory).startsWith('chess-preview-model-test-')) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  const origin = await server.origin();
  const owner = client(origin);
  const other = client(origin);
  await owner.request('/api/me');
  await other.request('/api/me');

  const url = '/api/models?name=Open-check';
  const invalidZip = Buffer.alloc(64);
  invalidZip.writeUInt32LE(0x04034b50);
  assert.equal((await owner.request(url, 'POST', modelUpload(invalidZip))).status, 422);
  assert.equal((await owner.request(url, 'POST', Buffer.from('XQW1'))).status, 415);
  const oversizeStatus = await new Promise((resolve, reject) => {
    const req = httpRequest(origin + url, {
      method: 'POST',
      headers: {
        origin,
        cookie: owner.cookie(),
        'content-type': 'multipart/form-data; boundary=oversize',
        'content-length': String(MODEL_MAX_BYTES + 512 * 1024)
      },
      timeout: 5000
    }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('timeout', () => req.destroy(new Error('Oversize upload check timed out')));
    req.on('error', err => {
      if (err.code !== 'ECONNRESET' && err.code !== 'EPIPE') reject(err);
    });
    req.write('--oversize--');
  });
  assert.equal(oversizeStatus, 413);

  const uploaded = await owner.request(url, 'POST', modelUpload(await modelFixture()));
  assert.equal(uploaded.status, 200);
  assert.equal(uploaded.data.models[0].architecture, MODEL_ARCHITECTURE);
  const input = { color: 'red', aiLevel: 'rookie', modelId: uploaded.data.models[0].id };
  assert.equal((await other.request('/api/rooms', 'POST', input)).status, 404);
  assert.equal((await other.request(`/api/models/${input.modelId}`, 'DELETE')).status, 404);

  const created = await owner.request('/api/rooms', 'POST', input);
  assert.equal(created.status, 200);
  const code = created.data.room.code;
  assert.equal(Object.hasOwn(created.data.room, 'filterLegal'), false);
  const confirmed = await owner.request(`/api/rooms/${code}/controller`, 'POST', {
    kind: 'model',
    modelId: input.modelId,
    version: created.data.room.version
  });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.room.status, 'playing');
  const deadline = Date.now() + 8000;
  let opening;
  do {
    const response = await owner.request(`/api/rooms/${code}`);
    assert.equal(response.status, 200);
    assert.equal(response.data.room.winner, null, response.data.room.reason);
    opening = response.data.room.history[0];
    if (opening) break;
    await delay(70);
  } while (Date.now() < deadline);
  assert.ok(opening, `Model did not move in room ${code}: ${server.output()}`);
  assert.equal(opening.color, 'red');
  assert.ok(playMove(initialBoard(), 'red', opening.from, opening.to));
});
