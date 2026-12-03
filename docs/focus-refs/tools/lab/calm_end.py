#!/usr/bin/env python3
"""Modo Foco lab (2026-12-01, Victor's "Exemplo cam final"): a calm camera at the end of the clip, for every sport.

When the play is over before the clip ends (a point, a basket, the ball caught or out), the path often keeps a
"ball" that is no longer in play: held in a hand, rolling, a light, another court's ball, joined by long bridges.
The camera then swings to it in the last seconds. Rule: the play ends at the last analysed picture where the ball
is seen moving (seen there and in the analysed picture before, `move` of the height apart or more); when at least
`tail` rows (100 ms) are left after it, the camera's target holds the x it had there for `hold` rows, then glides
`pull` of the way toward the centre of the picture over `drift` rows (smoothstep), and the camera follows that target
(no dead zone) with its own smoothing.

    python3 tools/lab/calm_end.py play-end <clip> <det tag>     # where the rule starts on one clip
"""
from __future__ import annotations

import sys

import numpy as np

CALM = dict(move=0.02, tail=10, hold=5, drift=40, pull=0.5, last=20)
# last (2026-12-02, Victor on bt1080-1111-ba3b574e): the calm starts no earlier than `last` rows (2 s) before the end,
# so a rally the tracker lost before that keeps its camera.


def real_rows(tr, frames, n):
    """Rows where the followed ball is one of the analysed picture's own candidates (not bridged or filled)."""
    out = [False] * n
    for k in range(min(n, len(frames))):
        p, f = tr[k], frames[k]
        if p is None or not f:
            continue
        out[k] = any(abs(c[0] - p[0]) + abs(c[1] - p[1]) < 1e-4 for c in f)
    return out


def play_end(tr, frames, n, W, H, step=2, P=CALM):
    """The last row where the ball is seen moving; None when the clip has none or the play runs to the end."""
    real = real_rows(tr, frames, n)
    last = None
    for k in range(step, n):
        j = k - step
        if real[k] and real[j]:
            dx = (tr[k][0] - tr[j][0]) * W / H
            dy = tr[k][1] - tr[j][1]
            if (dx * dx + dy * dy) ** 0.5 >= P["move"]:
                last = k
    if last is None or n - 1 - last < P["tail"]:
        return None
    return max(last, n - 1 - P.get("last", n))


def calm_target(x0, L, n, P=CALM, centre=0.5):
    """The target x for rows L+1..n-1: held, then a smoothstep glide `pull` of the way to the centre."""
    out = []
    for k in range(L + 1, n):
        u = min(1.0, max(0.0, (k - L - P["hold"]) / P["drift"]))
        s = u * u * (3 - 2 * u)
        out.append(x0 + P["pull"] * (centre - x0) * s)
    return out


def apply(lo, hi, wt, L, P=CALM):
    """The camera's band (lo, hi, weight per row) with the end calmed after row L (in place, numpy arrays)."""
    n = len(lo)
    x0 = (lo[L] + hi[L]) / 2
    for i, x in enumerate(calm_target(x0, L, n, P)):
        k = L + 1 + i
        lo[k] = hi[k] = x
        wt[k] = 1.0


# -- 2026-12-03 (Victor, IMG_3187: the point is over but the clip goes on; the camera wandered to a ball picked up, the
# ball basket, a toss, the next court): dead time. Once the ball has not been seen moving for `wait` rows (2 s: a rally
# the tracker loses for a moment keeps its camera, as on bt1080-1111-ba3b574e), the camera glides to the centre of the
# picture over `drift` rows (smoothstep) and stays there until `lead` rows before the ball is seen moving again.
DEAD = dict(wait=20, drift=20, lead=5, centre=0.5, split=10, min_play=25, edge=0.08)
# min_play/edge (2026-12-03, Victor on bt-img3187 19-24 s: a ball tossed to a player at the right edge of the frame after
# the point pulled the camera back to the right). After the first stretch of play, a stretch of live rows (gaps of up to
# `split` rows) shorter than min_play rows that reaches the side edge of the frame (x <= edge or >= 1 - edge) is not
# play: the main court fills the middle of the frame, the edges hold the next court and the fence.


def play_rows(live, tr, D=DEAD):
    if not D.get("min_play"):
        return live
    runs = []
    for k in live:
        if runs and k - runs[-1][-1] <= D["split"]:
            runs[-1].append(k)
        else:
            runs.append([k])
    def side(r):
        return any(tr[k][0] <= D["edge"] or tr[k][0] >= 1 - D["edge"] for k in r)
    return [k for i, r in enumerate(runs) if i == 0 or r[-1] - r[0] >= D["min_play"] or not side(r) for k in r]


def live_rows(tr, frames, n, W, H, step=2, P=CALM):
    real = real_rows(tr, frames, n)
    out = []
    for k in range(step, n):
        j = k - step
        if real[k] and real[j]:
            dx = (tr[k][0] - tr[j][0]) * W / H
            dy = tr[k][1] - tr[j][1]
            if (dx * dx + dy * dy) ** 0.5 >= P["move"]:
                out.append(k)
    return out


def dead_segments(tr, frames, n, W, H, step=2, D=DEAD):
    """(first, end) rows of dead time: from `wait` rows after a live row to `lead` rows before the next one (or the end
    of the clip). None before the first live row (the clip starts before the play: today's camera)."""
    live = play_rows(live_rows(tr, frames, n, W, H, step), tr, D)
    segs = []
    for a, b in zip(live, live[1:] + [None]):
        s = a + D["wait"]
        e = n if b is None else b - D["lead"]
        if e - s >= 1:
            segs.append((s, e))
    return segs


def apply_dead(lo, hi, wt, segs, D=DEAD):
    for s, e in segs:
        x0 = (lo[s] + hi[s]) / 2
        for k in range(s, e):
            u = min(1.0, (k - s) / D["drift"])
            x = x0 + (D["centre"] - x0) * u * u * (3 - 2 * u)
            lo[k] = hi[k] = x
            wt[k] = 1.0


# -- 2026-12-02 (Victor: only the clips whose end really jerks): the jolt index on the camera WITHOUT the rule.
JOLT = dict(window=5, min=0.20)


def jolt(cx, L, crop_w, P=JOLT):
    """The biggest move of the camera's centre over `window` rows (0.5 s) after row L, in crop widths.
    The calm end applies only when it is `min` or more (the camera crosses 20% of its own frame in half a second; Victor 2026-12-02)."""
    t = np.asarray(cx[L:], float)
    w = P["window"]
    if len(t) <= w:
        return float(np.abs(t - t[0]).max()) / crop_w if len(t) else 0.0
    return float(np.abs(t[w:] - t[:-w]).max()) / crop_w


def calm_path(lo, hi, wt, L, crop_w, solve, P=CALM, J=JOLT, dead=None):
    """The camera's x path: `solve(lo, hi, wt)` as it is; when L is set and the path jolts (`jolt` on the solved path,
    unclamped, >= J["min"]), solved again with the calm end after row L. Returns (path, calmed).
    `dead` (2026-12-03): dead-time segments already in lo/hi; the calm end does not replace them (on
    bt1080-1111-ba3b574e the dead time's own glide read as a jolt and the calm end undid it)."""
    cx = solve(lo, hi, wt)
    if L is None or jolt(cx, L, crop_w, J) < J["min"]:
        return cx, False
    lo, hi, wt = np.array(lo, float), np.array(hi, float), np.array(wt, float)
    apply(lo, hi, wt, L, P)
    if dead:
        apply_dead(lo, hi, wt, dead)
    return solve(lo, hi, wt), True


# -- the lab's cameras with the rule: sg_lazy3.band_path's first call after arm() (the x band) gets it
_ARM = {}


def arm(L, crop_w=None, P=CALM):
    _ARM.clear()
    if L is not None:
        _ARM.update(L=L, P=P, w=crop_w)


def install():
    import sg_lazy3 as l3
    if getattr(l3.band_path, "_calm", False):
        return
    orig = l3.band_path

    def band_path(lo, hi, w, anchor, wa, a, b, iters=40):
        if _ARM:
            L, P, cw = _ARM["L"], _ARM["P"], _ARM["w"]
            _ARM.clear()
            if cw is None:  # no jolt gate (the rule alone)
                lo, hi, w = np.array(lo, float), np.array(hi, float), np.array(w, float)
                apply(lo, hi, w, L, P)
                return orig(lo, hi, w, anchor, wa, a, b, iters)
            return calm_path(lo, hi, w, L, cw, lambda l, h, t: orig(l, h, t, anchor, wa, a, b, iters), P)[0]
        return orig(lo, hi, w, anchor, wa, a, b, iters)

    band_path._calm = True
    l3.band_path = band_path


if __name__ == "__main__":
    print(__doc__)
