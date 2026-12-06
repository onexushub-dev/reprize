"""Cut bench, step 3: how close each method gets to the cut Victor made, clip by clip.

Methods (each one only sees the clip's window: from where the editor lets you cut to the save):
  original  the clip as saved (what the player gets today)
  fixo      the last K seconds, K = the sport's typical cut length on the other days
  outubro   the October prototype's rule (docs/highlights/suggest.py), on this bench's signals
  modelo    a small classifier, every 100 ms "is this part of the play?", trained on the other days; the cut is the
            stretch where it says yes most (start and end)
  modelo-i  the same model, start only (the cut always ends at the save)

Every score is leave-one-day-out: the day being scored never trains anything, so it behaves like a court the model
never saw. Writes results.json and prints the summary.

    PYTHONPATH=/tmp/pylib python3 bench.py
"""
import json, os, sys
from collections import defaultdict

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
STEP = 0.1
BASE = ['motion', 'motionFar', 'motionCapped', 'motionSpread', 'rms', 'flux', 'hitHigh', 'hitLow', 'voice']
OK_S = 1.5      # a start or end within this of Victor's counts as right
ATE_S = 1.5     # a start this much later than Victor's cut off part of the play
MIN_CUT = 3.0
USE_DET = '--det' in sys.argv
SIG = list(BASE)  # columns read from signals/<id>.json
if USE_DET:
    import detfeat
    BASE = BASE + detfeat.COLS
USE_POSE = '--pose' in sys.argv
if USE_POSE:
    import posefeat
    BASE = BASE + posefeat.COLS


def load():
    ds = [c for c in json.load(open(os.path.join(HERE, 'dataset.json'))) if c['label']]
    out = []
    for c in ds:
        p = os.path.join(HERE, 'signals', c['id'] + '.json')
        if not os.path.exists(p):
            continue
        s = json.load(open(p))
        n = s['n']
        c['sig'] = {k: np.array(s[k][:n], dtype=np.float32) for k in SIG}
        c['n'] = n
        c['dur'] = n * STEP
        w0 = c['window'][0]
        c['lab'] = (max(0.0, c['label'][0] - w0), min(c['dur'], c['label'][1] - w0))
        c['dayKey'] = c['day'][:10]
        if USE_DET:
            det = detfeat.load(c['id'], n)
            if det is None:
                continue
            c['sig'].update(det)
        if USE_POSE:
            pose = posefeat.load(c['id'], n)
            if pose is None:
                continue
            c['sig'].update(pose)
        out.append(c)
    return out


# ---------- features ----------
def norm(x):
    lo, hi = np.percentile(x, 20), np.percentile(x, 95)
    return np.clip((x - lo) / (hi - lo + 1e-6), 0, 3)


def box(x, n, mode):
    """Mean over n frames: centred, past (ending here) or future (starting here)."""
    if n <= 1:
        return x
    c = np.concatenate([[0.0], np.cumsum(x)])
    i = np.arange(len(x))
    if mode == 'c':
        a, b = np.maximum(0, i - n // 2), np.minimum(len(x), i + n // 2 + 1)
    elif mode == 'p':
        a, b = np.maximum(0, i - n + 1), i + 1
    else:
        a, b = i, np.minimum(len(x), i + n)
    return (c[b] - c[a]) / (b - a)


def features(c):
    n = c['n']
    cols, names = [], []
    for k in BASE:
        x = norm(c['sig'][k])
        for w, m in ((5, 'c'), (10, 'c'), (20, 'c'), (20, 'p'), (40, 'p'), (20, 'f'), (40, 'f')):
            cols.append(box(x, w, m)); names.append(f'{k}_{m}{w}')
        # how busy the rest of the clip is, up to the save (a play runs until the save)
        rest = np.cumsum(x[::-1])[::-1] / np.arange(n, 0, -1)
        cols.append(rest); names.append(f'{k}_rest')
    t = np.arange(n) * STEP
    cols += [c['dur'] - t, t, t / c['dur'], np.full(n, c['dur']), np.full(n, 1.0 if c['sport'] == 'beachTennis' else 0.0)]
    names += ['toEnd', 'fromStart', 'frac', 'dur', 'beach']
    return np.stack(cols, 1).astype(np.float32), names


def target(c):
    t = np.arange(c['n']) * STEP
    return ((t >= c['lab'][0]) & (t < c['lab'][1])).astype(np.int8)


# ---------- decoding ----------
def best_span(p, theta, end_fixed=False):
    """The stretch [s, e) with the largest sum of (p - theta), at least MIN_CUT long; with end_fixed it ends at the save."""
    n = len(p)
    m = int(MIN_CUT / STEP)
    g = p - theta
    if end_fixed:
        suf = np.cumsum(g[::-1])[::-1]
        s = int(np.argmax(suf[: max(1, n - m + 1)]))
        return s * STEP, n * STEP
    c = np.concatenate([[0.0], np.cumsum(g)])
    best, bs, be = -1e9, 0, n
    lo_i = 0  # index of the smallest prefix up to e - m
    for e in range(m, n + 1):
        if c[e - m] < c[lo_i]:
            lo_i = e - m
        v = c[e] - c[lo_i]
        if v > best:
            best, bs, be = v, lo_i, e
    return bs * STEP, be * STEP


def october(c):
    """docs/highlights/suggest.py, on this bench's motionFar and flux."""
    m, f = c['sig']['motionFar'], c['sig']['flux']
    dur = c['dur']
    def nz(x):
        lo, hi = np.percentile(x, 20), np.percentile(x, 95)
        return np.clip((x - lo) / (hi - lo + 1e-9), 0, 1.5)
    sm = lambda x, k: np.convolve(x, np.ones(k) / k, mode='same')
    act = sm(0.8 * nz(m) + 0.2 * nz(sm(f, 5)), 10)
    on = act > 0.35
    segs, i = [], 0
    while i < len(on):
        if on[i]:
            j = i
            while j < len(on) and on[j]:
                j += 1
            segs.append([i, j]); i = j
        else:
            i += 1
    merged = []
    for s in segs:
        if merged and (s[0] - merged[-1][1]) * STEP < 2.0:
            merged[-1][1] = s[1]
        else:
            merged.append(s)
    merged = [s for s in merged if (s[1] - s[0]) * STEP >= 1.5]
    best, bsc = None, -1
    for s in merged:
        sc = act[s[0]:s[1]].sum() * STEP * (0.4 + 0.6 * (s[1] * STEP / dur) ** 2)
        if sc > bsc:
            best, bsc = s, sc
    if best is None:
        a, b = dur - 10, dur
    else:
        a, b = best[0] * STEP - 2.5, min(dur, best[1] * STEP + 0.5)
        if dur - b < 5:
            b = dur
    if b - a < 6:
        a = b - 6
    if b - a > 15:
        a = b - 15
    return max(0.0, a), b


# ---------- scoring ----------
def score(c, span):
    s, e = span
    ls, le = c['lab']
    inter = max(0.0, min(e, le) - max(s, ls))
    union = max(e, le) - min(s, ls)
    return {'ds': round(s - ls, 2), 'de': round(e - le, 2), 'iou': round(inter / union, 3), 'span': [round(s, 2), round(e, 2)]}


def summary(rows):
    ds = np.array([r['ds'] for r in rows]); de = np.array([r['de'] for r in rows]); iou = np.array([r['iou'] for r in rows])
    ok = (np.abs(ds) <= OK_S) & (np.abs(de) <= OK_S)
    return {
        'n': len(rows),
        'certo': round(float(ok.mean()) * 100),                               # start and end both within 1.5 s
        'inicio_1s': round(float((np.abs(ds) <= 1.0).mean()) * 100),
        'inicio_2s': round(float((np.abs(ds) <= 2.0).mean()) * 100),
        'comeu_lance': round(float((ds > ATE_S).mean()) * 100),               # started late: part of the play is gone
        'sobra_3s': round(float((ds < -3).mean()) * 100),                     # started 3 s+ early: still needs a trim
        'erro_inicio_med': round(float(np.median(np.abs(ds))), 1),
        'erro_fim_med': round(float(np.median(np.abs(de))), 1),
        'iou': round(float(iou.mean()) * 100),
    }


def main():
    from sklearn.ensemble import HistGradientBoostingClassifier

    clips = load()
    X, names = zip(*[features(c) for c in clips]) if clips else ([], [])
    names = names[0]
    days = sorted({c['dayKey'] for c in clips})
    res = defaultdict(list)
    probs = {}
    for d in days:
        tr = [i for i, c in enumerate(clips) if c['dayKey'] != d]
        te = [i for i, c in enumerate(clips) if c['dayKey'] == d]
        Xtr = np.concatenate([X[i] for i in tr]); ytr = np.concatenate([target(clips[i]) for i in tr])
        # every clip weighs the same, whatever its length
        wtr = np.concatenate([np.full(clips[i]['n'], 1.0 / clips[i]['n']) for i in tr]) * len(ytr)
        clf = HistGradientBoostingClassifier(max_iter=250, learning_rate=0.05, max_leaf_nodes=15, l2_regularization=1.0,
                                             min_samples_leaf=80, random_state=0)
        clf.fit(Xtr, ytr, sample_weight=wtr)
        # the fixed baseline's numbers, from the other days only
        by = defaultdict(list)
        for i in tr:
            ls, le = clips[i]['lab']
            by[clips[i]['sport']].append((le - ls, clips[i]['dur'] - le))
        for i in te:
            c = clips[i]
            p = clf.predict_proba(X[i])[:, 1]
            probs[c['id']] = p
            k = np.median([v[0] for v in by[c['sport']]]); g = np.median([v[1] for v in by[c['sport']]])
            e = max(MIN_CUT, c['dur'] - g)
            spans = {
                'original': (0.0, c['dur']),
                'fixo': (max(0.0, e - k), e),
                'outubro': october(c),
                'modelo': best_span(p, 0.5),
                'modelo-i': best_span(p, 0.5, end_fixed=True),
            }
            for m, sp in spans.items():
                r = score(c, sp); r.update({'id': c['id'], 'sport': c['sport'], 'day': d, 'labelBy': c['labelBy']})
                res[m].append(r)
    out = {'methods': {}, 'clips': res}
    print(f"{'método':10} {'esporte':12} " + ' '.join(f'{k:>15}' for k in summary(res['original']).keys()))
    for m, rows in res.items():
        out['methods'][m] = {}
        for sp in ('todos', 'basquete', 'beachTennis'):
            rr = [r for r in rows if sp == 'todos' or r['sport'] == sp]
            s = summary(rr)
            out['methods'][m][sp] = s
            print(f'{m:10} {sp:12} ' + ' '.join(f'{v:>15}' for v in s.values()))
    # theta sensitivity of the model (information only: 0.5 is the one scored above)
    print('\nlimiar do modelo (todos):')
    for th in (0.3, 0.4, 0.5, 0.6, 0.7):
        rows = []
        for c in clips:
            r = score(c, best_span(probs[c['id']], th)); rows.append(r)
        print(' ', th, summary(rows))
    json.dump({'methods': out['methods'], 'clips': {m: v for m, v in res.items()},
               'prob': {k: [round(float(x), 3) for x in v] for k, v in probs.items()}},
              open(os.path.join(HERE, 'results' + ('-det' if USE_DET else '') + ('-pose' if USE_POSE else '') + '.json'), 'w'))


if __name__ == '__main__':
    main()
