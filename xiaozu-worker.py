"""Persistent, single-position Xiaozu-M inference over stdin/stdout JSONL."""

from collections import OrderedDict
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import stat
import struct
import sys
import zipfile
import zlib

# Small serial inference batches are faster without a full BLAS thread pool.
for variable in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[variable] = os.environ.get("CHESS_XIAOZU_THREADS", "1")
sys.dont_write_bytecode = True

import numpy as np

from custom_net import CustomModelError, MAX_CUSTOM_ARCHIVE, MAX_SPEC_BYTES, load_custom_model
from vendor.xiaozu.geometry import encode_position, normalise_move
from vendor.xiaozu.np_infer import NumpyNet
from vendor.xiaozu.rules import Position, uci_to_move


MAX_ARCHIVE = MAX_CUSTOM_ARCHIVE
MAX_HEADER = 512
MAX_CONFIG = 512  # UTF-32 code units in the NPY scalar
MAX_WEIGHT = 100.0
MAX_REQUEST = 16 * 1024
CACHE_SIZE = 4
CACHE_MAX_BYTES = 256 * 1024 * 1024
CONFIG_NAME = "__config__.npy"
START_FEN = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1"
START_TOKENS = encode_position(Position(START_FEN).board, Position(START_FEN).side)[None]
CONFIG = {
    "d_model": 144, "n_layers": 6, "n_heads": 6, "ffn_mult": 4.0,
    "policy_dim": 128, "value_dim": 128, "abs_bias": False, "swiglu": True,
    "dropout": 0.0, "attack_feats": True, "reply_head": False, "value_detach": True,
}
SHAPES = {
    "pos": (90, 144), "pbias": (8100,), "tok.weight": (15, 144),
    "feat.weight": (20, 144), "nf.weight": (144,),
    "pq.weight": (128, 144), "pq.bias": (128,),
    "pk.weight": (128, 144), "pk.bias": (128,),
    "v1.weight": (128, 144), "v1.bias": (128,),
    "v2.weight": (3, 128), "v2.bias": (3,),
}
for block in range(6):
    SHAPES.update({f"blocks.{block}.{name}": shape for name, shape in {
        "rel": (6, 323), "n1.weight": (144,), "qkv.weight": (432, 144),
        "qkv.bias": (432,), "proj.weight": (144, 144), "proj.bias": (144,),
        "n2.weight": (144,), "ff1.weight": (768, 144), "ff1.bias": (768,),
        "ff2.weight": (144, 384), "ff2.bias": (144,),
    }.items()})

MEMBERS = {f"{key}.npy": (key, shape, int(np.prod(shape)) * 4)
           for key, shape in SHAPES.items()}
END_OF_DIRECTORY = struct.Struct("<4s4H2LH")
MOVE = re.compile(r"[a-i][0-9][a-i][0-9]")
FEN = re.compile(r"[kabnrehcpKABNREHCP1-9/]+ [wrb] - - [0-9]{1,9} [0-9]{1,9}")


class InvalidModel(ValueError):
    pass


def no_duplicate_keys(pairs):
    value = dict(pairs)
    if len(value) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return value


def archive_entries(archive, data):
    files = archive.infolist()
    by_name = {member.filename: member for member in files}
    if len(files) != len(by_name) or by_name.keys() != MEMBERS.keys() | {CONFIG_NAME}:
        raise InvalidModel("Unexpected model archive entries")
    for name, member in by_name.items():
        if name != member.orig_filename or member.flag_bits & 1 or member.compress_type not in (
            zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED,
        ):
            raise InvalidModel("Unsupported model archive entry")
        size = member.file_size
        if name == CONFIG_NAME:
            valid_size = 16 <= size <= MAX_CONFIG * 4 + MAX_HEADER + 12
        else:
            payload = MEMBERS[name][2]
            valid_size = payload + 10 < size <= payload + MAX_HEADER + 12
        if not valid_size or not (0 < member.compress_size <= min(len(data), size + 1024)):
            raise InvalidModel("Invalid model archive entry size")
        if member.compress_type == zipfile.ZIP_STORED and member.compress_size != size:
            raise InvalidModel("Invalid stored entry size")
    return by_name


def read_npy(archive, member, expected_shape=None):
    with archive.open(member) as entry:
        version = np.lib.format.read_magic(entry)
        if version == (1, 0):
            read_header = np.lib.format.read_array_header_1_0
        elif version == (2, 0):
            read_header = np.lib.format.read_array_header_2_0
        else:
            raise InvalidModel("Unsupported NPY version")
        shape, fortran, dtype = read_header(entry, max_header_size=MAX_HEADER)
        if fortran:
            raise InvalidModel("Expected row-major tensors")
        if expected_shape is None:
            if shape != () or dtype.kind != "U" or dtype.str[0] != "<" or not (0 < dtype.itemsize <= MAX_CONFIG * 4):
                raise InvalidModel("Invalid model configuration entry")
            expected_shape = ()
            payload = dtype.itemsize
        else:
            if shape != expected_shape or dtype.str != "<f4":
                raise InvalidModel("Incorrect model tensor type or shape")
            payload = MEMBERS[member.filename][2]
        if entry.tell() + payload != member.file_size:
            raise InvalidModel("Incorrect model tensor length")
        raw = entry.read(payload + 1)
        if len(raw) != payload:
            raise InvalidModel("Truncated model entry")
    return np.frombuffer(raw, dtype=dtype).reshape(expected_shape)


def decode_model(data):
    if len(data) < END_OF_DIRECTORY.size:
        raise InvalidModel("Expected an Xiaozu-M NPZ file")
    sig, disk, start_disk, entries, total, directory_size, directory_offset, comment = (
        END_OF_DIRECTORY.unpack_from(data, len(data) - END_OF_DIRECTORY.size)
    )
    expected = len(MEMBERS) + 1
    # Read the declared count before ZipFile allocates entries. No multi-disk, ZIP64 directory, or trailing bytes.
    if (sig, disk, start_disk, entries, total, comment) != (b"PK\x05\x06", 0, 0, expected, expected, 0) or (
        directory_offset + directory_size != len(data) - END_OF_DIRECTORY.size
        or not 46 * expected <= directory_size <= 256 * expected
    ):
        raise InvalidModel("Invalid model archive directory")
    try:
        with zipfile.ZipFile(BytesIO(data), "r") as archive:
            by_name = archive_entries(archive, data)
            config = json.loads(read_npy(archive, by_name[CONFIG_NAME]).item(), object_pairs_hook=no_duplicate_keys)
            if not isinstance(config, dict) or config.keys() != CONFIG.keys() or any(
                type(config[name]) is not type(expected_value) or config[name] != expected_value
                for name, expected_value in CONFIG.items()
            ):
                raise InvalidModel("Expected the official Xiaozu-M architecture")
            weights = {}
            for name, (key, shape, _) in MEMBERS.items():
                tensor = read_npy(archive, by_name[name], shape)
                if not np.isfinite(tensor).all() or tensor.min() < -MAX_WEIGHT or tensor.max() > MAX_WEIGHT:
                    raise InvalidModel("Model tensor has non-finite or out-of-range values")
                weights[key] = tensor
    except InvalidModel:
        raise
    except (zipfile.BadZipFile, zlib.error, RuntimeError, ValueError, EOFError, KeyError,
            OverflowError, RecursionError, struct.error) as error:
        raise InvalidModel("Invalid model archive") from error
    return weights


def signature(info, max_bytes=MAX_ARCHIVE):
    if not stat.S_ISREG(info.st_mode) or not (0 < info.st_size <= max_bytes):
        raise InvalidModel("Invalid model file size or type")
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


class Worker:
    def __init__(self):
        self.models = OrderedDict()

    @staticmethod
    def path(path, strict=True):
        if not isinstance(path, str) or not (0 < len(path) <= 4096) or "\x00" in path:
            raise ValueError("Invalid model path")
        return Path(path).resolve(strict=strict)

    def _read_bounded(self, path_str, max_bytes):
        file_path = self.path(path_str)
        current = signature(file_path.stat(), max_bytes)
        with file_path.open("rb") as file:
            current = signature(os.fstat(file.fileno()), max_bytes)
            data = file.read(max_bytes + 1)
            if len(data) != current[2] or current != signature(os.fstat(file.fileno()), max_bytes):
                raise InvalidModel("Model file changed while reading")
        return file_path, current, data

    def model(self, path, keep, spec_path=None):
        try:
            model_path = self.path(path)
            resolved_spec = self.path(spec_path) if spec_path else None
            w_sig = signature(model_path.stat(), MAX_ARCHIVE)
            s_sig = signature(resolved_spec.stat(), MAX_SPEC_BYTES) if resolved_spec else None
            cache_key = (model_path, resolved_spec)
            current = (w_sig, s_sig)
            entry = self.models.get(cache_key)
            if entry is not None and entry[0] == current:
                self.models.move_to_end(cache_key)
                return entry[1], entry[2]
            self.models.pop(cache_key, None)
            _, w_sig, data = self._read_bounded(path, MAX_ARCHIVE)
            if resolved_spec is not None:
                _, s_sig, spec_data = self._read_bounded(spec_path, MAX_SPEC_BYTES)
            else:
                spec_data = None
            current = (w_sig, s_sig)
        except InvalidModel:
            raise
        except (OSError, RuntimeError) as error:
            raise RuntimeError("Could not read model file") from error

        manifest = None
        if spec_data is not None:
            try:
                manifest = json.loads(spec_data.decode("utf-8"), object_pairs_hook=no_duplicate_keys)
            except (ValueError, RecursionError) as error:
                raise InvalidModel("架构 JSON 格式无效") from error
        legacy = spec_data is None or manifest == {"architecture": "Xiaozu-M"}
        if not legacy:
            try:
                net, stats = load_custom_model(spec_data, data, dry_run_tokens=START_TOKENS if not keep else None)
            except CustomModelError as error:
                raise InvalidModel(str(error)) from error
            metadata = {
                "sha256": sha256(data).hexdigest(),
                "bytes": len(data),
                "spec_bytes": len(spec_data),
                "architecture": "custom-graph-v1",
                **stats,
            }
            if not keep:
                net = None
        else:
            weights = decode_model(data)
            metadata = {"sha256": sha256(data).hexdigest(), "bytes": len(data), "architecture": "Xiaozu-M",
                        "spec_bytes": len(spec_data or b"")}
            net = NumpyNet.from_weights(CONFIG, weights) if keep else None

        if keep:
            self.models[cache_key] = (current, net, metadata)
            while len(self.models) > CACHE_SIZE or (
                len(self.models) > 1
                and sum(item[2].get("bytes", 0) for item in self.models.values()) > CACHE_MAX_BYTES
            ):
                self.models.popitem(last=False)
        return net, metadata

    def call(self, request):
        op = request.get("op")
        if op == "release":
            target = self.path(request.get("path"), strict=False)
            released = False
            for key in [k for k in self.models if k[0] == target]:
                self.models.pop(key, None)
                released = True
            return {"released": released}
        spec_path = request.get("spec_path")
        if spec_path is not None and not isinstance(spec_path, str):
            raise ValueError("Invalid spec path")
        if op in ("check", "load"):
            _, metadata = self.model(request.get("path"), op == "load", spec_path=spec_path)
            return metadata
        if op != "predict":
            raise ValueError("Unknown operation")
        fen, legal = request.get("fen"), request.get("legal")
        if not isinstance(fen, str) or len(fen) > 128 or not FEN.fullmatch(fen):
            raise ValueError("Invalid position FEN")
        if not isinstance(legal, list) or not (0 < len(legal) <= 256) or any(
            not isinstance(move, str) or not MOVE.fullmatch(move) or move[:2] == move[2:]
            for move in legal
        ) or len(set(legal)) != len(legal):
            raise ValueError("Invalid allowed move list")
        if "roll" in request:
            roll = request["roll"]
            if type(roll) not in (int, float) or not 0 <= roll < 1:
                raise ValueError("Invalid sampling roll")
            legal = sorted(legal)
        else:
            roll = None
        try:
            position = Position(fen)
        except (ValueError, KeyError, IndexError) as error:
            raise ValueError("Invalid position FEN") from error
        if position.board.count(1) != 1 or position.board.count(-1) != 1:
            raise ValueError("Position must contain both generals")
        model, _ = self.model(request.get("path"), True, spec_path=spec_path)
        ids = [normalise_move(uci_to_move(move), position.side) for move in legal]
        with np.errstate(over="ignore", invalid="ignore", divide="ignore"):
            logits, wdl = model.forward(encode_position(position.board, position.side)[None])
        if not np.isfinite(logits).all() or not np.isfinite(wdl).all():
            raise InvalidModel("Model returned non-finite scores")
        scores = logits[0, ids]
        if roll is None:
            return {"move": legal[int(np.argmax(scores))]}
        # Subtract before scaling, in float64, so large finite logits cannot overflow.
        scores = scores.astype(np.float64)
        weights = np.exp((scores - scores.max()) / 0.3)
        cumulative = np.cumsum(weights)
        total = cumulative[-1]
        target = min(roll * total, np.nextafter(total, 0))
        return {"move": legal[int(np.searchsorted(cumulative, target, side="right"))]}


def main():
    worker = Worker()
    stream = sys.stdin.buffer
    while raw := stream.readline(MAX_REQUEST + 1):
        reply = {"id": None, "ok": False}
        try:
            if len(raw) > MAX_REQUEST:
                while raw and not raw.endswith(b"\n"):
                    raw = stream.readline(MAX_REQUEST + 1)
                raise ValueError("Request too large")
            request = json.loads(raw, object_pairs_hook=no_duplicate_keys)
            if not isinstance(request, dict):
                raise ValueError("Expected an object")
            request_id = request.get("id")
            if not (type(request_id) is int or isinstance(request_id, str) and len(request_id) <= 128):
                raise ValueError("Invalid request ID")
            reply["id"] = request_id
            reply.update(worker.call(request), ok=True)
        except InvalidModel as error:
            reply.update(error=str(error), code="invalid_weights")
        except (ValueError, RecursionError) as error:
            reply.update(error=str(error)[:300], code="invalid_request")
        except Exception as error:
            print(f"Xiaozu worker: {type(error).__name__}", file=sys.stderr, flush=True)
            reply.update(error="Model worker could not complete the request", code="worker_error")
        print(json.dumps(reply, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
