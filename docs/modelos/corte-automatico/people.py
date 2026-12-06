"""Cut bench, step 2b: what a detector sees, 5 times a second over the clip's window.

YOLOX-S (Apache-2.0, COCO, the lab's docs/modelos/_lab/lab/models/yolox_s.onnx) on the whole frame fitted in 640 px:
people (the app has them from Vision), the ball and rackets (COCO "sports ball", "tennis racket"). Stands in for what
the phone would compute; boxes are kept as fractions of the upright frame.

    PYTHONPATH=/tmp/pylib python3 people.py [-j 2]      # -> signals/<id>.det.json
"""
import argparse, json, os, subprocess, sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '_lab', 'tools', 'lab'))
MODEL = os.path.join(HERE, '..', '_lab', 'lab', 'models', 'yolox_s.onnx')
FPS = 5
S = 640
CLASSES = {0: ('person', 0.30), 32: ('ball', 0.10), 38: ('racket', 0.20)}

_det = None


def detector():
    global _det
    if _det is None:
        import onnxruntime as ort
        o = ort.SessionOptions(); o.intra_op_num_threads = 2
        s = ort.InferenceSession(MODEL, o, providers=['CPUExecutionProvider'])
        grids, strides = [], []
        for st in (8, 16, 32):
            n = S // st
            yy, xx = np.meshgrid(np.arange(n), np.arange(n), indexing='ij')
            grids.append(np.stack([xx, yy], -1).reshape(-1, 2)); strides.append(np.full((n * n, 1), st))
        _det = (s, s.get_inputs()[0].name, np.concatenate(grids).astype(np.float32), np.concatenate(strides).astype(np.float32))
    return _det


def nms(c, iou=0.5):
    c = sorted(c, key=lambda v: -v[4]); keep = []
    for v in c:
        ok = True
        for k in keep:
            ix = max(0, min(v[0] + v[2] / 2, k[0] + k[2] / 2) - max(v[0] - v[2] / 2, k[0] - k[2] / 2))
            iy = max(0, min(v[1] + v[3] / 2, k[1] + k[3] / 2) - max(v[1] - v[3] / 2, k[1] - k[3] / 2))
            u = v[2] * v[3] + k[2] * k[3] - ix * iy
            if u > 0 and ix * iy / u > iou:
                ok = False; break
        if ok:
            keep.append(v)
    return keep


def one(c):
    os.makedirs(os.path.join(HERE, 'signals'), exist_ok=True)
    dst = os.path.join(HERE, 'signals', c['id'] + '.det.json')
    if os.path.exists(dst):
        return c['id'], 'skip'
    s, name, grid, stride = detector()
    a, b = c['window']
    path = os.path.join(HERE, c['file'])
    # upright frames fitted in S x S, padded with 114 like YOLOX's training
    vf = f'fps={FPS},scale={S}:{S}:force_original_aspect_ratio=decrease'
    import cv2
    probe = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{a:.3f}', '-i', path, '-frames:v', '1', '-vf', vf.split(',', 1)[1],
                            '-f', 'image2pipe', '-vcodec', 'png', '-'], capture_output=True, check=True).stdout
    h, w = cv2.imdecode(np.frombuffer(probe, np.uint8), cv2.IMREAD_COLOR).shape[:2]
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-threads', '2', '-ss', f'{a:.3f}', '-t', f'{b - a:.3f}', '-i', path, '-an',
                          '-vf', vf, '-pix_fmt', 'bgr24', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
    fr = np.frombuffer(raw, np.uint8).reshape(-1, h, w, 3)
    out = []
    for im in fr:
        pad = np.full((S, S, 3), 114, np.uint8); pad[:h, :w] = im
        p = s.run(None, {name: pad.transpose(2, 0, 1)[None].astype(np.float32)})[0][0]
        xy = (p[:, :2] + grid) * stride; wh = np.exp(p[:, 2:4]) * stride
        frame = {}
        for k, (label, conf) in CLASSES.items():
            sc = p[:, 4] * p[:, 5 + k]
            m = sc >= conf
            boxes = nms([(float(x), float(y), float(bw), float(bh), float(v)) for (x, y), (bw, bh), v in zip(xy[m], wh[m], sc[m])])
            frame[label] = [[round(x / w, 4), round(y / h, 4), round(bw / w, 4), round(bh / h, 4), round(v, 3)] for x, y, bw, bh, v in boxes]
        out.append(frame)
    json.dump({'id': c['id'], 'fps': FPS, 'size': [w, h], 'frames': out}, open(dst + '.tmp', 'w'))
    os.replace(dst + '.tmp', dst)
    return c['id'], len(out)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('-j', type=int, default=2); o = ap.parse_args()
    ds = [c for c in json.load(open(os.path.join(HERE, 'dataset.json'))) if c['label']]
    todo = [c for c in ds if not os.path.exists(os.path.join(HERE, 'signals', c['id'] + '.det.json'))]
    print('faltam', len(todo), flush=True)
    with ProcessPoolExecutor(o.j) as ex:
        for i, r in enumerate(ex.map(one, todo)):
            print(i + 1, len(todo), *r, flush=True)


if __name__ == '__main__':
    main()
