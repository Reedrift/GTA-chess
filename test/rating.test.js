import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createAchievementService } from '../lib/achievements.mjs';
import { openDatabase } from '../lib/db.mjs';
import { openSoundStore } from '../sounds.mjs';
import { fail } from '../lib/http.mjs';
import { createLeaderboardService } from '../lib/leaderboard.mjs';
import {
  ANCHORS,
  createRatingRepository,
  estimatePlacementRating,
  initRatingSchema,
  modelVersionDigest,
  PLACEMENT_GAMES,
  placementAnchor,
  presentRatingSeries,
  RANKED_GAMES,
  rankedK,
  ratingDelta
} from '../lib/rating.mjs';
import { allLegalMoves } from '../public/rules.js';

const id = n => n.toString(16).padStart(32, '0');
const cfg = '{"architecture":"Xiaozu-M"}';

function setup(t) {
  const store = openDatabase(':memory:', { ratingEnabled: true });
  const { db } = store;
  const addUser = db.prepare("INSERT INTO users(id,email,password,display_name) VALUES (?,?,'',?)");
  const addModel = db.prepare("INSERT INTO models (id,owner,name,weights,created_at,architecture,spec,rating_digest) VALUES (?,?,?,?,0,'Xiaozu-M',?,?)");
  const makeModel = (user, n, bytes, verified = true) => {
    const weights = Buffer.from(bytes);
    const digest = verified ? modelVersionDigest('Xiaozu-M', cfg, weights) : null;
    addModel.run(id(n), user.id, 'Model ' + n, weights, cfg, digest);
    return id(n);
  };
  const makeUser = (n) => {
    const user = { id: id(n) };
    addUser.run(user.id, n + '@example.test', 'Player ' + n);
    user.model = makeModel(user, n + 100, [n]);
    return user;
  };
  let gate;
  let invalid = false;
  const service = createLeaderboardService({
    store,
    ratingEnabled: true,
    auth: { requireUser(user) { if (!user) fail(401, 'Login required'); }, limit() {} },
    modelRuntime: { async predict(id, load, fen, legal) { if (gate) await gate.promise; return invalid ? 'a0a0' : legal[0]; } },
    engine: { async chooseMove(board, turn, h, level, options) {
      assert.equal(options.requirePikafish, true); return allLegalMoves(board, turn)[0];
    } }
  });
  t.after(async () => { service.close(); gate?.resolve(); await delay(30); db.close(); });
  const request = (user, path = '', body) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = body ? 'POST' : 'GET';
    return service.handleLeaderboardRoute(req, new URL('/api/leaderboard' + path, 'http://localhost'), user);
  };
  const start = async (user, model = user.model) => (await request(user, '/challenges', { challengerModelId: model })).challenge;
  const enroll = (user, model = user.model) => request(user, '/enroll', { modelId: model });
  const read = async (user, id) => (await request(user, '/challenges/' + id)).challenge;
  const finish = async (user, id) => {
    for (let i = 0; i < 300; i++) {
      const round = await read(user, id);
      if (['completed', 'failed'].includes(round.status)) return round;
      await delay(5);
    }
    assert.fail('round did not finish');
  };
  return { store, db, makeModel, makeUser, service, request, start, enroll, read, finish,
    pause() { gate = Promise.withResolvers(); return gate.resolve; },
    forceInvalid() { invalid = true; }
  };
}

function shortSeries(fn) {
  return async (t) => {
    const keys = { NODE_ENV: 'test', CHESS_LEADERBOARD_GAMES: '2', CHESS_LEADERBOARD_MAX_PLIES: '6' };
    const previous = Object.fromEntries(Object.keys(keys).map(key => [key, process.env[key]]));
    Object.assign(process.env, keys);
    let context;
    try { context = setup(t); }
    finally { for (const [k, v] of Object.entries(previous)) { if (v == null) delete process.env[k]; else process.env[k] = v; } }
    await fn(context);
  };
}

test('rating placement, peer selection, detail curve, withdraw/delete removal, and independent re-uploads', shortSeries(async s => {
  const a = s.makeUser(1), b = s.makeUser(2);
  await assert.rejects(s.enroll(a, b.model), { status: 404 });
  await assert.rejects(s.start(a), { code: 'rating_enrollment_required' });
  await s.enroll(a); await s.enroll(b);
  await assert.rejects(s.request(a, '/challenges', { challengerModelId: a.model, defenderModelId: 'ai:park' }), { code: 'rating_placement_auto_only' });

  // Uploading identical weights counts as a brand-new independent model (allowed to enroll separately, starts at 0/3!)
  const copy = s.makeModel(a, 201, [1]);
  await s.enroll(a, copy);
  assert.equal(s.store.modelList(a.id).models.find(m => m.id === copy).rating.placements, 0);

  const pred = await s.request(a);
  assert.equal(pred.pagination.total, 5);
  assert.equal(pred.anchors.length, 5);
  assert.deepEqual(pred.entries.map(row => row.modelId), ['ai:master', 'ai:provincial', 'ai:dorm', 'ai:park', 'ai:rookie']);
  assert.equal(pred.myModels.find(m => m.id === a.model).rating.placements, 0);

  for (const user of [a, b]) {
    for (const [idx, opponent] of ['ai:park', 'ai:rookie', 'ai:park'].entries()) {
      const started = await s.start(user);
      assert.equal(started.defenderId, opponent);
      assert.equal(started.rating.placement, true);
      assert.equal(started.rating.challengerChange, null);
      const result = await s.finish(user, started.id);
      assert.equal(result.status, 'completed');
      assert.equal(result.rating.actual, 0.5);
      assert.equal(result.rating.defenderChange, null);
      assert.deepEqual(result.games.map(g => g.challengerColor), ['red', 'black']);
      assert.equal((await s.request(user)).myModels.find(m => m.id === user.model).rating.placements, idx + 1);
    }
  }
  assert.deepEqual((await s.request(a)).entries.filter(row => !row.isAi).map(row => row.modelId).sort(), [a.model, b.model]);
  assert.equal((await s.request(a)).pagination.total, 7);
  assert.equal(s.store.userCard(a.id).rankedCount, 1);

  // Unequal ratings draw -> equal & opposite change since both are in calibration phase
  s.db.prepare('UPDATE rating_versions SET points = points + 50 WHERE model_id=?').run(b.model);
  const unblock = s.pause();
  const live = await s.start(a);
  assert.equal(live.defenderId, b.model);
  assert.equal(live.rating.placement, false);
  assert.equal(s.service.isModelBusy(a.model), true);
  assert.equal(s.service.isModelBusy(b.model), true);
  // Challenger a cannot queue a 2nd concurrent evaluation, and b cannot withdraw while mid-match,
  // but b is NOT blocked by defender protection from queuing their own evaluation!
  await assert.rejects(s.start(a), { code: 'challenge_in_progress' });
  await assert.rejects(s.request(b, '/withdraw', { modelId: b.model }), { status: 409 });
  const bQueued = await s.request(b, '/challenges', { challengerModelId: b.model, defenderModelId: a.model });
  assert.equal(bQueued.challenge.status, 'queued');
  unblock();
  const result = await s.finish(a, live.id);
  assert.equal(result.status, 'completed');
  assert.ok(result.rating.challengerChange > 0);
  assert.equal(result.rating.defenderChange, -result.rating.challengerChange);
  const bResult = await s.finish(b, bQueued.challenge.id);
  assert.equal(bResult.status, 'completed');
  // b's queued rematch settles cleanly against live post-match ratings without optimistic-lock failure
  assert.ok(Math.abs(bResult.rating.challengerBefore - (result.rating.defenderBefore + result.rating.defenderChange)) < 1e-6);

  // Model Rating detail endpoint returns full curve (3 placement + 2 ranked) & reverse-chronological history
  const detail = (await s.request(b, `/models/${a.model}/rating`)).model;
  assert.equal(detail.modelId, a.model);
  assert.equal(detail.curve.length, 5);
  assert.equal(detail.history.length, 5);
  assert.equal(detail.history[0].challengeId, bQueued.challenge.id);
  assert.equal(detail.history[0].placement, false);

  // No 24h peer cooldown: b can immediately rematch a when a is the only eligible peer
  const repository = createRatingRepository(s.db);
  assert.equal(repository.match(b.model, b.id).defender.id, a.model);
  assert.throws(() => repository.settle(live.id, { wins: 0, draws: 2, losses: 0, totalGames: 2, now: Date.now() }), /Invalid Rating settlement/);

  // Withdraw removes model from leaderboard & detail returns 404; re-enrolling same modelId restores it
  const rated = s.store.modelList(a.id).models.find(row => row.id === a.model).rating;
  await s.request(a, '/withdraw', { modelId: a.model });
  assert.equal((await s.request(a)).pagination.total, 6);
  await assert.rejects(s.request(b, `/models/${a.model}/rating`), { status: 404 });
  await s.enroll(a);
  assert.deepEqual(s.store.modelList(a.id).models.find(row => row.id === a.model).rating, rated);

  // Delete removes model from leaderboard while preserving replays; re-uploading identical weights starts fresh at 0/3!
  s.db.exec('BEGIN IMMEDIATE');
  s.service.removeModelInTx(a.model);
  s.store.stmts.deleteModel.run(a.model, a.id);
  s.db.exec('COMMIT');
  assert.equal((await s.request(b)).pagination.total, 6);
  assert.ok(s.store.modelList(a.id).models.every(row => row.id !== a.model));
  assert.ok(s.store.matchHistory(a.id, null).matches.some(row => row.challengeId === live.id));
  assert.deepEqual((await s.read(a, live.id)).games, result.games);
  assert.equal((await s.request(b)).entries.find(row => row.modelId === b.model).rating, Math.round(bResult.rating.challengerBefore + bResult.rating.challengerChange));

  const reuploaded = s.makeModel(a, 202, [1]); // Exact same bytes as deleted a.model!
  await s.enroll(a, reuploaded);
  assert.equal(s.store.modelList(a.id).models.find(row => row.id === reuploaded).rating.placements, 0);
  assert.equal(s.store.modelList(a.id).models.find(row => row.id === reuploaded).rating.points, 1500);

  assert.ok(Math.abs(ratingDelta(1500, 1650, 0.45, false) - 13.499) < 0.02);
  assert.equal(ANCHORS[1].rating, 1500);
  assert.equal(modelVersionDigest('test', '{"b":2,"a":1}', Buffer.from('x')), modelVersionDigest('test', '{"a":1, "b":2}', Buffer.from('x')));
}));

test('v2 MLE placement avoids compression and wasted mismatches, and ranked K scales by phase and opponent', () => {
  const weakR1 = [{ opponent: 'ai:park', opponentRating: 1500, score: 0, games: 16 }];
  assert.equal(placementAnchor(weakR1).id, 'ai:rookie');
  const weakR2 = [...weakR1, { opponent: 'ai:rookie', opponentRating: 1146, score: 0.5, games: 16 }];
  assert.equal(placementAnchor(weakR2).id, 'ai:rookie');
  const weakFinal = estimatePlacementRating([...weakR2, { opponent: 'ai:rookie', opponentRating: 1146, score: 0.5, games: 16 }]);
  assert.ok(weakFinal > 1020 && weakFinal < 1180, `expected weak model near ~1100, got ${weakFinal}`);

  const strongR1 = [{ opponent: 'ai:park', opponentRating: 1500, score: 14 / 16, games: 16 }];
  assert.equal(placementAnchor(strongR1).id, 'ai:dorm');
  const strongR2 = [...strongR1, { opponent: 'ai:dorm', opponentRating: 1863, score: 13 / 16, games: 16 }];
  assert.equal(placementAnchor(strongR2).id, 'ai:provincial');
  const strongFinal = estimatePlacementRating([
    ...strongR2,
    { opponent: 'ai:provincial', opponentRating: 2248, score: 6 / 16, games: 16 }
  ]);
  assert.ok(strongFinal > 2050 && strongFinal < 2240, `expected strong model near ~2140, got ${strongFinal}`);

  assert.equal(rankedK({ ratedMatches: 0, isAi: false }), 240);
  assert.equal(rankedK({ ratedMatches: 4, isAi: false }), 240);
  assert.equal(rankedK({ ratedMatches: 5, isAi: false }), 150);
  assert.equal(rankedK({ ratedMatches: 0, isAi: true }), 150);
  assert.equal(rankedK({ ratedMatches: 5, isAi: true }), 90);
});

test('v2 elastic window, peer variety, AI non-lockout, scopes, and v1 presentation compatibility', shortSeries(async s => {
  const a = s.makeUser(10), b = s.makeUser(11), c = s.makeUser(12);
  const a2 = s.makeModel(a, 301, [10, 99]);
  await s.enroll(a); await s.enroll(a, a2); await s.enroll(b); await s.enroll(c);

  const now = Date.now();
  const markPlaced = (modelId, points, ratedMatches = 0) => {
    s.db.prepare('UPDATE rating_versions SET points = ?, placements = 3, rated_matches = ? WHERE model_id = ?')
      .run(points, ratedMatches, modelId);
  };
  markPlaced(a.model, 1500, 0);
  markPlaced(a2, 1620, 0);
  markPlaced(b.model, 1850, 5); // gap 350 from a.model -> outside 270, inside extended 480
  markPlaced(c.model, 2300, 5); // gap 800 -> outside 480

  // Default scope is 'all' (all 4 player models + 5 AI anchors); scope 'best' deduplicates user a's two models while keeping all 5 AI anchors
  const defaultBoard = await s.request(a);
  assert.equal(defaultBoard.ratingScope, 'all');
  assert.equal(defaultBoard.entries.length, 9);
  const bestBoard = await s.request(a, '?scope=best');
  assert.equal(bestBoard.ratingScope, 'best');
  assert.equal(bestBoard.entries.length, 8);
  assert.equal(bestBoard.entries.filter(e => e.isAi).length, 5);
  assert.equal(bestBoard.entries.filter(e => e.ownerId === a.id).length, 1);
  assert.equal(bestBoard.entries.find(e => e.ownerId === a.id).modelId, a2);
  const allBoard = await s.request(a, '?scope=all');
  assert.equal(allBoard.ratingScope, 'all');
  assert.equal(allBoard.showAi, true);
  assert.equal(allBoard.entries.length, 9);

  // Toggling ai=0 hides the 5 built-in AI anchors and ranks only player models cleanly
  const playersOnlyAll = await s.request(a, '?scope=all&ai=0');
  assert.equal(playersOnlyAll.showAi, false);
  assert.equal(playersOnlyAll.entries.length, 4);
  assert.equal(playersOnlyAll.entries.filter(e => e.isAi).length, 0);
  assert.equal(playersOnlyAll.entries[0].rank, 1);
  assert.equal(playersOnlyAll.entries[0].modelId, c.model);
  const playersOnlyBest = await s.request(a, '?scope=best&ai=0');
  assert.equal(playersOnlyBest.showAi, false);
  assert.equal(playersOnlyBest.entries.length, 3);
  assert.equal(playersOnlyBest.myModels.find(m => m.id === a2).rank, 3);

  // Free manual opponent selection in ranked mode (no rating-gap cap, no repeat ban, no defender protection)
  const repo = createRatingRepository(s.db, { chooseIndex: () => 0 });
  assert.throws(() => repo.match(a.model, a.id, { defenderModelId: a2 }), { code: 'rating_self_opponent' });
  assert.equal(repo.match(a.model, a.id, { defenderModelId: c.model }).defender.id, c.model);
  assert.equal(repo.match(a.model, a.id, { defenderModelId: b.model }).defender.id, b.model);
  assert.equal(repo.match(a.model, a.id, { defenderModelId: 'ai:master' }).defender.id, 'ai:master');

  const m1 = repo.match(a.model, a.id);
  assert.equal(m1.defender.id, b.model);
  assert.equal(m1.games, RANKED_GAMES);

  // Settle a (calibrating K=240) vs b (mature K=150)
  s.db.prepare(`INSERT INTO leaderboard_challenges
    (id, challenger_id, defender_id, challenger_name, defender_name, challenger_owner, defender_owner,
     challenger_rank_before, defender_rank_before, total_games, status, seed, created_at, finished_at)
    VALUES ('000000000000000000000001', ?, ?, 'A', 'B', ?, ?, 0, 0, 20, 'completed', 's', ?, ?)`)
    .run(a.model, b.model, a.id, b.id, now, now);
  repo.createSeries('000000000000000000000001', m1);
  repo.settle('000000000000000000000001', { wins: 10, draws: 0, losses: 10, totalGames: 20, now });
  const settled = presentRatingSeries(repo.getSeries.get('000000000000000000000001'));
  assert.ok(settled.challengerChange > 0);
  assert.ok(Math.abs(settled.defenderChange / settled.challengerChange + 150 / 240) < 1e-6);
  assert.equal(repo.lastOpponentModelId(a.model), b.model);
  // Back-to-back manual rematch against the same opponent is freely allowed
  assert.equal(repo.match(a.model, a.id, { defenderModelId: b.model }).defender.id, b.model);

  // When a second peer c enters range, avoid back-to-back repeat against b
  markPlaced(c.model, 1810, 5);
  const mVar = repo.match(a.model, a.id);
  assert.equal(mVar.defender.id, c.model, 'avoids immediate rematch when another peer is available');

  // When no peer is in range, AI anchors alternate without locking out
  markPlaced(c.model, 2900, 5);
  const ai1 = repo.match(c.model, c.id);
  assert.equal(ai1.defender.owner, 'system:ai');
  s.db.prepare(`INSERT INTO leaderboard_challenges
    (id, challenger_id, defender_id, challenger_name, defender_name, challenger_owner, defender_owner,
     challenger_rank_before, defender_rank_before, total_games, status, seed, created_at, finished_at)
    VALUES ('000000000000000000000002', ?, ?, 'C', 'AI', ?, 'system:ai', 0, 0, 20, 'completed', 's', ?, ?)`)
    .run(c.model, ai1.defender.id, c.id, now + 2000, now + 2000);
  repo.createSeries('000000000000000000000002', ai1);
  repo.settle('000000000000000000000002', { wins: 10, draws: 0, losses: 10, totalGames: 20, now: now + 2000 });
  const ai2 = repo.match(c.model, c.id);
  assert.equal(ai2.defender.owner, 'system:ai');
  assert.notEqual(ai2.defender.id, ai1.defender.id);

  // New version starts placement with PLACEMENT_GAMES (16)
  const d = s.makeUser(13);
  await s.enroll(d);
  assert.equal(repo.match(d.model, d.id).games, PLACEMENT_GAMES);

  // Legacy v1 presentation compatibility
  const legacyPres = presentRatingSeries({
    rule: 'elo-series-trial-v1',
    placement: 0,
    games: null,
    challenger_before: 1500,
    defender_before: 1550,
    defender_version: 'some-version',
    actual: 0.5,
    delta: 1.72,
    defender_delta: null
  });
  assert.equal(legacyPres.defenderChange, -1.72);
}));

test('initRatingSchema safely upgrades a legacy v1 rating database', () => {
  const store = openDatabase(':memory:', { ratingEnabled: false });
  const { db } = store;
  db.exec(`
    DROP VIEW IF EXISTS rating_board;
    DROP VIEW IF EXISTS rating_board_unique;
    DROP TABLE IF EXISTS rating_series;
    DROP TABLE IF EXISTS rating_versions;
    INSERT INTO users (id, email, password, display_name) VALUES ('u1', 'u1@t.test', '', 'U1');
    INSERT INTO models (id, owner, name, weights, created_at, architecture) VALUES ('m1', 'u1', 'M1', X'01', 0, 'Xiaozu-M');
    CREATE TABLE rating_versions (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, digest TEXT NOT NULL, model_id TEXT UNIQUE,
      listed INTEGER NOT NULL DEFAULT 0, points REAL NOT NULL DEFAULT 1500,
      placements INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
      draws INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL
    );
    CREATE VIEW rating_board AS SELECT 1 AS rank, model_id, points AS rating, wins, draws, losses, owner_id FROM rating_versions;
    CREATE TABLE rating_series (
      challenge_id TEXT PRIMARY KEY, rule TEXT NOT NULL, challenger_version TEXT NOT NULL,
      defender_version TEXT NOT NULL, placement INTEGER NOT NULL,
      challenger_before REAL NOT NULL, defender_before REAL NOT NULL,
      actual REAL, delta REAL, settled_at INTEGER
    );
    INSERT INTO leaderboard_challenges
      (id, challenger_id, defender_id, challenger_name, defender_name, challenger_owner, defender_owner,
       challenger_rank_before, defender_rank_before, total_games, status, seed, created_at, finished_at)
      VALUES ('legacy000000000000000001', 'm1', 'ai:park', 'M1', 'Park', 'u1', 'system:ai', 0, 0, 20, 'completed', 's', 100, 200);
    INSERT INTO rating_versions VALUES ('v1', 'u1', 'dig1', 'm1', 1, 1520, 3, 10, 0, 10, 100);
    INSERT INTO rating_series VALUES ('legacy000000000000000001', 'elo-series-trial-v1', 'v1', 'ai:park', 0, 1500, 1500, 0.5, 0, 200);
  `);
  initRatingSchema(db);
  const ver = db.prepare('SELECT rated_matches FROM rating_versions WHERE id=?').get('v1');
  assert.equal(ver.rated_matches, 1);
  const ser = db.prepare('SELECT games, challenger_owner, defender_owner FROM rating_series WHERE challenge_id=?').get('legacy000000000000000001');
  assert.equal(ser.games, 20);
  assert.equal(ser.challenger_owner, 'u1');
  assert.equal(ser.defender_owner, 'system:ai');
  const uniqueRow = db.prepare('SELECT rank, rating FROM rating_board_unique WHERE model_id=?').get('m1');
  assert.equal(uniqueRow.rank, 4); // Below ai:master(2222), ai:provincial(2088), ai:dorm(1852)
  assert.equal(uniqueRow.rating, 1520);
  db.close();
});

test('achievements unlock cleanly in Rating mode (placement rank-up, rank 1, 80+ upset, giant slayer, and AI win)', () => {
  const store = openDatabase(':memory:', { ratingEnabled: true });
  const { db } = store;
  openSoundStore(db);
  const ach = createAchievementService({ store, ratingEnabled: true });
  const now = Date.now();
  db.prepare("INSERT INTO users (id, email, password, display_name) VALUES ('u1', 'u1@t.test', '', 'U1')").run();
  db.prepare("INSERT INTO users (id, email, password, display_name) VALUES ('u2', 'u2@t.test', '', 'U2')").run();
  db.prepare("INSERT INTO models (id, owner, name, weights, created_at, architecture, param_count) VALUES ('00000000000000000000000000000001', 'u1', 'Tiny', X'01', 0, 'custom-graph-v1', 500000)").run();
  db.prepare("INSERT INTO models (id, owner, name, weights, created_at, architecture, param_count) VALUES ('00000000000000000000000000000002', 'u2', 'Huge', X'02', 0, 'Xiaozu-M', 1597587)").run();

  // Before placement completes (2/3): custom_arch_model and first_rank_up must NOT unlock yet in Rating mode
  db.prepare("INSERT INTO rating_versions (id, owner_id, digest, model_id, listed, points, placements, rated_matches, joined_at) VALUES ('v1', 'u1', 'd1', '00000000000000000000000000000001', 1, 1520, 2, 0, ?)").run(now);
  let snap = ach.snapshot('u1');
  assert.equal(Boolean(snap.unlocked.first_rank_up), false);
  assert.equal(Boolean(snap.unlocked.custom_arch_model), false);
  assert.deepEqual(snap.progress.first_rank_up, { current: 2, target: 3 });
  assert.match(snap.catalog.find(a => a.id === 'first_rank_up').description, /3 轮定级/);

  // Complete 3/3 placement at 1820 (below top AI anchors) -> unlocks first_rank_up, custom_arch_model, rating_1800; NOT rating_2100 or rank_1
  db.prepare("UPDATE rating_versions SET placements = 3, points = 1820 WHERE id = 'v1'").run();
  db.prepare("INSERT INTO rating_versions (id, owner_id, digest, model_id, listed, points, placements, rated_matches, joined_at) VALUES ('v2', 'u2', 'd2', '00000000000000000000000000000002', 1, 1600, 3, 0, ?)").run(now);
  snap = ach.snapshot('u1');
  assert.ok(snap.unlocked.first_rank_up, 'completing 3 placements unlocks first_rank_up');
  assert.ok(snap.unlocked.custom_arch_model, 'completing 3 placements with custom arch unlocks custom_arch_model');
  assert.ok(snap.unlocked.rating_1800, 'reaching 1800 unlocks rating_1800');
  assert.equal(Boolean(snap.unlocked.rating_2100), false, '1820 must not unlock rating_2100');
  assert.equal(Boolean(snap.unlocked.rank_1), false, '1820 is below built-in AI anchors and must not unlock rank_1');

  // Surpassing ai:master (2622) claims overall rank 1 -> unlocks rating_2100 and rank_1
  db.prepare("UPDATE rating_versions SET points = 2660 WHERE id = 'v1'").run();
  snap = ach.snapshot('u1');
  assert.ok(snap.unlocked.rating_2100, 'reaching 2100+ unlocks rating_2100');
  assert.ok(snap.unlocked.rank_1, 'surpassing all AI anchors and players unlocks rank_1');

  // Placement upset (placement = 1, 1500 vs 1863) must NOT unlock rank_leap_3
  db.prepare(`INSERT INTO leaderboard_challenges
    (id, challenger_id, defender_id, challenger_name, defender_name, challenger_owner, defender_owner,
     challenger_rank_before, defender_rank_before, challenger_params, defender_params,
     total_games, status, challenger_points, defender_points, succeeded, seed, created_at, finished_at)
    VALUES ('cccccccccccccccccccccccc', '00000000000000000000000000000001', 'ai:dorm',
            'Tiny', '夏油杰', 'u1', 'system:ai', 0, 0, 500000, NULL, 16, 'completed', 20, 12, 1, 's', ?, ?)`).run(now, now);
  db.prepare(`INSERT INTO rating_series
    (challenge_id, rule, challenger_version, defender_version, placement, games,
     challenger_owner, defender_owner, challenger_before, defender_before, actual, delta, defender_delta, settled_at)
    VALUES ('cccccccccccccccccccccccc', 'elo-mle-v2', 'v1', 'ai:dorm', 1, 16, 'u1', 'system:ai', 1500, 1863, 0.625, 180, NULL, ?)`).run(now);
  snap = ach.snapshot('u1');
  assert.equal(Boolean(snap.unlocked.rank_leap_3), false, 'placement upset must not unlock rank_leap_3');

  // Seed completed Rating peer upset (placement = 0, u1 Tiny 500k params beats u2 Huge 1.59M params rated +135 higher!) + AI win
  db.prepare(`INSERT INTO leaderboard_challenges
    (id, challenger_id, defender_id, challenger_name, defender_name, challenger_owner, defender_owner,
     challenger_rank_before, defender_rank_before, challenger_params, defender_params,
     total_games, status, challenger_points, defender_points, succeeded, seed, created_at, finished_at)
    VALUES ('aaaaaaaaaaaaaaaaaaaaaaaa', '00000000000000000000000000000002', '00000000000000000000000000000001',
            'Huge', 'Tiny', 'u2', 'u1', 0, 0, 1597587, 500000, 20, 'completed', 16, 24, 0, 's', ?, ?)`).run(now, now);
  db.prepare(`INSERT INTO rating_series
    (challenge_id, rule, challenger_version, defender_version, placement, games,
     challenger_owner, defender_owner, challenger_before, defender_before, actual, delta, defender_delta, settled_at)
    VALUES ('aaaaaaaaaaaaaaaaaaaaaaaa', 'elo-mle-v2', 'v2', 'v1', 0, 20, 'u2', 'u1', 1735, 1600, 0.4, -30, 30, ?)`).run(now);
  db.prepare(`INSERT INTO leaderboard_challenges
    (id, challenger_id, defender_id, challenger_name, defender_name, challenger_owner, defender_owner,
     challenger_rank_before, defender_rank_before, challenger_params, defender_params,
     total_games, status, challenger_points, defender_points, succeeded, seed, created_at, finished_at)
    VALUES ('bbbbbbbbbbbbbbbbbbbbbbbb', '00000000000000000000000000000001', 'ai:park',
            'Tiny', '东堂葵', 'u1', 'system:ai', 0, 0, 500000, NULL, 16, 'completed', 20, 12, 1, 's', ?, ?)`).run(now, now);

  snap = ach.snapshot('u1');
  assert.ok(snap.unlocked.giant_slayer, 'smaller defender winning peer Rating match unlocks giant_slayer');
  assert.ok(snap.unlocked.rank_leap_3, 'winning vs +135 higher-rated opponent unlocks rank_leap_3');
  assert.ok(snap.unlocked.beat_park, 'beating ai:park in Rating placement also unlocks beat_park trial achievement');
  db.close();
});

test('failed evaluation releases the slot and changes neither Rating nor placement history', shortSeries(async s => {
  const player = s.makeUser(3);
  await s.enroll(player);
  s.forceInvalid();
  const rerun = async () => {
    const first = await s.start(player);
    const result = await s.finish(player, first.id);
    assert.equal(result.status, 'failed');
    assert.equal(first.defenderId, 'ai:park');
    assert.equal(result.rating.challengerChange, null);
    assert.equal((await s.request(player)).queue.used, 0);
    assert.equal(s.store.modelList(player.id).models[0].rating.placements, 0);
  };
  await rerun(); await rerun();
}));
