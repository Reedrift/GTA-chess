import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { allLegalMoves, fromUci, playMove, toUci } from './public/rules.js';

export const AI_LEVELS = [
  { id: 'rookie', name: '三轮霞', subtitle: '正常对弈', multiPv: 5, depth: 2, movetime: 50, weights: [0.30, 0.24, 0.20, 0.15, 0.11], maxDropCp: 380, fallbackNoiseCp: 560, minDelayMs: 360, pieceFont: 'yuanti' },
  { id: 'park', name: '东堂葵', subtitle: '略有难度', multiPv: 4, depth: 3, movetime: 75, weights: [0.42, 0.28, 0.18, 0.12], maxDropCp: 220, fallbackNoiseCp: 280, minDelayMs: 420, pieceFont: 'fangsong' },
  { id: 'dorm', name: '夏油杰', subtitle: '很难战胜', multiPv: 3, depth: 4, movetime: 100, weights: [0.55, 0.30, 0.15], maxDropCp: 170, fallbackNoiseCp: 90, minDelayMs: 450, pieceFont: 'kaiti' },
  { id: 'provincial', name: '五条悟', subtitle: '真人高难挑战', multiPv: 2, depth: 5, movetime: 130, weights: [0.72, 0.28], maxDropCp: 110, fallbackNoiseCp: 45, minDelayMs: 480, pieceFont: 'lishu' },
  { id: 'master', name: '魔虚罗', subtitle: '模型终极挑战', multiPv: 1, depth: 10, movetime: 250, weights: [1], fallbackNoiseCp: 24, minDelayMs: 500, pieceFont: 'xingkai' }
];

const LEVEL_MAP = Object.fromEntries(AI_LEVELS.map(level => [level.id, level]));
const PIECE_VALUE = { k: 10000, r: 900, c: 450, n: 420, a: 210, b: 210, p: 100 };

export function getAiLevel(id) {
  return typeof id === 'string' && Object.hasOwn(LEVEL_MAP, id) ? LEVEL_MAP[id] : null;
}

export function aiProfile(levelId) {
  const tier = getAiLevel(levelId);
  if (!tier) return null;
  return {
    id: `ai:${tier.id}`,
    displayName: tier.name,
    riverName: tier.name,
    pieces: {},
    pieceFont: tier.pieceFont,
    isAi: true,
    aiLevel: tier.id
  };
}

function evaluateBoard(board, color) {
  let score = 0;
  for (let i = 0; i < 90; i++) {
    const p = board[i];
    if (!p) continue;
    let value = PIECE_VALUE[p.type] || 0;
    const row = Math.floor(i / 9), col = i % 9;
    const crossed = p.color === 'red' ? row <= 4 : row >= 5;
    if (p.type === 'p' && crossed) value += 90;
    if (p.type === 'n' || p.type === 'c') value += (4 - Math.abs(4 - col)) * 6;
    score += p.color === color ? value : -value;
  }
  return score;
}

function pickWeighted(candidates, weights) {
  if (!candidates.length) return null;
  if (candidates.length === 1 || weights.length <= 1) return candidates[0];
  const slice = candidates.slice(0, weights.length);
  const total = slice.reduce((acc, _, i) => acc + (weights[i] ?? 0.05), 0);
  let r = Math.random() * total;
  for (let i = 0; i < slice.length; i++) {
    r -= weights[i] ?? 0.05;
    if (r <= 0) return slice[i];
  }
  return slice[0];
}

function fallbackMove(board, turn, history, tier) {
  const moves = allLegalMoves(board, turn);
  if (!moves.length) return null;
  const scored = [];
  for (const move of moves) {
    const next = playMove(board, turn, move.from, move.to, history);
    if (!next) continue;
    let score = next.winner === turn ? 99999 : next.winner === 'draw' ? 0 : next.winner ? -99999 : evaluateBoard(next.board, turn);
    if (next.check) score += 25;
    score += (Math.random() - 0.5) * tier.fallbackNoiseCp;
    scored.push({ from: move.from, to: move.to, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return pickWeighted(scored, tier.weights);
}

export function createEngine({ binaryPath = '', nnuePath = '', threads = 1, maxCores = 4, hashMb = 32, maxQueue = 32,
  strictPikafish = false } = {}) {
  const enabled = Boolean(binaryPath && existsSync(binaryPath));
  if (strictPikafish && (!enabled || (nnuePath && !existsSync(nnuePath)))) {
    throw new Error('Strict Pikafish requires the configured executable and NNUE files to exist');
  }
  const coreLimit = Math.min(4, Math.max(1, Math.floor(Number(maxCores) || 4)));
  const workerThreads = Math.min(coreLimit, Math.max(1, Math.floor(Number(threads) || 1)));
  const poolSize = Math.max(1, Math.floor(coreLimit / workerThreads));
  const lowMaxWorkers = poolSize > 1 ? poolSize - 1 : 1;

  const workers = [];
  const highQueue = [];
  const lowQueue = [];
  let activeLow = 0;
  let closed = false;

  function createWorker() {
    let child = null;
    let ready = false;
    let buffer = '';
    let waiter = null;

    function dropChild(reason) {
      const active = child;
      child = null;
      ready = false;
      buffer = '';
      if (waiter) {
        const w = waiter;
        waiter = null;
        clearTimeout(w.timer);
        w.reject(reason || new Error('Pikafish exited'));
      }
      if (active && active.exitCode === null && active.signalCode === null) {
        try { active.kill(); } catch { /* Already exited. */ }
      }
    }

    function handleLine(line) {
      if (!waiter) return;
      if (waiter.onLine) waiter.onLine(line);
      if (waiter.match(line)) {
        const w = waiter;
        waiter = null;
        clearTimeout(w.timer);
        w.resolve(line);
      }
    }

    function waitFor(match, timeoutMs, onLine) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (waiter?.timer === timer) dropChild(new Error('Pikafish timeout'));
        }, timeoutMs);
        waiter = { match, onLine, resolve, reject, timer };
      });
    }

    function send(cmd) {
      if (!child?.stdin?.writable) throw new Error('Pikafish stdin closed');
      child.stdin.write(cmd + '\n');
    }

    async function ensureStarted() {
      if (child && ready) return;
      dropChild();
      child = spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'ignore'] });
      child.unref();
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) handleLine(line);
        }
      });
      child.on('exit', () => dropChild(new Error('Pikafish exited')));
      child.on('error', err => dropChild(err));

      const uciReady = waitFor(line => line === 'uciok', 5000);
      send('uci');
      await uciReady;

      send(`setoption name Threads value ${workerThreads}`);
      send(`setoption name Hash value ${hashMb}`);
      if (nnuePath && existsSync(nnuePath)) {
        send(`setoption name EvalFile value ${nnuePath}`);
      }
      const isReady = waitFor(line => line === 'readyok', 8000);
      send('isready');
      await isReady;
      ready = true;
    }

    async function searchWithPikafish(history, tier) {
      await ensureStarted();
      send(`setoption name MultiPV value ${tier.multiPv}`);
      const isReady = waitFor(line => line === 'readyok', 4000);
      send('isready');
      await isReady;

      const uciMoves = history.map(step => toUci(step.from, step.to)).filter(Boolean);
      send(uciMoves.length ? `position startpos moves ${uciMoves.join(' ')}` : 'position startpos');

      const pvByDepth = new Map();
      let bestDepth = 0;
      const goCmd = tier.depth > 0
        ? `go depth ${tier.depth} movetime ${tier.movetime}`
        : `go movetime ${tier.movetime}`;

      const done = waitFor(
        line => line.startsWith('bestmove '),
        Math.max(4000, tier.movetime + 3500),
        line => {
          if (!line.startsWith('info ') || !line.includes(' pv ')) return;
          const depth = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
          const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
          const pvMove = line.match(/\bpv ([a-i]\d[a-i]\d)/)?.[1];
          const mate = line.match(/\bscore mate (-?\d+)/)?.[1];
          const cp = line.match(/\bscore cp (-?\d+)/)?.[1];
          if (!depth || !pvMove) return;
          if (!pvByDepth.has(depth)) pvByDepth.set(depth, new Map());
          pvByDepth.get(depth).set(multipv, {
            uci: pvMove,
            mate: mate !== undefined ? Number(mate) : null,
            cp: cp !== undefined ? Number(cp) : null
          });
          if (depth > bestDepth) bestDepth = depth;
        }
      );
      send(goCmd);
      const bestLine = await done;
      const bestUci = bestLine.split(/\s+/)[1];

      if (tier.multiPv > 1 && bestDepth > 0) {
        const table = pvByDepth.get(bestDepth);
        if (table && table.size > 1) {
          const ordered = [...table.entries()].sort((a, b) => a[0] - b[0]).map(([, entry]) => entry);
          const top = ordered[0];
          let pool = ordered;
          if (tier.id === 'rookie') {
            const safe = ordered.filter(c => !(c.mate !== null && c.mate < 0 && c.mate >= -2));
            if (safe.length) pool = safe;
          }
          if (tier.maxDropCp && top.cp !== null) {
            const close = pool.filter(c => c.cp !== null && top.cp - c.cp <= tier.maxDropCp);
            if (close.length) pool = close;
          }
          const chosen = pickWeighted(pool, tier.weights);
          if (chosen?.uci) return fromUci(chosen.uci);
        }
      }
      return fromUci(bestUci);
    }

    return { busy: false, searchWithPikafish, dropChild };
  }

  function acquireWorker() {
    const idle = workers.find(w => !w.busy);
    if (idle) return idle;
    if (workers.length < poolSize) {
      const created = createWorker();
      workers.push(created);
      return created;
    }
    return null;
  }

  function nextTask() {
    if (highQueue.length) return highQueue.shift();
    if (lowQueue.length && activeLow < lowMaxWorkers) return lowQueue.shift();
    return null;
  }

  function pump() {
    if (closed) return;
    while (highQueue.length || (lowQueue.length && activeLow < lowMaxWorkers)) {
      const worker = acquireWorker();
      if (!worker) break;
      const task = nextTask();
      if (!task) break;
      worker.busy = true;
      if (task.priority === 'low') activeLow++;
      (async () => {
        try {
          const move = await worker.searchWithPikafish(task.history, task.tier);
          if (move && playMove(task.board, task.turn, move.from, move.to, task.history)) {
            task.resolve(move);
            return;
          }
          if (strictPikafish || task.requirePikafish) {
            task.reject(new Error('Pikafish did not return a legal move'));
            return;
          }
        } catch (error) {
          if (strictPikafish || task.requirePikafish) {
            task.reject(error);
            return;
          }
          console.error('Pikafish 搜索失败，回退本地评估：', error?.message || error);
        }
        task.resolve(fallbackMove(task.board, task.turn, task.history, task.tier));
      })().finally(() => {
        worker.busy = false;
        if (task.priority === 'low') activeLow--;
        pump();
      });
    }
  }

  async function chooseMove(board, turn, history, levelId, { priority = 'high', requirePikafish = false } = {}) {
    const tier = getAiLevel(levelId);
    if (!tier) return null;
    const isLow = priority === 'low';
    const queueFull = isLow
      ? lowQueue.length >= Math.max(8, Math.floor(maxQueue / 2))
      : highQueue.length >= maxQueue;
    if (!enabled || closed || queueFull) {
      if (strictPikafish || requirePikafish) throw new Error('Pikafish engine unavailable');
      return fallbackMove(board, turn, history, tier);
    }
    return new Promise((resolve, reject) => {
      const task = { board, turn, history, tier, requirePikafish, priority: isLow ? 'low' : 'high', resolve, reject };
      if (isLow) lowQueue.push(task);
      else highQueue.push(task);
      pump();
    });
  }

  return {
    enabled,
    poolSize,
    maxCores: coreLimit,
    chooseMove,
    close() {
      closed = true;
      const err = new Error('Engine closed');
      while (highQueue.length) highQueue.shift().reject(err);
      while (lowQueue.length) lowQueue.shift().reject(err);
      for (const worker of workers) worker.dropChild(err);
    }
  };
}
