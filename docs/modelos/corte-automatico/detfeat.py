"""Per-100 ms columns from signals/<id>.det.json (people, ball, racket at 5 fps), for bench.py."""
import json, os
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
COLS = ['nPeople', 'nNear', 'peopleH', 'peopleSpeed', 'peopleSpeedMax', 'peopleSpreadX', 'peopleLowY',
        'ball', 'ballMove', 'ballHigh', 'racket', 'enter']


def match_speed(a, b):
    """Mean and max move of each person in `b` from the nearest one in `a`, in their own heights."""
    if not a or not b:
        return 0.0, 0.0
    A = np.array([[p[0], p[1], p[3]] for p in a]); B = np.array([[p[0], p[1], p[3]] for p in b])
    d = np.sqrt(((B[:, None, :2] - A[None, :, :2]) ** 2).sum(-1))
    j = d.argmin(1)
    mv = d[np.arange(len(B)), j] / np.maximum(B[:, 2], 0.02)
    mv = mv[mv < 1.5]  # farther than 1.5 heights in 0.2 s is another person
    if len(mv) == 0:
        return 0.0, 0.0
    return float(mv.mean()), float(mv.max())


def load(cid, n):
    p = os.path.join(HERE, 'signals', cid + '.det.json')
    if not os.path.exists(p):
        return None
    d = json.load(open(p))
    fr = d['frames']
    rows, prev, prevball = [], None, None
    for f in fr:
        ppl = [q for q in f['person'] if q[4] >= 0.4]
        hs = [q[3] for q in ppl]
        near = [q for q in ppl if q[3] > 0.18]
        sp, spm = match_speed(prev, ppl)
        ball = max([q[4] for q in f['ball']], default=0.0)
        bpos = None
        if f['ball']:
            q = max(f['ball'], key=lambda v: v[4]); bpos = (q[0], q[1])
        bmove = 0.0
        if bpos and prevball:
            bmove = float(np.hypot(bpos[0] - prevball[0], bpos[1] - prevball[1]))
        # the ball above the players' heads (a serve, a lob, a shot)
        bhigh = 0.0
        if bpos and ppl:
            tops = min(q[1] - q[3] / 2 for q in ppl)
            bhigh = float(max(0.0, tops - bpos[1]))
        rows.append([len(ppl), len(near), float(np.median(hs)) if hs else 0.0, sp, spm,
                     float(np.std([q[0] for q in ppl])) if len(ppl) > 1 else 0.0,
                     float(np.mean([q[1] + q[3] / 2 for q in ppl])) if ppl else 0.0,
                     ball, min(bmove, 0.3), bhigh, float(len(f['racket'])), 0.0])
        prev, prevball = ppl, (bpos if bpos else prevball)
    a = np.array(rows, dtype=np.float32)
    # people arriving: count now minus 1 s ago
    k = d['fps']
    a[k:, COLS.index('enter')] = a[k:, 0] - a[:-k, 0]
    # 5 fps -> 10 per second
    rep = int(round(10 / d['fps']))
    a = np.repeat(a, rep, axis=0)
    if len(a) < n:
        a = np.concatenate([a, np.repeat(a[-1:], n - len(a), 0)])
    return {c: a[:n, i] for i, c in enumerate(COLS)}
