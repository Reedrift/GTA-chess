"""Unit tests for custom_net.py declarative graph validation and NumPy inference."""

from io import BytesIO
import json
from pathlib import Path
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from custom_net import CustomModelError, load_custom_model, validate_spec
from vendor.xiaozu.geometry import encode_position
from vendor.xiaozu.rules import Position

START_FEN = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1"
START_TOKENS = encode_position(Position(START_FEN).board, Position(START_FEN).side)[None]


def build_npz(tensors):
    buf = BytesIO()
    np.savez(buf, **tensors)
    return buf.getvalue()


def make_mini_resnet():
    spec = {
        "version": 1,
        "name": "mini-resnet",
        "layers": [
            {"name": "stem_conv", "type": "conv2d", "in": "board_35", "in_channels": 35, "out_channels": 16, "kernel_size": 3, "padding": 1, "bias": False},
            {"name": "stem_bn", "type": "batch_norm2d", "in": "stem_conv", "num_features": 16},
            {"name": "stem_act", "type": "relu", "in": "stem_bn"},
            {"name": "b0_c1", "type": "conv2d", "in": "stem_act", "in_channels": 16, "out_channels": 16, "kernel_size": 3, "padding": 1, "bias": False},
            {"name": "b0_bn1", "type": "batch_norm2d", "in": "b0_c1", "num_features": 16},
            {"name": "b0_a1", "type": "silu", "in": "b0_bn1"},
            {"name": "b0_c2", "type": "conv2d", "in": "b0_a1", "in_channels": 16, "out_channels": 16, "kernel_size": 3, "padding": 1, "bias": False},
            {"name": "b0_bn2", "type": "batch_norm2d", "in": "b0_c2", "num_features": 16},
            {"name": "b0_sum", "type": "add", "inputs": ["stem_act", "b0_bn2"]},
            {"name": "b0_out", "type": "relu", "in": "b0_sum"},
            {"name": "hwc", "type": "transpose", "in": "b0_out", "perm": [1, 2, 0]},
            {"name": "seq", "type": "reshape", "in": "hwc", "shape": [90, 16]},
            {"name": "pq", "type": "linear", "in": "seq", "in_features": 16, "out_features": 16},
            {"name": "pk", "type": "linear", "in": "seq", "in_features": 16, "out_features": 16},
            {"name": "p_raw", "type": "bilinear_policy", "inputs": ["pq", "pk"]},
            {"name": "pbias", "type": "add_param", "in": "p_raw", "shape": [8100]},
            {"name": "pool", "type": "global_avg_pool", "in": "b0_out"},
            {"name": "v_out", "type": "linear", "in": "pool", "in_features": 16, "out_features": 3},
        ],
        "outputs": {"policy": "pbias", "value": "v_out"},
    }
    rng = np.random.default_rng(7)
    tensors = {
        "stem_conv.weight": rng.normal(0, 0.1, (16, 35, 3, 3)).astype("<f4"),
        "stem_bn.running_mean": np.zeros(16, dtype="<f4"),
        "stem_bn.running_var": np.ones(16, dtype="<f4"),
        "stem_bn.weight": np.ones(16, dtype="<f4"),
        "stem_bn.bias": np.zeros(16, dtype="<f4"),
        "stem_bn.num_batches_tracked": np.array(42, dtype=np.int64),  # PyTorch metadata ignored cleanly
        "b0_c1.weight": rng.normal(0, 0.1, (16, 16, 3, 3)).astype("<f4"),
        "b0_bn1.running_mean": np.zeros(16, dtype="<f4"),
        "b0_bn1.running_var": np.ones(16, dtype="<f4"),
        "b0_bn1.weight": np.ones(16, dtype="<f4"),
        "b0_bn1.bias": np.zeros(16, dtype="<f4"),
        "b0_c2.weight": rng.normal(0, 0.1, (16, 16, 3, 3)).astype("<f4"),
        "b0_bn2.running_mean": np.zeros(16, dtype="<f4"),
        "b0_bn2.running_var": np.ones(16, dtype="<f4"),
        "b0_bn2.weight": np.ones(16, dtype="<f4"),
        "b0_bn2.bias": np.zeros(16, dtype="<f4"),
        "pq.weight": rng.normal(0, 0.1, (16, 16)).astype("<f4"),
        "pq.bias": np.zeros(16, dtype="<f4"),
        "pk.weight": rng.normal(0, 0.1, (16, 16)).astype("<f4"),
        "pk.bias": np.zeros(16, dtype="<f4"),
        "pbias": np.zeros(8100, dtype="<f4"),
        "v_out.weight": rng.normal(0, 0.1, (3, 16)).astype("<f4"),
        "v_out.bias": np.zeros(3, dtype="<f4"),
    }
    return json.dumps(spec).encode("utf-8"), build_npz(tensors)


def make_mini_transformer():
    spec = {
        "version": 1,
        "layers": [
            {"name": "tok", "type": "embedding", "in": "tokens", "num_embeddings": 15, "dim": 32},
            {"name": "feat", "type": "embedding", "in": "attack_feats", "num_embeddings": 20, "dim": 32, "offsets": [0, 4, 8, 14], "reduce": "sum"},
            {"name": "x0", "type": "add", "inputs": ["tok", "feat"]},
            {"name": "pos", "type": "add_param", "in": "x0", "shape": [90, 32]},
            {"name": "n1", "type": "rms_norm", "in": "pos", "dim": 32},
            {"name": "attn", "type": "self_attention", "in": "n1", "dim": 32, "num_heads": 4, "rel_pos_bias": True},
            {"name": "x1", "type": "add", "inputs": ["pos", "attn"]},
            {"name": "n2", "type": "rms_norm", "in": "x1", "dim": 32},
            {"name": "ff1", "type": "linear", "in": "n2", "in_features": 32, "out_features": 64},
            {"name": "act", "type": "swiglu", "in": "ff1"},
            {"name": "ff2", "type": "linear", "in": "act", "in_features": 32, "out_features": 32},
            {"name": "x2", "type": "add", "inputs": ["x1", "ff2"]},
            {"name": "pq", "type": "linear", "in": "x2", "in_features": 32, "out_features": 16},
            {"name": "pk", "type": "linear", "in": "x2", "in_features": 32, "out_features": 16},
            {"name": "policy", "type": "bilinear_policy", "inputs": ["pq", "pk"]},
        ],
        "outputs": {"policy": "policy"},
    }
    rng = np.random.default_rng(11)
    tensors = {
        "tok.weight": rng.normal(0, 0.1, (15, 32)).astype("<f4"),
        "feat.weight": rng.normal(0, 0.1, (20, 32)).astype("<f4"),
        "pos": rng.normal(0, 0.02, (90, 32)).astype("<f4"),
        "n1.weight": np.ones(32, dtype="<f4"),
        "attn.qkv.weight": rng.normal(0, 0.1, (96, 32)).astype("<f4"),
        "attn.qkv.bias": np.zeros(96, dtype="<f4"),
        "attn.proj.weight": rng.normal(0, 0.1, (32, 32)).astype("<f4"),
        "attn.proj.bias": np.zeros(32, dtype="<f4"),
        "attn.rel": np.zeros((4, 323), dtype="<f4"),
        "n2.weight": np.ones(32, dtype="<f4"),
        "ff1.weight": rng.normal(0, 0.1, (64, 32)).astype("<f4"),
        "ff1.bias": np.zeros(64, dtype="<f4"),
        "ff2.weight": rng.normal(0, 0.1, (32, 32)).astype("<f4"),
        "ff2.bias": np.zeros(32, dtype="<f4"),
        "pq.weight": rng.normal(0, 0.1, (16, 32)).astype("<f4"),
        "pq.bias": np.zeros(16, dtype="<f4"),
        "pk.weight": rng.normal(0, 0.1, (16, 32)).astype("<f4"),
        "pk.bias": np.zeros(16, dtype="<f4"),
    }
    return json.dumps(spec).encode("utf-8"), build_npz(tensors)


class CustomNetTest(unittest.TestCase):
    def test_resnet_forward(self):
        spec_bytes, npz_bytes = make_mini_resnet()
        net, stats = load_custom_model(spec_bytes, npz_bytes, dry_run_tokens=START_TOKENS)
        logits, wdl = net.forward(START_TOKENS)
        self.assertEqual(logits.shape, (1, 8100))
        self.assertEqual(wdl.shape, (1, 3))
        self.assertTrue(np.isfinite(logits).all())
        self.assertTrue(np.isfinite(wdl).all())
        self.assertGreater(stats["parameters"], 10_000)

    def test_transformer_forward(self):
        spec_bytes, npz_bytes = make_mini_transformer()
        net, _ = load_custom_model(spec_bytes, npz_bytes, dry_run_tokens=START_TOKENS)
        logits, wdl = net.forward(START_TOKENS)
        self.assertEqual(logits.shape, (1, 8100))
        self.assertEqual(wdl.shape, (1, 3))
        self.assertTrue(np.isfinite(logits).all())

    def test_rejects_invalid_spec_and_weights(self):
        with self.assertRaises(CustomModelError):
            validate_spec(json.dumps({"version": 2, "layers": [], "outputs": {"policy": "x"}}))

        with self.assertRaises(CustomModelError):
            validate_spec(json.dumps({
                "version": 1,
                "layers": [{"name": "a", "type": "unknown_op", "in": "board"}],
                "outputs": {"policy": "a"},
            }))

        # Policy shape mismatch
        with self.assertRaises(CustomModelError):
            validate_spec(json.dumps({
                "version": 1,
                "layers": [{"name": "f", "type": "flatten", "in": "board"}],
                "outputs": {"policy": "f"},
            }))

        # Negative BatchNorm running_var rejected
        spec_bytes, _ = make_mini_resnet()
        spec = json.loads(spec_bytes)
        bad_spec = json.dumps({
            "version": 1,
            "layers": [
                {"name": "bn", "type": "batch_norm2d", "in": "board", "num_features": 15},
                {"name": "f", "type": "flatten", "in": "bn"},
                {"name": "w", "type": "linear", "in": "f", "in_features": 1350, "out_features": 4096, "bias": False},
                {"name": "p", "type": "linear", "in": "w", "in_features": 4096, "out_features": 8100, "bias": False},
            ],
            "outputs": {"policy": "p"},
        }).encode("utf-8")
        with self.assertRaises(CustomModelError):
            # Exceeds MAX_PARAMETERS (4096 * 8100 alone exceeds 32M)
            validate_spec(bad_spec)

        # Negative running_var with valid parameter count
        small_bn_spec = json.dumps({
            "version": 1,
            "layers": [
                {"name": "bn", "type": "batch_norm2d", "in": "board", "num_features": 15},
                {"name": "hwc", "type": "transpose", "in": "bn", "perm": [1, 2, 0]},
                {"name": "seq", "type": "reshape", "in": "hwc", "shape": [90, 15]},
                {"name": "p", "type": "bilinear_policy", "inputs": ["seq", "seq"]},
            ],
            "outputs": {"policy": "p"},
        }).encode("utf-8")
        bad_npz = build_npz({
            "bn.running_mean": np.zeros(15, dtype="<f4"),
            "bn.running_var": np.full(15, -1.0, dtype="<f4"),
            "bn.weight": np.ones(15, dtype="<f4"),
            "bn.bias": np.zeros(15, dtype="<f4"),
        })
        with self.assertRaises(CustomModelError):
            load_custom_model(small_bn_spec, bad_npz, dry_run_tokens=START_TOKENS)


if __name__ == "__main__":
    unittest.main()
