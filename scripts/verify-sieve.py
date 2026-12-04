"""Validate developer-owned pinned weights, then benchmark each CPU graph in isolation."""
import argparse
import collections
import gc
import hashlib
import json
from pathlib import Path
from time import perf_counter
import numpy as np
import onnx
from onnx.external_data_helper import _get_all_tensors
import onnxruntime as ort
from PIL import Image

MODELS = {
    "fp16": (43772286, "8392faaf0191c339ed76cf68861b1f4fac15da67e8669fa222e3181c59b2d748", 0.570122),
    "uint8": (23820955, "e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3", -0.235251),
}

def check_graph(path, precision):
    size, digest, _ = MODELS[precision]
    with path.open("rb") as f:
        if path.stat().st_size != size or hashlib.file_digest(f, "sha256").hexdigest() != digest:
            raise ValueError(f"Unexpected {precision} binary")
    graph = onnx.load(path, load_external_data=False)
    if any(t.external_data or t.data_location == onnx.TensorProto.EXTERNAL for t in _get_all_tensors(graph)):
        raise ValueError("Unexpected external tensor")
    onnx.checker.check_model(graph, full_check=True)
    ops = collections.Counter(n.op_type for n in graph.graph.node)
    if precision == "uint8" and (sum(ops.values()), ops["DynamicQuantizeLinear"], ops["MatMulInteger"]) != (1072, 49, 49):
        raise ValueError("Unexpected quantized graph")
    return dict(ops)

def probe():
    # Upstream xorshift32 sequence
    state = 0x5eed1234
    values = np.empty(3*384*384, np.float32)
    for i in range(values.size):
        state ^= (state << 13) & 0xffffffff
        state ^= state >> 17
        state ^= (state << 5) & 0xffffffff
        values[i] = (state / 2**32 - .45) / .225
    return values.reshape(1, 3, 384, 384)

def normalize(im):
    w, h = im.size
    w, h = round(w*440/min(w,h)), round(h*440/min(w,h))
    im = im.resize((w,h), Image.Resampling.BILINEAR)
    x, y = (w-384)//2, (h-384)//2
    rgb = np.asarray(im.crop((x,y,x+384,y+384)), dtype=np.float32)/255
    rgb -= np.array([.485,.456,.406], np.float32)
    rgb /= np.array([.229,.224,.225], np.float32)
    return np.ascontiguousarray(rgb.transpose(2,0,1)[None])

def benchmark(path, precision, upstream):
    ops = check_graph(path, precision)
    gc.collect()
    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    start = perf_counter()
    session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
    init_ms = (perf_counter()-start)*1000
    inputs, outputs = session.get_inputs(), session.get_outputs()
    if len(inputs)!=1 or inputs[0].type!="tensor(float)" or inputs[0].name!="input" or inputs[0].shape[-3:]!=[3,384,384] or len(outputs)!=1:
        raise ValueError("Unexpected model signature")
    tensor = probe()
    times = []
    for _ in range(6):
        start = perf_counter()
        z = float(session.run(None, {"input":tensor})[0].item())
        times.append((perf_counter()-start)*1000)
        if not abs(z-MODELS[precision][2]) < 0.5:
            raise ValueError(f"Self-test failed: {z}")
    folder = upstream/"eval/e2e"
    rows = []
    for ref in json.loads((folder/"pil_reference_w5810.json").read_text())["sample_images"]:
        f = folder/"sample_images"/ref["file"]
        if not f.is_file():
            continue
        with Image.open(f) as im:
            data = normalize(im.convert("RGB"))
        z_image = float(session.run(None, {"input":data})[0].item())
        score = float(1/(1+np.exp(-z_image-.2)))
        rows.append(dict(file=f.name,score=score,reference=ref["score"],error=abs(score-ref["score"])))
    if not rows or (precision=="fp16" and (np.mean([r["error"] for r in rows])>=.03 or max(r["error"] for r in rows)>=.2)):
        raise ValueError(f"Reference parity failed: {rows}")
    return dict(precision=precision,ort=ort.__version__,ops=ops,input=[inputs[0].name,inputs[0].shape,inputs[0].type],output=[outputs[0].name,outputs[0].shape,outputs[0].type],init_ms=init_ms,selftest_logit=z,first_ms=times[0],warm_ms=times[1:],reference_images=rows)

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("precision", choices=MODELS)
    p.add_argument("weights", type=Path)
    p.add_argument("upstream", type=Path)
    args=p.parse_args()
    print(json.dumps(benchmark(args.weights,args.precision,args.upstream),indent=2))
