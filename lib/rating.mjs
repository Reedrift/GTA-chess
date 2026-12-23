import { createHash, randomInt, randomUUID } from 'node:crypto';
import { AI_LEVELS } from '../engine.mjs';
import { MODEL_ARCHITECTURE, MODEL_PARAMETERS } from '../xiaozu-model.mjs';
import { fail } from './http.mjs';

export const RATING_RULE = 'elo-mle-v2';
export const LEGACY_RATING_RULES = Object.freeze(['elo-series-trial-v1']);
export const ELO_SCALE = 600;
export const INITIAL_RATING = 1500;
export const PLACEMENT_TOTAL = 3;
export const PLACEMENT_GAMES = 16;
export const RANKED_GAMES = 20;
export const PLACEMENT_PRIOR_GAMES = 2;
export const PLACEMENT_UNUSED_MAX_GAP = 420;
export const CALIBRATION_SERIES = 5;
export const RANKED_K_CALIBRATION_PEER = 240;
export const RANKED_K_MATURE_PEER = 150;
export const RANKED_K_CALIBRATION_AI = 150;
export const RANKED_K_MATURE_AI = 90;
export const MAX_RATING_GAP = 270;
export const MAX_RATING_GAP_EXTENDED = 480;
const MIN_ESTIMATE = 200;
const MAX_ESTIMATE = 4500;

// Calibrated via 174,160 direct Pikafish games (Hash=32MB, Threads=1, ELO_SCALE=600, park=1500 anchor; full inverse-Fisher SE <= 5.00)
const fixed = { rookie: 1146, park: 1500, dorm: 1863, provincial: 2248, master: 2622 };
export const ANCHORS = Object.freeze(AI_LEVELS.map(level => Object.freeze({
  id: 'ai:' + level.id, name: level.name, rating: fixed[level.id]
})));
const ANCHOR_RATING_MAP = new Map(ANCHORS.map(anchor => [anchor.id, anchor.rating]));

export function expectedScore(own, opponent) {
  return 1 / (1 + 10 ** ((opponent - own) / ELO_SCALE));
}

export function rankedK({ ratedMatches = 0, isAi = false } = {}) {
  const calibrating = ratedMatches < CALIBRATION_SERIES;
  if (isAi) return calibrating ? RANKED_K_CALIBRATION_AI : RANKED_K_MATURE_AI;
  return calibrating ? RANKED_K_CALIBRATION_PEER : RANKED_K_MATURE_PEER;
}

export function ratingDelta(own, opponent, score, options = {}) {
  const opts = typeof options === 'boolean'
    ? { ratedMatches: options ? 0 : CALIBRATION_SERIES, isAi: false }
    : options;
  return rankedK(opts) * (score - expectedScore(own, opponent));
}

export function estimatePlacementRating(
  history,
  { priorGames = PLACEMENT_PRIOR_GAMES, priorRating = INITIAL_RATING, anchors = ANCHORS } = {}
) {
  if (!Array.isArray(history) || !history.length) return priorRating;
  const anchorLookup = anchors === ANCHORS
    ? ANCHOR_RATING_MAP
    : new Map(anchors.map(anchor => [anchor.id, anchor.rating]));
  const items = history.map(row => {
    const oppRating = Number.isFinite(row.opponentRating)
      ? row.opponentRating
      : anchorLookup.get(row.opponent);
    const games = Number.isFinite(row.games) && row.games > 0 ? row.games : PLACEMENT_GAMES;
    const score = Math.max(0, Math.min(1, Number(row.score)));
    return Number.isFinite(oppRating) ? { oppRating, games, points: score * games } : null;
  }).filter(Boolean);
  if (!items.length) return priorRating;

  const scale = Math.log(10) / ELO_SCALE;
  let r = priorRating;
  for (let iter = 0; iter < 40; iter++) {
    const p0 = expectedScore(r, priorRating);
    let grad = priorGames * (0.5 - p0);
    let negHess = priorGames * scale * p0 * (1 - p0);
    for (const item of items) {
      const p = expectedScore(r, item.oppRating);
      grad += item.points - item.games * p;
      negHess += item.games * scale * p * (1 - p);
    }
    if (negHess <= 1e-12) break;
    const step = Math.max(-ELO_SCALE, Math.min(ELO_SCALE, grad / negHess));
    r = Math.max(MIN_ESTIMATE, Math.min(MAX_ESTIMATE, r + step));
    if (Math.abs(step) < 1e-6) break;
  }
  return r;
}

export function nearestAnchor(points, anchors = ANCHORS) {
  return [...anchors].sort((a, b) => Math.abs(a.rating - points) - Math.abs(b.rating - points) || b.rating - a.rating)[0];
}

export function placementAnchor(historyOrPoints, maybeHistory, maybeAnchors) {
  const legacyCall = typeof historyOrPoints === 'number';
  const history = legacyCall ? (maybeHistory || []) : (historyOrPoints || []);
  const anchors = (legacyCall ? maybeAnchors : maybeHistory) || ANCHORS;

  if (!history.length) return anchors.find(anchor => anchor.id === 'ai:park') || anchors[0];
  const estimate = estimatePlacementRating(history, { anchors });
  const used = new Set(history.map(row => row.opponent));
  const unusedNear = anchors.filter(
    anchor => !used.has(anchor.id) && Math.abs(anchor.rating - estimate) <= PLACEMENT_UNUSED_MAX_GAP
  );
  if (unusedNear.length) return nearestAnchor(estimate, unusedNear);
  return nearestAnchor(estimate, anchors);
}

export function modelVersionDigest(architecture, spec, weights) {
  const canonical = (val) => {
    if (Array.isArray(val)) return '[' + val.map(canonical).join(',') + ']';
    if (val && typeof val === 'object') return '{' + Object.keys(val).sort()
      .map(key => JSON.stringify(key) + ':' + canonical(val[key])).join(',') + '}';
    return JSON.stringify(val);
  };
  return createHash('sha256').update('chess-rating-v1\0').update(architecture).update('\0')
    .update(canonical(JSON.parse(spec))).update('\0').update(weights).digest('hex');
}

export function initRatingSchema(db) {
  if (!db.prepare('PRAGMA table_info(models)').all().some(col => col.name === 'rating_digest')) {
    db.exec('ALTER TABLE models ADD COLUMN rating_digest TEXT');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS rating_versions (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      digest TEXT NOT NULL,
      model_id TEXT UNIQUE REFERENCES models(id) ON DELETE SET NULL,
      listed INTEGER NOT NULL DEFAULT 0,
      points REAL NOT NULL DEFAULT 1500,
      placements INTEGER NOT NULL DEFAULT 0 CHECK (placements BETWEEN 0 AND 3),
      rated_matches INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
      joined_at INTEGER NOT NULL,
      UNIQUE(owner_id, digest)
    );
    CREATE TABLE IF NOT EXISTS rating_series (
      challenge_id TEXT PRIMARY KEY REFERENCES leaderboard_challenges(id),
      rule TEXT NOT NULL,
      challenger_version TEXT NOT NULL,
      defender_version TEXT NOT NULL,
      challenger_owner TEXT,
      defender_owner TEXT,
      placement INTEGER NOT NULL,
      games INTEGER,
      challenger_before REAL NOT NULL, defender_before REAL NOT NULL,
      actual REAL, delta REAL, defender_delta REAL, settled_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS rating_series_challenger ON rating_series(challenger_version, settled_at);
    CREATE INDEX IF NOT EXISTS rating_series_defender ON rating_series(defender_version, settled_at);
  `);

  const versionCols = new Set(db.prepare('PRAGMA table_info(rating_versions)').all().map(col => col.name));
  if (!versionCols.has('rated_matches')) {
    db.exec('ALTER TABLE rating_versions ADD COLUMN rated_matches INTEGER NOT NULL DEFAULT 0');
    db.exec(`
      UPDATE rating_versions
      SET rated_matches = (
        SELECT count(*)
        FROM rating_series s
        WHERE s.placement = 0 AND s.settled_at IS NOT NULL
          AND (s.challenger_version = rating_versions.id OR s.defender_version = rating_versions.id)
      )
    `);
  }

  const seriesCols = new Set(db.prepare('PRAGMA table_info(rating_series)').all().map(col => col.name));
  if (!seriesCols.has('defender_delta')) {
    db.exec('ALTER TABLE rating_series ADD COLUMN defender_delta REAL');
  }
  if (!seriesCols.has('games')) {
    db.exec('ALTER TABLE rating_series ADD COLUMN games INTEGER');
    db.exec(`
      UPDATE rating_series
      SET games = (SELECT total_games FROM leaderboard_challenges c WHERE c.id = rating_series.challenge_id)
      WHERE games IS NULL
    `);
  }
  if (!seriesCols.has('challenger_owner')) {
    db.exec('ALTER TABLE rating_series ADD COLUMN challenger_owner TEXT');
  }
  if (!seriesCols.has('defender_owner')) {
    db.exec('ALTER TABLE rating_series ADD COLUMN defender_owner TEXT');
  }
  db.exec(`
    UPDATE rating_series
    SET challenger_owner = COALESCE(
          challenger_owner,
          (SELECT challenger_owner FROM leaderboard_challenges c WHERE c.id = rating_series.challenge_id)
        ),
        defender_owner = COALESCE(
          defender_owner,
          (SELECT defender_owner FROM leaderboard_challenges c WHERE c.id = rating_series.challenge_id)
        )
    WHERE challenger_owner IS NULL OR defender_owner IS NULL
  `);
  const aiAnchorValues = ANCHORS.map(
    a => `('${a.id}', '${a.id}', ${Number(a.rating).toFixed(1)}, 0, 0, 0, 0, 0, 'system:ai', '${a.name}', NULL, NULL, '内置人机')`
  ).join(',\n        ');
  db.exec(`
    CREATE INDEX IF NOT EXISTS rating_series_challenger_owner ON rating_series(challenger_owner, settled_at);
    CREATE INDEX IF NOT EXISTS rating_series_defender_owner ON rating_series(defender_owner, settled_at);
    DROP VIEW IF EXISTS rating_board;
    CREATE VIEW rating_board AS
      WITH ai_anchors(id, model_id, rating, wins, draws, losses, rated_matches, joined_at, owner_id, model_name, architecture, param_count, owner_name) AS (
        VALUES
        ${aiAnchorValues}
      ),
      combined AS (
        SELECT r.id, r.model_id, r.points AS rating, r.wins, r.draws, r.losses,
               r.rated_matches, r.joined_at,
               m.owner AS owner_id, m.name AS model_name, m.architecture, m.param_count,
               u.display_name AS owner_name
        FROM rating_versions r JOIN models m ON m.id = r.model_id JOIN users u ON u.id = r.owner_id
        WHERE r.listed = 1 AND r.placements = 3
        UNION ALL
        SELECT * FROM ai_anchors
      )
      SELECT row_number() OVER (ORDER BY rating DESC, joined_at, id) AS rank,
             model_id, rating, wins, draws, losses, rated_matches,
             owner_id, model_name, architecture, param_count, owner_name
      FROM combined;
    DROP VIEW IF EXISTS rating_board_unique;
    CREATE VIEW rating_board_unique AS
      WITH ai_anchors(id, model_id, rating, wins, draws, losses, rated_matches, joined_at, owner_id, model_name, architecture, param_count, owner_name) AS (
        VALUES
        ${aiAnchorValues}
      ),
      ranked_owner AS (
        SELECT r.id, r.model_id, r.points AS rating, r.wins, r.draws, r.losses,
               r.rated_matches, r.joined_at,
               m.owner AS owner_id, m.name AS model_name, m.architecture, m.param_count,
               u.display_name AS owner_name,
               row_number() OVER (PARTITION BY r.owner_id ORDER BY r.points DESC, r.joined_at, r.id) AS owner_rank
        FROM rating_versions r JOIN models m ON m.id = r.model_id JOIN users u ON u.id = r.owner_id
        WHERE r.listed = 1 AND r.placements = 3
      ),
      combined AS (
        SELECT id, model_id, rating, wins, draws, losses, rated_matches, joined_at,
               owner_id, model_name, architecture, param_count, owner_name
        FROM ranked_owner
        WHERE owner_rank = 1
        UNION ALL
        SELECT * FROM ai_anchors
      )
      SELECT row_number() OVER (ORDER BY rating DESC, joined_at, id) AS rank,
             model_id, rating, wins, draws, losses, rated_matches,
             owner_id, model_name, architecture, param_count, owner_name
      FROM combined;
    DROP VIEW IF EXISTS rating_board_players;
    CREATE VIEW rating_board_players AS
      SELECT row_number() OVER (ORDER BY r.points DESC, r.joined_at, r.id) AS rank,
             r.model_id, r.points AS rating, r.wins, r.draws, r.losses, r.rated_matches,
             m.owner AS owner_id, m.name AS model_name, m.architecture, m.param_count,
             u.display_name AS owner_name
      FROM rating_versions r JOIN models m ON m.id = r.model_id JOIN users u ON u.id = r.owner_id
      WHERE r.listed = 1 AND r.placements = 3;
    DROP VIEW IF EXISTS rating_board_players_unique;
    CREATE VIEW rating_board_players_unique AS
      WITH ranked_owner AS (
        SELECT r.id, r.model_id, r.points AS rating, r.wins, r.draws, r.losses,
               r.rated_matches, r.joined_at,
               m.owner AS owner_id, m.name AS model_name, m.architecture, m.param_count,
               u.display_name AS owner_name,
               row_number() OVER (PARTITION BY r.owner_id ORDER BY r.points DESC, r.joined_at, r.id) AS owner_rank
        FROM rating_versions r JOIN models m ON m.id = r.model_id JOIN users u ON u.id = r.owner_id
        WHERE r.listed = 1 AND r.placements = 3
      )
      SELECT row_number() OVER (ORDER BY rating DESC, joined_at, id) AS rank,
             model_id, rating, wins, draws, losses, rated_matches,
             owner_id, model_name, architecture, param_count, owner_name
      FROM ranked_owner
      WHERE owner_rank = 1;
  `);
}

export function createRatingRepository(db, { chooseIndex = randomInt } = {}) {
  const model = db.prepare('SELECT id, name, owner, architecture, param_count FROM models WHERE id = ? AND owner = ?');
  const versionByModelAny = db.prepare('SELECT * FROM rating_versions WHERE model_id = ?');
  const versionById = db.prepare('SELECT * FROM rating_versions WHERE id = ?');
  const byModel = db.prepare('SELECT * FROM rating_versions WHERE model_id = ? AND listed = 1');
  const add = db.prepare('INSERT INTO rating_versions (id, owner_id, digest, model_id, listed, joined_at) VALUES (?, ?, ?, ?, 1, ?)');
  const relist = db.prepare('UPDATE rating_versions SET listed = 1 WHERE id = ?');
  const withdraw = db.prepare('UPDATE rating_versions SET listed = 0 WHERE model_id = ?');
  const busy = db.prepare(`SELECT 1 FROM leaderboard_challenges WHERE status IN ('queued', 'running')
    AND challenger_owner = ? LIMIT 1`);
  const peers = db.prepare(`SELECT r.id AS version, r.points AS rating, r.rated_matches, m.id, m.name, m.owner, m.param_count, m.architecture
    FROM rating_versions r JOIN models m ON m.id = r.model_id
    WHERE r.owner_id <> ? AND r.listed = 1 AND r.placements = 3 AND r.points BETWEEN ? AND ?
    ORDER BY abs(r.points - ?), m.id`);
  const peerByModelId = db.prepare(`SELECT r.id AS version, r.points AS rating, r.rated_matches, m.id, m.name, m.owner, m.param_count, m.architecture
    FROM rating_versions r JOIN models m ON m.id = r.model_id
    WHERE m.id = ? AND r.listed = 1 AND r.placements = 3`);
  const lastVersionOpponent = db.prepare(`
    SELECT CASE WHEN s.challenger_version = ? THEN s.defender_version ELSE s.challenger_version END AS opponent,
           CASE
             WHEN s.challenger_version = ? THEN COALESCE(dv.model_id, s.defender_version)
             ELSE COALESCE(cv.model_id, s.challenger_version)
           END AS opponent_model_id
    FROM rating_series s
    LEFT JOIN rating_versions dv ON dv.id = s.defender_version
    LEFT JOIN rating_versions cv ON cv.id = s.challenger_version
    WHERE (s.challenger_version = ? OR s.defender_version = ?) AND s.settled_at IS NOT NULL
    ORDER BY s.settled_at DESC, s.rowid DESC LIMIT 1
  `);
  const placementHistory = db.prepare(`
    SELECT s.defender_version AS opponent, s.defender_before AS opponentRating, s.actual AS score,
           COALESCE(s.games, c.total_games, ${PLACEMENT_GAMES}) AS games
    FROM rating_series s
    LEFT JOIN leaderboard_challenges c ON c.id = s.challenge_id
    WHERE s.challenger_version = ? AND s.placement = 1 AND s.settled_at IS NOT NULL
    ORDER BY s.settled_at, s.rowid
  `);
  const addSeries = db.prepare(`INSERT INTO rating_series
    (challenge_id, rule, challenger_version, defender_version, challenger_owner, defender_owner, placement, games, challenger_before, defender_before)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const getSeries = db.prepare('SELECT * FROM rating_series WHERE challenge_id = ?');
  const saveResult = db.prepare(`UPDATE rating_series
    SET challenger_before = ?, defender_before = ?, actual = ?, delta = ?, defender_delta = ?, games = ?, settled_at = ?
    WHERE challenge_id = ? AND settled_at IS NULL`);
  const update = db.prepare(`UPDATE rating_versions
    SET points = ?, placements = placements + ?, rated_matches = rated_matches + ?,
        wins = wins + ?, draws = draws + ?, losses = losses + ?
    WHERE id = ? AND points = ?`);
  const detailHeader = db.prepare(`
    SELECT r.id AS version_id, r.model_id, r.points AS rating, r.placements, r.rated_matches,
           r.wins, r.draws, r.losses, r.listed, r.joined_at,
           m.model_no, m.name AS model_name, m.owner AS owner_id, m.architecture, m.param_count,
           u.display_name AS owner_name,
           b.rank AS all_rank, bu.rank AS best_rank
    FROM rating_versions r
    JOIN models m ON m.id = r.model_id
    JOIN users u ON u.id = m.owner
    LEFT JOIN rating_board b ON b.model_id = m.id
    LEFT JOIN rating_board_unique bu ON bu.model_id = m.id
    WHERE r.model_id = ? AND r.listed = 1
  `);
  const detailSeries = db.prepare(`
    SELECT s.challenge_id, s.rule, s.challenger_version, s.defender_version,
           s.placement, COALESCE(s.games, c.total_games, ${RANKED_GAMES}) AS games,
           s.challenger_before, s.defender_before, s.actual, s.delta, s.defender_delta, s.settled_at,
           c.challenger_name, c.defender_name, c.challenger_points, c.defender_points
    FROM rating_series s
    JOIN leaderboard_challenges c ON c.id = s.challenge_id
    WHERE (s.challenger_version = ? OR s.defender_version = ?) AND s.settled_at IS NOT NULL
    ORDER BY s.settled_at ASC, s.rowid ASC
  `);

  function enroll(modelId, owner, now) {
    const entry = model.get(modelId, owner);
    if (!entry) fail(404, '请选择自己的模型。');
    const existing = versionByModelAny.get(modelId);
    if (existing?.listed) return;
    if (busy.get(owner)) fail(409, '请等当前评测结束后再报名。', 'challenge_in_progress');
    if (existing) relist.run(existing.id);
    // Each uploaded model gets its own unique Rating identity (keyed by modelId, never inherited across uploads).
    else add.run(randomUUID(), owner, modelId, modelId, now);
  }

  function lastOpponentModelId(modelId) {
    const own = byModel.get(modelId);
    if (!own) return null;
    return lastVersionOpponent.get(own.id, own.id, own.id, own.id)?.opponent_model_id || null;
  }

  function match(modelId, owner, options = {}) {
    const defenderModelId = typeof options === 'object' && options !== null ? (options.defenderModelId ?? null) : null;
    const challenger = model.get(modelId, owner);
    if (!challenger) fail(404, '请选择自己的模型。');
    const own = byModel.get(modelId);
    if (!own) fail(409, '请先报名再开始评测。', 'rating_enrollment_required');

    const placement = own.placements < PLACEMENT_TOTAL;
    let opponent = null;
    if (placement) {
      if (defenderModelId != null) {
        fail(400, '定级赛期间由系统自动匹配人机标尺，完成 3 轮定级后可自选对手。', 'rating_placement_auto_only');
      }
      opponent = placementAnchor(placementHistory.all(own.id));
    } else {
      const lastOpp = lastVersionOpponent.get(own.id, own.id, own.id, own.id)?.opponent || null;
      if (defenderModelId != null) {
        const anchor = ANCHORS.find(a => a.id === defenderModelId);
        if (anchor) {
          opponent = anchor;
        } else if (typeof defenderModelId === 'string' && /^[a-f0-9]{32}$/.test(defenderModelId)) {
          const target = peerByModelId.get(defenderModelId);
          if (!target) fail(404, '目标模型不存在或尚未完成定级。');
          if (target.owner === owner) fail(400, '不能挑战自己账号下的模型。', 'rating_self_opponent');
          opponent = target;
        } else {
          fail(400, '请选择有效的对手模型或内置人机。');
        }
      } else {
        const findPeerCandidates = (gap) => {
          const candidates = [];
          const accounts = new Set();
          for (const other of peers.iterate(owner, own.points - gap, own.points + gap, own.points)) {
            if (accounts.has(other.owner)) continue;
            candidates.push(other);
            accounts.add(other.owner);
            if (candidates.length === 3) break;
          }
          return candidates;
        };

        let candidates = findPeerCandidates(MAX_RATING_GAP);
        if (!candidates.length) candidates = findPeerCandidates(MAX_RATING_GAP_EXTENDED);
        if (candidates.length > 1 && lastOpp) {
          const varied = candidates.filter(c => c.version !== lastOpp);
          if (varied.length) candidates = varied;
        }

        if (candidates.length) {
          opponent = candidates[chooseIndex(candidates.length)];
        } else {
          const anchorPool = ANCHORS.filter(anchor => anchor.id !== lastOpp);
          opponent = nearestAnchor(own.points, anchorPool.length ? anchorPool : ANCHORS);
        }
      }
    }
    if (!opponent) fail(409, '暂无可用对手，请稍后再试。', 'rating_no_opponent');
    const defender = opponent.owner ? opponent : { ...opponent, owner: 'system:ai', version: opponent.id };
    return {
      challenger,
      defender,
      own,
      placement,
      games: placement ? PLACEMENT_GAMES : RANKED_GAMES
    };
  }

  function modelDetail(modelId) {
    const row = detailHeader.get(modelId);
    if (!row) return null;
    const rows = detailSeries.all(row.version_id, row.version_id);
    const curve = [];
    const history = [];
    let placementIdx = 0;
    let rankedIdx = 0;
    for (const s of rows) {
      const isChallenger = s.challenger_version === row.version_id;
      const isAi = s.defender_version.startsWith('ai:');
      const ratingBefore = isChallenger ? s.challenger_before : s.defender_before;
      const delta = isChallenger
        ? (s.delta ?? 0)
        : (s.defender_delta != null ? s.defender_delta : -(s.delta ?? 0));
      const ratingAfter = ratingBefore + delta;
      const myPoints = isChallenger ? s.challenger_points : s.defender_points;
      const oppPoints = isChallenger ? s.defender_points : s.challenger_points;
      const opponentName = isChallenger ? s.defender_name : s.challenger_name;
      const label = s.placement ? `定级 ${++placementIdx}/${PLACEMENT_TOTAL}` : `排位 #${++rankedIdx}`;
      const entry = {
        challengeId: s.challenge_id,
        label,
        opponentName,
        isAi,
        placement: Boolean(s.placement),
        role: isChallenger ? 'challenger' : 'defender',
        myPoints,
        oppPoints,
        totalGames: s.games,
        ratingBefore: Number(ratingBefore.toFixed(2)),
        ratingAfter: Number(ratingAfter.toFixed(2)),
        delta: Number(delta.toFixed(2)),
        settledAt: s.settled_at
      };
      curve.push(entry);
      history.push(entry);
    }
    history.reverse();
    return {
      modelId: row.model_id,
      modelNo: row.model_no ?? null,
      modelName: row.model_name,
      ownerId: row.owner_id,
      ownerName: row.owner_name,
      architecture: row.architecture,
      parameters: row.param_count ?? (row.architecture === MODEL_ARCHITECTURE ? MODEL_PARAMETERS : null),
      rating: Math.round(row.rating),
      exactRating: Number(row.rating.toFixed(2)),
      rank: row.best_rank ?? null,
      allRank: row.all_rank ?? null,
      placements: row.placements,
      placementTotal: PLACEMENT_TOTAL,
      ratedMatches: row.rated_matches,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
      curve,
      history
    };
  }

  return {
    enroll,
    match,
    lastOpponentModelId,
    modelDetail,
    withdraw: (modelId) => withdraw.run(modelId),
    getSeries,
    createSeries(challengeId, { challenger, own, defender, placement, games }) {
      addSeries.run(
        challengeId,
        RATING_RULE,
        own.id,
        defender.version,
        challenger.owner,
        defender.owner,
        Number(placement),
        games ?? (placement ? PLACEMENT_GAMES : RANKED_GAMES),
        own.points,
        defender.rating
      );
    },
    settle(challengeId, { wins, draws, losses, totalGames, now }) {
      const row = getSeries.get(challengeId);
      const validRule = row && (row.rule === RATING_RULE || LEGACY_RATING_RULES.includes(row.rule));
      if (!validRule || row.settled_at != null || wins + draws + losses !== totalGames) {
        throw new Error('Invalid Rating settlement');
      }
      const score = (wins + draws / 2) / totalGames;
      const isAi = row.defender_version.startsWith('ai:');

      if (row.placement) {
        const challengerVer = versionById.get(row.challenger_version);
        if (!challengerVer) throw new Error('Missing challenger Rating version');
        const cBefore = challengerVer.points;
        const prior = placementHistory.all(row.challenger_version);
        const nextPoints = estimatePlacementRating([
          ...prior,
          { opponent: row.defender_version, opponentRating: row.defender_before, score, games: totalGames }
        ]);
        const delta = nextPoints - cBefore;
        const challenger = update.run(
          nextPoints, 1, 0, wins, draws, losses, row.challenger_version, cBefore
        );
        if (challenger.changes !== 1) throw new Error('Challenger Rating changed after matching');
        saveResult.run(cBefore, row.defender_before, score, delta, null, totalGames, now, challengeId);
        return;
      }

      const challengerVer = versionById.get(row.challenger_version);
      if (!challengerVer) throw new Error('Missing challenger Rating version');
      const defenderVer = isAi ? null : versionById.get(row.defender_version);
      if (!isAi && !defenderVer) throw new Error('Missing defender Rating version');
      const cBefore = challengerVer.points;
      const dBefore = isAi ? row.defender_before : defenderVer.points;
      const exp = expectedScore(cBefore, dBefore);
      const deltaC = rankedK({ ratedMatches: challengerVer.rated_matches || 0, isAi }) * (score - exp);
      const challenger = update.run(
        cBefore + deltaC, 0, 1, wins, draws, losses, row.challenger_version, cBefore
      );
      if (challenger.changes !== 1) throw new Error('Challenger Rating changed after matching');

      let deltaD = null;
      if (!isAi) {
        deltaD = -rankedK({ ratedMatches: defenderVer.rated_matches || 0, isAi: false }) * (score - exp);
        const defender = update.run(
          dBefore + deltaD, 0, 1, losses, draws, wins, row.defender_version, dBefore
        );
        if (defender.changes !== 1) throw new Error('Defender Rating changed after matching');
      }
      saveResult.run(cBefore, dBefore, score, deltaC, deltaD, totalGames, now, challengeId);
    }
  };
}

export function presentRatingSeries(row) {
  if (!row) return null;
  const isAi = row.defender_version.startsWith('ai:');
  const defenderChange = row.delta == null || isAi
    ? null
    : (row.defender_delta != null ? row.defender_delta : -row.delta);
  return {
    rule: row.rule,
    placement: Boolean(row.placement),
    games: row.games ?? null,
    challengerBefore: row.challenger_before,
    defenderBefore: row.defender_before,
    expected: expectedScore(row.challenger_before, row.defender_before),
    actual: row.actual,
    challengerChange: row.delta,
    defenderChange
  };
}
