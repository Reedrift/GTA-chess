const SAMPLE_RATE = 24_000;
const MAX_DURATION = 5;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const MAX_BACKGROUND_BYTES = 12 * 1024 * 1024;
const BACKGROUND_VOLUME = 0.24;
const lines = { capture: '我创似你喵', captured: '似了喵' };
const chords = { win: [440, 554.37, 659.25, 880], loss: [392, 349.23, 293.66] };
let context, muted = false, generation = 0, playing, defaults;
let backgroundSelection, backgroundChannel;
let queue = Promise.resolve();
const decoded = new Map();
const preference = 'chess-muted';
try { muted = localStorage.getItem(preference) === '1'; } catch { /* Storage is optional. */ }

function getContext() {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctx) throw new Error('这个浏览器不支持音效。');
  return context ??= new Ctx();
}

function unlock() {
  startBackground(true);
  try {
    const ctx = getContext();
    return ctx.state === 'running' ? Promise.resolve() : ctx.resume().catch(() => {});
  } catch { return Promise.resolve(); }
}

const validAssetId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const musicPath = id => `/api/sounds/music/${id}`;
const defaultMusicPath = '/api/sounds/default/background';

function releaseMedia(el) {
  el.pause();
  el.removeAttribute('src');
  el.load();
}

function releaseBackground() {
  const channel = backgroundChannel;
  backgroundChannel = undefined;
  if (!channel) return;
  channel.el.onerror = null;
  releaseMedia(channel.el);
}

function stopBackground() {
  backgroundSelection = undefined;
  releaseBackground();
}

function startBackground(gesture = false) {
  const selection = backgroundSelection;
  if (!selection?.path || selection.failed || muted) return;
  if (!backgroundChannel) {
    const el = new Audio(selection.path);
    el.loop = true;
    el.volume = BACKGROUND_VOLUME;
    backgroundChannel = { el, starting: false, blocked: false };
  }
  const channel = backgroundChannel;
  const { el } = channel;
  if (channel.starting || !el.paused || (channel.blocked && !gesture)) return;
  const current = () => channel === backgroundChannel && selection === backgroundSelection;
  const fail = (error) => {
    if (!current()) return;
    channel.starting = false;
    if (error?.name === 'NotAllowedError') { channel.blocked = true; return; }
    selection.failed = true;
    releaseBackground();
  };
  el.onerror = fail;
  channel.starting = true;
  channel.blocked = false;
  try {
    Promise.resolve(el.play()).then(() => { channel.starting = false; }, fail);
  } catch (error) { fail(error); }
}

function setBackground(assetId, active) {
  if (!active) { stopBackground(); return; }
  const id = validAssetId(assetId) ? assetId : null;
  if (backgroundSelection?.id === id) return;
  releaseBackground();
  const selection = { id, path: id ? musicPath(id) : null, failed: false };
  backgroundSelection = selection;
  if (selection.path) startBackground();
  else void loadDefaults().then(available => {
    if (backgroundSelection !== selection || !available.background) return;
    selection.path = defaultMusicPath;
    startBackground();
  });
}

function writeWav(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const label = (text, at) => Array.from(text).forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  label('RIFF', 0); view.setUint32(4, buffer.byteLength - 8, true);
  label('WAVEfmt ', 8); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true); view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  label('data', 36); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function validateFile(file) {
  if (!file?.size) throw new Error('请选择有效的音频文件。');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('请选择 12 MB 以内、时长不超过 5 秒的音频。');
  let pcm;
  try { pcm = await getContext().decodeAudioData(await file.arrayBuffer()); }
  catch { throw new Error('无法读取音频，请换用浏览器支持的 MP3、WAV 或 Ogg 文件。'); }
  if (pcm.duration > MAX_DURATION + 1 / pcm.sampleRate) throw new Error('音效不能超过 5 秒。');
  const n = Math.min(SAMPLE_RATE * MAX_DURATION, Math.max(1, Math.round(pcm.duration * SAMPLE_RATE)));
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline) throw new Error('这个浏览器不支持转换音频。');
  const resampler = new Offline(1, n, SAMPLE_RATE);
  const source = resampler.createBufferSource();
  source.buffer = pcm;
  source.connect(resampler.destination);
  source.start();
  return writeWav((await resampler.startRendering()).getChannelData(0));
}

async function validateBackground(file) {
  if (!file?.size) throw new Error('请选择有效的音频文件。');
  if (file.size > MAX_BACKGROUND_BYTES) throw new Error('背景音乐不能超过 12 MB。');
  const bytes = new Uint8Array(await file.slice(0, 290).arrayBuffer());
  const starts = (label, at = 0) => [...label].every((char, i) => bytes[at + i] === char.charCodeAt(0));
  const oggPacket = 27 + bytes[26];
  const mp4BoxSize = bytes.length >= 16 ? new DataView(bytes.buffer).getUint32(0) : 0;
  let type;
  if (starts('RIFF') && starts('WAVE', 8)) type = 'audio/wav';
  else if (starts('OggS') && bytes[4] === 0
    && ['OpusHead', '\x01vorbis', 'Speex   ', '\x7fFLAC'].some(codec => starts(codec, oggPacket))) type = 'audio/ogg';
  else if (starts('ftyp', 4) && mp4BoxSize >= 16 && mp4BoxSize <= file.size) type = 'audio/mp4';
  else if ((starts('ID3') && bytes.length > 10 && bytes[3] >= 2 && bytes[3] <= 4)
    || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x18) !== 0x08 && (bytes[1] & 6) !== 0
    && (bytes[2] & 0xf0) !== 0xf0 && (bytes[2] & 0x0c) !== 0x0c)) type = 'audio/mpeg';
  const unreadable = () => new Error('无法播放这段背景音乐，请换用 MP3、WAV、Ogg 或 M4A 文件。');
  if (!type) throw unreadable();
  const blob = file.slice(0, file.size, type);
  const local = URL.createObjectURL(blob);
  const media = new Audio();
  try {
    await new Promise((resolve, reject) => {
      let timer;
      const finish = (valid) => {
        clearTimeout(timer);
        media.onloadeddata = media.onerror = null;
        if (valid) resolve();
        else reject(unreadable());
      };
      timer = setTimeout(() => finish(false), 8000);
      media.onloadeddata = () => finish(Number.isFinite(media.duration) && media.duration > 0);
      media.onerror = () => finish(false);
      media.preload = 'auto';
      media.src = local;
    });
    return blob;
  } finally {
    releaseMedia(media);
    URL.revokeObjectURL(local);
  }
}

function loadDefaults() {
  defaults ??= fetch('/api/audio-defaults', { credentials: 'same-origin' })
    .then(res => {
      if (!res.ok) throw new Error();
      return res.json();
    })
    .catch(() => { defaults = undefined; return {}; });
  return defaults;
}

function cached(path) {
  if (!decoded.has(path)) {
    if (decoded.size >= 32) decoded.delete(decoded.keys().next().value);
    decoded.set(path, fetch(path, { credentials: 'same-origin' })
      .then(res => { if (!res.ok) throw new Error(); return res.arrayBuffer(); })
      .then(data => getContext().decodeAudioData(data))
      .catch(() => { decoded.delete(path); return null; }));
  }
  return decoded.get(path);
}

function signal(buffer) {
  const ctx = getContext();
  if (ctx.state !== 'running') return Promise.resolve();
  return new Promise(resolve => {
    const node = ctx.createBufferSource();
    const volume = ctx.createGain();
    volume.gain.value = 0.72;
    node.buffer = buffer;
    node.connect(volume).connect(ctx.destination);
    const actual = { stop: () => { try { node.stop(); } catch { /* Already ended. */ } } };
    playing = actual;
    node.onended = () => {
      if (playing === actual) playing = undefined;
      node.disconnect(); volume.disconnect(); resolve();
    };
    node.start();
  });
}

function tone(effect) {
  const notes = chords[effect] ?? (effect === 'capture' ? [520, 680] : [340, 240]);
  const span = 0.15;
  const buffer = getContext().createBuffer(1, Math.ceil(SAMPLE_RATE * span * notes.length), SAMPLE_RATE);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < channel.length; i++) {
    const time = i / SAMPLE_RATE, offset = time % span, note = notes[Math.floor(time / span)] ?? 0;
    const envelope = Math.min(1, offset * 65, (span - offset) * 14);
    channel[i] = 0.27 * envelope * Math.sin(2 * Math.PI * note * offset);
  }
  return signal(buffer);
}

function spokenFallback(effect) {
  if (!lines[effect] || !globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) return tone(effect);
  const voice = speechSynthesis.getVoices().find(item => /^(?:zh-(?:cn|hans)|cmn)/i.test(item.lang)) ??
    speechSynthesis.getVoices().find(item => /^zh/i.test(item.lang));
  if (!voice) return tone(effect);
  return new Promise(resolve => {
    const utterance = new SpeechSynthesisUtterance(lines[effect]);
    utterance.voice = voice; utterance.lang = voice.lang;
    utterance.volume = 0.72;
    let timer;
    const finish = ok => {
      if (playing !== actual) return;
      playing = undefined; clearTimeout(timer); resolve(ok);
    };
    const actual = { stop() { finish(true); speechSynthesis.cancel(); } };
    playing = actual;
    utterance.onend = () => finish(true);
    utterance.onerror = () => finish(false);
    timer = setTimeout(() => { finish(true); speechSynthesis.cancel(); }, MAX_DURATION * 1000);
    speechSynthesis.speak(utterance);
  }).then(ok => ok ? undefined : tone(effect));
}

function streamUrl(path, marker, force = false, volume = 0.72) {
  if (marker !== generation || (muted && !force)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const el = new Audio(path);
    el.volume = volume;
    let settled = false;
    const done = (err) => {
      if (settled) return;
      settled = true;
      if (playing === actual) playing = undefined;
      el.onended = el.onerror = null;
      releaseMedia(el);
      if (err) reject(err);
      else resolve();
    };
    const actual = {
      stop: () => done()
    };
    playing = actual;
    el.onended = () => done();
    el.onerror = () => done(new Error('音频加载失败。'));
    try { Promise.resolve(el.play()).catch(done); }
    catch (error) { done(error); }
  });
}

async function play(effect, id, file, marker, force = false) {
  if (marker !== generation || (muted && !force)) return;
  let track;
  if (file) {
    try { track = await getContext().decodeAudioData(await file.arrayBuffer()); }
    catch { throw new Error('无法试听这段音效。'); }
  } else if (typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)) {
    track = await cached(`/api/sounds/${id}`);
  }
  if (!track && (await loadDefaults())[effect]) {
    const defaultPath = `/api/sounds/default/${effect}`;
    if (effect === 'win' || effect === 'loss') {
      try {
        await streamUrl(defaultPath, marker, force);
        return;
      } catch {
        if (marker !== generation || (muted && !force)) return;
      }
    }
    track = await cached(defaultPath);
  }
  if (marker !== generation || (muted && !force)) return;
  if (track) return signal(track);
  return spokenFallback(effect);
}

function stopForeground() {
  generation++;
  playing?.stop();
  queue = Promise.resolve();
}

function stop() {
  stopForeground();
  stopBackground();
}

async function previewBackground(id, file, marker) {
  const blobUrl = file ? URL.createObjectURL(file) : null;
  try {
    const path = blobUrl || (validAssetId(id) ? musicPath(id) : (await loadDefaults()).background ? defaultMusicPath : null);
    if (marker !== generation) return;
    if (!path) throw new Error('没有可试听的背景音乐。');
    await streamUrl(path, marker, true, BACKGROUND_VOLUME);
  } finally {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }
}

function enqueue(effect, id, onDone) {
  if (muted || !context || context.state !== 'running') return false;
  const marker = generation;
  queue = queue
    .then(() => play(effect, id, null, marker))
    .catch(() => {})
    .finally(() => { if (typeof onDone === 'function') onDone(); });
  return true;
}

export const audioEffects = {
  get muted() { return muted; },
  setMuted(value) {
    muted = Boolean(value);
    if (muted) { stopForeground(); releaseBackground(); }
    else void unlock();
    try { localStorage.setItem(preference, muted ? '1' : '0'); } catch { /* Storage is optional. */ }
  },
  unlock, stop, validateFile, validateBackground, loadDefaults, setBackground,
  async preview(effect, assetId, file) {
    stop();
    const marker = generation;
    if (effect === 'background') return previewBackground(assetId, file, marker);
    const ctx = getContext();
    void unlock();
    if (ctx.state !== 'running') await Promise.race([unlock(), new Promise(resolve => setTimeout(resolve, 600))]);
    if (ctx.state !== 'running') throw new Error('浏览器未开启声音，请再点一次试听。');
    return play(effect, assetId, file, marker, true);
  },
  capture(entry, myColor) {
    if (!myColor || !entry?.captured) return false;
    const effect = entry.color === myColor ? 'capture' : 'captured';
    return enqueue(effect, entry.sounds?.[effect]);
  },
  result(winner, myColor, selected = {}, onDone) {
    stopBackground();
    if (!myColor || !['red', 'black'].includes(winner)) return false;
    const effect = winner === myColor ? 'win' : 'loss';
    return enqueue(effect, selected?.[effect], onDone);
  }
};
