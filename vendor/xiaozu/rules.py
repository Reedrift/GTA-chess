"""Xiangqi rules: board, FEN, legal move generation and game termination.

Board layout
------------
Squares are numbered ``sq = rank * 9 + file`` with rank 0 = Red's back rank
(bottom) and rank 9 = Black's back rank (top); files a..i = 0..8.  This matches
the UCI coordinate notation used by Pikafish ("h2e2" = file h, rank 2 -> file e,
rank 2).

Pieces are small signed ints: positive = Red, negative = Black.
    1 King (general)   2 Advisor   3 Elephant (bishop)   4 Horse (knight)
    5 Rook (chariot)   6 Cannon    7 Pawn (soldier)

Moves are ints ``from * 90 + to``.
"""
from __future__ import annotations

import random

EMPTY, KING, ADVISOR, ELEPHANT, HORSE, ROOK, CANNON, PAWN = range(8)
RED, BLACK = 1, -1
FILES = "abcdefghi"
START_FEN = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1"

# FEN letters (Pikafish uses K A B N R C P; E/H are accepted aliases on input).
PIECE_TO_CHAR = {KING: "k", ADVISOR: "a", ELEPHANT: "b", HORSE: "n", ROOK: "r", CANNON: "c", PAWN: "p"}
CHAR_TO_PIECE = {"k": KING, "a": ADVISOR, "b": ELEPHANT, "e": ELEPHANT, "n": HORSE, "h": HORSE,
                 "r": ROOK, "c": CANNON, "p": PAWN}

MAX_PLIES_NO_CAPTURE = 120  # 60-move rule (Chinese "natural move limit")


def sq(rank: int, file: int) -> int:
    return rank * 9 + file


def sq_name(s: int) -> str:
    return FILES[s % 9] + str(s // 9)


def move_to_uci(m: int) -> str:
    return sq_name(m // 90) + sq_name(m % 90)


def uci_to_move(u: str) -> int:
    fr = sq(int(u[1]), FILES.index(u[0]))
    to = sq(int(u[3]), FILES.index(u[2]))
    return fr * 90 + to


def flip_square(s: int) -> int:
    """Mirror ranks (rank r -> 9 - r): maps Black's view onto Red's."""
    return (9 - s // 9) * 9 + s % 9


def mirror_square(s: int) -> int:
    """Mirror files (file f -> 8 - f): left/right symmetry of the rules."""
    return (s // 9) * 9 + 8 - s % 9


def flip_move(m: int) -> int:
    return flip_square(m // 90) * 90 + flip_square(m % 90)


def mirror_move(m: int) -> int:
    return mirror_square(m // 90) * 90 + mirror_square(m % 90)


# ---------------------------------------------------------------------------
# Precomputed geometry
# ---------------------------------------------------------------------------
def _ok(r: int, f: int) -> bool:
    return 0 <= r < 10 and 0 <= f < 9


def _in_palace(r: int, f: int, color: int) -> bool:
    return 3 <= f <= 5 and ((0 <= r <= 2) if color == RED else (7 <= r <= 9))


def _own_half(r: int, color: int) -> bool:
    return r <= 4 if color == RED else r >= 5


RAYS: list[tuple[tuple[int, ...], ...]] = []
for _s in range(90):
    _r, _f = divmod(_s, 9)
    _rays = []
    for _dr, _df in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        _ray = []
        _rr, _ff = _r + _dr, _f + _df
        while _ok(_rr, _ff):
            _ray.append(sq(_rr, _ff))
            _rr += _dr
            _ff += _df
        _rays.append(tuple(_ray))
    RAYS.append(tuple(_rays))

# Horse: (to, leg).  The leg is the orthogonally adjacent square in the long direction.
HORSE_MOVES: list[tuple[tuple[int, int], ...]] = []
for _s in range(90):
    _r, _f = divmod(_s, 9)
    _lst = []
    for _dr, _df, _lr, _lf in ((2, 1, 1, 0), (2, -1, 1, 0), (-2, 1, -1, 0), (-2, -1, -1, 0),
                               (1, 2, 0, 1), (-1, 2, 0, 1), (1, -2, 0, -1), (-1, -2, 0, -1)):
        if _ok(_r + _dr, _f + _df):
            _lst.append((sq(_r + _dr, _f + _df), sq(_r + _lr, _f + _lf)))
    HORSE_MOVES.append(tuple(_lst))

# Reverse table: horses on `h` (with leg `leg` empty) attack square s.
HORSE_ATTACKERS: list[tuple[tuple[int, int], ...]] = [() for _ in range(90)]
_tmp: list[list[tuple[int, int]]] = [[] for _ in range(90)]
for _h in range(90):
    for _to, _leg in HORSE_MOVES[_h]:
        _tmp[_to].append((_h, _leg))
HORSE_ATTACKERS = [tuple(x) for x in _tmp]

KING_MOVES: dict[int, list[tuple[int, ...]]] = {}
ADVISOR_MOVES: dict[int, list[tuple[int, ...]]] = {}
ELEPHANT_MOVES: dict[int, list[tuple[tuple[int, int], ...]]] = {}
PAWN_MOVES: dict[int, list[tuple[int, ...]]] = {}
for _c in (RED, BLACK):
    KING_MOVES[_c], ADVISOR_MOVES[_c], ELEPHANT_MOVES[_c], PAWN_MOVES[_c] = [], [], [], []
    for _s in range(90):
        _r, _f = divmod(_s, 9)
        KING_MOVES[_c].append(tuple(sq(_r + dr, _f + df) for dr, df in ((1, 0), (-1, 0), (0, 1), (0, -1))
                                    if _ok(_r + dr, _f + df) and _in_palace(_r + dr, _f + df, _c)))
        ADVISOR_MOVES[_c].append(tuple(sq(_r + dr, _f + df) for dr, df in ((1, 1), (1, -1), (-1, 1), (-1, -1))
                                       if _ok(_r + dr, _f + df) and _in_palace(_r + dr, _f + df, _c)))
        ELEPHANT_MOVES[_c].append(tuple((sq(_r + dr, _f + df), sq(_r + dr // 2, _f + df // 2))
                                        for dr, df in ((2, 2), (2, -2), (-2, 2), (-2, -2))
                                        if _ok(_r + dr, _f + df) and _own_half(_r + dr, _c)))
        _fwd = 1 if _c == RED else -1
        _pm = []
        if _ok(_r + _fwd, _f):
            _pm.append(sq(_r + _fwd, _f))
        if not _own_half(_r, _c):  # crossed the river: may also move sideways
            for _df in (1, -1):
                if _ok(_r, _f + _df):
                    _pm.append(sq(_r, _f + _df))
        PAWN_MOVES[_c].append(tuple(_pm))

# Zobrist keys
_rng = random.Random(0x5EED)
ZOBRIST = [[_rng.getrandbits(64) for _ in range(90)] for _ in range(15)]  # index piece + 7
ZOBRIST_SIDE = _rng.getrandbits(64)

ATTACKING_TYPES = (HORSE, ROOK, CANNON, PAWN)


class Position:
    """Mutable xiangqi position with push/pop and repetition tracking."""

    __slots__ = ("board", "side", "kings", "halfmove", "fullmove", "key", "stack", "history")

    def __init__(self, fen: str = START_FEN):
        self.set_fen(fen)

    # -- setup -------------------------------------------------------------
    def set_fen(self, fen: str) -> None:
        parts = fen.split()
        rows = parts[0].split("/")
        if len(rows) != 10:
            raise ValueError(f"bad FEN: {fen}")
        board = [0] * 90
        for i, row in enumerate(rows):
            rank = 9 - i
            f = 0
            for ch in row:
                if ch.isdigit():
                    f += int(ch)
                else:
                    t = CHAR_TO_PIECE[ch.lower()]
                    board[sq(rank, f)] = t if ch.isupper() else -t
                    f += 1
            if f != 9:
                raise ValueError(f"bad FEN row {row!r}")
        self.board = board
        side = parts[1] if len(parts) > 1 else "w"
        self.side = RED if side in ("w", "r") else BLACK
        self.halfmove = int(parts[4]) if len(parts) > 4 and parts[4].isdigit() else 0
        self.fullmove = int(parts[5]) if len(parts) > 5 and parts[5].isdigit() else 1
        self.kings = {RED: board.index(KING) if KING in board else -1,
                      BLACK: board.index(-KING) if -KING in board else -1}
        self.key = self._compute_key()
        self.stack = []      # undo info
        self.history = []    # (key_after, mover, gave_check, irreversible) per ply played

    def _compute_key(self) -> int:
        k = 0
        for s, p in enumerate(self.board):
            if p:
                k ^= ZOBRIST[p + 7][s]
        if self.side == BLACK:
            k ^= ZOBRIST_SIDE
        return k

    def copy(self) -> "Position":
        p = Position.__new__(Position)
        p.board = self.board[:]
        p.side = self.side
        p.kings = dict(self.kings)
        p.halfmove = self.halfmove
        p.fullmove = self.fullmove
        p.key = self.key
        p.stack = list(self.stack)
        p.history = list(self.history)
        return p

    def fen(self) -> str:
        rows = []
        for rank in range(9, -1, -1):
            row, empty = "", 0
            for f in range(9):
                p = self.board[sq(rank, f)]
                if p == 0:
                    empty += 1
                    continue
                if empty:
                    row += str(empty)
                    empty = 0
                c = PIECE_TO_CHAR[abs(p)]
                row += c.upper() if p > 0 else c
            if empty:
                row += str(empty)
            rows.append(row)
        return "/".join(rows) + (" w" if self.side == RED else " b") + f" - - {self.halfmove} {self.fullmove}"

    # -- attack detection ----------------------------------------------------
    def is_attacked_king(self, color: int) -> bool:
        """True if `color`'s king is attacked (including the flying-general rule)."""
        b = self.board
        k = self.kings[color]
        if k < 0:
            return True
        e = -color
        e_rook, e_cannon, e_king, e_horse, e_pawn = e * ROOK, e * CANNON, e * KING, e * HORSE, e * PAWN
        for ray in RAYS[k]:
            screened = False
            for s in ray:
                p = b[s]
                if p == 0:
                    continue
                if not screened:
                    if p == e_rook or p == e_king:
                        return True
                    screened = True
                else:
                    if p == e_cannon:
                        return True
                    break
        for h, leg in HORSE_ATTACKERS[k]:
            if b[h] == e_horse and b[leg] == 0:
                return True
        # Enemy pawns attack from one rank "in front" of the king (from our view) or sideways.
        if b[k + 9 * color] == e_pawn if 0 <= k + 9 * color < 90 else False:
            return True
        f = k % 9
        if f > 0 and b[k - 1] == e_pawn:
            return True
        if f < 8 and b[k + 1] == e_pawn:
            return True
        return False

    def in_check(self) -> bool:
        return self.is_attacked_king(self.side)

    # -- move generation -----------------------------------------------------
    def pseudo_legal_moves(self) -> list[int]:
        b = self.board
        c = self.side
        out = []
        app = out.append
        for s in range(90):
            p = b[s] * c
            if p <= 0:
                continue
            base = s * 90
            if p == ROOK:
                for ray in RAYS[s]:
                    for t in ray:
                        q = b[t]
                        if q == 0:
                            app(base + t)
                        else:
                            if q * c < 0:
                                app(base + t)
                            break
            elif p == CANNON:
                for ray in RAYS[s]:
                    screened = False
                    for t in ray:
                        q = b[t]
                        if not screened:
                            if q == 0:
                                app(base + t)
                            else:
                                screened = True
                        elif q != 0:
                            if q * c < 0:
                                app(base + t)
                            break
            elif p == HORSE:
                for t, leg in HORSE_MOVES[s]:
                    if b[leg] == 0 and b[t] * c <= 0:
                        app(base + t)
            elif p == PAWN:
                for t in PAWN_MOVES[c][s]:
                    if b[t] * c <= 0:
                        app(base + t)
            elif p == ELEPHANT:
                for t, eye in ELEPHANT_MOVES[c][s]:
                    if b[eye] == 0 and b[t] * c <= 0:
                        app(base + t)
            elif p == ADVISOR:
                for t in ADVISOR_MOVES[c][s]:
                    if b[t] * c <= 0:
                        app(base + t)
            else:  # KING
                for t in KING_MOVES[c][s]:
                    if b[t] * c <= 0:
                        app(base + t)
        return out

    def legal_moves(self) -> list[int]:
        b = self.board
        c = self.side
        kings = self.kings
        out = []
        for m in self.pseudo_legal_moves():
            fr, to = divmod(m, 90)
            moved, cap = b[fr], b[to]
            b[to] = moved
            b[fr] = 0
            if moved * c == KING:
                kings[c] = to
            ok = not self.is_attacked_king(c)
            if moved * c == KING:
                kings[c] = fr
            b[fr] = moved
            b[to] = cap
            if ok:
                out.append(m)
        return out

    def is_legal(self, m: int) -> bool:
        return m in self.legal_moves()

    # -- make / unmake -------------------------------------------------------
    def push(self, m: int) -> None:
        b = self.board
        fr, to = divmod(m, 90)
        moved, cap = b[fr], b[to]
        if moved == 0 or moved * self.side < 0:
            raise ValueError(f"illegal move {move_to_uci(m)} in {self.fen()}")
        self.stack.append((m, cap, self.halfmove, self.key, self.fullmove))
        key = self.key ^ ZOBRIST[moved + 7][fr] ^ ZOBRIST[moved + 7][to] ^ ZOBRIST_SIDE
        if cap:
            key ^= ZOBRIST[cap + 7][to]
            if abs(cap) == KING:
                self.kings[-self.side] = -1
        b[to] = moved
        b[fr] = 0
        if abs(moved) == KING:
            self.kings[self.side] = to
        mover = self.side
        self.side = -self.side
        self.key = key
        self.halfmove = 0 if cap else self.halfmove + 1
        if mover == BLACK:
            self.fullmove += 1
        gave_check = self.is_attacked_king(self.side)
        self.history.append((key, mover, gave_check, bool(cap)))

    def pop(self) -> int:
        m, cap, hm, key, fm = self.stack.pop()
        self.history.pop()
        b = self.board
        fr, to = divmod(m, 90)
        moved = b[to]
        b[fr] = moved
        b[to] = cap
        self.side = -self.side
        if abs(moved) == KING:
            self.kings[self.side] = fr
        if cap and abs(cap) == KING:
            self.kings[-self.side] = to
        self.halfmove, self.key, self.fullmove = hm, key, fm
        return m

    def gives_check(self, m: int) -> bool:
        self.push(m)
        chk = self.in_check()
        self.pop()
        return chk

    # -- termination ---------------------------------------------------------
    def insufficient_material(self) -> bool:
        for p in self.board:
            if p and abs(p) in ATTACKING_TYPES:
                return False
        return True

    def repetition_outcome(self) -> int | None:
        """Adjudicate a 3-fold repetition (since the last capture).

        Returns None if the current position has not occurred 3 times, otherwise
        +1 if Red wins, -1 if Black wins, 0 for a draw.  A side that gave check
        with every one of its moves inside the repetition cycle (perpetual check)
        loses, unless both sides did so.  Perpetual chasing is not adjudicated
        (it is scored as a draw) -- a common simplification.
        """
        h = self.history
        if len(h) < 8:
            return None
        key = h[-1][0]
        occ = []
        for i in range(len(h) - 1, -1, -1):
            if h[i][0] == key:
                occ.append(i)
            if h[i][3]:  # irreversible move: positions before it cannot recur
                break
        if len(occ) < 3:
            return None
        start = occ[-1]  # earliest occurrence; the cycle is the moves after it
        checks = {RED: True, BLACK: True}
        moved = {RED: False, BLACK: False}
        for i in range(start + 1, len(h)):
            _, mover, gave_check, _ = h[i]
            moved[mover] = True
            if not gave_check:
                checks[mover] = False
        red_perp = checks[RED] and moved[RED]
        black_perp = checks[BLACK] and moved[BLACK]
        if red_perp and not black_perp:
            return BLACK
        if black_perp and not red_perp:
            return RED
        return 0

    def outcome(self, legal: list[int] | None = None) -> tuple[int, str] | None:
        """Game result from Red's perspective (+1/0/-1) and reason, or None if ongoing."""
        if legal is None:
            legal = self.legal_moves()
        if not legal:
            return (-self.side, "checkmate" if self.in_check() else "stalemate")
        rep = self.repetition_outcome()
        if rep is not None:
            return (rep, "perpetual check" if rep != 0 else "repetition")
        if self.halfmove >= MAX_PLIES_NO_CAPTURE:
            return (0, "60-move rule")
        if self.insufficient_material():
            return (0, "insufficient material")
        return None

    def __str__(self) -> str:
        lines = []
        for rank in range(9, -1, -1):
            row = []
            for f in range(9):
                p = self.board[sq(rank, f)]
                row.append("." if p == 0 else (PIECE_TO_CHAR[abs(p)].upper() if p > 0 else PIECE_TO_CHAR[abs(p)]))
            lines.append(f"{rank} " + " ".join(row))
        lines.append("  " + " ".join(FILES))
        return "\n".join(lines)


def perft(pos: Position, depth: int) -> int:
    if depth == 0:
        return 1
    moves = pos.legal_moves()
    if depth == 1:
        return len(moves)
    n = 0
    for m in moves:
        pos.push(m)
        n += perft(pos, depth - 1)
        pos.pop()
    return n
