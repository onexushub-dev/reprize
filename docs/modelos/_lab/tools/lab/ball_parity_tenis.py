#!/usr/bin/env python3
"""Modo Foco lab, tennis (2026-11-30): the fixture for the app's tennis port (BallParityTennisTests, Swift and Kotlin).

    python3 tools/lab/ball_parity_tenis.py --out <ball-parity-tn.json> [clips...]

Per clip, from the lab's own files (numbers only, no pictures): the v6 detector's candidates on the frames alone
(<clip>.tenis6-n5) and with the far band searched again at 1.5x (<clip>.tenis6z15c02-n5), the person boxes (people-yx,
score >= 0.4, top-left as the app keeps them), and what the lab makes of them: the near player (tcam.players), the far
band (auto_band.band, capped at 20%), the court's centre (gate.gate2), the path (dp 2 + fill) and trusted points of
both grids, and the centre x of the two cameras (tcam.run, app=1): Bola = seguir a bola on the zoomed grid, Jogadores =
câmera de tênis (near player whole) on the frames' own.
"""
import json, sys
sys.path[:0] = ["tools/lab", "../bola-tenis/lab"]
import ball_track as bt, hybrid as hb, evaluate as ev  # noqa: E402
import tcam, gate, auto_band  # noqa: E402
import calm_end  # noqa: E402

calm_end.install()

PX = dict(dp=2.0, acc_cost=1.0, fill=1.0)
# fim-tn-1 (2026-12-01): Victor's example of the end of a clip (calm_end: the ball caught, the camera calm after it)
CLIPS = ["tenis-own-a-01", "tenis-own-a-04", "tenis-n2-1", "tenis-n3-3", "fim-tn-1"]


def load(c, tag):
    return json.load(open(f"lab/tests/detect/{c}.{tag}.json"))


def trusted_of(c, d, extra):
    """tcam.path on a detection dict."""
    P = dict(bt.P); P.update(still_r=0.006, still_share=0.2); P.update(extra)
    for k in ("still_win", "gap", "min_len", "dp_gap", "dp_topk"):
        P[k] = type(bt.P[k])(P[k])
    pred, _ = bt.track(d, P)
    meta = ev.clip_meta(c)
    try:
        size = ev.load_truth(c)["size"]
    except Exception:
        size = meta["size"]
    n = min(meta["count"], len(d["frames"]))
    return pred, list(hb.trusted({str(k): v for k, v in pred.items()}, n, size, "tenis")), n


def r6(v):
    return None if v is None else round(float(v), 6)


def case(c):
    base, zoom = load(c, "tenis6-n5"), load(c, "tenis6z15c02-n5")
    tcam.PEXTRA.clear()
    _, _, n = trusted_of(c, base, {})
    y0, y1, _ = auto_band.band(c, "tenis6-n5")
    y1 = min(y1, y0 + 0.2)
    near, _ = tcam.players(c, n, 0.45)
    out = dict(clip=c, detSize=base["size"], step=base.get("step", 2), n=n, band=[round(y0, 6), round(y1, 6)],
               zoomBand=zoom.get("zoom"))
    ppl = load(c, "people-yx")["frames"]
    out["people"] = [[] if f is None else [[round(b[0] - b[2] / 2, 6), round(b[1] - b[3] / 2, 6), b[2], b[3]]
                                         for b in f if b[4] >= 0.4] for f in ppl[:n]]
    out["people"] += [[] for _ in range(n - len(out["people"]))]
    out["near"] = [None if b is None else [b[0], b[1], b[2], b[3]] for b in near]
    cams = {}
    for name, d in (("ball", zoom), ("players", base)):
        g = gate.gate2(c, d, wf=0.35, wn=0.4, w=0.2)  # first path: tcam.path on d's own file (dp 1)
        pred, tr, _ = trusted_of(c, g, PX)
        out[name] = dict(frames=d["frames"][:n], courtX=r6(g["court_x"]),
                         gated=[None if f is None else [x[4] for x in f] for f in g["frames"][:n]],
                         track=[None if pred.get(k) is None else [r6(pred[k][0]), r6(pred[k][1])] for k in range(n)],
                         trusted=[None if p is None else [r6(p[0]), r6(p[1])] for p in tr])
        cams[name] = tr
    orig = tcam.path
    tcam.path = lambda c_, det: (cams[det], base["size"])
    W, H = base["size"]
    try:
        for name, d, var in (("ball", zoom, dict(mode="ball", app=1, a=0.3, b=30)),
                             ("players", base, dict(mode="ball", app=1, a=0.3, b=30, near_target=1))):
            # calm_end (2026-12-01): after the last row of play the camera holds and glides toward the centre
            L = calm_end.play_end(cams[name], d["frames"][:n], n, W, H, base.get("step", 2))
            out[name]["playEnd"] = L
            calm_end.arm(L, min(1.0, (9 / 16) * H / W))  # 2026-12-02: only when the camera jolts (calm_end.calm_path)
            out[name]["x"] = [r6(v) for v in tcam.run(c, name, var)["xs"]]
            calm_end.arm(None)
    finally:
        tcam.path = orig
    return out


def main():
    a = sys.argv[1:]
    out = a[a.index("--out") + 1]
    clips = [c for c in a if c not in ("--out", out)] or CLIPS
    cases = []
    for c in clips:
        cases.append(case(c))
        print(c, "ok", flush=True)
    json.dump(dict(cases=cases), open(out, "w"), separators=(",", ":"))
    print("wrote", out)


if __name__ == "__main__":
    main()
