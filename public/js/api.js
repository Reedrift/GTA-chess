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

export function friendly(error) {
  return error instanceof TypeError || error?.name === 'TimeoutError'
    ? '连接失败，请稍后再试'
    : error.message || '没能完成，请再试一次';
}

export function validCode(code) {
  return typeof code === 'string' && /^[a-f0-9]{12}$/i.test(code);
}
