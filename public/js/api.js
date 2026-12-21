export async function api(path, method = 'GET', body, binaryType = 'audio/wav') {
  const result = await fetch(`/api${path}`, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(15000),
    ...(body === undefined ? {} : body instanceof FormData
      ? { body }
      : body instanceof Blob
        ? { headers: { 'Content-Type': binaryType }, body }
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const data = await result.json().catch(() => null);
  if (!result.ok || (!data && result.status !== 204)) {
    const error = new Error(data?.error || '暂时连不上棋社，请稍后再试');
    error.status = result.status;
    error.code = data?.code;
    throw error;
  }
  return data;
}

export function uploadForm(path, form, { onProgress, onSent, signal } = {}) {
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest();
    req.open('POST', '/api' + path);
    req.responseType = 'json';
    req.timeout = 5 * 60 * 1000;
    const abort = () => req.abort();
    if (signal?.aborted) return reject(new DOMException('上传已取消', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    req.onloadend = () => signal?.removeEventListener('abort', abort);
    req.upload.onprogress = onProgress;
    req.upload.onload = onSent;
    req.onload = () => {
      if (req.status >= 200 && req.status < 300 && req.response) return resolve(req.response);
      const error = new Error(req.response?.error || (req.status === 413 ? '文件超过上传大小限制。' : '上传失败，请稍后重试。'));
      error.status = req.status;
      error.code = req.response?.code;
      reject(error);
    };
    req.onabort = () => reject(new DOMException('上传已取消', 'AbortError'));
    req.onerror = () => reject(new Error('上传连接中断，请重试。'));
    req.ontimeout = () => reject(new Error('上传超时，请检查网络后重试。'));
    req.send(form);
  });
}

export function friendly(error) {
  return error instanceof TypeError || error?.name === 'TimeoutError'
    ? '连接失败，请稍后再试'
    : error.message || '没能完成，请再试一次';
}

export function validCode(code) {
  return typeof code === 'string' && /^[a-f0-9]{12}$/i.test(code);
}
