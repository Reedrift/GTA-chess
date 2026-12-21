import { readFileSync, writeFileSync } from 'node:fs';
import { ANCHORS, estimatePlacementRating, expectedScore, INITIAL_RATING, placementAnchor } from '../lib/rating.mjs';

const [, , source, destination] = process.argv;
if (!source) throw new Error('Usage: node sdk/rating-trial.mjs campus.jsonl [trial.json]');
const logs = readFileSync(source, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(line => JSON.parse(line));
const setup = logs[0];
const games = logs.filter(row => row.kind === 'game');
const ids = ANCHORS.map(anchor => anchor.id);
const models = setup.models;
const modelIndex = new Map(models.map((m, i) => [m.index, i]));
const pairings = models.map(() => ids.map(() => []));
if (setup.kind !== 'setup' || logs.at(-1).kind !== 'complete' || games.length !== setup.expected) {
  throw new Error('The benchmark did not finish');
}
const seen = new Set();
for (const game of games) {
  const key = JSON.stringify([game.index, game.level, game.pair, game.color]);
  const cell = pairings[modelIndex.get(game.index)]?.[ids.indexOf('ai:' + game.level)];
  if (!cell || seen.has(key) || !['red', 'black'].includes(game.color) || !['W', 'D', 'L'].includes(game.outcome)
      || game.reason === 'model_illegal_move' || game.reason === 'model_error') throw new Error('Invalid benchmark game: ' + key);
  seen.add(key);
  cell.push(game);
}
const wdl = cell => ['W', 'D', 'L'].map(outcome => cell.filter(game => game.outcome === outcome).length);
const gameScore = cell => { const [w, d] = wdl(cell); return w + d / 2; };
for (const row of pairings) for (const cell of row) {
  if (cell.length !== setup.gamesPerCell || cell.filter(game => game.color === 'red').length * 2 !== cell.length) {
    throw new Error('Uneven benchmark color balance or incomplete pairing');
  }
}
const balance = values => {
  let lo = -5000, hi = 8000;
  for (let k = 0; k < 45; k++) {
    const x = (lo + hi) / 2;
    const gradient = values.reduce((sum, [opponent, actual, count]) => sum + actual + 0.5 - (count + 1) * expectedScore(x, opponent), 0);
    if (gradient > 0) lo = x; else hi = x;
  }
  return (lo + hi) / 2;
};

function fit(cells) {
  const observed = cells.map(row => row.map(cell => [gameScore(cell), cell.length]));
  let a = ids.map(() => INITIAL_RATING);
  let m;
  for (let step = 0; step <= 400; step++) {
    m = observed.map(row => balance(row.map(([score, n], j) => [a[j], score, n])));
    const next = ids.map((id, j) => id === 'ai:park' ? INITIAL_RATING
      : balance(observed.map((row, i) => [m[i], row[j][1] - row[j][0], row[j][1]])));
    if (Math.max(...a.map((before, j) => Math.abs(before - next[j]))) < 0.0001) return { a: next, m };
    a = next;
  }
  throw new Error('Anchor fit did not converge');
}

const fitAll = fit(pairings);
const fitsWithoutOne = models.map((_, i) => fit(pairings.filter((_, j) => i !== j)));
const derived = ANCHORS.map((anchor, j) => ({ ...anchor,
  fit: Math.round(fitAll.a[j]), roundedFit: Math.round(fitAll.a[j] / 10) * 10,
  leaveOneOut: [Math.min, Math.max].map(limit => Math.round(limit(...fitsWithoutOne.map(fit => fit.a[j]))))
}));
const placements = (row, anchors) => {
  const history = [];
  for (let p = 0; p < 3; p++) {
    const opponent = placementAnchor(history, anchors);
    const cell = row[ids.indexOf(opponent.id)];
    const score = gameScore(cell) / cell.length;
    history.push({ opponent: opponent.id, opponentRating: opponent.rating, score, games: cell.length, wdl: wdl(cell) });
  }
  const points = estimatePlacementRating(history, { anchors });
  return { points: Number(points.toFixed(2)), history };
};
const items = models.map((model, i) => ({ name: model.name, ...placements(pairings[i], ANCHORS),
  leaveOneOutPoints: placements(pairings[i], ANCHORS.map((anchor,j) => ({ ...anchor,
    rating: Math.round(fitsWithoutOne[i].a[j] / 10) * 10 }))).points,
  wdl: pairings[i].map(wdl)
})).sort((a, b) => b.points - a.points);
const output = { games: games.length, gamesPerPairing: setup.gamesPerCell, anchors: derived, models: items };
if (destination) writeFileSync(destination, JSON.stringify(output, null, 2) + '\n');
process.stdout.write(JSON.stringify(output) + '\n');
