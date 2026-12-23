import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defaultAudioType, effects, results } from '../sounds.mjs';
import { MODEL_GLOBAL_MAX_STORAGE_BYTES } from '../xiaozu-model.mjs';
import { clean } from './http.mjs';

export const DEFAULT_AUDIO_EFFECTS = Object.freeze([...effects, ...results, 'background']);

function sanitizeLabel(value) {
  const trimmed = clean(value).replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '');
  return trimmed.slice(0, 40);
}

export function loadConfig(base, env = process.env, argv = process.argv) {
  const production = env.NODE_ENV === 'production';
  const localPreview = argv.includes('--local-preview') || env.CHESS_LOCAL_PREVIEW === '1';
  if (localPreview && production) throw new Error('本地免登录预览不能在生产模式下运行。');

  const host = localPreview ? '127.0.0.1' : env.HOST || '127.0.0.1';
  const port = Number(env.PORT || (localPreview ? 4318 : 4317));
  const publicOrigin = !localPreview && env.CHESS_PUBLIC_ORIGIN
    ? new URL(env.CHESS_PUBLIC_ORIGIN).origin
    : undefined;
  const smtpUrl = !localPreview && env.CHESS_SMTP_URL;
  const mailFrom = env.CHESS_MAIL_FROM;

  if (production && (!publicOrigin?.startsWith('https://') || !smtpUrl || !mailFrom)) {
    throw new Error('生产模式需要设置 HTTPS 的 CHESS_PUBLIC_ORIGIN，以及 CHESS_SMTP_URL 和 CHESS_MAIL_FROM。');
  }
  if (smtpUrl && !mailFrom) throw new Error('启用 SMTP 时必须设置 CHESS_MAIL_FROM。');
  if (production && !/^smtps?:\/\//i.test(smtpUrl)) throw new Error('CHESS_SMTP_URL 必须是 SMTP 地址。');

  const dbPath = localPreview
    ? resolve(env.CHESS_PREVIEW_DATA_DIR || resolve(base, 'data/local-preview'), 'guest-preview.sqlite')
    : env.CHESS_DB || resolve(base, 'data/chess.sqlite');
  const mailLog = env.CHESS_MAIL_LOG || resolve(base, 'data/mail.log');

  const configuredRoomTimeout = Number(env.CHESS_ROOM_TIMEOUT_MS);
  const roomTimeoutMs = env.NODE_ENV === 'test' && configuredRoomTimeout >= 500
    ? configuredRoomTimeout
    : Number.isFinite(configuredRoomTimeout) && configuredRoomTimeout >= 30_000
      ? configuredRoomTimeout
      : 120_000;
  const configuredDailyMailLimit = Number(env.CHESS_DAILY_MAIL_LIMIT);
  const dailyMailLimit = Number.isInteger(configuredDailyMailLimit) && configuredDailyMailLimit >= 1
    ? configuredDailyMailLimit
    : 200;
  const configuredGlobalModelBytes = Number(env.CHESS_MODEL_TOTAL_STORAGE_BYTES);
  const modelTotalStorageBytes = Number.isInteger(configuredGlobalModelBytes) && configuredGlobalModelBytes >= 1
    ? configuredGlobalModelBytes
    : MODEL_GLOBAL_MAX_STORAGE_BYTES;

  const defaultAudio = new Map();
  const defaultAudioLabels = {};
  const defaultAudioDir = resolve(base, 'data/default-audio');
  for (const effect of DEFAULT_AUDIO_EFFECTS) {
    const labelKey = `CHESS_DEFAULT_${effect.toUpperCase()}_LABEL`;
    defaultAudioLabels[effect] = sanitizeLabel(env[labelKey] || '');

    const envKey = `CHESS_DEFAULT_${effect.toUpperCase()}_AUDIO`;
    let source;
    if (Object.hasOwn(env, envKey)) {
      source = env[envKey];
    } else {
      const exts = effects.includes(effect) ? ['wav'] : ['wav', 'mp3', 'm4a', 'ogg'];
      source = exts.map(ext => resolve(defaultAudioDir, `${effect}.${ext}`)).find(p => existsSync(p));
    }
    if (!source) continue;
    const data = readFileSync(source);
    const type = defaultAudioType(data, effect);
    if (!type) {
      if (effect === 'background') throw new Error(`${envKey} 需要 24 MiB 以内的 WAV、MP3、M4A 或 Ogg 音频。`);
      throw new Error(results.includes(effect)
        ? `${envKey} 需要 24 MB 以内的 WAV、MP3、M4A 或 OGG 音频。`
        : `${envKey} 需要 5 秒内的单声道 24 kHz PCM 16-bit WAV。`);
    }
    defaultAudio.set(effect, { data, type });
  }

  return {
    base,
    production,
    localPreview,
    ratingEnabled: env.CHESS_MODEL_RATING === '1',
    host,
    port,
    publicOrigin,
    smtpUrl,
    mailFrom,
    dbPath,
    mailLog,
    dailyMailLimit,
    modelTotalStorageBytes,
    roomTimeoutMs,
    waitingTimeoutMs: 5 * 60_000,
    modelDelayMs: 3000,
    defaultAudioEffects: DEFAULT_AUDIO_EFFECTS,
    defaultAudio,
    defaultAudioLabels,
    emotesDir: env.CHESS_EMOTES_DIR ? resolve(base, env.CHESS_EMOTES_DIR) : resolve(base, 'data/emotes'),
    cardsDir: env.CHESS_CARDS_DIR ? resolve(base, env.CHESS_CARDS_DIR) : resolve(base, 'data/cards'),
    pikafish: (() => {
      const maxCores = Math.min(4, Math.max(1, Number(env.CHESS_PIKAFISH_MAX_CORES || 4)));
      const threads = Math.min(maxCores, Math.max(1, Number(env.CHESS_PIKAFISH_THREADS || 1)));
      return {
        binaryPath: env.CHESS_PIKAFISH || '',
        nnuePath: env.CHESS_PIKAFISH_NNUE || '',
        maxCores,
        threads,
        hashMb: Math.max(8, Number(env.CHESS_PIKAFISH_HASH || 32))
      };
    })()
  };
}
