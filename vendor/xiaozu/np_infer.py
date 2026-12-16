"""NumPy-only inference for the xiangqi network (no torch needed at play time).

Used by lightweight worker processes (DAgger data generation, match play, the UCI
engine) where importing torch would cost ~0.5 GB of RAM per process.

    python -m xiaozu.np_infer export runs/m/best.pt weights.npz   # one-off (needs torch)
    net = NumpyNet("weights.npz"); logits, wdl = net.forward(tokens[None])
"""
from __future__ import annotations

import json
import sys

import numpy as np

from .geometry import (FLIP_SQ, MOVE_FROM, NFEAT_CLASSES, NSQ, NTOKENS, VALUE_CLASS, _geometry,
                       encode_position, normalise_move)
from .rules import ADVISOR, CANNON, ELEPHANT, HORSE, KING, PAWN, ROOK


def _erf(x):
    # Abramowitz & Stegun 7.1.26, |error| < 1.5e-7
    s = np.sign(x)
    a = np.abs(x)
    t = 1.0 / (1.0 + 0.3275911 * a)
    y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * np.exp(-a * a)
    return s * y


def _gelu(x):
    return 0.5 * x * (1.0 + _erf(x / np.sqrt(2.0)))


class NumpyAttackFeatures:
    """NumPy twin of encoding.AttackFeatures (same geometry tables)."""

    def __init__(self):
        block, line, horse, eleph, adv, king, pawn = _geometry()
        self.block = block
        self.line, self.horse, self.eleph, self.adv, self.king, self.pawn = line, horse, eleph, adv, king, pawn
        swap = np.arange(NTOKENS)
        swap[1:8], swap[8:15] = np.arange(8, 15), np.arange(1, 8)
        self.swap = swap

    def _ours(self, tok):
        B = tok.shape[0]
        cnt = np.rint((tok != 0).astype(np.float32) @ self.block).astype(np.int64)
        pf = tok[:, MOVE_FROM]
        free = cnt == 0
        att = (pf == ROOK) & self.line & free
        att |= (pf == CANNON) & self.line & (cnt == 1)
        att |= (pf == HORSE) & self.horse & free
        att |= (pf == ELEPHANT) & self.eleph & free
        att |= (pf == ADVISOR) & self.adv
        att |= (pf == KING) & self.king
        att |= (pf == PAWN) & self.pawn
        att = att.reshape(B, NSQ, NSQ)
        n = np.minimum(att.sum(1), 3)
        val = VALUE_CLASS[np.minimum(pf, 7)].reshape(B, NSQ, NSQ)
        mv = np.where(att, val, 99).min(1)
        return n, np.where(mv == 99, 0, mv)

    def __call__(self, tok):
        tok = tok.astype(np.int64)
        n_us, mv_us = self._ours(tok)
        n_th, mv_th = self._ours(self.swap[tok[:, FLIP_SQ]])
        return np.stack([n_us, n_th[:, FLIP_SQ], mv_us, mv_th[:, FLIP_SQ]], axis=-1)


class NumpyNet:
    def __init__(self, path: str):
        with np.load(path, allow_pickle=False) as z:
            self._initialize(json.loads(str(z["__config__"])),
                             {k: z[k].astype(np.float32) for k in z.files if k != "__config__"})

    @classmethod
    def from_weights(cls, config, weights):
        """Construct from arrays already validated by the hosting application."""
        model = cls.__new__(cls)
        model._initialize(config, weights)
        return model

    def _initialize(self, config, weights):
        self.cfg = config
        self.w = weights
        r = np.arange(NSQ) // 9
        f = np.arange(NSQ) % 9
        self.rel_idx = (r[None, :] - r[:, None] + 9) * 17 + (f[None, :] - f[:, None] + 8)
        self.attack = NumpyAttackFeatures() if self.cfg.get("attack_feats") else None
        self.feat_off = np.concatenate([[0], np.cumsum(NFEAT_CLASSES)[:-1]])
        # pre-compute static attention biases per layer
        self.bias = []
        for i in range(self.cfg["n_layers"]):
            b = self.w[f"blocks.{i}.rel"][:, self.rel_idx]
            if "abs_bias" in self.w:
                b = b + self.w["abs_bias"]
            self.bias.append(b.astype(np.float32))

    @staticmethod
    def _rms(x, w):
        return x / np.sqrt((x * x).mean(-1, keepdims=True) + 1.1920929e-07) * w

    def forward(self, tokens: np.ndarray):
        """tokens [B,90] -> (policy logits [B,8100], wdl logits [B,3])."""
        w, c = self.w, self.cfg
        tokens = tokens.astype(np.int64)
        x = w["tok.weight"][tokens] + w["pos"]
        if self.attack is not None:
            feats = self.attack(tokens)
            x = x + w["feat.weight"][feats + self.feat_off].sum(2)
        B, T, D = x.shape
        H = c["n_heads"]
        hd = D // H
        for i in range(c["n_layers"]):
            p = f"blocks.{i}."
            h = self._rms(x, w[p + "n1.weight"])
            qkv = (h @ w[p + "qkv.weight"].T + w[p + "qkv.bias"]).reshape(B, T, 3, H, hd).transpose(2, 0, 3, 1, 4)
            q, k, v = qkv[0], qkv[1], qkv[2]
            s = q @ k.transpose(0, 1, 3, 2) * (hd ** -0.5) + self.bias[i]
            s = np.exp(s - s.max(-1, keepdims=True))
            s /= s.sum(-1, keepdims=True)
            o = (s @ v).transpose(0, 2, 1, 3).reshape(B, T, D)
            x = x + o @ w[p + "proj.weight"].T + w[p + "proj.bias"]
            y = self._rms(x, w[p + "n2.weight"]) @ w[p + "ff1.weight"].T + w[p + "ff1.bias"]
            if c.get("swiglu"):
                g, u = np.split(y, 2, axis=-1)
                y = g / (1 + np.exp(-g)) * u
            else:
                y = _gelu(y)
            x = x + y @ w[p + "ff2.weight"].T + w[p + "ff2.bias"]
        x = self._rms(x, w["nf.weight"])
        qp = x @ w["pq.weight"].T + w["pq.bias"]
        kp = x @ w["pk.weight"].T + w["pk.bias"]
        logits = (qp @ kp.transpose(0, 2, 1)).reshape(B, -1) * (qp.shape[-1] ** -0.5) + w["pbias"]
        v = _gelu(x.mean(1) @ w["v1.weight"].T + w["v1.bias"]) @ w["v2.weight"].T + w["v2.bias"]
        return logits, v

    def evaluate(self, pos, legal=None):
        """Same interface as player.NetPlayer.evaluate: (legal moves, probabilities, wdl)."""
        legal = pos.legal_moves() if legal is None else legal
        logits, v = self.forward(encode_position(pos.board, pos.side)[None])
        lg = logits[0, [normalise_move(m, pos.side) for m in legal]]
        p = np.exp(lg - lg.max())
        wdl = np.exp(v[0] - v[0].max())
        return legal, p / p.sum(), wdl / wdl.sum()


def export(ckpt: str, out: str) -> None:
    import torch
    ck = torch.load(ckpt, map_location="cpu")
    sd = {k: v.float().numpy() for k, v in ck["ema"].items() if not k.startswith(("rq.", "rk."))}
    cfg = dict(ck["cfg"])
    cfg["reply_head"] = False
    np.savez(out, __config__=json.dumps(cfg), **sd)


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "export":
        export(sys.argv[2], sys.argv[3])
        print("wrote", sys.argv[3])
    else:
        print(__doc__)
