import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { allLegalMoves, fromUci, playMove, toUci } from './public/rules.js';

export const AI_LEVELS = [
  { id: 'rookie', name: '三轮霞', subtitle: '有用的三轮 · 入门练手，偶尔漏招', multiPv: 5, depth: 3, movetime: 80, weights: [0.35, 0.25, 0.18, 0.12, 0.1], minDelayMs: 360, pieceFont: 'yuanti' },
  { id: 'park', name: '东堂葵', subtitle: '53 万智商 · 不义游戏，攻防有章法', multiPv: 2, depth: 6, movetime: 160, weights: [0.72, 0.28], maxDropCp: 75, minDelayMs: 420, pieceFont: 'fangsong' },
  { id: 'dorm', name: '夏油杰', subtitle: '咒灵操术 · 子力调度老辣', multiPv: 2, depth: 9, movetime: 300, weights: [0.85, 0.15], maxDropCp: 35, minDelayMs: 450, pieceFont: 'kaiti' },
  { id: 'provincial', name: '五条悟', subtitle: '会赢的 · 六眼算透十二步', multiPv: 1, depth: 13, movetime: 650, weights: [1], minDelayMs: 480, pieceFont: 'lishu' },
  { id: 'master', name: '魔虚罗', subtitle: '已适应你的臭棋 · 全力算杀', multiPv: 1, depth: 0, movetime: 1200, weights: [1], minDelayMs: 500, pieceFont: 'xingkai' }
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
    if (tier.id === 'rookie') score += (Math.random() - 0.5) * 420;
    else if (tier.id === 'park') score += (Math.random() - 0.5) * 140;
    else score += (Math.random() - 0.5) * 18;
    scored.push({ from: move.from, to: move.to, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return pickWeighted(scored, tier.weights);
}

export function createEngine({ binaryPath = '', nnuePath = '', threads = 1, hashMb = 32, maxQueue = 16,
  strictPikafish = false } = {}) {
  const enabled = Boolean(binaryPath && existsSync(binaryPath));
  if (strictPikafish && (!enabled || (nnuePath && !existsSync(nnuePath)))) {
    throw new Error('Strict Pikafish requires the configured executable and NNUE files to exist');
  }
  let child = null;
  let ready = false;
  let buffer = '';
  let waiter = null;
  let queue = Promise.resolve();
  let queuedCount = 0;
  let closed = false;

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

    send(`setoption name Threads value ${threads}`);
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
        } else if (tier.maxDropCp && top.cp !== null) {
          const close = ordered.filter(c => c.cp !== null && top.cp - c.cp <= tier.maxDropCp);
          if (close.length) pool = close;
        }
        const chosen = pickWeighted(pool, tier.weights);
        if (chosen?.uci) return fromUci(chosen.uci);
      }
    }
    return fromUci(bestUci);
  }

  async function chooseMove(board, turn, history, levelId) {
    const tier = getAiLevel(levelId);
    if (!tier) return null;
    if (!enabled || closed || queuedCount >= maxQueue) {
      if (strictPikafish) throw new Error('Pikafish engine unavailable');
      return fallbackMove(board, turn, history, tier);
    }
    queuedCount++;
    const job = queue.then(async () => {
      try {
        const move = await searchWithPikafish(history, tier);
        if (move && playMove(board, turn, move.from, move.to, history)) return move;
        if (strictPikafish) throw new Error('Pikafish did not return a legal move');
      } catch (error) {
        if (strictPikafish) throw error;
        console.error('Pikafish 搜索失败，回退本地评估：', error?.message || error);
      }
      return fallbackMove(board, turn, history, tier);
    });
    queue = job.catch(() => {});
    try {
      return await job;
    } finally {
      queuedCount--;
    }
  }

  return {
    enabled,
    chooseMove,
    close() {
      closed = true;
      dropChild(new Error('Engine closed'));
    }
  };
}
