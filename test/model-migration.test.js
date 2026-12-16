import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const LEGACY_MODEL_MAGIC = 'XQMLP1\r\n';
const LEGACY_MODEL_BYTES = LEGACY_MODEL_MAGIC.length + 4 * ((144 + 1) * 128 + (128 + 1) * 64 + (64 + 1) * 180);

const project = fileURLToPath(new URL('../', import.meta.url));

test('old model schemas migrate and unversioned weights cannot enter new games', { timeout: 15000 }, async t => {
  const root = await realpath(tmpdir());
  const dir = await mkdtemp(join(root, 'chess-model-migration-'));
  const dbPath = join(dir, 'accounts.sqlite');
  const mailPath = join(dir, 'mail.log');
  const oldModel = 'a'.repeat(32);
  const oldDb = new DatabaseSync(dbPath);
  try {
    oldDb.exec(`CREATE TABLE models (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, weights BLOB NOT NULL, created_at INTEGER NOT NULL)`);
  } finally { oldDb.close(); }
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: project,
    env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', CHESS_LOCAL_PREVIEW: '0',
      CHESS_DB: dbPath, CHESS_MAIL_LOG: mailPath, CHESS_SMTP_URL: '', CHESS_PUBLIC_ORIGIN: '', CHESS_PIKAFISH: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(server, 'close');
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await closed;
    await rm(dir, { recursive: true, force: true });
  });
  let stdout = '', stderr = '', origin;
  server.stdout.on('data', data => { stdout += data; });
  server.stderr.on('data', data => { stderr += data; });
  for (let i = 0; i < 100 && server.exitCode === null && !origin; i++) {
    origin = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (!origin) await delay(40);
  }
  assert.ok(origin, `migration server did not start: ${stderr}`);

  const client = () => {
    let cookie;
    return async (route, body, method = body === undefined ? 'GET' : 'POST') => {
      const headers = { origin };
      if (cookie) headers.cookie = cookie;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const response = await fetch(origin + route, { method, headers,
        signal: AbortSignal.timeout(4500), body: body === undefined ? undefined : JSON.stringify(body) });
      cookie = response.headers.get('set-cookie')?.split(';', 1)[0] ?? cookie;
      return { status: response.status, data: await response.json() };
    };
  };
  const ok = async (request, route, body, method) => {
    const { status, data } = await request(route, body, method);
    assert.equal(status, 200, `${route}: ${JSON.stringify(data)}`);
    return data;
  };
  const register = async (request, email) => {
    await ok(request, '/api/email-code', { email });
    const lines = (await readFile(mailPath, 'utf8')).split(/\r?\n/);
    const code = lines.findLast(line => line.includes(`${email}:`))?.match(/\b(\d{6})\s*$/)?.[1];
    assert.ok(code);
    return (await ok(request, '/api/register', { email, code, password: 'chess-migrate-2026', displayName: 'Migration QA' })).user;
  };
  const owner = client(), other = client();
  const user = await register(owner, 'old-model-owner@example.test');
  await register(other, 'old-model-opponent@example.test');
  const db = new DatabaseSync(dbPath);
  try {
    const bytes = Buffer.alloc(LEGACY_MODEL_BYTES);
    bytes.write(LEGACY_MODEL_MAGIC, 'ascii');
    assert.ok(db.prepare('PRAGMA table_info(models)').all().some(({ name }) => name === 'architecture'));
    db.prepare('INSERT INTO models (id,owner,name,weights,created_at) VALUES (?,?,?,?,?)')
      .run(oldModel, user.id, 'Old model', bytes, Date.now());
  } finally { db.close(); }

  const list = await ok(owner, '/api/models');
  assert.equal(list.architecture, 'Xiaozu-M');
  assert.deepEqual(list.formats.map(({ extension }) => extension), ['.npz']);
  assert.equal(list.models[0].id, oldModel);
  assert.equal(list.models[0].archived, true);
  assert.deepEqual((await ok(other, '/api/models')).models, []);
  assert.equal((await owner('/api/rooms', { aiLevel: 'rookie', modelId: oldModel })).status, 400);

  const { room } = await ok(owner, '/api/rooms', {});
  const route = `/api/rooms/${room.code}`;
  const { room: joined } = await ok(other, `${route}/join`, {});
  assert.equal((await owner(`${route}/controller`, { kind: 'model', modelId: oldModel, version: joined.version })).status, 400);
  assert.deepEqual((await ok(owner, `/api/models/${oldModel}`, undefined, 'DELETE')).models, []);
});
