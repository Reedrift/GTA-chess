"""Torch-free board/move geometry shared by training, evaluation, export and NumPy inference.

Positions are always presented to the network from the side to move's point of
view ("us" at the bottom, moving up): if Black is to move, ranks are flipped and
colours swapped.  Tokens are integers in [0, 15):
    0 = empty, 1..7 = our K A B N R C P, 8..14 = their K A B N R C P.

Moves are indices ``from * 90 + to`` (8100 classes) in the normalised frame.

Also contains a fully vectorised *pseudo-legal* move mask (GPU friendly) used to
restrict the policy softmax during training.  It implements all piece movement
rules (blocking legs/eyes, cannon screens, palace, river) but not king safety;
exact legality is applied at play time by ``xiaozu.rules``.
"""
from __future__ import annotations

import numpy as np

from .rules import (ADVISOR, BLACK, CANNON, ELEPHANT, HORSE, KING, PAWN, ROOK, flip_square,
                    mirror_square)

NSQ = 90
NMOVES = NSQ * NSQ
NTOKENS = 15

FLIP_SQ = np.array([flip_square(s) for s in range(NSQ)], dtype=np.int64)
MIRROR_SQ = np.array([mirror_square(s) for s in range(NSQ)], dtype=np.int64)
FLIP_MOVE = (FLIP_SQ[np.arange(NMOVES) // NSQ] * NSQ + FLIP_SQ[np.arange(NMOVES) % NSQ]).astype(np.int64)
MIRROR_MOVE = (MIRROR_SQ[np.arange(NMOVES) // NSQ] * NSQ + MIRROR_SQ[np.arange(NMOVES) % NSQ]).astype(np.int64)
MOVE_FROM = np.arange(NMOVES) // NSQ
MOVE_TO = np.arange(NMOVES) % NSQ


def _geometry():
    """Static move-geometry tables in the normalised frame (we are at ranks 0..4)."""
    block = np.zeros((NSQ, NMOVES), dtype=np.float32)  # squares that must be empty (or count screens)
    line = np.zeros(NMOVES, bool)
    horse = np.zeros(NMOVES, bool)
    eleph = np.zeros(NMOVES, bool)
    adv = np.zeros(NMOVES, bool)
    king = np.zeros(NMOVES, bool)
    pawn = np.zeros(NMOVES, bool)

    def palace(r, f):
        return 0 <= r <= 2 and 3 <= f <= 5

    for fr in range(NSQ):
        r0, f0 = divmod(fr, 9)
        for to in range(NSQ):
            if to == fr:
                continue
            r1, f1 = divmod(to, 9)
            dr, df = r1 - r0, f1 - f0
            m = fr * NSQ + to
            if dr == 0 or df == 0:
                line[m] = True
                sr, sf = int(np.sign(dr)), int(np.sign(df))
                for k in range(1, max(abs(dr), abs(df))):
                    block[(r0 + k * sr) * 9 + f0 + k * sf, m] = 1
                if abs(dr) + abs(df) == 1 and palace(r0, f0) and palace(r1, f1):
                    king[m] = True
                if (dr == 1 and df == 0) or (dr == 0 and abs(df) == 1 and r0 >= 5):
                    pawn[m] = True
            elif (abs(dr), abs(df)) in ((2, 1), (1, 2)):
                horse[m] = True
                leg = (r0 + (dr // 2 if abs(dr) == 2 else 0)) * 9 + f0 + (df // 2 if abs(df) == 2 else 0)
                block[leg, m] = 1
            elif abs(dr) == 2 and abs(df) == 2 and r1 <= 4:
                eleph[m] = True
                block[(r0 + dr // 2) * 9 + f0 + df // 2, m] = 1
            elif abs(dr) == 1 and abs(df) == 1 and palace(r0, f0) and palace(r1, f1):
                adv[m] = True
    return block, line, horse, eleph, adv, king, pawn


# value class of a piece type for "least valuable attacker" features:
# 0 none, 1 pawn, 2 advisor/elephant, 3 horse/cannon, 4 rook, 5 king
VALUE_CLASS = np.array([0, 5, 2, 2, 3, 4, 3, 1], dtype=np.int64)
NFEAT_CLASSES = (4, 4, 6, 6)  # our attackers (0..3+), their attackers, our min attacker class, theirs


def encode_position(board: list[int], side: int) -> np.ndarray:
    """Single position (rules.Position.board, side) -> normalised tokens (numpy uint8 [90])."""
    b = np.asarray(board, dtype=np.int64)
    if side == BLACK:
        b = -b[FLIP_SQ]
    tok = np.where(b > 0, b, np.where(b < 0, 7 - b, 0))
    return tok.astype(np.uint8)


def normalise_move(m: int, side: int) -> int:
    return int(FLIP_MOVE[m]) if side == BLACK else m


def denormalise_move(m: int, side: int) -> int:
    return int(FLIP_MOVE[m]) if side == BLACK else m  # flip is an involution
