"""Verify the bundled examples, model interface, and weight export."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

import torch

from prepare_data import convert_file
from xiangqi_model import XiangqiModel, check_weights, export_weights, verify_export


def read_jsonl(path):
    with path.open(encoding="utf-8") as file:
        return [json.loads(line) for line in file]


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def main():
    examples = Path(__file__).resolve().parent / "examples"
    torch.set_num_threads(min(2, torch.get_num_threads()))
    with TemporaryDirectory() as directory:
        directory = Path(directory)
        positions = directory / "positions.jsonl"
        games = directory / "games.jsonl"
        require(convert_file("positions", examples / "positions.jsonl", positions) == 6, "Position count")
        require(convert_file("games", examples / "games.jsonl", games) == 10, "Move count")
        rows, replay = read_jsonl(positions), read_jsonl(games)
        black, red = rows[:2]
        require(black["legal_moves"] == ["a7e7", "e9d9", "e9f9"], "Black legal moves")
        require(black["legal_ids"] == [1642, 363, 365] and black["policy_target"] == 1642, "Black policy IDs")
        require(red["policy_target"] == 2272 and red["turn"] == "red", "Red policy ID")
        require(len(black["tokens"]) == 90 and len(black["attacks"]) == 90, "Input size")
        require({i: v for i, v in enumerate(black["tokens"]) if v} == {4: 1, 18: 5, 40: 12, 85: 8},
                "Black piece layout")
        require(black["attacks"][22] == [1, 1, 4, 4], "Attack feature order")
        require([row["wdl_target"] for row in replay[-4:]] == [[0, 0, 1], [1, 0, 0]] * 2, "WDL order")
        require(red["wdl_target"] is None and black["wdl_target"] is None, "Unknown WDL")
        for position, from_game in zip(rows[2:], replay[-4:]):
            require(position == dict(from_game, ply=None), "Position and game conversion disagree")

        model = XiangqiModel().eval()
        tokens = torch.tensor([row["tokens"] for row in rows[:2]], dtype=torch.long)
        attacks = torch.tensor([row["attacks"] for row in rows[:2]], dtype=torch.long)
        with torch.inference_mode():
            policy, wdl = model(tokens, attacks)
        require(policy.shape == (2, 8100) and wdl.shape == (2, 3), "Output shape")
        require(torch.isfinite(policy).all() and torch.isfinite(wdl).all(), "Non-finite output")
        weights = directory / "interface-check.npz"
        export_weights(model, weights)
        check_weights(weights)
        verify_export(model, weights)
    print("OK: 6 positions, 10 recorded plies, policy/WDL shapes and NPZ round-trip.")


if __name__ == "__main__":
    main()
