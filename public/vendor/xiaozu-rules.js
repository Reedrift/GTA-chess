/* Rules extracted from Xiaozu demo/xiaozu.js, 6c507e0087ac4449ca6ee995a366b49a5d525e81 (MIT). */
  const KING = 1, ADVISOR = 2, ELEPHANT = 3, HORSE = 4, ROOK = 5, CANNON = 6, PAWN = 7, BARRIER = 8;
  // GTA-chess entertainment extension: a barrier occupies a square and screens
  // cannons, but neither side can move or capture it. Its sign records ownership.
  const canLand = (p, c) => Math.abs(p) !== BARRIER && p * c <= 0;
  const RED = 1, BLACK = -1;
  const FILES = 'abcdefghi';
  const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';
  const CHAR2P = { k: 1, a: 2, b: 3, e: 3, n: 4, h: 4, r: 5, c: 6, p: 7, x: BARRIER };
  const P2CHAR = ['', 'k', 'a', 'b', 'n', 'r', 'c', 'p', 'x'];
  const sq = (r, f) => r * 9 + f;
  const onb = (r, f) => r >= 0 && r < 10 && f >= 0 && f < 9;
  const palace = (r, f, c) => f >= 3 && f <= 5 && (c === RED ? r <= 2 : r >= 7);
  const ownHalf = (r, c) => (c === RED ? r <= 4 : r >= 5);
  const ci = (c) => (c === RED ? 0 : 1);

  // ---- geometry tables ----------------------------------------------------
  const RAYS = [], HORSE_MOVES = [], HORSE_ATT = [];
  const KING_MOVES = [[], []], ADV_MOVES = [[], []], ELE_MOVES = [[], []], PAWN_MOVES = [[], []];
  for (let s = 0; s < 90; s++) { HORSE_ATT.push([]); }
  for (let s = 0; s < 90; s++) {
    const r = Math.floor(s / 9), f = s % 9;
    RAYS.push([[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dr, df]) => {
      const ray = []; let rr = r + dr, ff = f + df;
      while (onb(rr, ff)) { ray.push(sq(rr, ff)); rr += dr; ff += df; }
      return ray;
    }));
    const hm = [];
    for (const [dr, df, lr, lf] of [[2, 1, 1, 0], [2, -1, 1, 0], [-2, 1, -1, 0], [-2, -1, -1, 0],
      [1, 2, 0, 1], [-1, 2, 0, 1], [1, -2, 0, -1], [-1, -2, 0, -1]]) {
      if (onb(r + dr, f + df)) hm.push([sq(r + dr, f + df), sq(r + lr, f + lf)]);
    }
    HORSE_MOVES.push(hm);
    for (const c of [RED, BLACK]) {
      const k = ci(c);
      KING_MOVES[k].push([[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dr, df]) => onb(r + dr, f + df) && palace(r + dr, f + df, c)).map(([dr, df]) => sq(r + dr, f + df)));
      ADV_MOVES[k].push([[1, 1], [1, -1], [-1, 1], [-1, -1]].filter(([dr, df]) => onb(r + dr, f + df) && palace(r + dr, f + df, c)).map(([dr, df]) => sq(r + dr, f + df)));
      ELE_MOVES[k].push([[2, 2], [2, -2], [-2, 2], [-2, -2]].filter(([dr, df]) => onb(r + dr, f + df) && ownHalf(r + dr, c)).map(([dr, df]) => [sq(r + dr, f + df), sq(r + dr / 2, f + df / 2)]));
      const fwd = c === RED ? 1 : -1, pm = [];
      if (onb(r + fwd, f)) pm.push(sq(r + fwd, f));
      if (!ownHalf(r, c)) for (const df of [1, -1]) if (onb(r, f + df)) pm.push(sq(r, f + df));
      PAWN_MOVES[k].push(pm);
    }
  }
  for (let h = 0; h < 90; h++) for (const [to, leg] of HORSE_MOVES[h]) HORSE_ATT[to].push([h, leg]);

  const sqName = (s) => FILES[s % 9] + Math.floor(s / 9);
  const moveToUci = (m) => sqName(Math.floor(m / 90)) + sqName(m % 90);
  const uciToMove = (u) => sq(+u[1], FILES.indexOf(u[0])) * 90 + sq(+u[3], FILES.indexOf(u[2]));
  const flipSq = (s) => (9 - Math.floor(s / 9)) * 9 + (s % 9);

  class Position {
    constructor(fen = START_FEN, unblockedSides = []) {
      // Entertainment only. Movement and king safety must use the same geometry.
      this.unblocked = [unblockedSides.includes('red'), unblockedSides.includes('black')];
      this.setFen(fen);
    }
    setFen(fen) {
      const parts = fen.trim().split(/\s+/), rows = parts[0].split('/');
      this.board = new Int8Array(90);
      rows.forEach((row, i) => {
        let f = 0;
        for (const ch of row) {
          if (/\d/.test(ch)) { f += +ch; continue; }
          const t = CHAR2P[ch.toLowerCase()];
          this.board[sq(9 - i, f)] = ch === ch.toUpperCase() ? t : -t; f++;
        }
      });
      this.side = (parts[1] || 'w') === 'b' ? BLACK : RED;
      this.halfmove = +(parts[4] || 0);
      this.kings = [this.board.indexOf(KING), this.board.indexOf(-KING)];
      this.stack = []; this.history = [];
    }
    key() { return this.board.join('') + this.side; }
    fen() {
      const rows = [];
      for (let r = 9; r >= 0; r--) {
        let row = '', e = 0;
        for (let f = 0; f < 9; f++) {
          const p = this.board[sq(r, f)];
          if (!p) { e++; continue; }
          if (e) { row += e; e = 0; }
          row += p > 0 ? P2CHAR[p].toUpperCase() : P2CHAR[-p];
        }
        rows.push(row + (e ? e : ''));
      }
      return rows.join('/') + (this.side === RED ? ' w' : ' b') + ' - - ' + this.halfmove + ' 1';
    }
    attackedKing(c) {
      const b = this.board, k = this.kings[ci(c)];
      if (k < 0) return true;
      const e = -c;
      for (const ray of RAYS[k]) {
        let screened = false;
        for (const s of ray) {
          const p = b[s];
          if (!p) continue;
          if (!screened) { if (p === e * ROOK || p === e * KING) return true; screened = true; }
          else { if (p === e * CANNON) return true; break; }
        }
      }
      for (const [h, leg] of HORSE_ATT[k]) if (b[h] === e * HORSE && (!b[leg] || this.unblocked[ci(e)])) return true;
      const front = k + 9 * c;
      if (front >= 0 && front < 90 && b[front] === e * PAWN) return true;
      const f = k % 9;
      if (f > 0 && b[k - 1] === e * PAWN) return true;
      if (f < 8 && b[k + 1] === e * PAWN) return true;
      return false;
    }
    inCheck() { return this.attackedKing(this.side); }
    pseudoMoves() {
      const b = this.board, c = this.side, out = [], k = ci(c);
      for (let s = 0; s < 90; s++) {
        const p = b[s] * c;
        if (p <= 0 || p === BARRIER) continue;
        const base = s * 90;
        if (p === ROOK) {
          for (const ray of RAYS[s]) for (const t of ray) { const q = b[t]; if (!q) out.push(base + t); else { if (canLand(q, c)) out.push(base + t); break; } }
        } else if (p === CANNON) {
          for (const ray of RAYS[s]) {
            let scr = false;
            for (const t of ray) {
              const q = b[t];
              if (!scr) { if (!q) out.push(base + t); else scr = true; }
              else if (q) { if (canLand(q, c)) out.push(base + t); break; }
            }
          }
        } else if (p === HORSE) {
          for (const [t, leg] of HORSE_MOVES[s]) if ((!b[leg] || this.unblocked[k]) && canLand(b[t], c)) out.push(base + t);
        } else if (p === PAWN) {
          for (const t of PAWN_MOVES[k][s]) if (canLand(b[t], c)) out.push(base + t);
        } else if (p === ELEPHANT) {
          for (const [t, eye] of ELE_MOVES[k][s]) if ((!b[eye] || this.unblocked[k]) && canLand(b[t], c)) out.push(base + t);
        } else if (p === ADVISOR) {
          for (const t of ADV_MOVES[k][s]) if (canLand(b[t], c)) out.push(base + t);
        } else {
          for (const t of KING_MOVES[k][s]) if (canLand(b[t], c)) out.push(base + t);
        }
      }
      return out;
    }
    legalMoves() {
      const b = this.board, c = this.side, out = [];
      for (const m of this.pseudoMoves()) {
        const fr = Math.floor(m / 90), to = m % 90, mv = b[fr], cap = b[to];
        b[to] = mv; b[fr] = 0;
        if (mv * c === KING) this.kings[ci(c)] = to;
        const ok = !this.attackedKing(c);
        if (mv * c === KING) this.kings[ci(c)] = fr;
        b[fr] = mv; b[to] = cap;
        if (ok) out.push(m);
      }
      return out;
    }
    push(m) {
      const b = this.board, fr = Math.floor(m / 90), to = m % 90, mv = b[fr], cap = b[to];
      this.stack.push([m, cap, this.halfmove]);
      if (cap && Math.abs(cap) === KING) this.kings[ci(-this.side)] = -1;
      b[to] = mv; b[fr] = 0;
      if (Math.abs(mv) === KING) this.kings[ci(this.side)] = to;
      const mover = this.side;
      this.side = -this.side;
      this.halfmove = cap ? 0 : this.halfmove + 1;
      this.history.push([this.key(), mover, this.attackedKing(this.side), !!cap]);
    }
    pop() {
      const [m, cap, hm] = this.stack.pop();
      this.history.pop();
      const b = this.board, fr = Math.floor(m / 90), to = m % 90, mv = b[to];
      b[fr] = mv; b[to] = cap;
      this.side = -this.side;
      if (Math.abs(mv) === KING) this.kings[ci(this.side)] = fr;
      if (cap && Math.abs(cap) === KING) this.kings[ci(-this.side)] = to;
      this.halfmove = hm;
      return m;
    }
    repeats(m) {
      this.push(m);
      const h = this.history, key = h[h.length - 1][0];
      let rep = false;
      if (!h[h.length - 1][3]) for (let i = h.length - 2; i >= 0; i--) { if (h[i][0] === key) { rep = true; break; } if (h[i][3]) break; }
      this.pop();
      return rep;
    }
    losesByRule(m) { // would m complete a repetition scored as a loss for the mover (perpetual check)?
      const mover = this.side;
      this.push(m);
      const r = this.repetitionOutcome();
      this.pop();
      return r !== null && r === -mover;
    }
    continuesPerpetual(m) { // would m keep up a perpetual check (check + repeat, all our moves since then checks)?
      const mover = this.side;
      this.push(m);
      const h = this.history, n = h.length;
      let out = false;
      if (!h[n - 1][3] && h[n - 1][2]) {
        let oppMoved = false, oppAll = true;
        for (let i = n - 2; i >= 0; i--) {
          const [k, who, check, irrev] = h[i];
          if (k === h[n - 1][0]) { out = !(oppMoved && oppAll); break; } // mutual perpetual check is a draw
          if (who === mover) { if (!check) break; } else { oppMoved = true; oppAll = oppAll && check; }
          if (irrev) break;
        }
      }
      this.pop();
      return out;
    }
    repetitionOutcome() {
      const h = this.history;
      if (h.length < 8) return null;
      const key = h[h.length - 1][0], occ = [];
      for (let i = h.length - 1; i >= 0; i--) { if (h[i][0] === key) occ.push(i); if (h[i][3]) break; }
      if (occ.length < 3) return null;
      const checks = { 1: true, '-1': true }, moved = { 1: false, '-1': false };
      for (let i = occ[occ.length - 1] + 1; i < h.length; i++) { moved[h[i][1]] = true; if (!h[i][2]) checks[h[i][1]] = false; }
      const rp = checks[1] && moved[1], bp = checks[-1] && moved[-1];
      if (rp && !bp) return BLACK;
      if (bp && !rp) return RED;
      return 0;
    }
    outcome(legal) {
      legal = legal || this.legalMoves();
      if (!legal.length) return { result: -this.side, reason: this.inCheck() ? 'checkmate' : 'stalemate' };
      const rep = this.repetitionOutcome();
      if (rep !== null) return { result: rep, reason: rep ? 'perpetual check' : 'repetition' };
      if (this.halfmove >= 120) return { result: 0, reason: '60-move rule' };
      if (!this.board.some((p) => [HORSE, ROOK, CANNON, PAWN].includes(Math.abs(p)))) return { result: 0, reason: 'insufficient material' };
      return null;
    }
  }


export { Position, RED, moveToUci, uciToMove };

