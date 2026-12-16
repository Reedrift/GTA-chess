"""Safe, declarative custom neural network graph validator and NumPy inference engine.

Supports custom Xiangqi policy/value networks defined by a JSON specification
(`custom-graph-v1`) paired with a float32 `.npz` weight archive (<= 10 MiB).
No arbitrary code execution or pickle deserialization is permitted.
"""

from __future__ import annotations

from io import BytesIO
import json
import math
import re
import struct
import zipfile
import zlib

import numpy as np

from vendor.xiaozu.geometry import NFEAT_CLASSES, NSQ, NTOKENS
from vendor.xiaozu.np_infer import NumpyAttackFeatures, _gelu


MAX_CUSTOM_ARCHIVE = 10 * 1024 * 1024  # 10 MiB
MAX_SPEC_BYTES = 256 * 1024            # 256 KiB
MAX_HEADER = 512
MAX_WEIGHT = 100.0
MAX_LAYERS = 256
MAX_TENSORS = 512
MAX_PARAMETERS = 2_500_000
MAX_ACTIVATION_ELEMENTS = 262_144
MAX_MACS = 250_000_000

NODE_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_.-]{0,63}$")
END_OF_DIRECTORY = struct.Struct("<4s4H2LH")

BUILTIN_INPUTS = {
    "board": ((15, 10, 9), "float"),
    "attack_planes": ((20, 10, 9), "float"),
    "board_35": ((35, 10, 9), "float"),
    "tokens": ((90,), "int"),
    "attack_feats": ((90, 4), "int"),
}


class CustomModelError(ValueError):
    """Raised when a custom architecture spec or weight archive is invalid."""


def _no_duplicate_keys(pairs):
    value = dict(pairs)
    if len(value) != len(pairs):
        raise CustomModelError("JSON 中存在重复键")
    return value


def _req_int(obj, key, low, high, default=None):
    val = obj.get(key, default)
    if type(val) is not int or not (low <= val <= high):
        raise CustomModelError(f"参数 {key} 必须为 [{low}, {high}] 范围内的整数")
    return val


def _req_float(obj, key, low, high, default=None):
    val = obj.get(key, default)
    if type(val) not in (int, float) or not math.isfinite(val) or not (low <= float(val) <= high):
        raise CustomModelError(f"参数 {key} 必须为 [{low}, {high}] 范围内的数值")
    return float(val)


def _req_bool(obj, key, default):
    val = obj.get(key, default)
    if type(val) is not bool:
        raise CustomModelError(f"参数 {key} 必须为布尔值")
    return val


def _broadcast_shape(a, b):
    try:
        return tuple(np.broadcast_shapes(a, b))
    except ValueError as error:
        raise CustomModelError(f"张量形状 {list(a)} 与 {list(b)} 无法广播") from error


def _prod(shape):
    n = 1
    for dim in shape:
        n *= dim
    return n


def _check_activation(name, shape):
    if not shape or any(type(d) is not int or d <= 0 for d in shape):
        raise CustomModelError(f"层 {name} 输出形状无效：{list(shape)}")
    if _prod(shape) > MAX_ACTIVATION_ELEMENTS:
        raise CustomModelError(f"层 {name} 输出元素数超过上限 ({MAX_ACTIVATION_ELEMENTS})")


def _parse_pair(obj, key, low, high, default):
    val = obj.get(key, default)
    if type(val) is int:
        if not (low <= val <= high):
            raise CustomModelError(f"参数 {key} 必须在 [{low}, {high}] 之间")
        return val, val
    if isinstance(val, list) and len(val) == 2 and all(type(x) is int and low <= x <= high for x in val):
        return val[0], val[1]
    raise CustomModelError(f"参数 {key} 必须为整数或长度为 2 的整数数组")


def validate_spec(raw_spec):
    """Parse, statically type-check, and bound-check a custom-graph-v1 JSON spec.

    Returns (compiled_spec, required_tensors, stats) where required_tensors maps
    weight_key -> (shape_tuple, kind) with kind in ('float', 'nonneg').
    """
    if isinstance(raw_spec, (bytes, bytearray)):
        if not (0 < len(raw_spec) <= MAX_SPEC_BYTES):
            raise CustomModelError("架构 JSON 文件不能为空且不能超过 256 KiB")
        try:
            text = raw_spec.decode("utf-8")
        except UnicodeDecodeError as error:
            raise CustomModelError("架构 JSON 必须是 UTF-8 编码") from error
    elif isinstance(raw_spec, str):
        encoded = raw_spec.encode("utf-8")
        if not (0 < len(encoded) <= MAX_SPEC_BYTES):
            raise CustomModelError("架构 JSON 不能为空且不能超过 256 KiB")
        text = raw_spec
    else:
        raise CustomModelError("架构定义必须是 JSON 文本")

    try:
        spec = json.loads(text, object_pairs_hook=_no_duplicate_keys)
    except CustomModelError:
        raise
    except (ValueError, RecursionError) as error:
        raise CustomModelError(f"架构 JSON 语法错误：{error}") from error

    if not isinstance(spec, dict):
        raise CustomModelError("架构 JSON 顶层必须是对象")
    if spec.get("version") != 1:
        raise CustomModelError("架构 JSON 的 version 必须为 1")

    layers_raw = spec.get("layers")
    if not isinstance(layers_raw, list) or not (1 <= len(layers_raw) <= MAX_LAYERS):
        raise CustomModelError(f"layers 必须是包含 1 至 {MAX_LAYERS} 个层的数组")

    outputs = spec.get("outputs")
    if not isinstance(outputs, dict) or not isinstance(outputs.get("policy"), str):
        raise CustomModelError("outputs.policy 必须指定策略输出节点名")
    policy_out = outputs["policy"]
    value_out = outputs.get("value")
    if value_out is not None and not isinstance(value_out, str):
        raise CustomModelError("outputs.value 必须为节点名字符串或省略")

    nodes = dict(BUILTIN_INPUTS)
    required_tensors = {}
    compiled_layers = []
    total_params = 0
    total_macs = 0
    used_inputs = set()

    def add_tensor(key, shape, kind="float"):
        nonlocal total_params
        if not isinstance(key, str) or not (1 <= len(key) <= 128) or "/" in key or "\\" in key or "\x00" in key:
            raise CustomModelError(f"权重键名无效：{key!r}")
        if key in required_tensors:
            raise CustomModelError(f"重复声明权重键名：{key}")
        if len(required_tensors) >= MAX_TENSORS:
            raise CustomModelError(f"权重张量数量超过上限 ({MAX_TENSORS})")
        size = _prod(shape)
        total_params += size
        if total_params > MAX_PARAMETERS:
            raise CustomModelError(f"总参数量超过上限 ({MAX_PARAMETERS:,})")
        required_tensors[key] = (tuple(shape), kind)

    def get_input(layer, key="in", expected_kind="float"):
        ref = layer.get(key)
        if not isinstance(ref, str) or ref not in nodes:
            raise CustomModelError(f"层 {layer.get('name')} 引用了未定义的输入节点：{ref!r}")
        shape, kind = nodes[ref]
        if expected_kind is not None and kind != expected_kind:
            raise CustomModelError(f"层 {layer.get('name')} 需要 {expected_kind} 类型输入，但 {ref} 是 {kind}")
        if ref in BUILTIN_INPUTS:
            used_inputs.add(ref)
        return ref, shape, kind

    def get_inputs_list(layer, min_len=2, max_len=8, expected_kind="float"):
        refs = layer.get("inputs")
        if not isinstance(refs, list) or not (min_len <= len(refs) <= max_len):
            raise CustomModelError(f"层 {layer.get('name')} 的 inputs 必须是长度为 {min_len}..{max_len} 的数组")
        result = []
        for ref in refs:
            if not isinstance(ref, str) or ref not in nodes:
                raise CustomModelError(f"层 {layer.get('name')} 引用了未定义的输入节点：{ref!r}")
            shape, kind = nodes[ref]
            if expected_kind is not None and kind != expected_kind:
                raise CustomModelError(f"层 {layer.get('name')} 需要 {expected_kind} 输入，但 {ref} 是 {kind}")
            if ref in BUILTIN_INPUTS:
                used_inputs.add(ref)
            result.append((ref, shape, kind))
        return result

    for idx, layer in enumerate(layers_raw):
        if not isinstance(layer, dict):
            raise CustomModelError(f"layers[{idx}] 必须是对象")
        name = layer.get("name")
        op = layer.get("type")
        if not isinstance(name, str) or not NODE_NAME.fullmatch(name):
            raise CustomModelError(f"layers[{idx}].name 名称无效（仅限字母/数字/_.- 且不超过 64 字符）")
        if name in nodes:
            raise CustomModelError(f"节点名称重复或与内置输入冲突：{name}")
        if not isinstance(op, str):
            raise CustomModelError(f"层 {name} 缺少 type")

        prefix = layer.get("weight_prefix", name)
        if not isinstance(prefix, str) or not (1 <= len(prefix) <= 96) or "/" in prefix or "\\" in prefix:
            raise CustomModelError(f"层 {name} 的 weight_prefix 无效")

        entry = {"name": name, "type": op}

        if op == "embedding":
            ref, in_shape, _ = get_input(layer, "in", "int")
            num_emb = _req_int(layer, "num_embeddings", 1, 65536)
            dim = _req_int(layer, "dim", 1, 512)
            offsets = layer.get("offsets")
            reduce_op = layer.get("reduce")
            if len(in_shape) == 1:
                if offsets is not None or reduce_op is not None:
                    raise CustomModelError(f"层 {name}: 1D embedding 不支持 offsets 或 reduce")
                out_shape = (in_shape[0], dim)
            elif len(in_shape) == 2:
                if offsets is not None:
                    if not isinstance(offsets, list) or len(offsets) != in_shape[1] or not all(
                        type(x) is int and 0 <= x < num_emb for x in offsets
                    ):
                        raise CustomModelError(f"层 {name}: offsets 必须是长度为 {in_shape[1]} 的合法偏移数组")
                if reduce_op not in (None, "sum", "mean"):
                    raise CustomModelError(f"层 {name}: reduce 只能为 'sum'、'mean' 或省略")
                out_shape = (in_shape[0], dim) if reduce_op else (in_shape[0], in_shape[1], dim)
            else:
                raise CustomModelError(f"层 {name}: embedding 仅支持 1D 或 2D 整数输入")
            w_key = f"{prefix}.weight"
            add_tensor(w_key, (num_emb, dim))
            entry.update(in_ref=ref, num_embeddings=num_emb, dim=dim, offsets=offsets, reduce=reduce_op, w_key=w_key)

        elif op == "add_param":
            ref, in_shape, _ = get_input(layer, "in", "float")
            p_shape = layer.get("shape")
            if not isinstance(p_shape, list) or not p_shape or not all(type(d) is int and 1 <= d <= 16384 for d in p_shape):
                raise CustomModelError(f"层 {name}: shape 必须是正整数数组")
            p_shape = tuple(p_shape)
            out_shape = _broadcast_shape(in_shape, p_shape)
            add_tensor(prefix, p_shape)
            entry.update(in_ref=ref, w_key=prefix)

        elif op == "linear":
            ref, in_shape, _ = get_input(layer, "in", "float")
            in_f = _req_int(layer, "in_features", 1, 16384)
            out_f = _req_int(layer, "out_features", 1, 16384)
            use_bias = _req_bool(layer, "bias", True)
            if in_shape[-1] != in_f:
                raise CustomModelError(f"层 {name}: linear 输入末维应为 {in_f}，实际为 {in_shape[-1]}")
            out_shape = (*in_shape[:-1], out_f)
            w_key = f"{prefix}.weight"
            b_key = f"{prefix}.bias" if use_bias else None
            add_tensor(w_key, (out_f, in_f))
            if b_key:
                add_tensor(b_key, (out_f,))
            total_macs += _prod(in_shape[:-1]) * in_f * out_f
            entry.update(in_ref=ref, w_key=w_key, b_key=b_key)

        elif op == "conv2d":
            ref, in_shape, _ = get_input(layer, "in", "float")
            if len(in_shape) != 3:
                raise CustomModelError(f"层 {name}: conv2d 输入必须是 3D (C, H, W)，实际为 {list(in_shape)}")
            c_in, h_in, w_in = in_shape
            in_ch = _req_int(layer, "in_channels", 1, 512)
            out_ch = _req_int(layer, "out_channels", 1, 512)
            kh, kw = _parse_pair(layer, "kernel_size", 1, 5, 3)
            sh, sw = _parse_pair(layer, "stride", 1, 2, 1)
            ph, pw = _parse_pair(layer, "padding", 0, 2, [kh // 2, kw // 2])
            groups = _req_int(layer, "groups", 1, 512, 1)
            use_bias = _req_bool(layer, "bias", True)
            if c_in != in_ch:
                raise CustomModelError(f"层 {name}: conv2d 输入通道应为 {in_ch}，实际为 {c_in}")
            if in_ch % groups != 0 or out_ch % groups != 0:
                raise CustomModelError(f"层 {name}: in_channels 和 out_channels 必须能被 groups 整除")
            h_out = (h_in + 2 * ph - kh) // sh + 1
            w_out = (w_in + 2 * pw - kw) // sw + 1
            if h_out <= 0 or w_out <= 0:
                raise CustomModelError(f"层 {name}: conv2d 输出空间尺寸无效 ({h_out}×{w_out})")
            out_shape = (out_ch, h_out, w_out)
            w_key = f"{prefix}.weight"
            b_key = f"{prefix}.bias" if use_bias else None
            add_tensor(w_key, (out_ch, in_ch // groups, kh, kw))
            if b_key:
                add_tensor(b_key, (out_ch,))
            total_macs += out_ch * h_out * w_out * (in_ch // groups) * kh * kw
            entry.update(
                in_ref=ref, in_channels=in_ch, out_channels=out_ch,
                kernel_size=(kh, kw), stride=(sh, sw), padding=(ph, pw),
                groups=groups, w_key=w_key, b_key=b_key,
            )

        elif op == "batch_norm2d":
            ref, in_shape, _ = get_input(layer, "in", "float")
            if len(in_shape) != 3:
                raise CustomModelError(f"层 {name}: batch_norm2d 输入必须是 3D (C, H, W)")
            num_f = _req_int(layer, "num_features", 1, 512)
            eps = _req_float(layer, "eps", 1e-12, 1.0, 1e-5)
            affine = _req_bool(layer, "affine", True)
            if in_shape[0] != num_f:
                raise CustomModelError(f"层 {name}: batch_norm2d 通道数应为 {num_f}，实际为 {in_shape[0]}")
            rm_key, rv_key = f"{prefix}.running_mean", f"{prefix}.running_var"
            add_tensor(rm_key, (num_f,))
            add_tensor(rv_key, (num_f,), kind="nonneg")
            w_key = f"{prefix}.weight" if affine else None
            b_key = f"{prefix}.bias" if affine else None
            if affine:
                add_tensor(w_key, (num_f,))
                add_tensor(b_key, (num_f,))
            out_shape = in_shape
            total_macs += _prod(in_shape)
            entry.update(in_ref=ref, eps=eps, rm_key=rm_key, rv_key=rv_key, w_key=w_key, b_key=b_key)

        elif op == "layer_norm":
            ref, in_shape, _ = get_input(layer, "in", "float")
            dim = _req_int(layer, "normalized_shape", 1, 16384)
            eps = _req_float(layer, "eps", 1e-12, 1.0, 1e-5)
            affine = _req_bool(layer, "affine", True)
            if in_shape[-1] != dim:
                raise CustomModelError(f"层 {name}: layer_norm 输入末维应为 {dim}，实际为 {in_shape[-1]}")
            w_key = f"{prefix}.weight" if affine else None
            b_key = f"{prefix}.bias" if affine else None
            if affine:
                add_tensor(w_key, (dim,))
                add_tensor(b_key, (dim,))
            out_shape = in_shape
            total_macs += _prod(in_shape) * 2
            entry.update(in_ref=ref, eps=eps, w_key=w_key, b_key=b_key)

        elif op == "rms_norm":
            ref, in_shape, _ = get_input(layer, "in", "float")
            dim = _req_int(layer, "dim", 1, 16384)
            eps = _req_float(layer, "eps", 1e-12, 1.0, 1.1920929e-7)
            if in_shape[-1] != dim:
                raise CustomModelError(f"层 {name}: rms_norm 输入末维应为 {dim}，实际为 {in_shape[-1]}")
            w_key = f"{prefix}.weight"
            add_tensor(w_key, (dim,))
            out_shape = in_shape
            total_macs += _prod(in_shape) * 2
            entry.update(in_ref=ref, eps=eps, w_key=w_key)

        elif op == "self_attention":
            ref, in_shape, _ = get_input(layer, "in", "float")
            if len(in_shape) != 2 or not (1 <= in_shape[0] <= 90):
                raise CustomModelError(f"层 {name}: self_attention 输入必须是 2D (T, D) 且 T <= 90")
            seq_len, in_dim = in_shape
            dim = _req_int(layer, "dim", 4, 512)
            heads = _req_int(layer, "num_heads", 1, 16)
            use_bias = _req_bool(layer, "bias", True)
            rel_bias = _req_bool(layer, "rel_pos_bias", False)
            if in_dim != dim or dim % heads != 0:
                raise CustomModelError(f"层 {name}: dim={dim} 必须匹配输入末维 {in_dim} 且能被 num_heads={heads} 整除")
            if rel_bias and seq_len != 90:
                raise CustomModelError(f"层 {name}: rel_pos_bias 仅支持 T=90 棋盘序列")
            qkv_w = f"{prefix}.qkv.weight"
            qkv_b = f"{prefix}.qkv.bias" if use_bias else None
            proj_w = f"{prefix}.proj.weight"
            proj_b = f"{prefix}.proj.bias" if use_bias else None
            rel_w = f"{prefix}.rel" if rel_bias else None
            add_tensor(qkv_w, (3 * dim, dim))
            if qkv_b:
                add_tensor(qkv_b, (3 * dim,))
            add_tensor(proj_w, (dim, dim))
            if proj_b:
                add_tensor(proj_b, (dim,))
            if rel_w:
                add_tensor(rel_w, (heads, 323))
            out_shape = (seq_len, dim)
            total_macs += 4 * seq_len * dim * dim + 2 * seq_len * seq_len * dim
            entry.update(
                in_ref=ref, dim=dim, num_heads=heads,
                qkv_w=qkv_w, qkv_b=qkv_b, proj_w=proj_w, proj_b=proj_b, rel_w=rel_w,
            )

        elif op == "bilinear_policy":
            items = get_inputs_list(layer, 2, 2, "float")
            (q_ref, q_shape, _), (k_ref, k_shape, _) = items
            if len(q_shape) != 2 or q_shape != k_shape or q_shape[0] != 90:
                raise CustomModelError(f"层 {name}: bilinear_policy 需要两个同形状 (90, D) 输入")
            scale = _req_float(layer, "scale", 1e-6, 100.0, q_shape[1] ** -0.5)
            out_shape = (8100,)
            total_macs += 90 * 90 * q_shape[1]
            entry.update(q_ref=q_ref, k_ref=k_ref, scale=scale)

        elif op in ("relu", "gelu", "silu", "sigmoid", "tanh"):
            ref, in_shape, _ = get_input(layer, "in", "float")
            out_shape = in_shape
            entry.update(in_ref=ref)

        elif op == "leaky_relu":
            ref, in_shape, _ = get_input(layer, "in", "float")
            slope = _req_float(layer, "slope", 0.0, 1.0, 0.01)
            out_shape = in_shape
            entry.update(in_ref=ref, slope=slope)

        elif op == "swiglu":
            ref, in_shape, _ = get_input(layer, "in", "float")
            if in_shape[-1] < 2 or in_shape[-1] % 2 != 0:
                raise CustomModelError(f"层 {name}: swiglu 输入末维必须为正偶数")
            out_shape = (*in_shape[:-1], in_shape[-1] // 2)
            entry.update(in_ref=ref)

        elif op == "add":
            items = get_inputs_list(layer, 2, 8, "float")
            out_shape = items[0][1]
            for _, s, _ in items[1:]:
                out_shape = _broadcast_shape(out_shape, s)
            entry.update(in_refs=[ref for ref, _, _ in items])

        elif op == "mul":
            items = get_inputs_list(layer, 2, 2, "float")
            out_shape = _broadcast_shape(items[0][1], items[1][1])
            entry.update(in_refs=[items[0][0], items[1][0]])

        elif op == "concat":
            items = get_inputs_list(layer, 2, 8, "float")
            ndim = len(items[0][1])
            axis = _req_int(layer, "axis", -ndim, ndim - 1, 0)
            axis = axis if axis >= 0 else ndim + axis
            base = list(items[0][1])
            for _, s, _ in items[1:]:
                if len(s) != ndim or any(s[i] != base[i] for i in range(ndim) if i != axis):
                    raise CustomModelError(f"层 {name}: concat 沿 axis={axis} 拼接时其余维度必须一致")
                base[axis] += s[axis]
            out_shape = tuple(base)
            entry.update(in_refs=[ref for ref, _, _ in items], axis=axis)

        elif op == "reshape":
            ref, in_shape, kind = get_input(layer, "in", None)
            target = layer.get("shape")
            if not isinstance(target, list) or not (1 <= len(target) <= 4):
                raise CustomModelError(f"层 {name}: reshape.shape 必须是长度 1..4 的整数数组")
            total_in = _prod(in_shape)
            neg_idx = None
            known = 1
            resolved = []
            for i, d in enumerate(target):
                if type(d) is not int or d == 0 or d < -1 or d > MAX_ACTIVATION_ELEMENTS:
                    raise CustomModelError(f"层 {name}: reshape.shape 元素无效：{d!r}")
                if d == -1:
                    if neg_idx is not None:
                        raise CustomModelError(f"层 {name}: reshape.shape 最多允许一个 -1")
                    neg_idx = i
                    resolved.append(-1)
                else:
                    known *= d
                    resolved.append(d)
            if neg_idx is not None:
                if total_in % known != 0:
                    raise CustomModelError(f"层 {name}: 无法将元素数 {total_in} reshape 为 {target}")
                resolved[neg_idx] = total_in // known
            elif known != total_in:
                raise CustomModelError(f"层 {name}: reshape 元素总数不匹配 ({total_in} != {known})")
            out_shape = tuple(resolved)
            entry.update(in_ref=ref, shape=out_shape)
            _check_activation(name, out_shape)
            nodes[name] = (out_shape, kind)
            compiled_layers.append(entry)
            continue

        elif op == "transpose":
            ref, in_shape, kind = get_input(layer, "in", None)
            perm = layer.get("perm")
            ndim = len(in_shape)
            if not isinstance(perm, list) or len(perm) != ndim or sorted(perm) != list(range(ndim)):
                raise CustomModelError(f"层 {name}: transpose.perm 必须是 0..{ndim - 1} 的排列")
            out_shape = tuple(in_shape[p] for p in perm)
            entry.update(in_ref=ref, perm=tuple(perm))
            _check_activation(name, out_shape)
            nodes[name] = (out_shape, kind)
            compiled_layers.append(entry)
            continue

        elif op == "flatten":
            ref, in_shape, kind = get_input(layer, "in", None)
            start_dim = _req_int(layer, "start_dim", 0, len(in_shape) - 1, 0)
            out_shape = (*in_shape[:start_dim], _prod(in_shape[start_dim:]))
            entry.update(in_ref=ref, shape=out_shape)
            _check_activation(name, out_shape)
            nodes[name] = (out_shape, kind)
            compiled_layers.append(entry)
            continue

        elif op in ("global_avg_pool", "global_max_pool"):
            ref, in_shape, _ = get_input(layer, "in", "float")
            keepdims = _req_bool(layer, "keepdims", False)
            if len(in_shape) == 3:
                axes = (1, 2)
                out_shape = (in_shape[0], 1, 1) if keepdims else (in_shape[0],)
            elif len(in_shape) == 2:
                axes = (0,)
                out_shape = (1, in_shape[1]) if keepdims else (in_shape[1],)
            else:
                raise CustomModelError(f"层 {name}: {op} 仅支持 2D (T, D) 或 3D (C, H, W) 输入")
            entry.update(in_ref=ref, axes=axes, keepdims=keepdims)

        else:
            raise CustomModelError(f"层 {name} 使用了不支持的算子类型：{op}")

        if total_macs > MAX_MACS:
            raise CustomModelError(f"模型单次前向计算量超过上限 ({MAX_MACS:,} MACs)")
        _check_activation(name, out_shape)
        nodes[name] = (out_shape, "float")
        compiled_layers.append(entry)

    if policy_out not in nodes:
        raise CustomModelError(f"outputs.policy 引用的节点不存在：{policy_out}")
    p_shape, p_kind = nodes[policy_out]
    if p_kind != "float" or p_shape not in ((8100,), (90, 90)):
        raise CustomModelError(f"outputs.policy 输出形状必须为 [8100] 或 [90, 90]，实际为 {list(p_shape)}")

    if value_out is not None:
        if value_out not in nodes:
            raise CustomModelError(f"outputs.value 引用的节点不存在：{value_out}")
        v_shape, v_kind = nodes[value_out]
        if v_kind != "float" or v_shape not in ((3,), (1,)):
            raise CustomModelError(f"outputs.value 输出形状必须为 [3] 或 [1]，实际为 {list(v_shape)}")

    compiled = {
        "version": 1,
        "layers": compiled_layers,
        "policy_out": policy_out,
        "value_out": value_out,
        "uses_attacks": bool(used_inputs & {"attack_planes", "board_35", "attack_feats"}),
        "used_inputs": sorted(used_inputs),
    }
    stats = {
        "parameters": total_params,
        "macs": total_macs,
        "layers": len(compiled_layers),
        "tensors": len(required_tensors),
    }
    return compiled, required_tensors, stats


def _read_custom_npy(archive, member, expected_shape, kind):
    with archive.open(member) as entry:
        version = np.lib.format.read_magic(entry)
        if version == (1, 0):
            read_header = np.lib.format.read_array_header_1_0
        elif version == (2, 0):
            read_header = np.lib.format.read_array_header_2_0
        else:
            raise CustomModelError("不支持的 NPY 文件版本")
        shape, fortran, dtype = read_header(entry, max_header_size=MAX_HEADER)
        if fortran:
            raise CustomModelError(f"权重 {member.filename} 必须为行优先 (C-contiguous)")
        if shape != expected_shape or dtype.str != "<f4":
            raise CustomModelError(
                f"权重 {member.filename[:-4]} 类型或形状不符：期望 float32 {list(expected_shape)}，实际 {dtype} {list(shape)}"
            )
        payload = _prod(expected_shape) * 4
        if entry.tell() + payload != member.file_size:
            raise CustomModelError(f"权重 {member.filename[:-4]} 长度异常")
        raw = entry.read(payload + 1)
        if len(raw) != payload:
            raise CustomModelError(f"权重 {member.filename[:-4]} 数据截断")
    tensor = np.frombuffer(raw, dtype=dtype).reshape(expected_shape)
    if not np.isfinite(tensor).all() or float(tensor.min()) < -MAX_WEIGHT or float(tensor.max()) > MAX_WEIGHT:
        raise CustomModelError(f"权重 {member.filename[:-4]} 包含 NaN/Inf 或超出 [-{int(MAX_WEIGHT)}, {int(MAX_WEIGHT)}]")
    if kind == "nonneg" and float(tensor.min()) < 0.0:
        raise CustomModelError(f"权重 {member.filename[:-4]} 不能包含负数")
    return tensor.copy()


def decode_custom_weights(data, required_tensors):
    """Strictly validate and load all required float32 tensors from an NPZ archive."""
    if not (END_OF_DIRECTORY.size < len(data) <= MAX_CUSTOM_ARCHIVE):
        raise CustomModelError("权重 .npz 文件大小无效（必须非空且不超过 10 MiB）")
    sig, disk, start_disk, entries, total, directory_size, directory_offset, comment = (
        END_OF_DIRECTORY.unpack_from(data, len(data) - END_OF_DIRECTORY.size)
    )
    if (sig, disk, start_disk, comment) != (b"PK\x05\x06", 0, 0, 0) or entries != total or not (
        1 <= entries <= MAX_TENSORS * 2
    ) or directory_offset + directory_size != len(data) - END_OF_DIRECTORY.size:
        raise CustomModelError("无效的 .npz 压缩包目录结构")

    try:
        with zipfile.ZipFile(BytesIO(data), "r") as archive:
            files = archive.infolist()
            by_name = {m.filename: m for m in files}
            if len(files) != len(by_name):
                raise CustomModelError(".npz 压缩包包含重复条目")

            expected_files = {f"{key}.npy": (key, shape, kind) for key, (shape, kind) in required_tensors.items()}
            missing = [key for fname, (key, _, _) in expected_files.items() if fname not in by_name]
            if missing:
                preview = ", ".join(missing[:3])
                raise CustomModelError(f"权重文件缺少必需张量：{preview}")

            extra = [
                fname for fname in by_name
                if fname not in expected_files and not fname.endswith(".num_batches_tracked.npy")
            ]
            if extra:
                preview = ", ".join(x[:-4] if x.endswith(".npy") else x for x in extra[:3])
                raise CustomModelError(f"权重文件包含架构未声明的多余张量：{preview}")

            weights = {}
            for fname, (key, shape, kind) in expected_files.items():
                member = by_name[fname]
                if fname != member.orig_filename or member.flag_bits & 1 or member.compress_type not in (
                    zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED,
                ):
                    raise CustomModelError(f"权重条目 {key} 使用了不支持的压缩或加密格式")
                payload = _prod(shape) * 4
                size = member.file_size
                if not (payload + 10 < size <= payload + MAX_HEADER + 12):
                    raise CustomModelError(f"权重条目 {key} 字节数与形状 {list(shape)} 不符")
                if not (0 < member.compress_size <= min(len(data), size + 1024)):
                    raise CustomModelError(f"权重条目 {key} 压缩体积异常")
                if member.compress_type == zipfile.ZIP_STORED and member.compress_size != size:
                    raise CustomModelError(f"权重条目 {key} 存储体积异常")
                weights[key] = _read_custom_npy(archive, member, shape, kind)
    except CustomModelError:
        raise
    except (zipfile.BadZipFile, zlib.error, RuntimeError, ValueError, EOFError, KeyError,
            OverflowError, RecursionError, struct.error) as error:
        raise CustomModelError("无法解析 .npz 权重文件") from error
    return weights


def _conv2d_np(x, weight, bias, stride, padding, groups):
    """Fast single-sample 2D convolution using sliding_window_view + BLAS matmul."""
    c_in, h_in, w_in = x.shape
    c_out, c_per_g, kh, kw = weight.shape
    sh, sw = stride
    ph, pw = padding
    if ph or pw:
        x = np.pad(x, ((0, 0), (ph, ph), (pw, pw)), mode="constant")
    # windows: (c_in, h_out, w_out, kh, kw)
    windows = np.lib.stride_tricks.sliding_window_view(x, (kh, kw), axis=(1, 2))[:, ::sh, ::sw]
    h_out, w_out = windows.shape[1], windows.shape[2]
    if groups == 1:
        # (c_in * kh * kw, h_out * w_out)
        cols = windows.transpose(0, 3, 4, 1, 2).reshape(c_in * kh * kw, h_out * w_out)
        w_mat = weight.reshape(c_out, c_in * kh * kw)
        out = (w_mat @ cols).reshape(c_out, h_out, w_out)
    else:
        c_out_g = c_out // groups
        out = np.empty((c_out, h_out, w_out), dtype=np.float32)
        for g in range(groups):
            wg = windows[g * c_per_g:(g + 1) * c_per_g].transpose(0, 3, 4, 1, 2).reshape(
                c_per_g * kh * kw, h_out * w_out
            )
            wm = weight[g * c_out_g:(g + 1) * c_out_g].reshape(c_out_g, c_per_g * kh * kw)
            out[g * c_out_g:(g + 1) * c_out_g] = (wm @ wg).reshape(c_out_g, h_out, w_out)
    if bias is not None:
        out += bias[:, None, None]
    return out


class CustomNet:
    """Compiled NumPy execution engine for a validated custom-graph-v1 model."""

    def __init__(self, compiled, weights):
        self.compiled = compiled
        self.layers = compiled["layers"]
        self.policy_out = compiled["policy_out"]
        self.value_out = compiled["value_out"]
        self.w = weights
        self.attack = NumpyAttackFeatures() if compiled["uses_attacks"] else None
        self.feat_off = np.concatenate([[0], np.cumsum(NFEAT_CLASSES)[:-1]])
        self.eye_board = np.eye(NTOKENS, dtype=np.float32)
        self.eye_attack = np.eye(20, dtype=np.float32)

        r = np.arange(NSQ) // 9
        f = np.arange(NSQ) % 9
        rel_idx = (r[None, :] - r[:, None] + 9) * 17 + (f[None, :] - f[:, None] + 8)

        # Pre-fold batch_norm2d and pre-compute static attention relative biases.
        self.bn_folded = {}
        self.attn_rel = {}
        for layer in self.layers:
            op = layer["type"]
            name = layer["name"]
            if op == "batch_norm2d":
                rm = weights[layer["rm_key"]]
                rv = weights[layer["rv_key"]]
                inv = 1.0 / np.sqrt(rv + layer["eps"])
                scale = (weights[layer["w_key"]] * inv) if layer["w_key"] else inv
                bias = weights[layer["b_key"]] if layer["b_key"] else np.zeros_like(rm)
                shift = bias - rm * scale
                self.bn_folded[name] = (
                    scale.astype(np.float32)[:, None, None],
                    shift.astype(np.float32)[:, None, None],
                )
            elif op == "self_attention" and layer["rel_w"]:
                self.attn_rel[name] = weights[layer["rel_w"]][:, rel_idx].astype(np.float32)

    def _build_inputs(self, tokens_1d):
        tok = tokens_1d.astype(np.int64)
        used = self.compiled["used_inputs"]
        env = {}
        if "tokens" in used:
            env["tokens"] = tok
        if "board" in used or "board_35" in used:
            board = self.eye_board[tok].T.reshape(15, 10, 9)
            if "board" in used:
                env["board"] = board
        if self.attack is not None:
            feats = self.attack(tok[None])[0]  # (90, 4)
            if "attack_feats" in used:
                env["attack_feats"] = feats
            if "attack_planes" in used or "board_35" in used:
                shifted = feats + self.feat_off
                ap = self.eye_attack[shifted].sum(axis=1).T.reshape(20, 10, 9)
                if "attack_planes" in used:
                    env["attack_planes"] = ap
                if "board_35" in used:
                    env["board_35"] = np.concatenate([board, ap], axis=0)
        return env

    def forward(self, tokens: np.ndarray):
        """tokens [1, 90] -> (policy logits [1, 8100], wdl logits [1, 3])."""
        env = self._build_inputs(tokens[0])
        w = self.w
        for layer in self.layers:
            op = layer["type"]
            name = layer["name"]

            if op == "embedding":
                idx = env[layer["in_ref"]]
                if layer["offsets"] is not None:
                    idx = idx + np.asarray(layer["offsets"], dtype=np.int64)
                if idx.min() < 0 or idx.max() >= layer["num_embeddings"]:
                    raise CustomModelError(f"层 {name}: embedding 索引越界")
                out = w[layer["w_key"]][idx]
                if layer["reduce"] == "sum":
                    out = out.sum(axis=1)
                elif layer["reduce"] == "mean":
                    out = out.mean(axis=1)

            elif op == "add_param":
                out = env[layer["in_ref"]] + w[layer["w_key"]]

            elif op == "linear":
                out = env[layer["in_ref"]] @ w[layer["w_key"]].T
                if layer["b_key"]:
                    out = out + w[layer["b_key"]]

            elif op == "conv2d":
                out = _conv2d_np(
                    env[layer["in_ref"]],
                    w[layer["w_key"]],
                    w[layer["b_key"]] if layer["b_key"] else None,
                    layer["stride"],
                    layer["padding"],
                    layer["groups"],
                )

            elif op == "batch_norm2d":
                scale, shift = self.bn_folded[name]
                out = env[layer["in_ref"]] * scale + shift

            elif op == "layer_norm":
                x = env[layer["in_ref"]]
                mean = x.mean(axis=-1, keepdims=True)
                var = ((x - mean) ** 2).mean(axis=-1, keepdims=True)
                out = (x - mean) / np.sqrt(var + layer["eps"])
                if layer["w_key"]:
                    out = out * w[layer["w_key"]] + w[layer["b_key"]]

            elif op == "rms_norm":
                x = env[layer["in_ref"]]
                out = x / np.sqrt((x * x).mean(axis=-1, keepdims=True) + layer["eps"]) * w[layer["w_key"]]

            elif op == "self_attention":
                x = env[layer["in_ref"]]
                seq_len, dim = x.shape
                heads = layer["num_heads"]
                hd = dim // heads
                qkv = x @ w[layer["qkv_w"]].T
                if layer["qkv_b"]:
                    qkv = qkv + w[layer["qkv_b"]]
                qkv = qkv.reshape(seq_len, 3, heads, hd).transpose(1, 2, 0, 3)
                q, k, v = qkv[0], qkv[1], qkv[2]
                scores = (q @ k.transpose(0, 2, 1)) * (hd ** -0.5)
                if name in self.attn_rel:
                    scores = scores + self.attn_rel[name]
                scores = scores - scores.max(axis=-1, keepdims=True)
                probs = np.exp(scores)
                probs /= probs.sum(axis=-1, keepdims=True)
                attn = (probs @ v).transpose(1, 0, 2).reshape(seq_len, dim)
                out = attn @ w[layer["proj_w"]].T
                if layer["proj_b"]:
                    out = out + w[layer["proj_b"]]

            elif op == "bilinear_policy":
                q = env[layer["q_ref"]]
                k = env[layer["k_ref"]]
                out = (q @ k.T).reshape(8100) * layer["scale"]

            elif op == "relu":
                out = np.maximum(env[layer["in_ref"]], 0.0)
            elif op == "leaky_relu":
                x = env[layer["in_ref"]]
                out = np.where(x >= 0.0, x, x * layer["slope"])
            elif op == "gelu":
                out = _gelu(env[layer["in_ref"]])
            elif op == "silu":
                x = env[layer["in_ref"]]
                out = x / (1.0 + np.exp(-np.clip(x, -60.0, 60.0)))
            elif op == "sigmoid":
                x = env[layer["in_ref"]]
                out = 1.0 / (1.0 + np.exp(-np.clip(x, -60.0, 60.0)))
            elif op == "tanh":
                out = np.tanh(env[layer["in_ref"]])
            elif op == "swiglu":
                g, u = np.split(env[layer["in_ref"]], 2, axis=-1)
                out = (g / (1.0 + np.exp(-np.clip(g, -60.0, 60.0)))) * u
            elif op == "add":
                out = env[layer["in_refs"][0]]
                for ref in layer["in_refs"][1:]:
                    out = out + env[ref]
            elif op == "mul":
                out = env[layer["in_refs"][0]] * env[layer["in_refs"][1]]
            elif op == "concat":
                out = np.concatenate([env[ref] for ref in layer["in_refs"]], axis=layer["axis"])
            elif op in ("reshape", "flatten"):
                out = env[layer["in_ref"]].reshape(layer["shape"])
            elif op == "transpose":
                out = env[layer["in_ref"]].transpose(layer["perm"])
            elif op == "global_avg_pool":
                out = env[layer["in_ref"]].mean(axis=layer["axes"], keepdims=layer["keepdims"])
            elif op == "global_max_pool":
                out = env[layer["in_ref"]].max(axis=layer["axes"], keepdims=layer["keepdims"])
            else:
                raise CustomModelError(f"未知算子：{op}")

            env[name] = out.astype(np.float32, copy=False) if out.dtype != np.int64 else out

        policy = env[self.policy_out].reshape(1, 8100).astype(np.float32, copy=False)
        if self.value_out is not None:
            raw_v = env[self.value_out].astype(np.float32, copy=False).reshape(-1)
            wdl = raw_v[None] if raw_v.size == 3 else np.array([[raw_v[0], 0.0, -raw_v[0]]], dtype=np.float32)
        else:
            wdl = np.zeros((1, 3), dtype=np.float32)
        return policy, wdl


def load_custom_model(spec_bytes, npz_bytes, *, dry_run_tokens=None):
    """Validate spec + weights, compile CustomNet, and optionally verify a dry-run forward pass."""
    compiled, required_tensors, stats = validate_spec(spec_bytes)
    weights = decode_custom_weights(npz_bytes, required_tensors)
    net = CustomNet(compiled, weights)
    if dry_run_tokens is not None:
        logits, wdl = net.forward(dry_run_tokens)
        if logits.shape != (1, 8100) or not np.isfinite(logits).all() or not np.isfinite(wdl).all():
            raise CustomModelError("模型试算输出包含 NaN/Inf 或形状无效")
    return net, stats
