"""Per-100 ms columns from signals/<id>.pose.json (Vision people + body pose at 5 fps, made on the Mac), for bench.py."""
import json, os
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
COLS = ['vPeople', 'vNear', 'armUp', 'armUpNear', 'armUpCount', 'poseSpeed']


def load(cid, n):
    p = os.path.join(HERE, 'signals', cid + '.pose.json')
    if not os.path.exists(p):
        return None
    d = json.load(open(p))
    rows, prev = [], []
    for f in d['frames']:
        ppl = [q for q in f['people'] if q[4] >= 0.3]
        po = f['poses']
        ups = [q[3] for q in po]
        near = [q for q in po if q[2] > 0.15]
        sp = 0.0
        if prev and po:
            A = np.array([[q[0], q[1]] for q in prev]); B = np.array([[q[0], q[1], max(q[2], 0.02)] for q in po])
            dd = np.sqrt(((B[:, None, :2] - A[None]) ** 2).sum(-1)).min(1) / B[:, 2]
            dd = dd[dd < 1.5]
            sp = float(dd.mean()) if len(dd) else 0.0
        rows.append([len(ppl), sum(1 for q in ppl if q[3] > 0.18), max(ups, default=-3.0),
                     max([q[3] for q in near], default=-3.0), float(sum(1 for u in ups if u > 0.2)), sp])
        prev = po
    a = np.clip(np.array(rows, dtype=np.float32), -3, 30)
    a = np.repeat(a, int(round(10 / d['fps'])), axis=0)
    if len(a) < n:
        a = np.concatenate([a, np.repeat(a[-1:], n - len(a), 0)])
    return {c: a[:n, i] for i, c in enumerate(COLS)}
