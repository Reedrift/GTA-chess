import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import { fail, HttpError } from './http.mjs';
import { MODEL_MAX_BYTES, MODEL_SPEC_MAX_BYTES } from '../xiaozu-model.mjs';

const REQUEST_LIMIT = MODEL_MAX_BYTES + MODEL_SPEC_MAX_BYTES + 64 * 1024;
const parts = {
  spec: { ext: '.json', max: MODEL_SPEC_MAX_BYTES, label: '架构 JSON 文件', cap: '256 KB' },
  weights: { ext: '.npz', max: MODEL_MAX_BYTES, label: 'NPZ 权重文件', cap: '128 MB' }
};

export async function readModelUpload(req, directory, remainingBytes, overflowError = { status: 409, message: '模型总容量不足，请先删除不用的模型。' }) {
  if (!/^multipart\/form-data(?:;|$)/i.test(req.headers['content-type'] || '')) {
    fail(415, '请同时上传架构 .json 文件和权重 .npz 文件。');
  }
  if (Number(req.headers['content-length']) > REQUEST_LIMIT) fail(413, '上传文件超过大小限制。');
  let parser;
  try {
    parser = Busboy({ headers: req.headers, limits: { files: 2, fields: 0, parts: 3, fileSize: MODEL_MAX_BYTES + 1 } });
  } catch {
    fail(400, '上传表单解析失败，请重新选择文件。');
  }
  const files = Object.create(null);
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const writes = [];
  let failure, requestBytes = 0, fileBytes = 0;
  const meter = new Transform({ transform(chunk, encoding, callback) {
    requestBytes += chunk.length;
    callback(requestBytes > REQUEST_LIMIT ? new HttpError(413, '上传文件超过大小限制。') : null, chunk);
  } });
  function reject(error) {
    failure ??= error;
    controller.abort();
  }
  const invalid = () => reject(new HttpError(400, '请各上传一个 .json 架构文件和 .npz 权重文件。'));
  for (const event of ['filesLimit', 'fieldsLimit', 'partsLimit']) parser.on(event, invalid);
  parser.on('file', (name, stream, { filename }) => {
    const part = Object.hasOwn(parts, name) && parts[name];
    if (!part || files[name] || !filename?.toLowerCase().endsWith(part.ext)) {
      stream.resume();
      invalid();
      return;
    }
    const file = files[name] = { path: join(directory, name + part.ext), bytes: 0 };
    const tally = new Transform({ transform(chunk, encoding, callback) {
      file.bytes += chunk.length;
      fileBytes += chunk.length;
      if (file.bytes > part.max) callback(new HttpError(413, part.label + '不能超过 ' + part.cap + '。'));
      else if (fileBytes > remainingBytes) callback(new HttpError(overflowError.status, overflowError.message));
      else callback(null, chunk);
    } });
    stream.on('limit', () => reject(new HttpError(413, part.label + '不能超过 ' + part.cap + '。')));
    writes.push(pipeline(stream, tally, createWriteStream(file.path, { flags: 'wx', mode: 0o600 }), options).catch(reject));
  });
  const aborted = () => reject(new HttpError(400, '上传连接已中断。'));
  req.on('aborted', aborted);
  req.on('error', aborted);
  try {
    const parsed = pipeline(meter, parser, options);
    req.pipe(meter);
    await parsed;
    await Promise.all(writes);
  } catch (error) {
    controller.abort();
    await Promise.all(writes);
    if (!failure || error instanceof HttpError) failure = error;
  } finally {
    req.unpipe(meter);
    req.off('aborted', aborted);
    req.off('error', aborted);
  }
  if (failure instanceof HttpError) throw failure;
  if (failure) fail(400, '上传未完成，请重新选择文件。');
  if (!files.spec?.bytes || !files.weights?.bytes) fail(400, '架构文件和权重文件均不能为空。');
  return files;
}
