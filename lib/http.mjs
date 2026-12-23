import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TextDecoder } from 'node:util';
import { effects } from '../sounds.mjs';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function fail(status, message, code) {
  throw new HttpError(status, message, code);
}

const segmenter = new Intl.Segmenter('zh');
export const clean = value => typeof value === 'string' ? value.normalize('NFC').trim() : '';
export const size = value => [...segmenter.segment(value)].length;
export const validIndex = x => Number.isInteger(x) && x >= 0 && x < 90;

export function emailAddress(value) {
  const email = clean(value).toLowerCase();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email)) {
    fail(400, '请输入有效的邮箱地址。');
  }
  return email;
}

export function shortText(value, max, label, empty = false) {
  const result = clean(value);
  if (typeof value !== 'string' || (!empty && !result) || result.length > max * 16 ||
      /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(result) || size(result) > max) {
    fail(400, `${label}最多可用 ${max} 个字${empty ? '，也可以留空' : ''}。`);
  }
  return result;
}

export async function rawBody(req, max) {
  if (Number(req.headers['content-length']) > max) {
    req.resume();
    fail(413, '输入内容太长。');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > max) {
      req.resume();
      fail(413, '输入内容太长。');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

export async function readJsonBody(req) {
  const raw = await rawBody(req, 8192);
  if (!raw.length) return {};
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    fail(415, '请求格式有误。');
  }
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error();
    return parsed;
  } catch {
    fail(400, '请求内容有误。');
  }
}

export function applySecurityHeaders(res, production) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  );
  if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('Cache-Control', 'no-store');
}

export function sendAudioResponse(req, res, payload) {
  const audioData = Buffer.isBuffer(payload) ? payload : payload.data;
  const audioType = Buffer.isBuffer(payload) ? 'audio/wav' : payload.type;
  res.setHeader('Content-Type', audioType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', payload?.personal ? 'no-store' : 'private, max-age=3600');
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, audioData.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), audioData.length - 1) : audioData.length - 1;
    if (start >= audioData.length || start > end) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${audioData.length}`);
      res.end();
      return;
    }
    const slice = audioData.subarray(start, end + 1);
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${audioData.length}`);
    res.setHeader('Content-Length', slice.length);
    res.end(req.method === 'HEAD' ? undefined : slice);
    return;
  }
  res.setHeader('Content-Length', audioData.length);
  res.end(req.method === 'HEAD' ? undefined : audioData);
}

export function buildStaticPaths(production) {
  const paths = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
    ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
    ['/audio.js', ['audio.js', 'text/javascript; charset=utf-8']],
    ['/rules.js', ['rules.js', 'text/javascript; charset=utf-8']],
    ['/js/api.js', ['js/api.js', 'text/javascript; charset=utf-8']],
    ['/js/dom.js', ['js/dom.js', 'text/javascript; charset=utf-8']],
    ['/js/pieces.js', ['js/pieces.js', 'text/javascript; charset=utf-8']],
    ['/js/board.js', ['js/board.js', 'text/javascript; charset=utf-8']],
    ['/js/ai-levels.js', ['js/ai-levels.js', 'text/javascript; charset=utf-8']],
    ['/js/audio-labels.js', ['js/audio-labels.js', 'text/javascript; charset=utf-8']],
    ['/js/customize.js', ['js/customize.js', 'text/javascript; charset=utf-8']],
    ['/js/leaderboard.js', ['js/leaderboard.js', 'text/javascript; charset=utf-8']],
    ['/js/profile-card.js', ['js/profile-card.js', 'text/javascript; charset=utf-8']],
    ['/js/emotes.js', ['js/emotes.js', 'text/javascript; charset=utf-8']],
    ['/js/jujutsu.js', ['js/jujutsu.js', 'text/javascript; charset=utf-8']],
    ['/js/jujutsu-vfx.js', ['js/jujutsu-vfx.js', 'text/javascript; charset=utf-8']],
    ['/js/jujutsu-catalog.js', ['js/jujutsu-catalog.js', 'text/javascript; charset=utf-8']],
    ['/js/jujutsu-prices.js', ['js/jujutsu-prices.js', 'text/javascript; charset=utf-8']],
    ['/js/jujutsu-slots.js', ['js/jujutsu-slots.js', 'text/javascript; charset=utf-8']],
    ['/js/jujutsu-expansion.js', ['js/jujutsu-expansion.js', 'text/javascript; charset=utf-8']],
    ['/js/jujutsu-rules.js', ['js/jujutsu-rules.js', 'text/javascript; charset=utf-8']],
    ['/js/card-tutorial-scenarios.js', ['js/card-tutorial-scenarios.js', 'text/javascript; charset=utf-8']],
    ['/js/card-tutorial.js', ['js/card-tutorial.js', 'text/javascript; charset=utf-8']],
    ['/js/shop.js', ['js/shop.js', 'text/javascript; charset=utf-8']],
    ['/card-tutorial.html', ['card-tutorial.html', 'text/html; charset=utf-8']],
    ['/card-tutorial.css', ['card-tutorial.css', 'text/css; charset=utf-8']],
    ['/rules-doc.html', ['rules-doc.html', 'text/html; charset=utf-8']],
    ['/model-doc.html', ['model-doc.html', 'text/html; charset=utf-8']],
    ['/xiaozu-m-config.json', ['xiaozu-m-config.json', 'application/json; charset=utf-8']],
    ['/xiangqi-model-kit.zip', ['xiangqi-model-kit.zip', 'application/zip', 'attachment; filename="xiangqi-model-kit.zip"']],
    ['/train-model.py', ['train-model.py', 'text/plain; charset=utf-8']],
    ['/xiaozu-m-architecture.svg', ['xiaozu-m-architecture.svg', 'image/svg+xml']],
    ['/docs.css', ['docs.css', 'text/css; charset=utf-8']],
    ['/docs-math.js', ['docs-math.js', 'text/javascript; charset=utf-8']],
    ['/vendor/katex/katex.min.css', ['vendor/katex/katex.min.css', 'text/css; charset=utf-8']],
    ['/vendor/katex/katex.min.js', ['vendor/katex/katex.min.js', 'text/javascript; charset=utf-8']],
    ['/vendor/katex/auto-render.min.js', ['vendor/katex/auto-render.min.js', 'text/javascript; charset=utf-8']],
    ['/vendor/katex/LICENSE', ['vendor/katex/LICENSE', 'text/plain; charset=utf-8']],
    ['/vendor/xiaozu-rules.js', ['vendor/xiaozu-rules.js', 'text/javascript; charset=utf-8']],
    ['/vendor/xiaozu-rules.LICENSE', ['vendor/xiaozu-rules.LICENSE', 'text/plain; charset=utf-8']],
    ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]
  ]);
  for (const font of [
    'KaTeX_AMS-Regular.woff2', 'KaTeX_Caligraphic-Bold.woff2', 'KaTeX_Caligraphic-Regular.woff2',
    'KaTeX_Fraktur-Bold.woff2', 'KaTeX_Fraktur-Regular.woff2', 'KaTeX_Main-Bold.woff2',
    'KaTeX_Main-BoldItalic.woff2', 'KaTeX_Main-Italic.woff2', 'KaTeX_Main-Regular.woff2',
    'KaTeX_Math-BoldItalic.woff2', 'KaTeX_Math-Italic.woff2', 'KaTeX_SansSerif-Bold.woff2',
    'KaTeX_SansSerif-Italic.woff2', 'KaTeX_SansSerif-Regular.woff2', 'KaTeX_Script-Regular.woff2',
    'KaTeX_Size1-Regular.woff2', 'KaTeX_Size2-Regular.woff2', 'KaTeX_Size3-Regular.woff2',
    'KaTeX_Size4-Regular.woff2', 'KaTeX_Typewriter-Regular.woff2'
  ]) {
    paths.set(`/vendor/katex/fonts/${font}`, [`vendor/katex/fonts/${font}`, 'font/woff2']);
  }
  if (!production) {
    paths.set('/sound-preview', ['sound-preview.html', 'text/html; charset=utf-8']);
    paths.set('/sound-preview.js', ['sound-preview.js', 'text/javascript; charset=utf-8']);
    for (const effect of effects) {
      paths.set(`/preview-voices/${effect}.wav`, [`preview-voices/${effect}.wav`, 'audio/wav']);
    }
  }
  return paths;
}

export function sendStaticAsset(req, res, base, asset, { production = true } = {}) {
  let file;
  try {
    file = readFileSync(resolve(base, 'public', asset[0]));
  } catch (error) {
    if (error.code === 'ENOENT') fail(404, '找不到这个页面。');
    throw error;
  }
  res.setHeader('Content-Type', asset[1]);
  if (!asset[0].startsWith('vendor/')) {
    res.setHeader('Cache-Control', production ? 'no-cache' : 'no-store');
  }
  if (asset[2]) res.setHeader('Content-Disposition', asset[2]);
  res.setHeader('Content-Length', file.length);
  res.end(req.method === 'HEAD' ? undefined : file);
}
