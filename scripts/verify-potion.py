import json
from pathlib import Path
from time import perf_counter
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

root = Path('research/potion')
tokenizer = Tokenizer.from_file(str(root / 'tokenizer.json'))
options = ort.SessionOptions()
options.intra_op_num_threads = 1
options.inter_op_num_threads = 1
start = perf_counter()
session = ort.InferenceSession(str(root / 'model.onnx'), options, providers=['CPUExecutionProvider'])
cold = (perf_counter() - start) * 1000
texts = ['Migrate PostgreSQL data 🚀', 'PostgreSQL data migration', 'Genuine café review', '東京の電車 café', '  ', 'SQLite ' * 600]
def project(texts):
    tokens = [tokenizer.encode(s[:3500], add_special_tokens=False).ids[:512] for s in texts]
    seqs = [row or [0] for row in tokens]
    data = {'input_ids': np.array(sum(seqs, []), dtype=np.int64), 'offsets': np.cumsum([0] + [len(x) for x in seqs[:-1]], dtype=np.int64)}
    vectors = session.run(None, data)[0]
    norm = np.linalg.norm(vectors, axis=1, keepdims=True)
    vectors = np.divide(vectors, norm, where=norm != 0, out=np.zeros_like(vectors))
    vectors[[not t for t in tokens]] = 0
    return tokens, vectors
tokens, vectors = project(texts)
times = []
for _ in range(30):
    start = perf_counter()
    project(texts[:1])
    times.append((perf_counter() - start) * 1000)
(root / 'reference.json').write_text(json.dumps({'texts': texts, 'tokens': tokens, 'vectors': vectors.tolist(), 'cold': cold, 'warmMedian': float(np.median(times))}))
print(json.dumps({'cold': cold, 'warmMedian': float(np.median(times)), 'tokenCounts': list(map(len, tokens)), 'cosine': float(vectors[0] @ vectors[1])}))
