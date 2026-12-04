#!/usr/bin/env python3
"""Reproducible builder and verifier for sieve_w5810_uint8_dyn.onnx.

Converts Phineas1500/sieve-ai-image-detector v0.14.0 (w5810_best_fp16.onnx)
to FP32, then applies per-tensor dynamic QUInt8 weight quantization to
MatMul and Gemm operators only (leaving Conv, LayerNorm, Add, Mul, Softmax,
and all non-linear/normalization ops in FP32).

Verified environment:
  - Python: 3.11.2
  - onnx: 1.23.2
  - onnxruntime: 1.31.1
  - numpy: 2.1.3
  - Pillow: 11.1.0
  - onnxruntime-web (browser validation): 1.31.1

Usage:
  python3 build_sieve_uint8_dyn.py \
      --input w5810_best_fp16.onnx \
      --output sieve_w5810_uint8_dyn.onnx \
      --fp32-temp sieve_w5810_fp32.onnx
"""
import argparse
import hashlib
import os
import sys
import urllib.request
import numpy as np
import onnx
import onnxruntime as ort
from onnxruntime.quantization import QuantType, quantize_dynamic

UPSTREAM_URL = (
    "https://github.com/Phineas1500/sieve-ai-image-detector/"
    "releases/download/v0.14.0/w5810_best_fp16.onnx"
)
EXPECTED_FP16_SHA256 = "8392faaf0191c339ed76cf68861b1f4fac15da67e8669fa222e3181c59b2d748"
EXPECTED_FP16_BYTES = 43772286
EXPECTED_UINT8_SHA256 = "e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3"
EXPECTED_UINT8_BYTES = 23820955

# Quantization parameters (exact)
QUANT_PARAMS = {
    "per_channel": False,
    "weight_type": QuantType.QUInt8,
    "op_types_to_quantize": ["MatMul", "Gemm"],
    # Explicitly excluded by omission from op_types_to_quantize:
    # Conv, LayerNormalization, Add, Mul, Div, Sub, Softmax, Gelu, Erf,
    # Pow, Sqrt, ReduceMean, Reshape, Transpose, Gather, Slice, Concat, etc.
}


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fp16_to_fp32_onnx(src_path: str, dst_path: str) -> None:
    """Convert all FLOAT16 initializers, Constant tensor attributes, Cast targets,
    and graph value_info/input/output types from FLOAT16 to FLOAT32.
    """
    model = onnx.load(src_path)

    for init in model.graph.initializer:
        if init.data_type == onnx.TensorProto.FLOAT16:
            arr = onnx.numpy_helper.to_array(init).astype(np.float32)
            init.CopyFrom(onnx.numpy_helper.from_array(arr, name=init.name))

    for node in model.graph.node:
        if node.op_type == "Cast":
            for attr in node.attribute:
                if attr.name == "to" and attr.i == onnx.TensorProto.FLOAT16:
                    attr.i = onnx.TensorProto.FLOAT
        elif node.op_type == "Constant":
            for attr in node.attribute:
                if attr.name == "value" and attr.t.data_type == onnx.TensorProto.FLOAT16:
                    arr = onnx.numpy_helper.to_array(attr.t).astype(np.float32)
                    attr.t.CopyFrom(onnx.numpy_helper.from_array(arr))

    for vi in (
        list(model.graph.value_info)
        + list(model.graph.input)
        + list(model.graph.output)
    ):
        if vi.type.tensor_type.elem_type == onnx.TensorProto.FLOAT16:
            vi.type.tensor_type.elem_type = onnx.TensorProto.FLOAT

    onnx.save(model, dst_path)


def deterministic_selftest_tensor(crop_size: int = 384) -> np.ndarray:
    """Matches Sieve extension/src/offscreen.js selftestInput(384) (xorshift32)."""
    n = 3 * crop_size * crop_size
    out = np.empty(n, dtype=np.float32)
    s = 0x5EED1234
    for i in range(n):
        s = (s ^ ((s << 13) & 0xFFFFFFFF)) & 0xFFFFFFFF
        s = (s ^ (s >> 17)) & 0xFFFFFFFF
        s = (s ^ ((s << 5) & 0xFFFFFFFF)) & 0xFFFFFFFF
        out[i] = (s / 4294967296.0 - 0.45) / 0.225
    return out.reshape(1, 3, crop_size, crop_size)


def verify_model(fp16_path: str, uint8_path: str) -> None:
    if os.path.getsize(uint8_path) != EXPECTED_UINT8_BYTES or sha256_file(uint8_path) != EXPECTED_UINT8_SHA256:
        raise ValueError("Output differs from the verified artifact. Compare graph and initializer hashes before use.")
    onnx.checker.check_model(uint8_path)
    m = onnx.load(uint8_path, load_external_data=False)
    op_counts = {}
    for n in m.graph.node:
        op_counts[n.op_type] = op_counts.get(n.op_type, 0) + 1

    if (len(m.graph.node), op_counts.get("DynamicQuantizeLinear"), op_counts.get("MatMulInteger")) != (1072, 49, 49):
        raise ValueError("Unexpected quantized operator counts")
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    s16 = ort.InferenceSession(fp16_path, sess_options=so, providers=["CPUExecutionProvider"])
    s8 = ort.InferenceSession(uint8_path, sess_options=so, providers=["CPUExecutionProvider"])

    x = deterministic_selftest_tensor(384)
    z16 = float(s16.run(None, {"input": x})[0].ravel()[0])
    z8 = float(s8.run(None, {"input": x})[0].ravel()[0])

    print("=== VERIFICATION SUMMARY ===")
    print(f"Python       : {sys.version.split()[0]}")
    print(f"onnx         : {onnx.__version__}")
    print(f"onnxruntime  : {ort.__version__}")
    print(f"numpy        : {np.__version__}")
    print(f"Output file  : {uint8_path}")
    print(f"Output size  : {os.path.getsize(uint8_path):,} bytes")
    print(f"Output SHA256: {sha256_file(uint8_path)}")
    print(f"Total nodes  : {len(m.graph.node)}")
    print(f"Quant ops    : MatMulInteger={op_counts.get('MatMulInteger', 0)}, "
          f"DynamicQuantizeLinear={op_counts.get('DynamicQuantizeLinear', 0)}, "
          f"Remaining MatMul={op_counts.get('MatMul', 0)}, Conv={op_counts.get('Conv', 0)}")
    print(f"Selftest logit FP16   : {z16:.6f}")
    print(f"Selftest logit QUInt8 : {z8:.6f} (browser ORT-Web 1.31.1 ref: -0.259243)")


def main() -> None:
    ap = argparse.ArgumentParser(description="Build & verify sieve_w5810_uint8_dyn.onnx")
    ap.add_argument("--input", default="w5810_best_fp16.onnx", help="Path to original Sieve FP16 ONNX")
    ap.add_argument("--output", default="sieve_w5810_uint8_dyn.onnx", help="Output QUInt8 ONNX path")
    ap.add_argument("--fp32-temp", default="sieve_w5810_fp32.onnx", help="Intermediate FP32 ONNX path")
    ap.add_argument("--download", action="store_true", help="Download upstream FP16 model if missing")
    ap.add_argument("--keep-fp32", action="store_true", help="Keep intermediate FP32 ONNX file")
    ap.add_argument("--verify-only", action="store_true", help="Skip generation and only verify existing output")
    args = ap.parse_args()

    if not os.path.exists(args.input):
        if not args.download:
            sys.exit(f"Input model not found: {args.input} (pass --download to fetch from GitHub release)")
        print(f"Downloading {UPSTREAM_URL} -> {args.input} ...")
        urllib.request.urlretrieve(UPSTREAM_URL, args.input)

    in_size = os.path.getsize(args.input)
    in_sha = sha256_file(args.input)
    assert in_size == EXPECTED_FP16_BYTES, f"Size mismatch: {in_size} != {EXPECTED_FP16_BYTES}"
    assert in_sha == EXPECTED_FP16_SHA256, f"SHA-256 mismatch: {in_sha} != {EXPECTED_FP16_SHA256}"
    print(f"Verified upstream FP16 input: {in_size:,} bytes, sha256={in_sha}")

    if not args.verify_only and os.path.exists(args.output):
        sys.exit("Choose a new output path to preserve the verified artifact")
    if not args.verify_only:
        print(f"Step 1/2: Converting FP16 -> FP32 ({args.fp32_temp}) ...")
        fp16_to_fp32_onnx(args.input, args.fp32_temp)
        print(f"Step 2/2: Quantizing MatMul/Gemm to per-tensor QUInt8 ({args.output}) ...")
        quantize_dynamic(
            model_input=args.fp32_temp,
            model_output=args.output,
            per_channel=QUANT_PARAMS["per_channel"],
            weight_type=QUANT_PARAMS["weight_type"],
            op_types_to_quantize=QUANT_PARAMS["op_types_to_quantize"],
        )
        if not args.keep_fp32 and os.path.exists(args.fp32_temp):
            os.remove(args.fp32_temp)

    verify_model(args.input, args.output)


if __name__ == "__main__":
    main()
