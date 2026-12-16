"""Convert Xiangqi position or game JSONL to the site's model input format."""

import argparse
import json
from pathlib import Path
import re

from xiangqi_model import START_FEN, encode_fen, move_index
from vendor.xiaozu.rules import RED, Position, move_to_uci, uci_to_move


RESULTS = {"1-0": 1, "1/2-1/2": 0, "0-1": -1}
FEN = re.compile(r"[kabnrehcpKABNREHCP1-9/]+ [wrb] - - [0-9]+ [0-9]+")


def read_position(fen):
    if not isinstance(fen, str) or not FEN.fullmatch(fen):
        raise ValueError("Expected a six-field Xiangqi FEN")
    # The encoder validates rank widths and the presence of both generals.
    encoded = encode_fen(fen)
    return Position(fen), encoded


def make_sample(game_id, pos, fen, move, result, *, encoded=None, ply=None):
    tokens, attacks, black = encoded if encoded is not None else encode_fen(fen)
    legal = pos.legal_moves()
    if pos.outcome(legal) is not None:
        raise ValueError("The position is already terminal")
    legal_moves = sorted(map(move_to_uci, legal))
    if move not in legal_moves:
        raise ValueError(f"Illegal or missing move: {move!r}")
    policy_target = move_index(move, black)
    actor_result = None if result is None else RESULTS[result] * pos.side
    return {
        "game_id": game_id, "ply": ply, "fen": fen, "move": move,
        "turn": "red" if pos.side == RED else "black",
        "tokens": tokens.tolist(), "attacks": attacks.tolist(),
        "legal_moves": legal_moves,
        "legal_ids": [move_index(uci, black) for uci in legal_moves],
        "policy_target": policy_target,
        "wdl_target": None if actor_result is None else [int(actor_result == v) for v in (1, 0, -1)],
    }


def convert(row, mode):
    if not isinstance(row, dict):
        raise ValueError("Expected one JSON object per line")
    game_id = row.get("game_id")
    if not isinstance(game_id, str) or not game_id.strip():
        raise ValueError("game_id must be a nonempty string")
    result = row.get("result")
    if result is not None and (not isinstance(result, str) or result not in RESULTS):
        raise ValueError("result must be 1-0, 1/2-1/2, 0-1, or null")
    if mode == "positions":
        fen, move = row.get("fen"), row.get("move")
        pos, encoded = read_position(fen)
        return [make_sample(game_id, pos, fen, move, result, encoded=encoded)]

    moves = row.get("moves")
    if not isinstance(moves, list) or not moves:
        raise ValueError("moves must be a nonempty list of UCI moves")
    fen = row.get("start_fen", START_FEN)
    pos, encoded = read_position(fen)
    samples = []
    for ply, move in enumerate(moves):
        try:
            samples.append(make_sample(game_id, pos, fen, move, result, encoded=encoded, ply=ply))
        except ValueError as error:
            raise ValueError(f"Move {ply + 1}: {error}") from error
        pos.push(uci_to_move(move))
        encoded, fen = None, pos.fen()
    outcome = pos.outcome()
    if result is not None and outcome is not None and outcome[0] != RESULTS[result]:
        raise ValueError("Recorded result disagrees with the final position")
    return samples


def convert_file(mode, source, target):
    count = 0
    games = set()
    with source.open(encoding="utf-8-sig") as input_file, target.open("x", encoding="utf-8") as output_file:
        try:
            for line_number, line in enumerate(input_file, 1):
                if not line.strip():
                    continue
                try:
                    samples = convert(json.loads(line), mode)
                    if mode == "games":
                        game_id = samples[0]["game_id"]
                        if game_id in games:
                            raise ValueError(f"Duplicate game_id: {game_id!r}")
                        games.add(game_id)
                    for sample in samples:
                        output_file.write(json.dumps(sample, ensure_ascii=False, separators=(",", ":")) + "\n")
                        count += 1
                except ValueError as error:
                    raise ValueError(f"{source}:{line_number}: {error}") from error
            if not count:
                raise ValueError(f"{source}: no samples found")
        except Exception:
            output_file.close()
            target.unlink()
            raise
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("positions", "games"))
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path, help="Path to a new JSONL file")
    args = parser.parse_args()
    try:
        count = convert_file(args.mode, args.source, args.target)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(f"{count} positions written to {args.target}")


if __name__ == "__main__":
    main()
