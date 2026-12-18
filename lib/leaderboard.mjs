import { AI_LEVELS, getAiLevel } from '../engine.mjs';
import { allLegalMoves, fromUci, initialBoard, playMove, positionFen, toUci } from '../public/rules.js';
import { isSupportedArchitecture, MODEL_ARCHITECTURE, MODEL_PARAMETERS, modelMoveRoll } from '../xiaozu-model.mjs';
import { hash, rand } from './auth.mjs';
import { CHALLENGE_DEFENDER_HOLD_BONUS, CHALLENGE_ENTRY_FEE, CHALLENGE_WIN_BONUS } from './economy.mjs';
import { fail, readJsonBody } from './http.mjs';

const MAX_CHALLENGE_PLIES = 300;
const MAX_QUEUE_SIZE = 8;

function aiLevelFromEntryId(id) {
  return typeof id === 'string' && id.startsWith('ai:') ? getAiLevel(id.slice(3)) : null;
}

export function createLeaderboardService({ store, auth, modelRuntime, engine, economy = null, achievements = null }) {
  const { db, stmts } = store;

  const testGames = process.env.NODE_ENV === 'test' ? Number(process.env.CHESS_LEADERBOARD_GAMES) : 0;
  const defaultTotalGames = Number.isInteger(testGames) && testGames >= 2 && testGames <= 20 && testGames % 2 === 0
    ? testGames
    : 20;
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
      ORDER BY l.rank ASC
    `),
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
    modelWithOwner: db.prepare('SELECT id, name, owner, architecture, weights, spec, param_count FROM models WHERE id = ?'),
    modelBusy: db.prepare(`
      SELECT 1 FROM leaderboard_challenges
      WHERE status IN ('queued', 'running') AND (challenger_id = ? OR defender_id = ?)
      LIMIT 1
    `),
    userActiveChallenge: db.prepare(`
      SELECT id FROM leaderboard_challenges
      WHERE challenger_owner = ? AND status IN ('queued', 'running')
      ORDER BY created_at DESC LIMIT 1
    `),
    pendingChallenges: db.prepare(`
      SELECT id FROM leaderboard_challenges
      WHERE status IN ('queued', 'running')
      ORDER BY created_at ASC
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
      ORDER BY created_at DESC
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
    const existing = q.rankOfModel.get(modelId);
    if (!existing) return;
    q.deleteBoard.run(modelId);
    q.compactAfterDelete.run(existing.rank);
  }

  function boardSnapshot(user) {
    const entries = [];
    for (const row of q.listBoard.all()) {
      const aiTier = aiLevelFromEntryId(row.model_id);
      if (aiTier) {
        entries.push({
          rank: row.rank,
          modelId: row.model_id,
          modelName: aiTier.name,
          ownerId: null,
          ownerName: '-',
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
    const myModels = q.myModelsWithRank.all(user.id)
      .filter((row) => isSupportedArchitecture(row.architecture))
      .map((row) => ({
        id: row.id,
        name: row.name,
        architecture: row.architecture,
        rank: row.rank ?? null
      }));
    const active = q.userActiveChallenge.get(user.id);
    const recent = q.recentChallenges.all().map((row) => ({
      id: row.id,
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
      myModels,
      totalGames: defaultTotalGames,
      challengeFee: CHALLENGE_ENTRY_FEE,
      challengeWinBonus: CHALLENGE_WIN_BONUS,
      challengeDefenderBonus: CHALLENGE_DEFENDER_HOLD_BONUS,
      activeChallengeId: active?.id ?? null,
      recent
    };
  }

  function presentChallenge(row, user = null) {
    const games = JSON.parse(row.games || '[]');
    const queueIdx = queue.indexOf(row.id);
    return {
      id: row.id,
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
      queuePosition: row.status === 'queued' && queueIdx >= 0 ? queueIdx + (running ? 1 : 0) : 0,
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

  async function playSingleGame({ challengerId, defenderId, challengerColor, gameSeed }) {
    const loadWeights = (modelId) => () => {
      const record = q.modelWithOwner.get(modelId);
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
        const aiMove = await engine.chooseMove(board, turn, history, aiTier.id, { priority: 'low' });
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

  async function runChallenge(challengeId) {
    const initial = q.challengeById.get(challengeId);
    if (!initial || !['queued', 'running'].includes(initial.status)) return;
    q.markRunning.run(challengeId);

    const games = JSON.parse(initial.games || '[]');
    const totalGames = initial.total_games || defaultTotalGames;
    const half = Math.floor(totalGames / 2);

    let challengerPoints = games.reduce((sum, g) => sum + (g.challengerPoints || 0), 0);
    let defenderPoints = games.reduce((sum, g) => sum + (g.defenderPoints || 0), 0);

    try {
      for (let index = games.length; index < totalGames; index++) {
        if (closed) return;
        const challengerColor = index < half ? 'red' : 'black';
        const gameSeed = hash(`${initial.seed}:game:${index}`);
        const played = await playSingleGame({
          challengerId: initial.challenger_id,
          defenderId: initial.defender_id,
          challengerColor,
          gameSeed
        });
        games.push({ index, ...played });
        challengerPoints += played.challengerPoints;
        defenderPoints += played.defenderPoints;
        q.updateProgress.run(JSON.stringify(games), challengerPoints, defenderPoints, challengeId);
        await new Promise((resolve) => setImmediate(resolve));
      }

      const succeeded = challengerPoints > defenderPoints;
      let cWins = 0, cDraws = 0, cLosses = 0;
      for (const g of games) {
        if (g.challengerPoints === 2) cWins++;
        else if (g.challengerPoints === 1) cDraws++;
        else cLosses++;
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        q.addStats.run(cWins, cDraws, cLosses, initial.challenger_id);
        q.addStats.run(cLosses, cDraws, cWins, initial.defender_id);

        const cRankRow = q.rankOfModel.get(initial.challenger_id);
        const dRankRow = q.rankOfModel.get(initial.defender_id);
        let rankAfter = cRankRow?.rank ?? initial.challenger_rank_before;

        if (succeeded && cRankRow && dRankRow && cRankRow.rank > dRankRow.rank) {
          q.shiftDownRange.run(dRankRow.rank, cRankRow.rank);
          q.setRank.run(dRankRow.rank, initial.challenger_id);
          rankAfter = dRankRow.rank;
        }

        const finishedAt = Date.now();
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
      return boardSnapshot(user);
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
        if (!q.rankOfModel.get(modelId)) {
          const nextRank = q.maxRank.get().n + 1;
          q.insertBoard.run(modelId, nextRank, Date.now());
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return boardSnapshot(user);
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
        removeModelInTx(modelId);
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
      const defenderAiTier = aiLevelFromEntryId(defenderModelId);
      const validDefenderId = Boolean(defenderAiTier) || (typeof defenderModelId === 'string' && /^[a-f0-9]{32}$/.test(defenderModelId));
      if (typeof challengerModelId !== 'string' || !/^[a-f0-9]{32}$/.test(challengerModelId) || !validDefenderId) {
        fail(400, '请选择有效的挑战模型和目标模型。');
      }
      if (challengerModelId === defenderModelId) fail(400, '不能挑战同一个模型。');

      const active = q.userActiveChallenge.get(user.id);
      if (active) fail(409, '你已有一场正在进行的打榜挑战，请先等待本场结束。', 'challenge_in_progress');
      if (queue.length >= MAX_QUEUE_SIZE) fail(503, '当前打榜排队人数较多，请稍后再试。');

      const challenger = q.modelWithOwner.get(challengerModelId);
      if (!challenger || challenger.owner !== user.id) fail(404, '请选择自己上传的模型。');
      if (!isSupportedArchitecture(challenger.architecture)) fail(400, '仅支持 Xiaozu-M 或自定义架构模型打榜。');

      const defender = defenderAiTier
        ? { id: defenderModelId, name: defenderAiTier.name, owner: 'system:ai' }
        : q.modelWithOwner.get(defenderModelId);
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
        const freshActive = q.userActiveChallenge.get(user.id);
        if (freshActive) fail(409, '你已有一场正在进行的打榜挑战，请先等待本场结束。', 'challenge_in_progress');
        const freshChallenger = q.modelWithOwner.get(challengerModelId);
        const freshDefender = defenderAiTier ? defender : q.modelWithOwner.get(defenderModelId);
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
