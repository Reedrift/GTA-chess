import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const MODEL_ARCHITECTURE = 'Xiaozu-M';
export const CUSTOM_MODEL_ARCHITECTURE = 'custom-graph-v1';
export const MODEL_PARAMETERS = 1597587;
export const CUSTOM_MODEL_MAX_PARAMETERS = 32_000_000;
export const MODEL_MAX_BYTES = 128 * 1024 * 1024;
export const MODEL_MAX_COUNT = 5;
export const MODEL_MAX_STORAGE_BYTES = 256 * 1024 * 1024;
export const MODEL_GLOBAL_MAX_STORAGE_BYTES = 10 * 1024 * 1024 * 1024;
export const MODEL_SPEC_MAX_BYTES = 256 * 1024;

export function isSupportedArchitecture(architecture) {
  return architecture === MODEL_ARCHITECTURE || architecture === CUSTOM_MODEL_ARCHITECTURE;
}

const MODEL_CACHE_MAX_BYTES = 256 * 1024 * 1024;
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

  function request(payload, timeoutMs = 10000) {
    const child = worker ?? start();
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => drop(child, new Error('Xiaozu worker timed out')), timeoutMs);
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

  function write(id, bytes, spec = null) {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new TypeError('Invalid model cache key');
    dir ??= mkdtempSync(join(tmpdir(), 'chess-xiaozu-'));
    const path = join(dir, `${id}.npz`);
    writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' });
    let specPath = null;
    if (spec != null) {
      specPath = join(dir, `${id}.json`);
      writeFileSync(specPath, spec, { mode: 0o600, flag: 'wx' });
    }
    return { path, specPath, bytes: bytes.length + (spec == null ? 0 : Buffer.byteLength(spec)) };
  }

  async function forget(id) {
    const entry = files.get(id);
    if (!entry) return;
    files.delete(id);
    try { if (worker) await request({ op: 'release', path: entry.path }); }
    finally {
      rmSync(entry.path, { force: true });
      if (entry.specPath) rmSync(entry.specPath, { force: true });
    }
  }

  return {
    checkFiles(path, specPath) {
      return submit(() => request({ op: 'check', path, spec_path: specPath }, 20000));
    },
    check(id, bytes, spec = null) {
      return submit(async () => {
        const entry = write(id, bytes, spec);
        try {
          return await request(
            { op: 'check', path: entry.path, ...(entry.specPath ? { spec_path: entry.specPath } : {}) },
            20000
          );
        } finally {
          rmSync(entry.path, { force: true });
          if (entry.specPath) rmSync(entry.specPath, { force: true });
        }
      });
    },
    predict(id, load, fen, legal, roll) {
      return submit(async () => {
        if (!files.has(id)) {
          const loaded = load();
          const weights = Buffer.isBuffer(loaded) ? loaded : loaded.weights;
          const spec = Buffer.isBuffer(loaded) ? null : loaded.spec ?? null;
          const size = weights.length + (spec == null ? 0 : Buffer.byteLength(spec));
          let used = [...files.values()].reduce((sum, file) => sum + file.bytes, 0);
          while (files.size && (files.size >= 12 || used + size > MODEL_CACHE_MAX_BYTES)) {
            const oldest = files.keys().next().value;
            used -= files.get(oldest).bytes;
            await forget(oldest);
          }
          files.set(id, write(id, weights, spec));
        }
        const entry = files.get(id);
        const { move } = await request({
          op: 'predict',
          path: entry.path,
          ...(entry.specPath ? { spec_path: entry.specPath } : {}),
          fen,
          legal,
          roll
        });
        return move;
      });
    },
    release: id => submit(() => forget(id), true),
    close() {
      closed = true;
      if (worker) drop(worker, new Error('Model service stopped'));
      for (const entry of files.values()) {
        try { rmSync(entry.path, { force: true }); } catch {}
        if (entry.specPath) {
          try { rmSync(entry.specPath, { force: true }); } catch {}
        }
      }
      if (dir) {
        try { rmdirSync(dir); } catch {}
      }
    },
  };
}
