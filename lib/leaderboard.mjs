import { AI_LEVELS, getAiLevel } from '../engine.mjs';
import { allLegalMoves, fromUci, initialBoard, playMove, positionFen, toUci } from '../public/rules.js';
import { CUSTOM_MODEL_ARCHITECTURE, isSupportedArchitecture, MODEL_ARCHITECTURE, MODEL_PARAMETERS, modelMoveRoll } from '../xiaozu-model.mjs';
import { hash, rand } from './auth.mjs';
import { CHALLENGE_DEFENDER_HOLD_BONUS, CHALLENGE_ENTRY_FEE, CHALLENGE_WIN_BONUS } from './economy.mjs';
import { fail, readJsonBody } from './http.mjs';

import { ANCHORS, createRatingRepository, PLACEMENT_GAMES, PLACEMENT_TOTAL, presentRatingSeries, RANKED_GAMES, RATING_RULE } from './rating.mjs';

const MAX_CHALLENGE_PLIES = 300;
const MAX_QUEUE_SIZE = 5;
const PAGE_SIZE = 20;
const ACTIVE_STATUSES = "('queued', 'running')";
const BOARD_FILTER = `(l.model_id IN (${AI_LEVELS.map(() => '?').join(', ')}) OR m.architecture IN (?, ?))`;
const BOARD_ARGS = [...AI_LEVELS.map(tier => 'ai:' + tier.id), MODEL_ARCHITECTURE, CUSTOM_MODEL_ARCHITECTURE];

function paginate(total, requested) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const n = Number(requested);
  const page = Number.isSafeInteger(n) && n > 0 ? Math.min(n, pages) : 1;
  return { page, pages, total, pageSize: PAGE_SIZE };
}

function aiLevelFromEntryId(id) {
  return typeof id === 'string' && id.startsWith('ai:') ? getAiLevel(id.slice(3)) : null;
}

export async function playEvaluationGame({ challengerId, defenderId, challengerColor, gameSeed, rated,
  getModel, modelRuntime, engine, maxChallengePlies = MAX_CHALLENGE_PLIES }) {
  const loadWeights = (modelId) => () => {
    const record = getModel(modelId);
    if (!record || !isSupportedArchitecture(record.architecture)) throw new Error('Missing model weights');
    return { weights: record.weights, spec: record.spec ?? null };
  };

  let board = initialBoard();
  let turn = 'red';
  const history = [];
  const compactMoves = [];
  let winner = null;
  let reason = null;

  for (let ply = 0; ply < maxChallengePlies && !winner; ply++) {
    const activeModelId = turn === challengerColor ? challengerId : defenderId;
    const legal = allLegalMoves(board, turn).map(({ from, to }) => toUci(from, to));
    if (!legal.length) {
      winner = turn === 'red' ? 'black' : 'red';
      reason = 'stalemate';
      break;
    }
    const aiTier = aiLevelFromEntryId(activeModelId);
    let uci;
    if (aiTier) {
      const aiMove = await engine.chooseMove(board, turn, history, aiTier.id, { priority: 'low', requirePikafish: rated });
      uci = aiMove ? toUci(aiMove.from, aiMove.to) : null;
    } else {
      const roll = modelMoveRoll(gameSeed, ply);
      uci = await modelRuntime.predict(
        activeModelId,
        loadWeights(activeModelId),
        positionFen(board, turn, history),
        legal,
        roll
      );
    }
    const move = uci ? fromUci(uci) : null;
    const next = move && legal.includes(uci) && playMove(board, turn, move.from, move.to, history);
    if (!next) {
      if (rated) throw new Error('Invalid move in rated game');
      winner = turn === 'red' ? 'black' : 'red';
      reason = 'model_illegal_move';
      break;
    }
    history.push({
      from: move.from,
      to: move.to,
      color: turn,
      captured: next.captured,
      notation: next.notation,
      position: next.position,
      check: next.check
    });
    compactMoves.push([move.from, move.to]);
    board = next.board;
    turn = next.turn;
    winner = next.winner;
    reason = next.reason;

    if (ply % 6 === 5) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  if (!winner) {
    winner = 'draw';
    reason = 'move_limit';
  }

  const challengerPoints = winner === 'draw' ? 1 : winner === challengerColor ? 2 : 0;
  const defenderPoints = winner === 'draw' ? 1 : winner === challengerColor ? 0 : 2;
  return { challengerColor, winner, reason, challengerPoints, defenderPoints, moves: compactMoves };
}

export function createLeaderboardService({ store, auth, modelRuntime, engine, economy = null, achievements = null, ratingEnabled = false }) {
  const { db, stmts } = store;
  const rating = createRatingRepository(db);
  const ratingSize = db.prepare('SELECT count(*) AS total FROM rating_board');
  const ratingPage = db.prepare('SELECT * FROM rating_board ORDER BY rank LIMIT ? OFFSET ?');
  const ratingUniqueSize = db.prepare('SELECT count(*) AS total FROM rating_board_unique');
  const ratingUniquePage = db.prepare('SELECT * FROM rating_board_unique ORDER BY rank LIMIT ? OFFSET ?');
  const ratingPlayersSize = db.prepare('SELECT count(*) AS total FROM rating_board_players');
  const ratingPlayersPage = db.prepare('SELECT * FROM rating_board_players ORDER BY rank LIMIT ? OFFSET ?');
  const ratingPlayersUniqueSize = db.prepare('SELECT count(*) AS total FROM rating_board_players_unique');
  const ratingPlayersUniquePage = db.prepare('SELECT * FROM rating_board_players_unique ORDER BY rank LIMIT ? OFFSET ?');
  const myRatedModels = db.prepare(`SELECT m.id, m.name, m.architecture,
    v.model_id AS enrolled_id, v.points, v.placements, v.rated_matches, v.listed,
    b.rank AS all_rank, bu.rank AS best_rank
    FROM models m LEFT JOIN rating_versions v ON v.model_id=m.id
    LEFT JOIN rating_board b ON b.model_id=m.id
    LEFT JOIN rating_board_unique bu ON bu.model_id=m.id
    WHERE m.owner=? ORDER BY m.created_at DESC, m.id`);
  const myRatedModelsNoAi = db.prepare(`SELECT m.id, m.name, m.architecture,
    v.model_id AS enrolled_id, v.points, v.placements, v.rated_matches, v.listed,
    b.rank AS all_rank, bu.rank AS best_rank
    FROM models m LEFT JOIN rating_versions v ON v.model_id=m.id
    LEFT JOIN rating_board_players b ON b.model_id=m.id
    LEFT JOIN rating_board_players_unique bu ON bu.model_id=m.id
    WHERE m.owner=? ORDER BY m.created_at DESC, m.id`);
  const ratingFor = id => presentRatingSeries(rating.getSeries.get(id));

  const testGames = process.env.NODE_ENV === 'test' ? Number(process.env.CHESS_LEADERBOARD_GAMES) : 0;
  const hasTestGames = Number.isInteger(testGames) && testGames >= 2 && testGames <= 20 && testGames % 2 === 0;
  const defaultTotalGames = hasTestGames ? testGames : RANKED_GAMES;
  const placementTotalGames = hasTestGames ? testGames : PLACEMENT_GAMES;
  const rankedTotalGames = hasTestGames ? testGames : RANKED_GAMES;
  const testMaxPlies = process.env.NODE_ENV === 'test' ? Number(process.env.CHESS_LEADERBOARD_MAX_PLIES) : 0;
  const maxChallengePlies = Number.isInteger(testMaxPlies) && testMaxPlies >= 4 && testMaxPlies <= MAX_CHALLENGE_PLIES
    ? testMaxPlies
    : MAX_CHALLENGE_PLIES;

  const q = {
    listBoard: db.prepare(`
      SELECT l.rank, l.model_id, l.wins, l.draws, l.losses, l.joined_at,
             m.name AS model_name, m.owner AS owner_id, m.architecture AS architecture,
             m.param_count AS param_count, u.display_name AS owner_name
      FROM leaderboard AS l
      LEFT JOIN models AS m ON m.id = l.model_id
      LEFT JOIN users AS u ON u.id = m.owner
      WHERE ${BOARD_FILTER}
      ORDER BY l.rank ASC LIMIT ? OFFSET ?
    `),
    boardSize: db.prepare(`SELECT count(*) AS total FROM leaderboard l LEFT JOIN models m ON m.id = l.model_id WHERE ${BOARD_FILTER}`),
    boardAhead: db.prepare(`SELECT count(*) AS n FROM leaderboard l LEFT JOIN models m ON m.id = l.model_id WHERE ${BOARD_FILTER} AND l.rank < ?`),
    myModelsWithRank: db.prepare(`
      SELECT m.id, m.name, m.architecture, l.rank
      FROM models AS m
      LEFT JOIN leaderboard AS l ON l.model_id = m.id
      WHERE m.owner = ?
      ORDER BY CASE WHEN l.rank IS NULL THEN 1 ELSE 0 END, l.rank ASC, m.created_at DESC
    `),
    rankOfModel: db.prepare('SELECT rank, model_id FROM leaderboard WHERE model_id = ?'),
    maxRank: db.prepare('SELECT COALESCE(MAX(rank), 0) AS n FROM leaderboard'),
    insertBoard: db.prepare('INSERT INTO leaderboard (model_id, rank, joined_at) VALUES (?, ?, ?)'),
    deleteBoard: db.prepare('DELETE FROM leaderboard WHERE model_id = ?'),
    compactAfterDelete: db.prepare('UPDATE leaderboard SET rank = rank - 1 WHERE rank > ?'),
    shiftAllDown: db.prepare('UPDATE leaderboard SET rank = rank + ?'),
    shiftDownRange: db.prepare('UPDATE leaderboard SET rank = rank + 1 WHERE rank >= ? AND rank < ?'),
    setRank: db.prepare('UPDATE leaderboard SET rank = ? WHERE model_id = ?'),
    addStats: db.prepare('UPDATE leaderboard SET wins = wins + ?, draws = draws + ?, losses = losses + ? WHERE model_id = ?'),
    modelMetadata: db.prepare('SELECT id, name, owner, architecture, param_count FROM models WHERE id = ?'),
    modelWithOwner: db.prepare('SELECT id, name, owner, architecture, weights, spec, param_count FROM models WHERE id = ?'),
    modelBusy: db.prepare(`
      SELECT 1 FROM leaderboard_challenges
      WHERE status IN ('queued', 'running') AND (challenger_id = ? OR defender_id = ?)
      LIMIT 1
    `),
    userActiveChallenge: db.prepare(`
      SELECT id, status FROM leaderboard_challenges
      WHERE status IN ${ACTIVE_STATUSES} AND (challenger_owner = ? OR defender_owner = ?)
      ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, created_at, rowid LIMIT 1
    `),
    userChallengerChallenge: db.prepare(`
      SELECT id, status FROM leaderboard_challenges
      WHERE status IN ${ACTIVE_STATUSES} AND challenger_owner = ?
      ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, created_at, rowid LIMIT 1
    `),
    pendingChallenges: db.prepare(`
      SELECT id FROM leaderboard_challenges WHERE status IN ${ACTIVE_STATUSES}
      ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, created_at, rowid
    `),
    queueUse: db.prepare(`SELECT count(*) AS used,
      coalesce(sum(status = 'running'), 0) AS running FROM leaderboard_challenges WHERE status IN ${ACTIVE_STATUSES}`),
    queueSize: db.prepare('SELECT count(*) AS total FROM leaderboard_challenges'),
    queuePage: db.prepare(`
      SELECT id, challenger_name, defender_name, total_games, status, challenger_points, defender_points,
             json_array_length(games) AS played_games, created_at, finished_at
      FROM leaderboard_challenges
      ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END,
               CASE WHEN status IN ${ACTIVE_STATUSES} THEN created_at END ASC,
               CASE WHEN status IN ${ACTIVE_STATUSES} THEN rowid END ASC,
               finished_at DESC, rowid DESC
      LIMIT ? OFFSET ?
    `),
    challengeById: db.prepare('SELECT * FROM leaderboard_challenges WHERE id = ?'),
    insertChallenge: db.prepare(`
      INSERT INTO leaderboard_challenges (
        id, challenger_id, defender_id, challenger_name, defender_name,
        challenger_owner, defender_owner, challenger_rank_before, defender_rank_before,
        challenger_params, defender_params,
        total_games, status, seed, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
    `),
    markRunning: db.prepare("UPDATE leaderboard_challenges SET status = 'running' WHERE id = ?"),
    updateProgress: db.prepare(`
      UPDATE leaderboard_challenges
      SET games = ?, challenger_points = ?, defender_points = ?
      WHERE id = ?
    `),
    markCompleted: db.prepare(`
      UPDATE leaderboard_challenges
      SET status = 'completed', games = ?, challenger_points = ?, defender_points = ?,
          succeeded = ?, challenger_rank_after = ?, finished_at = ?
      WHERE id = ?
    `),
    markFailed: db.prepare(`
      UPDATE leaderboard_challenges
      SET status = 'failed', error = ?, finished_at = ?
      WHERE id = ?
    `),
    recentChallenges: db.prepare(`
      SELECT id, challenger_id, defender_id, challenger_name, defender_name,
             challenger_owner, defender_owner,
             challenger_rank_before, defender_rank_before, challenger_rank_after,
             total_games, status, challenger_points, defender_points, succeeded, created_at, finished_at
      FROM leaderboard_challenges
      WHERE status IN ('completed', 'running', 'queued')
      ORDER BY created_at DESC, rowid DESC
      LIMIT 50
    `)
  };

  const queue = [];
  let running = false;
  let closed = false;

  function seedDefaultAi() {
    const ordered = [...AI_LEVELS].reverse();
    const missing = ordered.filter((tier) => !q.rankOfModel.get(`ai:${tier.id}`));
    if (!missing.length) return;
    const now = Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      const stillMissing = ordered.filter((tier) => !q.rankOfModel.get(`ai:${tier.id}`));
      if (!stillMissing.length) {
        db.exec('COMMIT');
        return;
      }
      if (stillMissing.length === ordered.length) {
        q.shiftAllDown.run(stillMissing.length);
        stillMissing.forEach((tier, idx) => {
          q.insertBoard.run(`ai:${tier.id}`, idx + 1, now);
        });
      } else {
        let rank = q.maxRank.get().n;
        for (const tier of stillMissing) {
          rank += 1;
          q.insertBoard.run(`ai:${tier.id}`, rank, now);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  seedDefaultAi();

  function isModelBusy(modelId) {
    return Boolean(q.modelBusy.get(modelId, modelId));
  }

  function removeModelInTx(modelId) {
    rating.withdraw(modelId);
    const existing = q.rankOfModel.get(modelId);
    if (!existing) return;
    q.deleteBoard.run(modelId);
    q.compactAfterDelete.run(existing.rank);
  }

  function evaluationQueue() {
    const { used, running } = q.queueUse.get();
    return { capacity: MAX_QUEUE_SIZE, used, running, queued: used - running, full: used >= MAX_QUEUE_SIZE };
  }

  function activeChallengeForUser(userId) {
    return ratingEnabled
      ? q.userChallengerChallenge.get(userId)
      : q.userActiveChallenge.get(userId, userId);
  }

  function requireChallengeSlot(user) {
    if (activeChallengeForUser(user.id)) {
      fail(409, '你已有评测在排队或对弈，请等本轮结束后再提交。', 'challenge_in_progress');
    }
    if (evaluationQueue().full) fail(503, '评测队列已满，请等有空位后再提交。', 'challenge_queue_full');
  }

  function queuePosition(row) {
    const idx = queue.indexOf(row.id);
    return row.status === 'queued' && idx >= 0 ? idx + (running ? 1 : 0) : 0;
  }

  function queueSnapshot(requestedPage) {
    const pagination = paginate(q.queueSize.get().total, requestedPage);
    return {
      pagination,
      usage: evaluationQueue(),
      items: q.queuePage.all(PAGE_SIZE, (pagination.page - 1) * PAGE_SIZE).map(row => ({
        id: row.id,
        status: row.status,
        challengerName: row.challenger_name,
        defenderName: row.defender_name,
        challengerPoints: row.challenger_points,
        defenderPoints: row.defender_points,
        playedGames: row.played_games,
        totalGames: row.total_games,
        queuePosition: queuePosition(row),
        createdAt: row.created_at,
        finishedAt: row.finished_at
      }))
    };
  }

  function boardSnapshot(user, requestedPage, requestedScope = 'all', requestedShowAi = true) {
    const scope = requestedScope === 'best' ? 'best' : 'all';
    const showAi = requestedShowAi !== false;
    const ratingCountQuery = showAi
      ? (scope === 'all' ? ratingSize : ratingUniqueSize)
      : (scope === 'all' ? ratingPlayersSize : ratingPlayersUniqueSize);
    const ratingPageQuery = showAi
      ? (scope === 'all' ? ratingPage : ratingUniquePage)
      : (scope === 'all' ? ratingPlayersPage : ratingPlayersUniquePage);
    const pagination = paginate(ratingEnabled ? ratingCountQuery.get().total : q.boardSize.get(...BOARD_ARGS).total, requestedPage);
    const entries = [];
    const pageArgs = [PAGE_SIZE, (pagination.page - 1) * PAGE_SIZE];
    const rows = ratingEnabled ? ratingPageQuery.all(...pageArgs) : q.listBoard.all(...BOARD_ARGS, ...pageArgs);
    for (const row of rows) {
      const aiTier = aiLevelFromEntryId(row.model_id);
      if (aiTier) {
        entries.push({
          rank: row.rank,
          modelId: row.model_id,
          modelName: aiTier.name,
          ...(ratingEnabled ? { rating: Math.round(row.rating), ratedMatches: 0 } : {}),
          ownerId: null,
          ownerName: ratingEnabled ? '内置人机' : '-',
          parameters: null,
          isAi: true,
          isMine: false,
          wins: row.wins,
          draws: row.draws,
          losses: row.losses
        });
      } else if (isSupportedArchitecture(row.architecture) && row.model_name) {
        entries.push({
          rank: row.rank,
          modelId: row.model_id,
          modelName: row.model_name,
          ...(ratingEnabled ? { rating: Math.round(row.rating), ratedMatches: row.rated_matches ?? 0 } : {}),
          ownerId: row.owner_id,
          ownerName: row.owner_name,
          parameters: row.param_count ?? (row.architecture === MODEL_ARCHITECTURE ? MODEL_PARAMETERS : null),
          isAi: false,
          isMine: row.owner_id === user.id,
          wins: row.wins,
          draws: row.draws,
          losses: row.losses
        });
      }
    }
    const myModels = ratingEnabled ? (showAi ? myRatedModels : myRatedModelsNoAi).all(user.id)
      .filter(row => isSupportedArchitecture(row.architecture))
      .map(row => {
        const visibleRank = scope === 'all' ? (row.all_rank ?? null) : (row.best_rank ?? null);
        return {
          id: row.id, name: row.name, architecture: row.architecture,
          rank: visibleRank,
          allRank: row.all_rank ?? null,
          page: visibleRank == null ? null : Math.ceil(visibleRank / PAGE_SIZE),
          rating: {
            eligible: true,
            enrolled: row.enrolled_id === row.id && Boolean(row.listed),
            points: row.points == null ? null : Math.round(row.points),
            placements: row.placements ?? 0,
            ratedMatches: row.rated_matches ?? 0,
            total: PLACEMENT_TOTAL,
            lastOpponentId: row.enrolled_id === row.id && Boolean(row.listed) ? rating.lastOpponentModelId(row.id) : null
          }
        };
      }) : q.myModelsWithRank.all(user.id)
      .filter((row) => isSupportedArchitecture(row.architecture))
      .map((row) => ({
        id: row.id,
        name: row.name,
        architecture: row.architecture,
        rank: row.rank ?? null,
        page: row.rank == null ? null : Math.floor(q.boardAhead.get(...BOARD_ARGS, row.rank).n / PAGE_SIZE) + 1
      }));
    const active = activeChallengeForUser(user.id);
    const recent = q.recentChallenges.all().map((row) => ({
      id: row.id,
      rating: ratingFor(row.id),
      challengerName: row.challenger_name,
      defenderName: row.defender_name,
      myRole: user && row.defender_owner === user.id && row.challenger_owner !== user.id ? 'defender' : 'challenger',
      challengerRankBefore: row.challenger_rank_before,
      defenderRankBefore: row.defender_rank_before,
      challengerRankAfter: row.challenger_rank_after,
      totalGames: row.total_games,
      status: row.status,
      challengerPoints: row.challenger_points,
      defenderPoints: row.defender_points,
      succeeded: row.succeeded === 1,
      createdAt: row.created_at,
      finishedAt: row.finished_at
    }));
    return {
      entries,
      ...(ratingEnabled ? {
        ratingRule: RATING_RULE,
        ratingScope: scope,
        showAi,
        placementGames: placementTotalGames,
        rankedGames: rankedTotalGames,
        anchors: ANCHORS
      } : {}),
      pagination,
      queue: evaluationQueue(),
      myModels,
      totalGames: defaultTotalGames,
      challengeFee: CHALLENGE_ENTRY_FEE,
      challengeWinBonus: CHALLENGE_WIN_BONUS,
      challengeDefenderBonus: CHALLENGE_DEFENDER_HOLD_BONUS,
      activeChallengeId: active?.id ?? null,
      activeChallengeStatus: active?.status ?? null,
      recent
    };
  }

  function presentChallenge(row, user = null) {
    const games = JSON.parse(row.games || '[]');
    return {
      id: row.id,
      rating: ratingFor(row.id),
      challengerId: row.challenger_id,
      defenderId: row.defender_id,
      challengerName: row.challenger_name,
      defenderName: row.defender_name,
      myRole: user && row.defender_owner === user.id && row.challenger_owner !== user.id ? 'defender' : 'challenger',
      challengerRankBefore: row.challenger_rank_before,
      defenderRankBefore: row.defender_rank_before,
      challengerRankAfter: row.challenger_rank_after,
      totalGames: row.total_games,
      status: row.status,
      challengerPoints: row.challenger_points,
      defenderPoints: row.defender_points,
      succeeded: row.succeeded === 1,
      error: row.error || null,
      queuePosition: queuePosition(row),
      createdAt: row.created_at,
      finishedAt: row.finished_at,
      games
    };
  }

  function enqueue(challengeId) {
    if (closed || queue.includes(challengeId)) return;
    queue.push(challengeId);
    void drainQueue();
  }

  async function runChallenge(challengeId) {
    const initial = q.challengeById.get(challengeId);
    if (!initial || !['queued', 'running'].includes(initial.status)) return;
    q.markRunning.run(challengeId);

    const games = JSON.parse(initial.games || '[]');
    const totalGames = initial.total_games || defaultTotalGames;
    const half = Math.floor(totalGames / 2);
    const rated = Boolean(rating.getSeries.get(challengeId));

    let challengerPoints = games.reduce((sum, g) => sum + (g.challengerPoints || 0), 0);
    let defenderPoints = games.reduce((sum, g) => sum + (g.defenderPoints || 0), 0);

    try {
      for (let index = games.length; index < totalGames; index++) {
        if (closed) return;
        const challengerColor = index < half ? 'red' : 'black';
        const gameSeed = hash(`${initial.seed}:game:${index}`);
        const played = await playEvaluationGame({
          getModel: id => q.modelWithOwner.get(id), modelRuntime, engine, maxChallengePlies,
          challengerId: initial.challenger_id,
          defenderId: initial.defender_id,
          challengerColor,
          gameSeed, rated
        });
        games.push({ index, ...played });
        challengerPoints += played.challengerPoints;
        defenderPoints += played.defenderPoints;
        q.updateProgress.run(JSON.stringify(games), challengerPoints, defenderPoints, challengeId);
        await new Promise((resolve) => setImmediate(resolve));
      }

      if (closed) return;
      const succeeded = challengerPoints > defenderPoints;
      let cWins = 0, cDraws = 0, cLosses = 0;
      for (const g of games) {
        if (g.challengerPoints === 2) cWins++;
        else if (g.challengerPoints === 1) cDraws++;
        else cLosses++;
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        const finishedAt = Date.now();
        let rankAfter = null;
        if (rated) {
          rating.settle(challengeId, { wins: cWins, draws: cDraws, losses: cLosses, totalGames, now: finishedAt });
        } else {
          q.addStats.run(cWins, cDraws, cLosses, initial.challenger_id);
          q.addStats.run(cLosses, cDraws, cWins, initial.defender_id);
          const cRankRow = q.rankOfModel.get(initial.challenger_id);
          const dRankRow = q.rankOfModel.get(initial.defender_id);
          rankAfter = cRankRow?.rank ?? initial.challenger_rank_before;
          if (succeeded && cRankRow && dRankRow && cRankRow.rank > dRankRow.rank) {
            q.shiftDownRange.run(dRankRow.rank, cRankRow.rank);
            q.setRank.run(dRankRow.rank, initial.challenger_id);
            rankAfter = dRankRow.rank;
          }
        }
        q.markCompleted.run(
          JSON.stringify(games),
          challengerPoints,
          defenderPoints,
          succeeded ? 1 : 0,
          rankAfter,
          finishedAt,
          challengeId
        );
        if (economy) {
          economy.settleChallengeInTx({
            challengeId,
            challengerOwner: initial.challenger_owner,
            defenderOwner: initial.defender_owner,
            defenderId: initial.defender_id,
            challengerName: initial.challenger_name,
            defenderName: initial.defender_name,
            succeeded,
            now: finishedAt
          });
        }
        db.exec('COMMIT');
        try {
          achievements?.syncForUser(initial.challenger_owner);
          if (initial.defender_owner && initial.defender_owner !== 'system:ai' && initial.defender_owner !== initial.challenger_owner) {
            achievements?.syncForUser(initial.defender_owner);
          }
        } catch (syncError) {
          console.error('同步模型成就失败：', syncError);
        }
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      console.error('模型打榜执行失败：', error);
      try {
        q.markFailed.run('模型推理遇到问题，本次打榜已中止。', Date.now(), challengeId);
        if (economy) {
          economy.refundChallengeEntry(initial.challenger_owner, challengeId, initial.defender_name);
        }
      } catch { /* Ignore secondary failure. */ }
    }
  }

  async function drainQueue() {
    if (running || closed) return;
    running = true;
    try {
      while (queue.length && !closed) {
        const nextId = queue.shift();
        await runChallenge(nextId);
      }
    } finally {
      running = false;
    }
  }

  function resumePending() {
    for (const row of q.pendingChallenges.all()) {
      enqueue(row.id);
    }
  }

  function close() {
    closed = true;
  }

  async function handleLeaderboardRoute(req, url, user) {
    const path = url.pathname;
    const { method } = req;

    if (method === 'GET' && path === '/api/leaderboard') {
      auth.requireUser(user);
      const showAi = url.searchParams.get('ai') !== '0';
      return boardSnapshot(user, url.searchParams.get('page'), url.searchParams.get('scope'), showAi);
    }

    if (method === 'GET' && path === '/api/leaderboard/queue') {
      auth.requireUser(user);
      return queueSnapshot(url.searchParams.get('page'));
    }

    if (method === 'POST' && path === '/api/leaderboard/enroll') {
      auth.requireUser(user);
      const { modelId } = await readJsonBody(req);
      if (typeof modelId !== 'string' || !/^[a-f0-9]{32}$/.test(modelId)) {
        fail(400, '请选择有效的模型。');
      }
      const model = stmts.modelByOwner.get(modelId, user.id);
      if (!model) fail(404, '请选择自己上传的模型。');
      if (!isSupportedArchitecture(model.architecture)) fail(400, '仅支持 Xiaozu-M 或自定义架构模型参与排行榜。');

      db.exec('BEGIN IMMEDIATE');
      try {
        if (ratingEnabled) rating.enroll(modelId, user.id, Date.now());
        else if (!q.rankOfModel.get(modelId)) {
          const nextRank = q.maxRank.get().n + 1;
          q.insertBoard.run(modelId, nextRank, Date.now());
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      const showAi = url.searchParams.get('ai') !== '0';
      return boardSnapshot(user, url.searchParams.get('page'), url.searchParams.get('scope'), showAi);
    }

    if (method === 'POST' && path === '/api/leaderboard/withdraw') {
      auth.requireUser(user);
      const { modelId } = await readJsonBody(req);
      if (typeof modelId !== 'string' || !/^[a-f0-9]{32}$/.test(modelId)) {
        fail(400, '请选择有效的模型。');
      }
      if (!stmts.modelByOwner.get(modelId, user.id)) fail(404, '模型不存在。');

      db.exec('BEGIN IMMEDIATE');
      try {
        if (isModelBusy(modelId)) fail(409, '模型正在打榜中，请等挑战结束后再下架。');
        achievements?.syncForUser(user.id);
        if (ratingEnabled) rating.withdraw(modelId);
        else removeModelInTx(modelId);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return store.modelList(user.id);
    }

    if (method === 'POST' && path === '/api/leaderboard/challenges') {
      auth.requireUser(user);
      auth.limit('lb-challenge:' + user.id, 12, 10 * 60_000);
      const { challengerModelId, defenderModelId } = await readJsonBody(req);
      if (ratingEnabled) {
        if (typeof challengerModelId !== 'string' || !/^[a-f0-9]{32}$/.test(challengerModelId)) fail(400, '请选择有效的模型。');
        if (defenderModelId != null) {
          const validTarget = Boolean(aiLevelFromEntryId(defenderModelId))
            || (typeof defenderModelId === 'string' && /^[a-f0-9]{32}$/.test(defenderModelId));
          if (!validTarget) fail(400, '请选择有效的对手模型或内置人机。');
        }
        requireChallengeSlot(user);
        if (economy) economy.syncForUser(user.id);
        const id = rand(12);
        const now = Date.now();
        db.exec('BEGIN IMMEDIATE');
        try {
          requireChallengeSlot(user);
          const match = rating.match(challengerModelId, user.id, { defenderModelId });
          const { challenger, defender } = match;
          if (defender.owner === 'system:ai' && engine.enabled === false) {
            fail(503, '评级人机暂时不可用，请稍后再试。', 'rating_anchor_unavailable');
          }
          if (economy && !economy.debitChallengeEntryInTx(user.id, id, defender.name, now)) {
            fail(409, '偷偷币不足，发起一次评测需要 ' + CHALLENGE_ENTRY_FEE + ' 偷偷币。', 'insufficient_coins');
          }
          const seriesGames = match.placement ? placementTotalGames : rankedTotalGames;
          const params = row => row.param_count ?? (row.architecture === MODEL_ARCHITECTURE ? MODEL_PARAMETERS : null);
          q.insertChallenge.run(id, challenger.id, defender.id, challenger.name, defender.name, challenger.owner, defender.owner,
            0, 0, params(challenger), params(defender), seriesGames, rand(32), now);
          rating.createSeries(id, { ...match, games: seriesGames });
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK'); throw error;
        }
        enqueue(id);
        return { challenge: presentChallenge(q.challengeById.get(id), user), economy: economy?.summaryForUser(user.id) };
      }
      const defenderAiTier = aiLevelFromEntryId(defenderModelId);
      const validDefenderId = Boolean(defenderAiTier) || (typeof defenderModelId === 'string' && /^[a-f0-9]{32}$/.test(defenderModelId));
      if (typeof challengerModelId !== 'string' || !/^[a-f0-9]{32}$/.test(challengerModelId) || !validDefenderId) {
        fail(400, '请选择有效的挑战模型和目标模型。');
      }
      if (challengerModelId === defenderModelId) fail(400, '不能挑战同一个模型。');

      requireChallengeSlot(user);

      const challenger = q.modelMetadata.get(challengerModelId);
      if (!challenger || challenger.owner !== user.id) fail(404, '请选择自己上传的模型。');
      if (!isSupportedArchitecture(challenger.architecture)) fail(400, '仅支持 Xiaozu-M 或自定义架构模型打榜。');

      const defender = defenderAiTier
        ? { id: defenderModelId, name: defenderAiTier.name, owner: 'system:ai' }
        : q.modelMetadata.get(defenderModelId);
      if (!defender || (!defenderAiTier && !isSupportedArchitecture(defender.architecture))) fail(404, '目标模型不存在。');

      const cRank = q.rankOfModel.get(challengerModelId);
      if (!cRank) fail(409, '请先将你的模型加入榜单后再发起挑战。');
      const dRank = q.rankOfModel.get(defenderModelId);
      if (!dRank) fail(404, '目标模型不在排行榜中。');
      if (cRank.rank <= dRank.rank) fail(409, '只能挑战排名高于自己的模型。');

      const challengerParams = challenger.param_count ?? (challenger.architecture === MODEL_ARCHITECTURE ? MODEL_PARAMETERS : null);
      const defenderParams = defenderAiTier
        ? null
        : (defender.param_count ?? (defender.architecture === MODEL_ARCHITECTURE ? MODEL_PARAMETERS : null));
      if (economy) economy.syncForUser(user.id);
      const id = rand(12);
      const seed = rand(32);
      const now = Date.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        requireChallengeSlot(user);
        const freshChallenger = q.modelMetadata.get(challengerModelId);
        const freshDefender = defenderAiTier ? defender : q.modelMetadata.get(defenderModelId);
        const freshChallengerRank = q.rankOfModel.get(challengerModelId);
        const freshDefenderRank = q.rankOfModel.get(defenderModelId);
        if (!freshChallenger || freshChallenger.owner !== user.id || !freshChallengerRank) {
          fail(409, '挑战模型已下架，请重新选择模型。');
        }
        if (!freshDefender || !freshDefenderRank) fail(409, '守擂模型已下架，请重新选择对手。');
        if (freshChallengerRank.rank <= freshDefenderRank.rank) fail(409, '当前名次只能挑战排名更高的对手。');
        if (economy && freshDefender.owner !== freshChallenger.owner
            && !economy.debitChallengeEntryInTx(user.id, id, freshDefender.name, now)) {
          fail(409, `偷偷币不足，发起一次打榜挑战需要 ${CHALLENGE_ENTRY_FEE} 偷偷币。`, 'insufficient_coins');
        }
        q.insertChallenge.run(
          id,
          challenger.id,
          defender.id,
          freshChallenger.name,
          freshDefender.name,
          freshChallenger.owner,
          freshDefender.owner,
          freshChallengerRank.rank,
          freshDefenderRank.rank,
          challengerParams,
          defenderParams,
          defaultTotalGames,
          seed,
          now
        );
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      enqueue(id);
      return {
        challenge: presentChallenge(q.challengeById.get(id), user),
        economy: economy ? economy.summaryForUser(user.id) : undefined
      };
    }

    const modelDetailId = path.match(/^\/api\/leaderboard\/models\/([a-f0-9]{32})\/rating$/)?.[1];
    if (method === 'GET' && modelDetailId) {
      auth.requireUser(user);
      if (!ratingEnabled) fail(404, '当前未开启 Rating 模式。');
      const detail = rating.modelDetail(modelDetailId);
      if (!detail) fail(404, '找不到该模型，或模型已下架。');
      return { model: detail };
    }

    const challengeId = path.match(/^\/api\/leaderboard\/challenges\/([a-f0-9]{24})$/)?.[1];
    if (method === 'GET' && challengeId) {
      auth.requireUser(user);
      const row = q.challengeById.get(challengeId);
      if (!row) fail(404, '找不到这场打榜记录。');
      return { challenge: presentChallenge(row, user) };
    }

    return undefined;
  }

  return {
    isModelBusy,
    removeModelInTx,
    resumePending,
    close,
    handleLeaderboardRoute
  };
}
