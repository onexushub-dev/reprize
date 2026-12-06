"""Cut bench, step 2: per clip, cheap signals every 100 ms over the clip's window (what the editor lets you cut).

Picture (gray, small): how much of the court moved, with blobs near the camera left out (the October prototype's
`motionFar`) and capped per blob. Sound: loudness, spectral flux, and the strongest sharp onset in two bands, high
(2-8 kHz: racket / hand on ball, shoes) and low (60-400 Hz: a bounce on the floor). All of this is what an on-device pass
could compute with no model at all; models (people, ball, audio classes) come as extra columns later.

    python3 signals.py [-j 2]          # every clip of dataset.json not done yet -> signals/<id>.json
"""
import argparse, json, os, subprocess, sys
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
STEP = 0.1
W, H = 240, 135
SR = 16000


def frames(path, start, dur):
    """Upright gray frames at 10 fps, fitted in W x H."""
    vf = f'fps={1 / STEP:g},scale={W}:{H}:force_original_aspect_ratio=decrease:flags=fast_bilinear,format=gray'
    probe = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{start:.3f}', '-i', path, '-frames:v', '1', '-vf', vf.replace(f'fps={1 / STEP:g},', ''),
                            '-f', 'image2pipe', '-vcodec', 'png', '-'], capture_output=True, check=True).stdout
    h, w = cv2.imdecode(np.frombuffer(probe, np.uint8), cv2.IMREAD_GRAYSCALE).shape
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-threads', '2', '-ss', f'{start:.3f}', '-t', f'{dur:.3f}', '-i', path, '-an',
                          '-vf', vf, '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, h, w).astype(np.float32)


def motion(fr):
    h, w = fr.shape[1:]
    tall = 0.22 * max(h, w) if False else 0.22 * h
    cap = 0.02 * w * h
    k = np.ones((3, 3), np.uint8)
    area, far, capped, spread = [0.0], [0.0], [0.0], [0.0]
    for a, b in zip(fr[:-1], fr[1:]):
        d = np.abs(b - a)
        d -= np.median(d)
        m = cv2.morphologyEx((d > 12).astype(np.uint8), cv2.MORPH_CLOSE, k)
        n, _, st, cen = cv2.connectedComponentsWithStats(m)
        st, cen = st[1:], cen[1:]
        keep = st[:, cv2.CC_STAT_AREA] >= 3
        st, cen = st[keep], cen[keep]
        small = st[:, cv2.CC_STAT_HEIGHT] < tall
        area.append(float(m.mean()))
        far.append(float(st[small, cv2.CC_STAT_AREA].sum() / (w * h)))
        capped.append(float(np.minimum(st[:, cv2.CC_STAT_AREA], cap).sum() / (w * h)))
        # how spread out the moving bits are (a rally moves both sides of the court)
        spread.append(float(cen[small][:, 0].std() / w) if small.sum() > 1 else 0.0)
    return {'motion': area, 'motionFar': far, 'motionCapped': capped, 'motionSpread': spread}


def sound(path, start, dur, n):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{start:.3f}', '-t', f'{dur:.3f}', '-i', path, '-vn', '-ac', '1',
                          '-ar', str(SR), '-f', 's16le', '-'], capture_output=True).stdout
    x = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
    out = {k: [] for k in ('rms', 'flux', 'hitHigh', 'hitLow', 'voice')}
    if len(x) < SR * STEP:
        for k in out:
            out[k] = [0.0] * n
        return out, False
    sub = 160  # 10 ms
    nsub = len(x) // sub
    seg = x[:nsub * sub].reshape(nsub, sub) * np.hanning(sub)
    spec = np.abs(np.fft.rfft(seg, n=256, axis=1))  # 129 bins of 62.5 Hz
    f = np.fft.rfftfreq(256, 1 / SR)
    band = lambda lo, hi: np.log1p(spec[:, (f >= lo) & (f < hi)].sum(axis=1))
    hi, lo, vo = band(2000, 8000), band(60, 400), band(300, 3000)
    on = lambda e: np.clip(np.diff(e, prepend=e[0]), 0, None)
    ohi, olo = on(hi), on(lo)
    flux = np.clip(np.diff(np.log1p(spec), axis=0, prepend=np.log1p(spec[:1])), 0, None).sum(axis=1)
    per = int(STEP / 0.01)
    for i in range(n):
        a, b = i * per, min(nsub, (i + 1) * per)
        if a >= nsub:
            for k in out:
                out[k].append(out[k][-1] if out[k] else 0.0)
            continue
        e = x[a * sub:b * sub]
        out['rms'].append(float(20 * np.log10(np.sqrt(np.mean(e ** 2)) + 1e-6)))
        out['flux'].append(float(flux[a:b].mean()))
        out['hitHigh'].append(float(ohi[a:b].max()))
        out['hitLow'].append(float(olo[a:b].max()))
        out['voice'].append(float(vo[a:b].mean()))
    return out, True


def one(c):
    os.makedirs(os.path.join(HERE, 'signals'), exist_ok=True)
    dst = os.path.join(HERE, 'signals', c['id'] + '.json')
    if os.path.exists(dst):
        return c['id'], 'skip'
    a, b = c['window']
    path = os.path.join(HERE, c['file'])
    fr = frames(path, a, b - a)
    sig = motion(fr)
    n = len(sig['motion'])
    snd, has = sound(path, a, b - a, n)
    sig.update(snd)
    sig.update({'id': c['id'], 'startS': a, 'stepS': STEP, 'n': n, 'hasAudio': has})
    json.dump(sig, open(dst + '.tmp', 'w'))
    os.replace(dst + '.tmp', dst)
    return c['id'], n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('-j', type=int, default=2)
    ap.add_argument('--only-labelled', action='store_true')
    o = ap.parse_args()
    os.makedirs(os.path.join(HERE, 'signals'), exist_ok=True)
    ds = json.load(open(os.path.join(HERE, 'dataset.json')))
    if o.only_labelled:
        ds = [c for c in ds if c['label']]
    # labelled first: they are what the scores need
    ds.sort(key=lambda c: c['label'] is None)
    with ProcessPoolExecutor(o.j) as ex:
        for i, r in enumerate(ex.map(one, ds)):
            print(i + 1, len(ds), *r, flush=True)


if __name__ == '__main__':
    main()
