import { createHash, randomBytes } from 'node:crypto';

export const effects = ['capture', 'captured'];
export const results = ['win', 'loss'];
export const roles = ['k', 'a', 'b', 'n', 'r', 'c', 'p'];
export const maxWavSize = 44 + 5 * 24_000 * 2;
export const maxDefaultResultSize = 24 * 1024 * 1024;
export const maxBackgroundSize = 12 * 1024 * 1024;

export function validWav(audio, maxSize = maxWavSize) {
  if (audio.length <= 44 || audio.length > maxSize || audio.length % 2) return false;
  return audio.toString('ascii', 0, 4) === 'RIFF' && audio.readUInt32LE(4) === audio.length - 8
    && audio.toString('ascii', 8, 16) === 'WAVEfmt '
    && audio.readUInt32LE(16) === 16 && audio.readUInt16LE(20) === 1 && audio.readUInt16LE(22) === 1
    && audio.readUInt32LE(24) === 24_000 && audio.readUInt32LE(28) === 48_000
    && audio.readUInt16LE(32) === 2 && audio.readUInt16LE(34) === 16
    && audio.toString('ascii', 36, 40) === 'data' && audio.readUInt32LE(40) === audio.length - 44;
}

export function defaultAudioType(audio, effect) {
  if (!Buffer.isBuffer(audio) || !audio.length) return null;
  if (effect === 'background') return backgroundAudioType(audio, maxDefaultResultSize);
  if (effects.includes(effect)) return validWav(audio) ? 'audio/wav' : null;
  if (!results.includes(effect) || audio.length > maxDefaultResultSize) return null;
  if (validWav(audio, maxDefaultResultSize)) return 'audio/wav';
  if (audio.length >= 4 && audio.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg';
  if (audio.length >= 12 && audio.toString('ascii', 4, 8) === 'ftyp') return 'audio/mp4';
  if (audio.length >= 3 && (audio.toString('ascii', 0, 3) === 'ID3' || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0))) return 'audio/mpeg';
  return null;
}

export function backgroundAudioType(audio, maxSize = maxBackgroundSize) {
  if (!Buffer.isBuffer(audio) || audio.length < 4 || audio.length > maxSize) return null;
  if (audio.length >= 12 && audio.toString('latin1', 0, 4) === 'RIFF' && audio.toString('latin1', 8, 12) === 'WAVE') {
    const end = audio.readUInt32LE(4) + 8;
    let format = false, samples = false;
    if (end > audio.length) return null;
    for (let offset = 12; offset + 8 <= end;) {
      const name = audio.toString('latin1', offset, offset + 4), size = audio.readUInt32LE(offset + 4);
      const start = offset + 8;
      if (size > end - start) return null;
      if (name === 'fmt ' && size >= 16) format = Boolean(audio.readUInt16LE(start + 2) && audio.readUInt32LE(start + 4));
      if (name === 'data' && size > 0) samples = true;
      offset = start + size + (size % 2);
    }
    return format && samples ? 'audio/wav' : null;
  }
  if (audio.length >= 28 && audio.toString('latin1', 0, 4) === 'OggS' && audio[4] === 0) {
    const body = 27 + audio[26];
    const signature = audio.toString('latin1', body, body + 8);
    if (signature === 'OpusHead' || signature.startsWith('\x01vorbis') || signature === 'Speex   ' || signature.startsWith('\x7fFLAC')) return 'audio/ogg';
  }
  if (audio.length >= 16 && audio.toString('latin1', 4, 8) === 'ftyp' && audio.readUInt32BE(0) >= 16 && audio.readUInt32BE(0) <= audio.length) {
    return 'audio/mp4';
  }
  if ((audio.length > 10 && audio.toString('latin1', 0, 3) === 'ID3' && audio[3] >= 2 && audio[3] <= 4)
      || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0 && (audio[1] & 0x18) !== 0x08 && (audio[1] & 0x06) !== 0
        && (audio[2] & 0xf0) !== 0xf0 && (audio[2] & 0x0c) !== 0x0c)) return 'audio/mpeg';
  return null;
}

export function openSoundStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sound_assets (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      digest TEXT NOT NULL, wav BLOB NOT NULL, UNIQUE(owner,digest)
    );
    CREATE TABLE IF NOT EXISTS piece_sounds (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL, effect TEXT NOT NULL, asset_id TEXT NOT NULL REFERENCES sound_assets(id),
      PRIMARY KEY (user_id, role, effect)
    );
    CREATE INDEX IF NOT EXISTS piece_sounds_asset_index ON piece_sounds(asset_id);
    CREATE TABLE IF NOT EXISTS room_sounds (
      room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      asset_id TEXT NOT NULL REFERENCES sound_assets(id),
      PRIMARY KEY (room_code, asset_id)
    );
    CREATE INDEX IF NOT EXISTS room_sounds_asset_index ON room_sounds(asset_id);
    CREATE TABLE IF NOT EXISTS background_music (
      owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      id TEXT NOT NULL UNIQUE, digest TEXT NOT NULL, type TEXT NOT NULL, audio BLOB NOT NULL
    );
  `);
  const assigned = db.prepare('SELECT asset_id FROM piece_sounds WHERE user_id=? AND role=? AND effect=?');
  const assignedId = (user, role, effect) => assigned.get(user, role, effect)?.asset_id ?? null;
  const byDigest = db.prepare('SELECT id FROM sound_assets WHERE owner=? AND digest=?');
  const unreferenced = db.prepare(`DELETE FROM sound_assets WHERE id=?
    AND NOT EXISTS (SELECT 1 FROM piece_sounds WHERE asset_id=?)
    AND NOT EXISTS (SELECT 1 FROM room_sounds WHERE asset_id=?)`);
  const findMusic = db.prepare('SELECT id, digest FROM background_music WHERE owner=?');
  const saveMusic = db.prepare(`INSERT INTO background_music (owner,id,digest,type,audio) VALUES (?,?,?,?,?)
    ON CONFLICT(owner) DO UPDATE SET id=excluded.id, digest=excluded.digest, type=excluded.type, audio=excluded.audio`);
  const deleteMusic = db.prepare('DELETE FROM background_music WHERE owner=?');
  const readMusic = db.prepare('SELECT type, audio FROM background_music WHERE owner=? AND id=?');
  function set(user, role, effect, wav = null) {
    db.exec('BEGIN');
    try {
      const previous = assignedId(user, role, effect);
      if (wav) {
        const digest = createHash('sha256').update(wav).digest('hex');
        let id = byDigest.get(user, digest)?.id;
        if (!id) {
          id = randomBytes(16).toString('hex');
          db.prepare('INSERT INTO sound_assets VALUES (?,?,?,?)').run(id, user, digest, wav);
        }
        db.prepare(`INSERT OR REPLACE INTO piece_sounds VALUES (?,?,?,?)`).run(user, role, effect, id);
      } else {
        db.prepare('DELETE FROM piece_sounds WHERE user_id=? AND role=? AND effect=?').run(user, role, effect);
      }
      if (previous) unreferenced.run(previous, previous, previous);
      const used = db.prepare('SELECT COALESCE(SUM(length(wav)),0) bytes FROM sound_assets WHERE owner=?').get(user).bytes;
      if (used > 32 * 1024 * 1024) {
        db.exec('ROLLBACK');
        return false;
      }
      db.exec('COMMIT');
      return true;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    set, assignedId,
    setMusic(user, clip) {
      if (!clip) { deleteMusic.run(user); return; }
      const { type, data } = clip;
      const digest = createHash('sha256').update(data).digest('hex');
      if (findMusic.get(user)?.digest !== digest) saveMusic.run(user, randomBytes(16).toString('hex'), digest, type, data);
    },
    readMusic(user, id) {
      const row = readMusic.get(user, id);
      return row ? { type: row.type, data: Buffer.from(row.audio) } : null;
    },
    forUser(user) {
      const result = {};
      for (const { role, effect, asset_id } of db.prepare('SELECT role,effect,asset_id FROM piece_sounds WHERE user_id=?').all(user)) {
        (result[role] ??= {})[effect] = asset_id;
      }
      const music = findMusic.get(user);
      if (music) result.music = { background: music.id };
      return result;
    },
    read(id) {
      const row = db.prepare('SELECT wav FROM sound_assets WHERE id=?').get(id);
      return row ? Buffer.from(row.wav) : null;
    },
    retain(room, ids) {
      const add = db.prepare('INSERT OR IGNORE INTO room_sounds VALUES (?,?)');
      for (const id of ids) if (id) add.run(room, id);
    }
  };
}
