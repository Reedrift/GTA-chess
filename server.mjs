import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AI_LEVELS, createEngine } from './engine.mjs';
import { createAchievementService } from './lib/achievements.mjs';
import { createAuthService, rand } from './lib/auth.mjs';
import { loadConfig } from './lib/config.mjs';
import { openDatabase } from './lib/db.mjs';
import { createEconomyService, MAX_CUSTOM_EMOTE_BYTES } from './lib/economy.mjs';
import { getCard } from './lib/jujutsu.mjs';
import {
  applySecurityHeaders,
  buildStaticPaths,
  fail,
  HttpError,
  rawBody,
  readJsonBody,
  sendAudioResponse,
  sendStaticAsset,
  shortText
} from './lib/http.mjs';
import { modelVersionDigest } from './lib/rating.mjs';
import { readModelUpload } from './lib/model-upload.mjs';
import { createRoomService } from './lib/rooms.mjs';
import { createLeaderboardService } from './lib/leaderboard.mjs';
import { RULES_VERSION } from './public/rules.js';
import { backgroundAudioType, effects, maxBackgroundSize, maxWavSize, openSoundStore, results, roles, validWav } from './sounds.mjs';
import {
  createModelRuntime,
  CUSTOM_MODEL_ARCHITECTURE,
  MODEL_ARCHITECTURE,
  MODEL_MAX_COUNT,
  MODEL_MAX_STORAGE_BYTES,
  MODEL_PARAMETERS
} from './xiaozu-model.mjs';

const MODEL_NAME_LIMIT = 20;
const MAX_ACTIVE_MODEL_UPLOADS = 2;
let activeModelUploads = 0;

const base = dirname(fileURLToPath(import.meta.url));
const config = loadConfig(base);
const smtp = config.smtpUrl && (await import('nodemailer')).default.createTransport(config.smtpUrl);
const modelRuntime = createModelRuntime();
const store = openDatabase(config.dbPath, { ratingEnabled: config.ratingEnabled });
const sounds = openSoundStore(store.db);
const engine = createEngine(config.pikafish);
const auth = createAuthService({ config, store, sounds, smtp });
const achievements = createAchievementService({ store, ratingEnabled: config.ratingEnabled });
const economy = createEconomyService({ store, achievements, emotesDir: config.emotesDir });
const rooms = createRoomService({ config, store, sounds, auth, engine, modelRuntime, economy });
const leaderboard = createLeaderboardService({ store, auth, modelRuntime, engine, economy, achievements,
  ratingEnabled: config.ratingEnabled });
const staticPaths = buildStaticPaths(config.production);

const RESERVED_MODEL_NAMES = new Set(AI_LEVELS.map(level => level.name.toLowerCase()));

function assertUniqueModelName(store, name, excludeId = '') {
  if (RESERVED_MODEL_NAMES.has(name.toLowerCase()) || store.stmts.modelByName.get(name, excludeId)) {
    fail(409, '该模型名称已被占用，请换一个名称。');
  }
}

async function handleModelRoute(req, url, user) {
  const path = url.pathname;
  const { method } = req;
  if (path === '/api/models' && ['GET', 'POST'].includes(method)) {
    auth.requireUser(user);
    if (method === 'GET') return store.modelList(user.id);
    auth.limit('model-upload:' + user.id, 30, 15 * 60_000);
    const name = shortText(url.searchParams.get('name'), MODEL_NAME_LIMIT, '模型名');
    assertUniqueModelName(store, name);
    const checkQuota = (bytes = 1) => {
      const usage = store.stmts.modelUsage.get(user.id);
      if (usage.count >= MODEL_MAX_COUNT) fail(409, '最多同时保存 5 个模型。');
      const userRemaining = MODEL_MAX_STORAGE_BYTES - usage.usedBytes;
      if (bytes > userRemaining) fail(409, '模型总容量不足，请先删除不用的模型。');
      const globalUsed = Number(store.stmts.totalModelUsage.get()?.usedBytes || 0);
      const globalRemaining = config.modelTotalStorageBytes - globalUsed;
      if (bytes > globalRemaining) fail(507, '全站模型存储空间已满，请稍后再试或联系管理员。');
      const globalTighter = globalRemaining < userRemaining;
      return {
        remaining: Math.min(userRemaining, globalRemaining),
        overflowError: globalTighter
          ? { status: 507, message: '全站模型存储空间已满，请稍后再试或联系管理员。' }
          : { status: 409, message: '模型总容量不足，请先删除不用的模型。' }
      };
    };
    let directory;
    let admitted = false;
    try {
      const { remaining, overflowError } = checkQuota();
      if (activeModelUploads >= MAX_ACTIVE_MODEL_UPLOADS) fail(503, '当前上传较多，请稍后重试。');
      activeModelUploads++;
      admitted = true;
      directory = await mkdtemp(join(tmpdir(), 'chess-upload-'));
      const files = await readModelUpload(req, directory, remaining, overflowError);
      const id = rand(16);
      let metadata;
      try {
        metadata = await modelRuntime.checkFiles(files.weights.path, files.spec.path);
      } catch (error) {
        if (error.code === 'invalid_weights') {
          const detail = typeof error.message === 'string' ? error.message.slice(0, 240) : '';
          fail(422, detail ? `架构或权重校验失败：${detail}` : '架构或权重校验失败。');
        }
        console.error('模型校验服务不可用：', error);
        fail(503, '暂时无法校验权重，请稍后重试。');
      }
      const architecture = metadata.architecture;
      if (architecture !== MODEL_ARCHITECTURE && architecture !== CUSTOM_MODEL_ARCHITECTURE) fail(422, '不支持的模型架构。');
      const spec = await readFile(files.spec.path, 'utf8');
      const weights = await readFile(files.weights.path);
      const count = architecture === MODEL_ARCHITECTURE ? MODEL_PARAMETERS : metadata.parameters;
      const ratingDigest = modelVersionDigest(architecture, spec, weights);
      store.db.exec('BEGIN IMMEDIATE');
      try {
        checkQuota(weights.length + Buffer.byteLength(spec));
        assertUniqueModelName(store, name);
        const modelNo = store.nextModelNo();
        store.db.prepare('INSERT INTO models (id,model_no,owner,name,weights,created_at,architecture,spec,param_count,rating_digest) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(id, modelNo, user.id, name, weights, Date.now(), architecture, spec, count, ratingDigest);
        store.db.exec('COMMIT');
      } catch (error) {
        store.db.exec('ROLLBACK');
        if (String(error?.message || '').includes('UNIQUE constraint failed')) {
          fail(409, '该模型名称已被占用，请换一个名称。');
        }
        throw error;
      }
      return store.modelList(user.id);
    } finally {
      if (!req.complete) req.resume();
      if (admitted) activeModelUploads--;
      if (directory) await rm(directory, { recursive: true, force: true }).catch(error => console.error('清理临时上传失败：', error));
    }
  }

  const modelId = path.match(/^\/api\/models\/([a-f0-9]{32})$/)?.[1];
  if (method === 'PATCH' && modelId) {
    auth.requireUser(user);
    const input = await readJsonBody(req);
    const name = shortText(input.name, MODEL_NAME_LIMIT, '模型名');
    assertUniqueModelName(store, name, modelId);
    try {
      if (!store.stmts.updateModelName.run(name, modelId, user.id).changes) fail(404, '模型不存在。');
    } catch (error) {
      if (String(error?.message || '').includes('UNIQUE constraint failed')) {
        fail(409, '该模型名称已被占用，请换一个名称。');
      }
      throw error;
    }
    return store.modelList(user.id);
  }
  if (method === 'DELETE' && modelId) {
    auth.requireUser(user);
    store.db.exec('BEGIN IMMEDIATE');
    try {
      if (!store.stmts.modelByOwner.get(modelId, user.id)) fail(404, '模型不存在。');
      if (store.stmts.modelInRoom.get(modelId, modelId)) fail(409, '模型正在未结束的房间中使用。');
      if (leaderboard.isModelBusy(modelId)) fail(409, '模型正在打榜中，请等挑战结束后再删除。');
      achievements.syncForUser(user.id);
      leaderboard.removeModelInTx(modelId);
      store.stmts.deleteModel.run(modelId, user.id);
      store.db.exec('COMMIT');
    } catch (error) {
      store.db.exec('ROLLBACK');
      throw error;
    }
    modelRuntime.release(modelId).catch(error => console.error('模型缓存清理失败：', error));
    return store.modelList(user.id);
  }
  return undefined;
}

async function handleSoundRoute(req, url, user) {
  const path = url.pathname;
  const { method } = req;
  if (method === 'GET' && path === '/api/audio-defaults') {
    if (config.production) auth.requireUser(user);
    return Object.fromEntries(config.defaultAudioEffects.map(effect => [effect, config.defaultAudio.has(effect)]));
  }
  if (method === 'GET' && path === '/api/audio-labels') {
    if (config.production) auth.requireUser(user);
    return { ...config.defaultAudioLabels };
  }
  const defaultSound = path.match(/^\/api\/sounds\/default\/(capture|captured|win|loss|background)$/)?.[1];
  if ((method === 'GET' || method === 'HEAD') && defaultSound) {
    if (config.production) auth.requireUser(user);
    const clip = config.defaultAudio.get(defaultSound);
    if (!clip) fail(404, '未配置默认录音。');
    return { __audio: true, ...clip };
  }
  const musicId = path.match(/^\/api\/sounds\/music\/([a-f0-9]{32})$/)?.[1];
  if ((method === 'GET' || method === 'HEAD') && musicId) {
    auth.requireUser(user);
    const clip = sounds.readMusic(user.id, musicId);
    if (!clip) fail(404, '背景音乐不存在。');
    return { __audio: true, personal: true, ...clip };
  }
  const soundId = path.match(/^\/api\/sounds\/([a-f0-9]{32})$/)?.[1];
  if (method === 'GET' && soundId) {
    auth.requireUser(user);
    const wav = sounds.read(soundId);
    if (!wav) fail(404, '音效不存在。');
    return wav;
  }
  if (path === '/api/sounds' && (method === 'POST' || method === 'DELETE')) {
    auth.requireUser(user);
    const role = url.searchParams.get('role');
    const effect = url.searchParams.get('effect');
    if (role === 'music' && effect === 'background') {
      auth.limit('background-upload:' + user.id, 20, 15 * 60_000);
      let clip = null;
      if (method === 'POST') {
        if (!/^(?:audio\/[a-z0-9.+-]+|application\/(?:octet-stream|ogg))(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
          fail(415, '请上传 WAV、MP3、M4A 或 Ogg 音频。');
        }
        const data = await rawBody(req, maxBackgroundSize);
        const type = backgroundAudioType(data);
        if (!type) fail(422, '背景音乐格式有误。');
        clip = { data, type };
      }
      sounds.setMusic(user.id, clip);
      return { user: auth.publicUser(store.stmts.userById.get(user.id), true) };
    }
    if (!(role === 'result' ? results.includes(effect) : roles.includes(role) && effects.includes(effect))) {
      fail(400, '棋子或音效类型有误。');
    }
    auth.limit('upload:' + user.id, 70, 15 * 60_000);
    let wav = null;
    if (method === 'POST') {
      if (!/^audio\/wav(?:;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, '音效格式有误。');
      wav = await rawBody(req, maxWavSize);
      if (!validWav(wav)) fail(422, '音效格式有误，时长必须在 5 秒以内。');
    }
    if (!sounds.set(user.id, role, effect, wav)) fail(409, '已达到音效存储空间上限。');
    return { user: auth.publicUser(store.stmts.userById.get(user.id), true) };
  }
  return undefined;
}

async function route(req, res, url) {
  const path = url.pathname;
  const { method } = req;
  const write = method === 'POST' || method === 'PATCH' || method === 'DELETE';
  if (write && (req.headers['sec-fetch-site'] === 'cross-site' ||
      (req.headers.origin && (config.publicOrigin ? req.headers.origin !== config.publicOrigin : new URL(req.headers.origin).host !== req.headers.host)))) {
    fail(403, '请求来源有误。');
  }

  const { token, user } = auth.currentUser(req);
  const ip = config.publicOrigin ? String(req.headers['x-real-ip'] || req.socket.remoteAddress).slice(0, 80) : req.socket.remoteAddress;

  if (method === 'GET' && path === '/api/health') return { ok: true, rulesVersion: RULES_VERSION };
  if (method === 'GET' && path === '/api/ai-levels') {
    return { levels: AI_LEVELS.map(({ id, name, subtitle }) => ({ id, name, subtitle })), engine: engine.enabled };
  }
  if (method === 'GET' && path === '/api/history') {
    auth.requireUser(user);
    return store.matchHistory(user.id, url.searchParams.get('before'));
  }
  if (method === 'GET' && path === '/api/achievements') {
    auth.requireUser(user);
    return achievements.snapshot(user.id);
  }
  if (method === 'PATCH' && path === '/api/achievements/pinned') {
    auth.requireUser(user);
    const { pinned } = await readJsonBody(req);
    const result = achievements.setPinned(user.id, pinned);
    if (result.error) fail(400, result.error);
    return result;
  }
  if (method === 'POST' && path === '/api/achievements/seal') {
    auth.requireUser(user);
    const { seal } = await readJsonBody(req);
    const result = achievements.setCustomSeal(user.id, seal);
    if (result.error) fail(result.status || 400, result.error, result.code);
    return result;
  }
  const cardUserId = path.match(/^\/api\/users\/([a-z0-9-]{6,48})\/card$/)?.[1];
  if (method === 'GET' && cardUserId) {
    auth.requireUser(user);
    const card = store.userCard(cardUserId);
    if (!card) fail(404, '找不到这位棋手。');
    Object.assign(card, achievements.cardSummaryForUser(cardUserId));
    return { card };
  }

  if (method === 'GET' && path === '/api/economy') {
    auth.requireUser(user);
    return { economy: economy.shopSnapshot(user.id) };
  }
  if (method === 'POST' && path === '/api/economy/checkin') {
    auth.requireUser(user);
    const result = economy.checkin(user.id);
    if (result.error) fail(result.status || 400, result.error);
    return result;
  }
  if (method === 'POST' && path === '/api/economy/buy') {
    auth.requireUser(user);
    const { itemType, itemId } = await readJsonBody(req);
    const result = economy.buyItem(user.id, itemType, itemId);
    if (result.error) fail(result.status || 400, result.error);
    return result;
  }
  if (method === 'POST' && path === '/api/economy/gacha') {
    auth.requireUser(user);
    auth.limit('gacha:' + user.id, 60, 10 * 60_000);
    const { count = 1 } = await readJsonBody(req);
    const result = economy.pullGacha(user.id, Number(count));
    if (result.error) fail(result.status || 400, result.error, result.code);
    return result;
  }
  if (method === 'PATCH' && path === '/api/economy/emotes') {
    auth.requireUser(user);
    const { emoteId, enabled } = await readJsonBody(req);
    const result = economy.setEmoteVisibility(user.id, emoteId, enabled);
    if (result.error) fail(result.status || 400, result.error);
    return result;
  }
  const customEmoteSlot = path.match(/^\/api\/custom-emotes\/([1-9]|1[0-9]|20)$/)?.[1];
  if (customEmoteSlot && method === 'POST') {
    auth.requireUser(user);
    auth.limit('custom-emote:' + user.id, 30, 15 * 60_000);
    const label = shortText(url.searchParams.get('label') || '', 12, '表情配文', true);
    const data = await rawBody(req, MAX_CUSTOM_EMOTE_BYTES);
    const result = economy.setCustomEmote(user.id, Number(customEmoteSlot), label, data);
    if (result.error) fail(result.status || 400, result.error);
    return result;
  }
  if (customEmoteSlot && method === 'PATCH') {
    auth.requireUser(user);
    const { label } = await readJsonBody(req);
    const cleanLabel = shortText(label || '', 12, '表情配文', true);
    const result = economy.setCustomEmoteLabel(user.id, Number(customEmoteSlot), cleanLabel);
    if (result.error) fail(result.status || 400, result.error);
    return result;
  }
  if (customEmoteSlot && method === 'DELETE') {
    auth.requireUser(user);
    const result = economy.deleteCustomEmote(user.id, Number(customEmoteSlot));
    if (result.error) fail(result.status || 400, result.error);
    return result;
  }
  const customEmoteImgId = path.match(/^\/api\/custom-emotes\/([a-f0-9]{32})$/)?.[1];
  if (customEmoteImgId && (method === 'GET' || method === 'HEAD')) {
    auth.requireUser(user);
    const img = economy.readCustomEmoteImage(customEmoteImgId);
    if (!img) fail(404, '表情图片不存在。');
    return { __image: true, ...img };
  }

  const authResult = await auth.handleAuthRoute(req, res, path, { token, user, ip });
  if (authResult !== undefined) {
    if (authResult?.user?.id) {
      authResult.user.economy = economy.summaryForUser(authResult.user.id);
    }
    return authResult;
  }

  const modelResult = await handleModelRoute(req, url, user);
  if (modelResult !== undefined) return modelResult;

  const soundResult = await handleSoundRoute(req, url, user);
  if (soundResult !== undefined) return soundResult;

  const roomResult = await rooms.handleRoomRoute(req, url, user);
  if (roomResult !== undefined) return roomResult;

  const leaderboardResult = await leaderboard.handleLeaderboardRoute(req, url, user);
  if (leaderboardResult !== undefined) return leaderboardResult;

  fail(404, '找不到这个页面。');
}

const server = createServer(async (req, res) => {
  applySecurityHeaders(res, config.production);
  try {
    if (config.localPreview && req.headers.host !== `127.0.0.1:${req.socket.localPort}` &&
        req.headers.host?.toLowerCase() !== `localhost:${req.socket.localPort}`) {
      fail(403, '本地预览仅接受本机地址。');
    }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const payload = await route(req, res, url);
      if (Buffer.isBuffer(payload) || payload?.__audio) {
        sendAudioResponse(req, res, payload);
      } else if (payload?.__image) {
        res.setHeader('Content-Type', payload.type);
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('Content-Length', payload.data.length);
        res.end(req.method === 'HEAD' ? undefined : payload.data);
      } else {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(payload));
      }
      return;
    }
    const cardAssetId = url.pathname.match(/^\/assets\/cards\/([a-z0-9_]+)(?:\.jpg)?$/)?.[1];
    if (cardAssetId && ['GET', 'HEAD'].includes(req.method)) {
      const card = getCard(cardAssetId);
      if (!card) fail(404, '找不到这张卡牌。');
      const candidates = [
        [resolve(config.cardsDir, `${cardAssetId}.jpg`), 'image/jpeg'],
        [resolve(config.cardsDir, `${cardAssetId}.jpeg`), 'image/jpeg'],
        [resolve(config.cardsDir, `${cardAssetId}.webp`), 'image/webp'],
        [resolve(config.cardsDir, `${cardAssetId}.png`), 'image/png']
      ];
      const hit = url.searchParams.get('art') === 'emblem'
        ? null
        : candidates.find(([filePath]) => existsSync(filePath));
      if (hit) {
        const buf = readFileSync(hit[0]);
        res.setHeader('Content-Type', hit[1]);
        res.setHeader('Cache-Control', config.production ? 'public, max-age=300' : 'no-cache');
        res.setHeader('Content-Length', buf.length);
        res.end(req.method === 'HEAD' ? undefined : buf);
        return;
      }
      // The geometric emblem also serves as the locked-card face.
      const palette = card.tier === 'ssr'
        ? ['#2a1a07', '#0e0b08', '#f59e0b', '#fef08a']
        : card.tier === 'sr'
          ? ['#24113d', '#0c0916', '#a855f7', '#e9d5ff']
          : ['#0e2540', '#08101c', '#38bdf8', '#bae6fd'];
      const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const svg = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 640">`
        + `<defs><radialGradient id="g" cx="50%" cy="38%" r="68%"><stop offset="0%" stop-color="${palette[0]}"/><stop offset="100%" stop-color="${palette[1]}"/></radialGradient></defs>`
        + `<rect width="480" height="640" fill="url(#g)"/>`
        + `<circle cx="240" cy="248" r="142" fill="none" stroke="${palette[2]}" stroke-width="2" stroke-opacity=".45" stroke-dasharray="10 8"/>`
        + `<circle cx="240" cy="248" r="106" fill="none" stroke="${palette[3]}" stroke-width="1.5" stroke-opacity=".35"/>`
        + `<polygon points="240,126 346,248 240,370 134,248" fill="none" stroke="${palette[2]}" stroke-width="2" stroke-opacity=".55"/>`
        + `<text x="240" y="266" text-anchor="middle" font-family="serif" font-size="78" font-weight="700" fill="${palette[3]}" fill-opacity=".9">${esc(card.skill.slice(0, 2))}</text>`
        + `</svg>`,
        'utf8'
      );
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', config.production ? 'public, max-age=300' : 'no-cache');
      res.setHeader('Content-Length', svg.length);
      res.end(req.method === 'HEAD' ? undefined : svg);
      return;
    }
    const emoteAssetId = url.pathname.match(/^\/assets\/emotes\/([a-z0-9_]+)$/)?.[1];
    if (emoteAssetId && ['GET', 'HEAD'].includes(req.method) && economy.getEmote(emoteAssetId)) {
      const candidates = [
        [resolve(config.emotesDir, `${emoteAssetId}.gif`), 'image/gif'],
        [resolve(config.emotesDir, `${emoteAssetId}.webp`), 'image/webp'],
        [resolve(config.emotesDir, `${emoteAssetId}.png`), 'image/png']
      ];
      const hit = candidates.find(([filePath]) => existsSync(filePath));
      if (!hit) fail(404, '找不到这个表情。');
      const buf = readFileSync(hit[0]);
      res.setHeader('Content-Type', hit[1]);
      res.setHeader('Cache-Control', config.production ? 'public, max-age=300' : 'no-cache');
      res.setHeader('Content-Length', buf.length);
      res.end(req.method === 'HEAD' ? undefined : buf);
      return;
    }
    const asset = staticPaths.get(url.pathname);
    if (!asset || !['GET', 'HEAD'].includes(req.method)) fail(404, '找不到这个页面。');
    sendStaticAsset(req, res, base, asset, { production: config.production });
  } catch (error) {
    if (!(error instanceof HttpError)) console.error(error);
    res.statusCode = error instanceof HttpError ? error.status : (error instanceof TypeError && error.code === 'ERR_INVALID_URL' ? 400 : 500);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({
      error: error instanceof HttpError ? error.message : '服务器遇到问题，请稍后重试。',
      ...(error.code && error instanceof HttpError ? { code: error.code } : {})
    }));
  }
});

server.requestTimeout = 20_000;
server.headersTimeout = 10_000;
auth.startCleanupTimer();
rooms.restorePresence();
rooms.startExpirySweep();
leaderboard.resumePending();

process.once('exit', () => {
  leaderboard.close();
  modelRuntime.close();
});
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    leaderboard.close();
    engine.close();
    process.exit(0);
  });
}

server.listen(config.port, config.host, () => {
  console.log(`臭棋篓子杯：http://${config.host}:${server.address().port}${config.localPreview ? '（本地免登录预览）' : smtp ? '' : '（本地邮箱验证码写入 ' + config.mailLog + '）'}`);
});
