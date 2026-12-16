"""Build a site-compatible PyTorch model and export or check its weights."""

import argparse
import json
from pathlib import Path
import re

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


CONFIG = {
    "d_model": 144,
    "n_layers": 6,
    "n_heads": 6,
    "ffn_mult": 4.0,
    "policy_dim": 128,
    "value_dim": 128,
    "abs_bias": False,
    "swiglu": True,
    "dropout": 0.0,
    "attack_feats": True,
    "reply_head": False,
    "value_detach": True,  # Fixed archive metadata; it does not affect inference.
}
SHAPES = {
    "pos": (90, 144), "pbias": (8100,),
    "tok.weight": (15, 144), "feat.weight": (20, 144), "nf.weight": (144,),
    "pq.weight": (128, 144), "pq.bias": (128,),
    "pk.weight": (128, 144), "pk.bias": (128,),
    "v1.weight": (128, 144), "v1.bias": (128,),
    "v2.weight": (3, 128), "v2.bias": (3,),
}
for layer in range(CONFIG["n_layers"]):
    for name, shape in {
        "rel": (6, 323), "n1.weight": (144,), "n2.weight": (144,),
        "qkv.weight": (432, 144), "qkv.bias": (432,),
        "proj.weight": (144, 144), "proj.bias": (144,),
        "ff1.weight": (768, 144), "ff1.bias": (768,),
        "ff2.weight": (144, 384), "ff2.bias": (144,),
    }.items():
        SHAPES[f"blocks.{layer}.{name}"] = shape


RMS_EPS = float(np.finfo(np.float32).eps)
MAX_WEIGHT = 100.0
MAX_ARCHIVE_BYTES = 10 * 1024 * 1024
MOVE = re.compile(r"[a-i][0-9][a-i][0-9]")
PIECE = dict(k=1, a=2, b=3, e=3, n=4, h=4, r=5, c=6, p=7)
ATTACK_CLASS = (0, 5, 2, 2, 3, 4, 3, 1)
START_FEN = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1"
BLACK_FEN = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/P8/2P1P1P1P/1C5C1/9/RNBAKABNR b - - 1 1"


class TransformerBlock(nn.Module):
    def __init__(self):
        super().__init__()
        self.n1 = nn.RMSNorm(144, eps=RMS_EPS)
        self.qkv = nn.Linear(144, 432)
        self.proj = nn.Linear(144, 144)
        self.rel = nn.Parameter(torch.zeros(6, 19 * 17))
        self.n2 = nn.RMSNorm(144, eps=RMS_EPS)
        self.ff1 = nn.Linear(144, 768)
        self.ff2 = nn.Linear(384, 144)

    def forward(self, x, relative_index):
        qkv = self.qkv(self.n1(x)).reshape(x.shape[0], 90, 3, 6, 24)
        q, k, v = qkv.permute(2, 0, 3, 1, 4).unbind(0)
        bias = self.rel[:, relative_index].unsqueeze(0).to(q.dtype)
        attention = F.scaled_dot_product_attention(q, k, v, attn_mask=bias)
        x = x + self.proj(attention.transpose(1, 2).reshape_as(x))
        gate, value = self.ff1(self.n2(x)).chunk(2, dim=-1)
        return x + self.ff2(F.silu(gate) * value)


class XiangqiModel(nn.Module):
    def __init__(self):
        super().__init__()
        self.tok = nn.Embedding(15, 144)
        self.feat = nn.Embedding(20, 144)
        self.pos = nn.Parameter(torch.empty(90, 144))
        self.blocks = nn.ModuleList(TransformerBlock() for _ in range(6))
        self.nf = nn.RMSNorm(144, eps=RMS_EPS)
        self.pq = nn.Linear(144, 128)
        self.pk = nn.Linear(144, 128)
        self.pbias = nn.Parameter(torch.zeros(8100))
        self.v1 = nn.Linear(144, 128)
        self.v2 = nn.Linear(128, 3)
        sq = torch.arange(90)
        r, f = sq // 9, sq % 9
        rel_index = (r[None, :] - r[:, None] + 9) * 17 + (f[None, :] - f[:, None] + 8)
        self.register_buffer("relative_index", rel_index, persistent=False)
        self.register_buffer("feature_offsets", torch.tensor([0, 4, 8, 14]), persistent=False)
        nn.init.normal_(self.pos, std=0.02)

    def forward(self, tokens, feats):
        x = self.tok(tokens.long()) + self.pos
        x = x + self.feat(feats.long() + self.feature_offsets).sum(dim=2)
        for block in self.blocks:
            x = block(x, self.relative_index)
        x = self.nf(x)
        q, k = self.pq(x), self.pk(x)
        policy = (q @ k.transpose(-1, -2)).flatten(1) / (128 ** 0.5) + self.pbias
        wdl = self.v2(F.gelu(self.v1(x.mean(dim=1))))
        return policy, wdl


def new_model():
    return XiangqiModel()


def flip_rank(square):
    return (9 - square // 9) * 9 + square % 9


def move_index(uci, black):
    if not isinstance(uci, str) or not MOVE.fullmatch(uci) or uci[:2] == uci[2:]:
        raise ValueError("Expected a UCI move such as a3a4")
    start = 9 * int(uci[1]) + ord(uci[0]) - ord("a")
    end = 9 * int(uci[3]) + ord(uci[2]) - ord("a")
    if black:
        start, end = flip_rank(start), flip_rank(end)
    return 90 * start + end


def palace(r, c):
    return 0 <= r <= 2 and 3 <= c <= 5


def attack_routes():
    routes = [[[] for _ in range(90)] for _ in range(8)]
    for src in range(90):
        r, c = divmod(src, 9)
        for dst in range(90):
            if src == dst:
                continue
            y, x = divmod(dst, 9)
            dr, dc = y - r, x - c
            ad, ac = abs(dr), abs(dc)
            if not dr or not dc:
                count = ad + ac
                step = (dst - src) // count
                between = tuple(src + i * step for i in range(1, count))
                routes[5][src].append((dst, between, 0))
                routes[6][src].append((dst, between, 1))
                if count == 1 and palace(r, c) and palace(y, x):
                    routes[1][src].append((dst, (), 0))
                if (dr == 1 and not dc) or (not dr and ac == 1 and r >= 5):
                    routes[7][src].append((dst, (), 0))
            elif (ad, ac) in ((2, 1), (1, 2)):
                mid = src + (dr // 2 * 9 if ad == 2 else dc // 2)
                routes[4][src].append((dst, (mid,), 0))
            elif ad == ac == 2 and y <= 4:
                mid = (r + dr // 2) * 9 + c + dc // 2
                routes[3][src].append((dst, (mid,), 0))
            elif ad == ac == 1 and palace(r, c) and palace(y, x):
                routes[2][src].append((dst, (), 0))
    return routes


ATTACK_ROUTES = attack_routes()


def encode_fen(fen):
    """Convert a FEN to actor-relative tokens, attack categories, and the original side."""
    parts = fen.split()
    if len(parts) != 6 or parts[1] not in ("w", "r", "b"):
        raise ValueError("Expected a complete Xiangqi FEN")
    black = parts[1] == "b"
    board = []
    rows = parts[0].split("/")
    if len(rows) != 10:
        raise ValueError("FEN must have 10 ranks")
    for row in reversed(rows):
        cells = []
        for symbol in row:
            if symbol in "123456789":
                cells.extend([0] * int(symbol))
            elif symbol.lower() in PIECE:
                cells.append(PIECE[symbol.lower()] * (1 if symbol.isupper() else -1))
            else:
                raise ValueError(f"Unknown FEN symbol {symbol!r}")
        if len(cells) != 9:
            raise ValueError("Each FEN rank must have 9 squares")
        board.extend(cells)
    if board.count(1) != 1 or board.count(-1) != 1:
        raise ValueError("Expected one general for each color")
    if black:
        board = [-board[flip_rank(sq)] for sq in range(90)]
    tokens = np.array([p if p >= 0 else 7 - p for p in board], dtype=np.uint8)
    feats = np.zeros((90, 4), dtype=np.uint8)
    occupancy = [bool(p) for p in board]
    perspectives = (occupancy, [occupancy[flip_rank(sq)] for sq in range(90)])
    for source, piece in enumerate(board):
        if not piece:
            continue
        opposing = piece < 0
        src = flip_rank(source) if opposing else source
        occupied = perspectives[opposing]
        for dst, mid, screens in ATTACK_ROUTES[abs(piece)][src]:
            if sum(occupied[sq] for sq in mid) != screens:
                continue
            dst = flip_rank(dst) if opposing else dst
            column = int(opposing)
            if feats[dst, column] < 3:
                feats[dst, column] += 1
            old = feats[dst, column + 2]
            rank = ATTACK_CLASS[abs(piece)]
            if not old or rank < old:
                feats[dst, column + 2] = rank
    return tokens, feats, black


def weights_in_range(tensor):
    return np.isfinite(tensor).all() and np.max(np.abs(tensor)) <= MAX_WEIGHT


def check_weights(path):
    if not 0 < Path(path).stat().st_size <= MAX_ARCHIVE_BYTES:
        raise ValueError("Xiaozu-M .npz must be nonempty and at most 10 MiB (10,485,760 bytes)")
    with np.load(path, allow_pickle=False) as archive:
        if len(archive.files) != len(SHAPES) + 1 or set(archive.files) != {"__config__", *SHAPES}:
            raise ValueError("Expected __config__ and the 79 Xiaozu-M tensors")
        raw = archive["__config__"]
        if raw.shape != () or raw.dtype.kind != "U":
            raise ValueError("__config__ must be a scalar Unicode JSON string")
        config = json.loads(raw.item())
        if config != CONFIG or any(type(config[key]) is not bool for key, value in CONFIG.items() if type(value) is bool):
            raise ValueError("Model configuration does not match Xiaozu-M")
        for name, shape in SHAPES.items():
            tensor = archive[name]
            if tensor.dtype != np.dtype("<f4") or tensor.shape != shape or not tensor.flags.c_contiguous:
                raise ValueError(f"{name}: expected row-major float32 {shape}")
            if not weights_in_range(tensor):
                raise ValueError(f"{name}: weights must be finite and within [-100, 100]")


def export_weights(model, path):
    path = Path(path)
    if path.suffix != ".npz":
        raise ValueError("Use a .npz filename")
    state = model.state_dict()
    if set(state) != set(SHAPES):
        raise ValueError("Expected the fixed Xiaozu-M model")
    weights = {}
    for name, shape in SHAPES.items():
        tensor = np.asarray(state[name].detach().cpu().float().numpy(), dtype="<f4", order="C")
        if tensor.shape != shape or not weights_in_range(tensor):
            raise ValueError(f"Invalid weights in {name}")
        weights[name] = tensor
    np.savez(path, __config__=json.dumps(CONFIG), **weights)
    check_weights(path)


def verify_export(model, path):
    device = next(model.parameters()).device
    tokens, feats, _ = zip(*(encode_fen(fen) for fen in (START_FEN, BLACK_FEN)))
    inputs = [torch.as_tensor(np.stack(x), device=device) for x in (tokens, feats)]
    loaded = new_model().to(device).eval()
    with np.load(path, allow_pickle=False) as archive:
        loaded.load_state_dict({key: torch.from_numpy(archive[key]) for key in SHAPES}, strict=True)
    model.eval()
    with torch.inference_mode():
        for candidate, reference in zip(loaded(*inputs), model(*inputs)):
            torch.testing.assert_close(candidate, reference)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("init", help="export a randomly initialized model").add_argument("out", type=Path)
    convert = actions.add_parser("export", help="export a PyTorch state_dict")
    convert.add_argument("state", type=Path)
    convert.add_argument("out", type=Path)
    actions.add_parser("check", help="validate archive structure and tensor values").add_argument("out", type=Path)
    args = parser.parse_args()

    if args.action == "check":
        check_weights(args.out)
        print(f"Valid structure: {args.out} (79 tensors; 1,597,587 parameters)")
        return
    torch.set_num_threads(min(4, torch.get_num_threads()))
    model = new_model()
    if args.action == "export":
        model.load_state_dict(torch.load(args.state, map_location="cpu", weights_only=True), strict=True)
    export_weights(model, args.out)
    verify_export(model, args.out)
    print(f"Verified: {args.out} (policy and WDL agree for Red and Black)")


if __name__ == "__main__":
    main()
