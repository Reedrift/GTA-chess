import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createEngine } from '../engine.mjs';
import { playEvaluationGame } from '../lib/leaderboard.mjs';
import { estimatePlacementRating, PLACEMENT_GAMES, placementAnchor } from '../lib/rating.mjs';
import { createModelRuntime } from '../xiaozu-model.mjs';

const [, , modelDb, baseline] = process.argv;
if (!modelDb || !baseline) throw new Error('Usage: node sdk/rating-confirmation.mjs model-library.sqlite baseline.jsonl');
const setup = JSON.parse(readFileSync(baseline, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0]);
const db = new DatabaseSync(modelDb, { readOnly: true });
db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000');
const lookup = db.prepare('SELECT id FROM models WHERE name=? AND architecture=? AND length(weights)=?');
const getModel = db.prepare('SELECT architecture, weights, spec FROM models WHERE id=?');
const jobs = setup.models.map(row => {
  const found = lookup.all(row.name, row.architecture, row.bytes);
  if (found.length !== 1) throw new Error('Benchmark cannot uniquely identify ' + row.name);
  return { ...row, id: found[0].id };
});
const parallel = 4;
const runtimes = Array.from({ length: parallel }, () => ({
  modelRuntime: createModelRuntime(),
  engine: createEngine({ binaryPath: process.env.CHESS_PIKAFISH, nnuePath: process.env.CHESS_PIKAFISH_NNUE,
    threads: 1, maxCores: 1, hashMb: 16, strictPikafish: true })
}));
function emit(data) { process.stdout.write(JSON.stringify(data) + '\n'); }
const started = Date.now();
const results = [];
try {
  await Promise.all(runtimes.map(async ({ modelRuntime, engine }) => {
    for (let model; (model = jobs.shift());) {
      const history = [];
      let points = 1500;
      const half = PLACEMENT_GAMES / 2;
      for (let round = 0; round < 3; round++) {
        const anchor = placementAnchor(history);
        let wins = 0, draws = 0, losses = 0;
        for (let i = 0; i < PLACEMENT_GAMES; i++) {
          const { challengerPoints } = await playEvaluationGame({
            challengerId: model.id, defenderId: anchor.id,
            challengerColor: i < half ? 'red' : 'black', gameSeed: 'rating-confirmation-v2:' + model.index + ':' + round + ':' + i,
            engine, modelRuntime, getModel: id => getModel.get(id), rated: true
          });
          if (challengerPoints === 2) wins++;
          else if (challengerPoints === 1) draws++;
          else losses++;
        }
        const score = (wins * 2 + draws) / (PLACEMENT_GAMES * 2);
        const entry = {
          opponent: anchor.id,
          opponentRating: anchor.rating,
          score,
          games: PLACEMENT_GAMES,
          wdl: [wins, draws, losses]
        };
        history.push(entry);
        points = estimatePlacementRating(history);
        emit({ kind: 'round', name: model.name, round: round + 1, ...entry, points: Number(points.toFixed(2)) });
      }
      results.push({ name: model.name, points: Number(points.toFixed(2)), history });
      await modelRuntime.release(model.id);
    }
  }));
  emit({ kind: 'complete', games: results.length * PLACEMENT_GAMES * 3, seconds: (Date.now() - started) / 1000,
    models: results.sort((a, b) => b.points - a.points) });
} finally {
  for (const { modelRuntime, engine } of runtimes) { modelRuntime.close(); engine.close(); }
  db.close();
}
