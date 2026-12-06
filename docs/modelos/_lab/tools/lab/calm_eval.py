#!/usr/bin/env python3
"""calm_end on basketball and beach tennis (the app's cameras as ball_parity.case / bt_case): per clip, where the
rule starts, the camera's travel in the calmed tail before / after, and the labelled ball inside the crop in the tail.

    python3 tools/lab/calm_eval.py [basket|bt|all]
"""
import json, os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import ball_parity as bp, calm_end as ce, evaluate as ev  # noqa: E402
ce.install()
_S = dict(L=None, zoom=False)
_cam, _zoom = bp.camera_rects, bp.auto_zoom
def camera_rects(*a, **k):
    if _S["L"] is not None and not _S["zoom"]: ce.arm(_S["L"])
    r = _cam(*a, **k); ce.arm(None); return r
def auto_zoom(*a, **k):
    _S["zoom"] = True
    try: return _zoom(*a, **k)
    finally: _S["zoom"] = False
bp.camera_rects, bp.auto_zoom = camera_rects, auto_zoom

def labelled(name, n):
    try: s = ev.load_truth(name)["samples"]
    except Exception: return {}
    out = {}
    for t, v in s.items():
        k = int(round(int(t) / 100))
        if k < n: out[k] = (v[0], v[1]) if isinstance(v, (list, tuple)) and len(v) >= 2 else None
    return out

def one(name, tag, fn, key):
    # before: the cameras without the rule (ball_parity applies it since 2026-12-01)
    real_end = ce.play_end
    ce.play_end = lambda *a, **k: None
    try: c0 = fn(name, tag)
    finally: ce.play_end = real_end
    e = c0["expect"]; n = len(e["rects"]); W, H = c0["videoSize"]
    det = json.load(open(os.path.join(ev.ROOT, "lab", "tests", "detect", f"{name}.{tag}.json")))
    # the camera's own play end (bt_case reads it on the track after keep_play, not on "followed")
    c1 = fn(name, tag)
    L = c1["expect"].get("playEnd")
    if L is None: return name, None, n, None
    b, a = np.array(e["rects"]), np.array(c1["expect"]["rects"])
    cx = lambda r: r[:, 0] + r[:, 2] / 2
    mv = lambda r: float(np.abs(np.diff(cx(r)[L:])).sum())
    lab = {k: p for k, p in labelled(name, n).items() if k > L}
    inside = lambda r: sum(p is not None and r[k, 0] <= p[0] <= r[k, 0] + r[k, 2] for k, p in lab.items())
    seen = sum(p is not None for p in lab.values())
    json.dump(dict(n=n, L={"ball": L}, x={"ball": [[round(float(v), 4) for v in cx(b)], [round(float(v), 4) for v in cx(a)]]},
                   w=[float(b[0, 2]), float(a[0, 2])]), open(os.path.join(ev.ROOT, "lab", "tests", "story", f"{name}.calm.json"), "w"))
    return name, L, n, dict(moveB=mv(b), moveA=mv(a), lab=len(lab), seen=seen, inB=inside(b), inA=inside(a),
                            before=float(np.abs(a[:L+1] - b[:L+1]).max()))

def main():
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    only = sys.argv[2:]
    sets = []
    if which in ("basket", "all"): sets += [(c, t, bp.case, "trusted") for c, t in bp.CLIPS]
    if which in ("bt", "all"): sets += [(c, t, bp.bt_case, "followed") for c, t in bp.BT_CLIPS]
    for c, t, fn, key in sets:
        if only and c not in only: continue
        try:
            name, L, n, r = one(c, t, fn, key)
        except Exception as ex:
            print(c, "error", repr(ex)[:120]); continue
        if L is None: print(f"{c:22s} no change ({n/10:.1f}s)"); continue
        print(f"{c:22s} play ends {L/10:5.1f}s of {n/10:5.1f}s  tail travel {r['moveB']:.3f} -> {r['moveA']:.3f}  "
              f"tail labels {r['lab']} (ball seen {r['seen']}: in crop {r['inB']} -> {r['inA']})", flush=True)

if __name__ == "__main__":
    main()
