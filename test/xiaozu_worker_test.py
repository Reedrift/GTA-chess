"""Protocol and archive validation tests: python -B test/xiaozu_worker_test.py."""

import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

import numpy as np


ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "xiaozu-worker.py"
sys.path.insert(0, str(ROOT))
SCHEMA = runpy.run_path(str(WORKER))
START = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1"
BLACK = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/4C2C1/9/RNBAKABNR b - - 1 1"


class WorkerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.models = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.models.cleanup)
        cls.dir = Path(cls.models.name)
        valid = {key: np.zeros(shape, dtype=np.float32) for key, shape in SCHEMA["SHAPES"].items()}
        valid["__config__"] = np.array(json.dumps(SCHEMA["CONFIG"]))
        # b2e2 and b7e7 have the same normalized index. h2e2 is higher but absent from the mask.
        valid["pbias"][1732] = 1
        valid["pbias"][2272] = 2
        np.savez_compressed(cls.dir / "valid.npz", **valid)
        variants = {
            "extra": {"extraneous": np.zeros(1)},
            "shape": {"pos": np.zeros((144, 90), dtype=np.float32)},
            "dtype": {"pos": np.zeros((90, 144), dtype=np.int32)},
            "nonfinite": {"pos": np.full((90, 144), np.nan, dtype=np.float32)},
            "range": {"pos": np.full((90, 144), 101, dtype=np.float32)},
            "wrong_config": {"__config__": np.array(json.dumps({**SCHEMA["CONFIG"], "n_heads": 8}))},
        }
        for name, changes in variants.items():
            np.savez_compressed(cls.dir / f"{name}.npz", **(valid | changes))

    def ask(self, *messages):
        requests = [dict(message, id=i) for i, message in enumerate(messages)]
        result = subprocess.run([sys.executable, "-B", "-u", str(WORKER)],
                                input="\n".join(map(json.dumps, requests)) + "\n",
                                capture_output=True, text=True, check=True, timeout=15)
        replies = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual([reply["id"] for reply in replies], list(range(len(messages))))
        return replies

    def test_legal_mask_both_colors_and_cache_release(self):
        path = str(self.dir / "valid.npz")
        check, absent, load, red, black, release, absent_again = self.ask(
            {"op": "check", "path": path}, {"op": "release", "path": path}, {"op": "load", "path": path},
            {"op": "predict", "path": path, "fen": START, "legal": ["a0a1", "b2e2"]},
            {"op": "predict", "path": path, "fen": BLACK, "legal": ["a9a8", "b7e7"]},
            {"op": "release", "path": path}, {"op": "release", "path": path},
        )
        self.assertEqual(check["sha256"], load["sha256"])
        self.assertEqual(load["bytes"], Path(path).stat().st_size)
        self.assertFalse(absent["released"])
        self.assertEqual(red["move"], "b2e2")
        self.assertEqual(black["move"], "b7e7")
        self.assertTrue(release["released"])
        self.assertFalse(absent_again["released"])

    def test_rejects_invalid_weight_archives_without_stopping_worker(self):
        bad = ("extra", "shape", "dtype", "nonfinite", "range", "wrong_config")
        replies = self.ask(*[{"op": "check", "path": str(self.dir / f"{name}.npz")}
                             for name in (*bad, "missing", "valid")])
        for name, reply in zip(bad, replies):
            self.assertFalse(reply["ok"], name)
            self.assertEqual(reply["code"], "invalid_weights", name)
        self.assertEqual(replies[-2]["code"], "worker_error")
        self.assertTrue(replies[-1]["ok"])

    def test_sampling_uses_temperature_and_canonical_legal_order(self):
        base = {"op": "predict", "path": str(self.dir / "valid.npz"), "fen": START,
                "legal": ["b2e2", "a0a1"]}
        # With logits 0 and 1, the first move's probability at T=0.3 is about 0.03445.
        low, high, reordered, zero, edge, *invalid = self.ask(
            dict(base, roll=0.030), dict(base, roll=0.040),
            dict(base, legal=list(reversed(base["legal"])), roll=0.030),
            dict(base, roll=0), dict(base, roll=np.nextafter(1., 0.)),
            *(dict(base, roll=value) for value in (None, True, -0.1, 1, "0.5", float("nan"))),
        )
        self.assertEqual([r["move"] for r in (low, high, reordered, zero, edge)],
                         ["a0a1", "b2e2", "a0a1", "a0a1", "b2e2"])
        self.assertEqual([r["code"] for r in invalid], ["invalid_request"] * len(invalid))

    @unittest.skipUnless(os.environ.get("CHESS_XIAOZU_TEST_WEIGHTS"), "official NPZ not provided")
    def test_official_weights(self):
        path = os.environ["CHESS_XIAOZU_TEST_WEIGHTS"]
        load, guess = self.ask({"op": "load", "path": path}, {
            "op": "predict", "path": path, "fen": START, "legal": ["b2e2", "h2e2", "a0a1"],
        })
        self.assertEqual(load["sha256"], "8344a8b97e5ea9bc76a5eb25abd01832ba328a8594acafa2026d773e949c4b77")
        self.assertEqual(guess["move"], "h2e2")


if __name__ == "__main__":
    unittest.main()
