"""Cut bench, step 3b: pick the start directly. Every 0.5 s of the window is a candidate start; a classifier scores
"is Victor's cut starting here (±0.75 s)?" from how each signal changes across it (the 2-4 s after minus the 2-4 s
before) plus where it sits before the save. The best-scoring candidate is the start; the cut ends at the save.
Leave-one-day-out, like bench.py. Also prints, for the fixed rule, what moving K does to "ate the play" vs "left 3 s+".

    PYTHONPATH=/tmp/pylib python3 startpick.py [--det]
"""
import sys
import numpy as np
import bench as B

HALF = 0.75


def cand_feats(c):
    n = c['n']
    idx = np.arange(0, n - int(B.MIN_CUT / B.STEP) + 1, 5)
    cols = []
    for k in B.BASE:
        x = B.norm(c['sig'][k])
        for w in (20, 40):
            f, p = B.box(x, w, 'f')[idx], B.box(x, w, 'p')[idx]
            cols += [f - p, f, p]
        rest = (np.cumsum(x[::-1])[::-1] / np.arange(n, 0, -1))[idx]
        cols.append(rest)
    t = idx * B.STEP
    cols += [c['dur'] - t, t, np.full(len(idx), c['dur']), np.full(len(idx), 1.0 if c['sport'] == 'beachTennis' else 0.0)]
    return idx, np.stack(cols, 1).astype(np.float32)


def main():
    from sklearn.ensemble import HistGradientBoostingClassifier
    clips = B.load()
    F = [cand_feats(c) for c in clips]
    days = sorted({c['dayKey'] for c in clips})
    rows = []
    for d in days:
        tr = [i for i, c in enumerate(clips) if c['dayKey'] != d]
        X = np.concatenate([F[i][1] for i in tr])
        y = np.concatenate([(np.abs(F[i][0] * B.STEP - clips[i]['lab'][0]) <= HALF).astype(int) for i in tr])
        w = np.concatenate([np.full(len(F[i][0]), 1.0 / len(F[i][0])) for i in tr])
        clf = HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, max_leaf_nodes=15, l2_regularization=1.0,
                                             min_samples_leaf=40, class_weight='balanced', random_state=0)
        clf.fit(X, y, sample_weight=w * len(y))
        for i, c in enumerate(clips):
            if c['dayKey'] != d:
                continue
            idx, Xi = F[i]
            p = clf.predict_proba(Xi)[:, 1]
            s = idx[int(np.argmax(p))] * B.STEP
            r = B.score(c, (s, c['dur'])); r['sport'] = c['sport']
            rows.append(r)
    for sp in ('todos', 'basquete', 'beachTennis'):
        print('inicio  ', sp, B.summary([r for r in rows if sp == 'todos' or r['sport'] == sp]))

    # fixed rule: K from the other days at several percentiles of their cut length
    print('\nregra fixa, K no percentil p do comprimento dos cortes dos outros dias (todos):')
    for q in (50, 60, 70, 80, 90):
        rr = []
        for c in clips:
            others = [o for o in clips if o['dayKey'] != c['dayKey'] and o['sport'] == c['sport']]
            k = np.percentile([o['lab'][1] - o['lab'][0] for o in others], q)
            rr.append(B.score(c, (max(0.0, c['dur'] - k), c['dur'])))
        print(' ', q, B.summary(rr))


main()
