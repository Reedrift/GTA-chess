import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getAiLevel } from '../engine.mjs';
import {
  CUSTOM_MODEL_ARCHITECTURE,
  CUSTOM_MODEL_MAX_PARAMETERS,
  isSupportedArchitecture,
  MODEL_ARCHITECTURE,
  MODEL_MAX_BYTES,
  MODEL_MAX_COUNT,
  MODEL_MAX_STORAGE_BYTES,
  MODEL_PARAMETERS,
  MODEL_SPEC_MAX_BYTES
} from '../xiaozu-model.mjs';
import { fail } from './http.mjs';
import { CARD_MAP, CARDS } from '../public/js/jujutsu-catalog.js';

import { initRatingSchema, PLACEMENT_TOTAL } from './rating.mjs';

export const ROOM_DIRECTORY_PAGE = 30;
export const HISTORY_PAGE = 10;

export function openDatabase(dbPath, { maxModels = MODEL_MAX_COUNT, ratingEnabled = false } = {}) {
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
    CREATE TABLE IF NOT EXISTS leaderboard (
      model_id TEXT PRIMARY KEY,
      rank INTEGER NOT NULL,
      wins INTEGER NOT NULL DEFAULT 0,
      draws INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      joined_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS leaderboard_rank ON leaderboard(rank);
    CREATE TABLE IF NOT EXISTS leaderboard_challenges (
      id TEXT PRIMARY KEY,
      challenger_id TEXT NOT NULL,
      defender_id TEXT NOT NULL,
      challenger_name TEXT NOT NULL,
      defender_name TEXT NOT NULL,
      challenger_owner TEXT NOT NULL,
      defender_owner TEXT NOT NULL,
      challenger_rank_before INTEGER NOT NULL,
      defender_rank_before INTEGER NOT NULL,
      challenger_rank_after INTEGER,
      total_games INTEGER NOT NULL DEFAULT 20,
      status TEXT NOT NULL,
      seed TEXT NOT NULL,
      challenger_points INTEGER NOT NULL DEFAULT 0,
      defender_points INTEGER NOT NULL DEFAULT 0,
      succeeded INTEGER NOT NULL DEFAULT 0,
      games TEXT NOT NULL DEFAULT '[]',
      error TEXT,
      created_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS leaderboard_challenges_created ON leaderboard_challenges(created_at DESC);
    CREATE TABLE IF NOT EXISTS user_achievements (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      achievement_id TEXT NOT NULL,
      unlocked_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, achievement_id)
    );
    CREATE INDEX IF NOT EXISTS user_achievements_user ON user_achievements(user_id);
    CREATE TABLE IF NOT EXISTS user_inventory (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      acquired_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, item_type, item_id)
    );
    CREATE TABLE IF NOT EXISTS coin_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      delta INTEGER NOT NULL,
      kind TEXT NOT NULL,
      ref_id TEXT,
      note TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS coin_ledger_user ON coin_ledger(user_id, id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS coin_ledger_dedup ON coin_ledger(user_id, kind, ref_id) WHERE ref_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS user_custom_emotes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      slot_index INTEGER NOT NULL CHECK(slot_index BETWEEN 1 AND 20),
      id TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, slot_index)
    );
    CREATE INDEX IF NOT EXISTS user_custom_emotes_id ON user_custom_emotes(id);
    CREATE TABLE IF NOT EXISTS user_cards (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL,
      acquired_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, card_id)
    );
    CREATE TABLE IF NOT EXISTS user_card_trials (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, card_id)
    );
    CREATE TABLE IF NOT EXISTS user_props (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      prop_id TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, prop_id)
    );
    CREATE TABLE IF NOT EXISTS app_counters (
      name TEXT PRIMARY KEY,
      value INTEGER NOT NULL DEFAULT 0
    );
  `);

  const customTableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='user_custom_emotes'").get()?.sql || '';
  if (customTableSql.includes('BETWEEN 1 AND 4')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE user_custom_emotes_v2 (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          slot_index INTEGER NOT NULL CHECK(slot_index BETWEEN 1 AND 20),
          id TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL DEFAULT '',
          mime TEXT NOT NULL,
          data BLOB NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, slot_index)
        );
        INSERT INTO user_custom_emotes_v2 SELECT * FROM user_custom_emotes;
        DROP TABLE user_custom_emotes;
        ALTER TABLE user_custom_emotes_v2 RENAME TO user_custom_emotes;
        CREATE INDEX IF NOT EXISTS user_custom_emotes_id ON user_custom_emotes(id);
        COMMIT;
      `);
    } catch (error) {
      try { db.exec('ROLLBACK;'); } catch { /* Already rolled back. */ }
      throw error;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  if (db.prepare('PRAGMA foreign_key_list(leaderboard)').all().length > 0) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE leaderboard_v2 (
          model_id TEXT PRIMARY KEY,
          rank INTEGER NOT NULL,
          wins INTEGER NOT NULL DEFAULT 0,
          draws INTEGER NOT NULL DEFAULT 0,
          losses INTEGER NOT NULL DEFAULT 0,
          joined_at INTEGER NOT NULL
        );
        INSERT INTO leaderboard_v2 (model_id, rank, wins, draws, losses, joined_at)
          SELECT model_id, rank, wins, draws, losses, joined_at FROM leaderboard;
        DROP TABLE leaderboard;
        ALTER TABLE leaderboard_v2 RENAME TO leaderboard;
        CREATE INDEX IF NOT EXISTS leaderboard_rank ON leaderboard(rank);

        CREATE TABLE leaderboard_challenges_v2 (
          id TEXT PRIMARY KEY,
          challenger_id TEXT NOT NULL,
          defender_id TEXT NOT NULL,
          challenger_name TEXT NOT NULL,
          defender_name TEXT NOT NULL,
          challenger_owner TEXT NOT NULL,
          defender_owner TEXT NOT NULL,
          challenger_rank_before INTEGER NOT NULL,
          defender_rank_before INTEGER NOT NULL,
          challenger_rank_after INTEGER,
          total_games INTEGER NOT NULL DEFAULT 20,
          status TEXT NOT NULL,
          seed TEXT NOT NULL,
          challenger_points INTEGER NOT NULL DEFAULT 0,
          defender_points INTEGER NOT NULL DEFAULT 0,
          succeeded INTEGER NOT NULL DEFAULT 0,
          games TEXT NOT NULL DEFAULT '[]',
          error TEXT,
          created_at INTEGER NOT NULL,
          finished_at INTEGER
        );
        INSERT INTO leaderboard_challenges_v2 SELECT * FROM leaderboard_challenges;
        DROP TABLE leaderboard_challenges;
        ALTER TABLE leaderboard_challenges_v2 RENAME TO leaderboard_challenges;
        CREATE INDEX IF NOT EXISTS leaderboard_challenges_created ON leaderboard_challenges(created_at DESC);
        COMMIT;
      `);
    } catch (error) {
      try { db.exec('ROLLBACK;'); } catch { /* Already rolled back. */ }
      throw error;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'piece_font')) {
    db.exec("ALTER TABLE users ADD COLUMN piece_font TEXT NOT NULL DEFAULT ''");
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'pinned_achievements')) {
    db.exec("ALTER TABLE users ADD COLUMN pinned_achievements TEXT NOT NULL DEFAULT '[]'");
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'coins')) {
    db.exec('ALTER TABLE users ADD COLUMN coins INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'board_theme')) {
    db.exec("ALTER TABLE users ADD COLUMN board_theme TEXT NOT NULL DEFAULT 'classic'");
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'checkin_date')) {
    db.exec("ALTER TABLE users ADD COLUMN checkin_date TEXT NOT NULL DEFAULT ''");
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'checkin_streak')) {
    db.exec('ALTER TABLE users ADD COLUMN checkin_streak INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'coins_init')) {
    db.exec('ALTER TABLE users ADD COLUMN coins_init INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'custom_emote_slots')) {
    db.exec('ALTER TABLE users ADD COLUMN custom_emote_slots INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'hidden_emotes')) {
    db.exec("ALTER TABLE users ADD COLUMN hidden_emotes TEXT NOT NULL DEFAULT '[]'");
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'custom_seal')) {
    db.exec("ALTER TABLE users ADD COLUMN custom_seal TEXT NOT NULL DEFAULT ''");
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'custom_seal_set_at')) {
    db.exec('ALTER TABLE users ADD COLUMN custom_seal_set_at INTEGER');
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'gacha_pity_rare')) {
    db.exec('ALTER TABLE users ADD COLUMN gacha_pity_rare INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'gacha_pity_sr')) {
    db.exec('ALTER TABLE users ADD COLUMN gacha_pity_sr INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'gacha_pity_ssr')) {
    db.exec('ALTER TABLE users ADD COLUMN gacha_pity_ssr INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(leaderboard_challenges)').all().some(col => col.name === 'challenger_params')) {
    db.exec('ALTER TABLE leaderboard_challenges ADD COLUMN challenger_params INTEGER');
  }
  if (!db.prepare('PRAGMA table_info(leaderboard_challenges)').all().some(col => col.name === 'defender_params')) {
    db.exec('ALTER TABLE leaderboard_challenges ADD COLUMN defender_params INTEGER');
  }
  if (!db.prepare('PRAGMA table_info(models)').all().some(col => col.name === 'architecture')) {
    db.exec('ALTER TABLE models ADD COLUMN architecture TEXT');
  }
  if (!db.prepare('PRAGMA table_info(models)').all().some(col => col.name === 'spec')) {
    db.exec('ALTER TABLE models ADD COLUMN spec TEXT');
  }
  if (!db.prepare('PRAGMA table_info(models)').all().some(col => col.name === 'param_count')) {
    db.exec('ALTER TABLE models ADD COLUMN param_count INTEGER');
  }
  if (!db.prepare('PRAGMA table_info(models)').all().some(col => col.name === 'model_no')) {
    db.exec('ALTER TABLE models ADD COLUMN model_no INTEGER');
    const existingModels = db.prepare('SELECT id FROM models ORDER BY created_at ASC, id ASC').all();
    const setNo = db.prepare('UPDATE models SET model_no = ? WHERE id = ?');
    existingModels.forEach((row, idx) => setNo.run(idx + 1, row.id));
    db.prepare("INSERT OR REPLACE INTO app_counters (name, value) VALUES ('model_no', ?)").run(existingModels.length);
  } else {
    const maxModelNo = Number(db.prepare('SELECT coalesce(max(model_no), 0) AS n FROM models').get()?.n || 0);
    const curCounter = Number(db.prepare("SELECT value FROM app_counters WHERE name = 'model_no'").get()?.value || 0);
    if (maxModelNo > curCounter) {
      db.prepare("INSERT OR REPLACE INTO app_counters (name, value) VALUES ('model_no', ?)").run(maxModelNo);
    }
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS models_no_unique ON models(model_no) WHERE model_no IS NOT NULL');
  try {
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS models_name_unique ON models(lower(name))');
  } catch { /* Legacy DB with duplicate model names; application-level checks still enforce uniqueness on writes. */ }
  try {
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_display_name_unique ON users(lower(display_name)) WHERE email NOT LIKE '%@local.invalid'");
  } catch { /* Legacy DB with duplicate user names; application-level checks still enforce uniqueness on writes. */ }
  db.prepare('UPDATE models SET param_count=? WHERE architecture=? AND param_count IS NULL')
    .run(MODEL_PARAMETERS, MODEL_ARCHITECTURE);
  if (!db.prepare('PRAGMA table_info(rooms)').all().some(col => col.name === 'finished_at')) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE rooms ADD COLUMN finished_at INTEGER;
      UPDATE rooms SET finished_at=0 WHERE json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.reason') IS NOT 'model_error';
      COMMIT;`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS rooms_red_finished ON rooms(red_id, finished_at, code) WHERE finished_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS rooms_black_finished ON rooms(black_id, finished_at, code) WHERE finished_at IS NOT NULL;`);

  initRatingSchema(db);

  // Reconcile historical card_use ledger rows in place whenever card play prices decrease.
  {
    const rows = db.prepare("SELECT id, user_id, delta, ref_id, note FROM coin_ledger WHERE kind = 'card_use'").all();
    const adjustments = [];
    for (const row of rows) {
      const refSuffix = typeof row.ref_id === 'string' ? row.ref_id.split(':').at(-1) : '';
      let card = refSuffix && CARD_MAP.has(refSuffix) ? CARD_MAP.get(refSuffix) : null;
      if (!card && typeof row.note === 'string') {
        card = CARDS.find(c => row.note.includes(`${c.character}·${c.skill}`)) || null;
      }
      if (!card) continue;
      const targetDelta = -card.cost;
      if (row.delta < targetDelta) {
        adjustments.push({ id: row.id, userId: row.user_id, targetDelta, refund: targetDelta - row.delta });
      }
    }
    if (adjustments.length > 0) {
      const updateLedger = db.prepare('UPDATE coin_ledger SET delta = ? WHERE id = ?');
      const refundUser = db.prepare('UPDATE users SET coins = coins + ? WHERE id = ?');
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const adj of adjustments) {
          updateLedger.run(adj.targetDelta, adj.id);
          refundUser.run(adj.refund, adj.userId);
        }
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* Already rolled back. */ }
        throw error;
      }
    }
  }

  const stmts = {
    userById: db.prepare('SELECT * FROM users WHERE id=?'),
    userByEmail: db.prepare('SELECT * FROM users WHERE email=?'),
    userByDisplayName: db.prepare("SELECT id FROM users WHERE lower(display_name)=lower(?) AND id<>? AND email NOT LIKE '%@local.invalid' LIMIT 1"),
    modelByName: db.prepare('SELECT id FROM models WHERE lower(name)=lower(?) AND id<>? LIMIT 1'),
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
      SELECT 'room' AS kind, code AS item_id, state, finished_at, black_id AS other_id, 'red' AS color,
             NULL AS my_model, NULL AS opp_name, 0 AS my_pts, 0 AS opp_pts
      FROM rooms
      WHERE red_id=$owner AND finished_at IS NOT NULL
        AND json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.reason') IS NOT 'model_error'
        AND (finished_at, code)<($time, $code)
      UNION ALL
      SELECT 'room' AS kind, code AS item_id, state, finished_at, red_id AS other_id, 'black' AS color,
             NULL AS my_model, NULL AS opp_name, 0 AS my_pts, 0 AS opp_pts
      FROM rooms
      WHERE black_id=$owner AND red_id IS NOT $owner AND finished_at IS NOT NULL
        AND json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.reason') IS NOT 'model_error'
        AND (finished_at, code)<($time, $code)
      UNION ALL
      SELECT 'challenge' AS kind, id AS item_id, NULL AS state, finished_at, NULL AS other_id, 'challenge' AS color,
             challenger_name AS my_model, defender_name AS opp_name, challenger_points AS my_pts, defender_points AS opp_pts
      FROM leaderboard_challenges
      WHERE challenger_owner=$owner AND status='completed' AND finished_at IS NOT NULL
        AND (finished_at, id)<($time, $code)
      UNION ALL
      SELECT 'challenge' AS kind, id AS item_id, NULL AS state, finished_at, NULL AS other_id, 'challenge' AS color,
             defender_name AS my_model, challenger_name AS opp_name, defender_points AS my_pts, challenger_points AS opp_pts
      FROM leaderboard_challenges
      WHERE defender_owner=$owner AND challenger_owner IS NOT $owner AND status='completed' AND finished_at IS NOT NULL
        AND (finished_at, id)<($time, $code)
    ), recent AS (
      SELECT * FROM mine
      ORDER BY finished_at DESC, item_id DESC LIMIT ${HISTORY_PAGE + 1}
    )
    SELECT recent.*, users.display_name AS opponent FROM recent LEFT JOIN users ON users.id=recent.other_id
    ORDER BY finished_at DESC, item_id DESC`),
    sessionLookup: db.prepare('SELECT user_id FROM sessions WHERE id=? AND expires>?'),
    challengeLookup: db.prepare('SELECT * FROM challenges WHERE email=?'),
    modelByOwner: db.prepare('SELECT id, name, architecture FROM models WHERE id=? AND owner=?'),
    modelWeights: db.prepare('SELECT weights, architecture, spec FROM models WHERE id=? AND owner=?'),
    modelUsage: db.prepare(`SELECT count(*) AS count,
      coalesce(sum(length(weights) + coalesce(length(cast(spec AS blob)), 0)), 0) AS usedBytes FROM models WHERE owner=?`),
    totalModelUsage: db.prepare(`SELECT coalesce(sum(length(weights) + coalesce(length(cast(spec AS blob)), 0)), 0) AS usedBytes FROM models`),
    listModels: db.prepare(`SELECT id, model_no, name, architecture, param_count,
      length(weights) + coalesce(length(cast(spec AS blob)), 0) AS bytes FROM models WHERE owner=? ORDER BY created_at DESC, id`),
    modelRating: db.prepare(`SELECT v.model_id, v.listed, v.points, v.placements, m.architecture
      FROM models m LEFT JOIN rating_versions v ON v.model_id=m.id WHERE m.id=?`),
    visibleRatingRank: db.prepare('SELECT rank FROM rating_board WHERE model_id=?'),
    ratingCardRows: db.prepare(`SELECT rank, model_id, wins, draws, losses, model_name AS name, architecture,
      param_count, rating FROM rating_board WHERE owner_id=? ORDER BY rank`),
    modelRank: db.prepare('SELECT rank FROM leaderboard WHERE model_id=?'),
    listResults: db.prepare(`SELECT r.model, r.color, r.outcome, count(*) AS n FROM model_results AS r
      JOIN models AS m ON m.id=r.model WHERE m.owner=? GROUP BY r.model, r.color, r.outcome`),
    listLeaderboardGames: db.prepare(`SELECT challenger_id, defender_id, games
      FROM leaderboard_challenges
      WHERE status='completed' AND (challenger_owner=? OR defender_owner=?)`),
    modelInRoom: db.prepare(`SELECT 1 FROM rooms WHERE json_extract(state, '$.winner') IS NULL
      AND (json_extract(state, '$.controllers.red.modelId')=? OR json_extract(state, '$.controllers.black.modelId')=?) LIMIT 1`),
    deleteModel: db.prepare('DELETE FROM models WHERE id=? AND owner=?'),
    updateModelName: db.prepare('UPDATE models SET name=? WHERE id=? AND owner=?'),
    insertModelResult: db.prepare('INSERT OR IGNORE INTO model_results (room, color, model, outcome) VALUES (?, ?, ?, ?)'),
    userRoomStats: db.prepare(`WITH mine AS (
      SELECT json_extract(state, '$.winner') AS winner, 'red' AS color FROM rooms
      WHERE red_id=? AND finished_at IS NOT NULL
        AND json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.controllers.red.kind') = 'human'
        AND json_extract(state, '$.controllers.black.kind') = 'human'
        AND json_extract(state, '$.reason') IS NOT 'model_error'
      UNION ALL
      SELECT json_extract(state, '$.winner') AS winner, 'black' AS color FROM rooms
      WHERE black_id=? AND red_id IS NOT ? AND finished_at IS NOT NULL
        AND json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.controllers.red.kind') = 'human'
        AND json_extract(state, '$.controllers.black.kind') = 'human'
        AND json_extract(state, '$.reason') IS NOT 'model_error'
    )
    SELECT
      SUM(CASE WHEN winner = color THEN 1 ELSE 0 END) AS wins,
      SUM(CASE WHEN winner = 'draw' THEN 1 ELSE 0 END) AS draws,
      SUM(CASE WHEN winner != 'draw' AND winner != color THEN 1 ELSE 0 END) AS losses
    FROM mine`),
    userRankedModels: db.prepare(`
      SELECT l.rank, l.model_id, l.wins, l.draws, l.losses,
             m.name, m.architecture, m.param_count
      FROM leaderboard AS l
      JOIN models AS m ON m.id = l.model_id
      WHERE m.owner = ?
      ORDER BY l.rank ASC
    `)
  };

  function nextModelNo() {
    const row = db.prepare(`
      INSERT INTO app_counters (name, value) VALUES ('model_no', 1)
      ON CONFLICT(name) DO UPDATE SET value = value + 1
      RETURNING value
    `).get();
    return Number(row.value);
  }

  function modelList(owner) {
    const counts = () => ({ wins: 0, draws: 0, losses: 0 });
    const models = stmts.listModels.all(owner).map(({ id, model_no, name, architecture, param_count, bytes }) => ({
      id,
      modelNo: model_no ?? null,
      name,
      bytes,
      rank: (ratingEnabled ? stmts.visibleRatingRank : stmts.modelRank).get(id)?.rank ?? null,
      ...(isSupportedArchitecture(architecture)
        ? { architecture, parameters: param_count ?? (architecture === MODEL_ARCHITECTURE ? MODEL_PARAMETERS : null) }
        : { archived: true }),
      stats: { red: counts(), black: counts() }
    }));
    if (ratingEnabled) for (const item of models) {
      const v = stmts.modelRating.get(item.id);
      item.rating = { eligible: isSupportedArchitecture(v.architecture), enrolled: v.model_id === item.id && Boolean(v.listed),
        points: v.points ?? null, placements: v.placements ?? 0, total: PLACEMENT_TOTAL };
    }
    const byId = new Map(models.map(model => [model.id, model]));
    for (const { model, color, outcome, n } of stmts.listResults.all(owner)) {
      byId.get(model).stats[color][outcome] = n;
    }
    for (const row of stmts.listLeaderboardGames.all(owner, owner)) {
      const games = JSON.parse(row.games || '[]');
      const challengerModel = byId.get(row.challenger_id);
      const defenderModel = byId.get(row.defender_id);
      for (const g of games) {
        const cColor = g.challengerColor === 'black' ? 'black' : 'red';
        const dColor = cColor === 'red' ? 'black' : 'red';
        if (challengerModel) {
          const key = g.challengerPoints === 2 ? 'wins' : g.challengerPoints === 1 ? 'draws' : 'losses';
          challengerModel.stats[cColor][key] += 1;
        }
        if (defenderModel) {
          const key = g.defenderPoints === 2 ? 'wins' : g.defenderPoints === 1 ? 'draws' : 'losses';
          defenderModel.stats[dColor][key] += 1;
        }
      }
    }
    return {
      models,
      limit: maxModels,
      usedBytes: models.reduce((sum, model) => sum + model.bytes, 0),
      maxStorageBytes: MODEL_MAX_STORAGE_BYTES,
      maxBytes: MODEL_MAX_BYTES,
      maxSpecBytes: MODEL_SPEC_MAX_BYTES,
      maxParameters: CUSTOM_MODEL_MAX_PARAMETERS,
      formats: ['.json', '.npz']
    };
  }

  function matchHistory(owner, before) {
    const key = before === null ? null : /^(0|[1-9][0-9]{0,15})\.([a-f0-9]{12}|[a-f0-9]{24})$/.exec(before);
    const time = key ? Number(key[1]) : Number.MAX_SAFE_INTEGER;
    if ((before !== null && !key) || !Number.isSafeInteger(time)) {
      fail(400, '历史战绩的分页位置无效。');
    }
    const rows = stmts.pastRooms.all({ owner, time, code: key?.[2] ?? 'ffffffffffffffffffffffff' });
    const more = rows.length > HISTORY_PAGE;
    const page = rows.slice(0, HISTORY_PAGE);
    const last = page.at(-1);
    return {
      matches: page.map((row) => {
        if (row.kind === 'challenge') {
          return {
            kind: 'challenge',
            challengeId: row.item_id,
            color: 'challenge',
            outcome: row.my_pts > row.opp_pts ? 'win' : row.my_pts < row.opp_pts ? 'loss' : 'draw',
            score: `${row.my_pts}:${row.opp_pts}`,
            opponent: row.opp_name,
            model: row.my_model,
            finishedAt: row.finished_at || null
          };
        }
        const { winner, ai, soloModel, controllers, mode } = JSON.parse(row.state);
        const seat = controllers?.[row.color];
        const oppColor = row.color === 'red' ? 'black' : 'red';
        const oppSeat = controllers?.[oppColor];
        return {
          code: row.item_id,
          color: row.color,
          ...(mode === 'jujutsu' ? { mode: 'jujutsu' } : {}),
          outcome: winner === 'draw' ? 'draw' : winner === row.color ? 'win' : 'loss',
          opponent: (oppSeat?.kind === 'model' ? oppSeat.name ?? null : null)
            ?? row.opponent
            ?? (ai && ai.color !== row.color ? getAiLevel(ai.level)?.name ?? 'AI' : null)
            ?? (soloModel && soloModel.color !== row.color ? soloModel.name ?? '模型' : null),
          model: seat?.kind === 'model' ? seat.name ?? null : null,
          finishedAt: row.finished_at || null
        };
      }),
      next: more ? `${last.finished_at}.${last.item_id}` : null
    };
  }

  function userCard(userId) {
    const row = stmts.userById.get(userId);
    if (!row) return null;
    const statRow = stmts.userRoomStats.get(userId, userId, userId) || {};
    const rankedRows = (ratingEnabled ? stmts.ratingCardRows : stmts.userRankedModels).all(userId)
      .filter((r) => isSupportedArchitecture(r.architecture));
    const rankedModels = rankedRows.slice(0, 5).map((r) => ({
      rank: r.rank,
      modelId: r.model_id,
      ...(ratingEnabled ? { rating: Math.round(r.rating) } : {}),
      name: r.name,
      architecture: r.architecture,
      parameters: r.param_count ?? (r.architecture === MODEL_ARCHITECTURE ? MODEL_PARAMETERS : null),
      wins: r.wins,
      draws: r.draws,
      losses: r.losses
    }));
    let pieces = {};
    try { pieces = JSON.parse(row.pieces || '{}'); } catch { pieces = {}; }
    return {
      id: row.id,
      displayName: row.display_name,
      riverName: row.river_name || '',
      customSeal: row.custom_seal || '',
      pieces,
      pieceFont: row.piece_font || '',
      stats: {
        wins: statRow.wins || 0,
        draws: statRow.draws || 0,
        losses: statRow.losses || 0
      },
      bestRank: rankedRows.length ? rankedRows[0].rank : null,
      rankedCount: rankedRows.length,
      rankedModels
    };
  }

  return { db, stmts, nextModelNo, modelList, matchHistory, userCard };
}
