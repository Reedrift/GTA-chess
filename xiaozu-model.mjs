import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const MODEL_ARCHITECTURE = 'Xiaozu-M';
export const MODEL_PARAMETERS = 1597587;
export const MODEL_MAX_BYTES = 8 * 1024 * 1024;
const script = fileURLToPath(new URL('./xiaozu-worker.py', import.meta.url));

export function modelMoveRoll(seed, ply) {
  const digest = createHmac('sha256', Buffer.from(seed, 'hex')).update(`xiaozu-move-v1:${ply}`).digest();
  // Use exactly 53 bits so rounding cannot produce 1.
  return (digest.readUInt32BE(0) * 2 ** 21 + (digest.readUInt32BE(4) >>> 11)) / 2 ** 53;
}

export function createModelRuntime({ python = process.env.CHESS_MODEL_PYTHON || (process.platform === 'win32' ? 'py' : 'python3') } = {}) {
  let worker, dir, serial = 0, queued = 0, pending, closed = false;
  let queue = Promise.resolve();
  const files = new Map();

  function drop(child, error) {
    if (worker !== child) return;
    worker = undefined;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = undefined;
    }
    child.kill();
  }

  function start() {
    const args = process.platform === 'win32' && python === 'py' ? ['-3.12'] : [];
    const child = spawn(python, [...args, '-B', '-u', script], {
      env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
      stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    });
    worker = child;
    const fail = error => drop(child, error);
    child.on('error', fail);
    child.on('exit', code => fail(new Error(`Xiaozu worker closed (${code})`)));
    child.stdin.on('error', fail);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', line => {
      if (worker !== child) return;
      let reply;
      try { reply = JSON.parse(line); } catch { return fail(new Error('Invalid Xiaozu worker response')); }
      if (!pending || reply?.id !== pending.id || typeof reply.ok !== 'boolean') {
        return fail(new Error('Unexpected Xiaozu worker response'));
      }
      const operation = pending;
      pending = undefined;
      clearTimeout(operation.timer);
      if (reply.ok) operation.resolve(reply);
      else operation.reject(Object.assign(new Error(reply.error), { code: reply.code }));
    });
    return child;
  }

  function request(payload) {
    const child = worker ?? start();
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => drop(child, new Error('Xiaozu worker timed out')), 5000);
      pending = { id, resolve, reject, timer };
      child.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
    });
  }

  function submit(task, essential = false) {
    if (closed || (!essential && queued >= 16)) {
      return Promise.reject(Object.assign(new Error('Model service unavailable'), { code: 'model_busy' }));
    }
    queued++;
    const job = queue.then(task).finally(() => { queued--; });
    queue = job.catch(() => {});
    return job;
  }

  function write(id, bytes) {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new TypeError('Invalid model cache key');
    dir ??= mkdtempSync(join(tmpdir(), 'chess-xiaozu-'));
    const path = join(dir, `${id}.npz`);
    writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' });
    return path;
  }

  async function forget(id) {
    const path = files.get(id);
    if (!path) return;
    files.delete(id);
    try { if (worker) await request({ op: 'release', path }); }
    finally { rmSync(path, { force: true }); }
  }

  return {
    check(id, bytes) {
      return submit(async () => {
        const path = write(id, bytes);
        try { return await request({ op: 'check', path }); }
        finally { rmSync(path, { force: true }); }
      });
    },
    predict(id, load, fen, legal, roll) {
      return submit(async () => {
        if (!files.has(id)) {
          if (files.size >= 12) await forget(files.keys().next().value);
          files.set(id, write(id, load()));
        }
        const { move } = await request({ op: 'predict', path: files.get(id), fen, legal, roll });
        return move;
      });
    },
    release: id => submit(() => forget(id), true),
    close() {
      closed = true;
      if (worker) drop(worker, new Error('Model service stopped'));
      for (const path of files.values()) {
        try { rmSync(path, { force: true }); } catch {}
      }
      if (dir) {
        try { rmdirSync(dir); } catch {}
      }
    },
  };
}
