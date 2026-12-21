import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

let fixture;

export function modelFixture() {
  const python = process.env.CHESS_MODEL_PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
  const args = process.platform === 'win32' && python === 'py' ? ['-3.12'] : [];
  const generate = `
import io, json, runpy, sys
import numpy as np
schema = runpy.run_path("xiaozu-worker.py")
arrays = {name: np.zeros(shape, dtype="<f4") for name, shape in schema["SHAPES"].items()}
arrays["__config__"] = np.array(json.dumps(schema["CONFIG"]))
arrays["pbias"][0] = 2  # A null move, never allowed.
arrays["pbias"][1732] = 1  # b2e2 for Red and b7e7 for Black.
out = io.BytesIO()
np.savez_compressed(out, **arrays)
sys.stdout.buffer.write(out.getvalue())
`;
  return fixture ??= promisify(execFile)(python, [...args, '-B', '-c', generate], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'buffer', timeout: 15000,
    env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
  }).then(({ stdout }) => stdout);
}

export function modelUpload(weights, spec = '{"architecture":"Xiaozu-M"}') {
  const form = new FormData();
  form.append('spec', new Blob([spec], { type: 'application/json' }), 'architecture.json');
  form.append('weights', new Blob([weights]), 'model.npz');
  return form;
}
