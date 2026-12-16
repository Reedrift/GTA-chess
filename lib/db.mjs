import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getAiLevel } from '../engine.mjs';
import { MODEL_ARCHITECTURE, MODEL_MAX_BYTES, MODEL_PARAMETERS } from '../xiaozu-model.mjs';
import { fail } from './http.mjs';

export const ROOM_DIRECTORY_PAGE = 30;
export const HISTORY_PAGE = 10;

export function openDatabase(dbPath, { maxModels = 10 } = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL, display_name TEXT NOT NULL, river_name TEXT NOT NULL DEFAULT '',
      pieces TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS challenges (email TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL,
      created INTEGER NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, red_id TEXT REFERENCES users(id),
      black_id TEXT REFERENCES users(id), state TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS models (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, weights BLOB NOT NULL, created_at INTEGER NOT NULL, architecture TEXT);
    CREATE INDEX IF NOT EXISTS models_owner ON models(owner);
    CREATE TABLE IF NOT EXISTS model_results (room TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      color TEXT NOT NULL, model TEXT NOT NULL REFERENCES models(id) ON DELETE CASCADE,
      outcome TEXT NOT NULL, PRIMARY KEY (room, color));
    CREATE INDEX IF NOT EXISTS model_results_model ON model_results(model);
  `);

  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'piece_font')) {
    db.exec("ALTER TABLE users ADD COLUMN piece_font TEXT NOT NULL DEFAULT ''");
  }
  if (!db.prepare('PRAGMA table_info(models)').all().some(col => col.name === 'architecture')) {
    db.exec('ALTER TABLE models ADD COLUMN architecture TEXT');
  }
  if (!db.prepare('PRAGMA table_info(rooms)').all().some(col => col.name === 'finished_at')) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE rooms ADD COLUMN finished_at INTEGER;
      UPDATE rooms SET finished_at=0 WHERE json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.reason') IS NOT 'model_error';
      COMMIT;`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS rooms_red_finished ON rooms(red_id, finished_at, code) WHERE finished_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS rooms_black_finished ON rooms(black_id, finished_at, code) WHERE finished_at IS NOT NULL;`);

  const stmts = {
    userById: db.prepare('SELECT * FROM users WHERE id=?'),
    userByEmail: db.prepare('SELECT * FROM users WHERE email=?'),
    roomByCode: db.prepare('SELECT * FROM rooms WHERE code=?'),
    publishedRooms: db.prepare(`SELECT rowid AS directory_id, * FROM rooms
      WHERE rowid<? AND finished_at IS NULL AND json_extract(state, '$.winner') IS NULL
        AND json_extract(state, '$.settings.publicRecruiting')=1
        AND json_extract(state, '$.ai') IS NULL AND json_extract(state, '$.soloModel') IS NULL
      ORDER BY rowid DESC LIMIT ${ROOM_DIRECTORY_PAGE + 1}`),
    deleteRoom: db.prepare('DELETE FROM rooms WHERE code=? AND version=?'),
    saveRoom: db.prepare(`UPDATE rooms SET state=?, red_id=?, black_id=?,
      finished_at=CASE WHEN ? IS NULL THEN NULL ELSE coalesce(nullif(finished_at, 0), ?) END,
      version=version+1 WHERE code=? AND version=?`),
    pastRooms: db.prepare(`WITH mine AS (
      SELECT code, state, finished_at, black_id AS other_id, 'red' AS color FROM rooms
      WHERE red_id=$owner AND finished_at IS NOT NULL AND (finished_at, code)<($time, $code)
      UNION ALL
      SELECT code, state, finished_at, red_id AS other_id, 'black' AS color FROM rooms
      WHERE black_id=$owner AND red_id IS NOT $owner AND finished_at IS NOT NULL AND (finished_at, code)<($time, $code)
    ), recent AS (
      SELECT * FROM mine WHERE json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.reason') IS NOT 'model_error'
      ORDER BY finished_at DESC, code DESC LIMIT ${HISTORY_PAGE + 1}
    )
    SELECT recent.*, users.display_name AS opponent FROM recent LEFT JOIN users ON users.id=recent.other_id
    ORDER BY finished_at DESC, code DESC`),
    sessionLookup: db.prepare('SELECT user_id FROM sessions WHERE id=? AND expires>?'),
    challengeLookup: db.prepare('SELECT * FROM challenges WHERE email=?'),
    modelByOwner: db.prepare('SELECT id, name, architecture FROM models WHERE id=? AND owner=?'),
    modelWeights: db.prepare('SELECT weights FROM models WHERE id=? AND owner=? AND architecture=?'),
    modelCount: db.prepare('SELECT count(*) AS n FROM models WHERE owner=?'),
    listModels: db.prepare('SELECT id, name, architecture FROM models WHERE owner=? ORDER BY created_at DESC, id'),
    listResults: db.prepare(`SELECT r.model, r.color, r.outcome, count(*) AS n FROM model_results AS r
      JOIN models AS m ON m.id=r.model WHERE m.owner=? GROUP BY r.model, r.color, r.outcome`),
    modelInRoom: db.prepare(`SELECT 1 FROM rooms WHERE json_extract(state, '$.winner') IS NULL
      AND (json_extract(state, '$.controllers.red.modelId')=? OR json_extract(state, '$.controllers.black.modelId')=?) LIMIT 1`),
    deleteModelRooms: db.prepare(`DELETE FROM rooms WHERE json_extract(state, '$.winner') IN ('red', 'black', 'draw')
      AND (code IN (SELECT room FROM model_results WHERE model=?)
        OR json_extract(state, '$.controllers.red.modelId')=? OR json_extract(state, '$.controllers.black.modelId')=?)`),
    deleteModel: db.prepare('DELETE FROM models WHERE id=? AND owner=?'),
    insertModelResult: db.prepare('INSERT OR IGNORE INTO model_results (room, color, model, outcome) VALUES (?, ?, ?, ?)')
  };

  function modelList(owner) {
    const counts = () => ({ wins: 0, draws: 0, losses: 0 });
    const models = stmts.listModels.all(owner).map(({ id, name, architecture }) => ({
      id,
      name,
      ...(architecture === MODEL_ARCHITECTURE ? { architecture } : { archived: true }),
      stats: { red: counts(), black: counts() }
    }));
    const byId = new Map(models.map(model => [model.id, model]));
    for (const { model, color, outcome, n } of stmts.listResults.all(owner)) {
      byId.get(model).stats[color][outcome] = n;
    }
    return {
      models,
      limit: maxModels,
      maxBytes: MODEL_MAX_BYTES,
      architecture: MODEL_ARCHITECTURE,
      maxParameters: MODEL_PARAMETERS,
      formats: [{ architecture: MODEL_ARCHITECTURE, extension: '.npz', parameters: MODEL_PARAMETERS }]
    };
  }

  function matchHistory(owner, before) {
    const key = before === null ? null : /^(0|[1-9][0-9]{0,15})\.([a-f0-9]{12})$/.exec(before);
    const time = key ? Number(key[1]) : Number.MAX_SAFE_INTEGER;
    if ((before !== null && !key) || !Number.isSafeInteger(time)) {
      fail(400, '历史战绩的分页位置无效。');
    }
    const rows = stmts.pastRooms.all({ owner, time, code: key?.[2] ?? 'ffffffffffff' });
    const more = rows.length > HISTORY_PAGE;
    const page = rows.slice(0, HISTORY_PAGE);
    const last = page.at(-1);
    return {
      matches: page.map(({ code, state, color, opponent, finished_at }) => {
        const { winner, ai, soloModel, controllers } = JSON.parse(state);
        const seat = controllers?.[color];
        const oppColor = color === 'red' ? 'black' : 'red';
        const oppSeat = controllers?.[oppColor];
        return {
          code,
          color,
          outcome: winner === 'draw' ? 'draw' : winner === color ? 'win' : 'loss',
          opponent: (oppSeat?.kind === 'model' ? oppSeat.name ?? null : null)
            ?? opponent
            ?? (ai && ai.color !== color ? getAiLevel(ai.level)?.name ?? 'AI' : null)
            ?? (soloModel && soloModel.color !== color ? soloModel.name ?? '模型' : null),
          model: seat?.kind === 'model' ? seat.name ?? null : null,
          finishedAt: finished_at || null
        };
      }),
      next: more ? `${last.finished_at}.${last.code}` : null
    };
  }

  return { db, stmts, modelList, matchHistory };
}
