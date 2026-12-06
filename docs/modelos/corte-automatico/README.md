# Cut bench (automatic clip trim) — 2026-11-24

Measures how close an automatic cut gets to the cut Victor made by hand in the editor, before any app code changes.
Product idea it serves: option (a), one suggested cut per clip, accepted or adjusted by the player (nothing applied on
its own, nothing processed without a tap). Prior attempt: `docs/highlights/` (October, removed from the app 2026-11-01).

## Data

- `dataset.py` reads every phone dump in `docs/modelos/_gravacoes-do-app/` (MMKV + clips). A clip whose cut was moved in the
  editor (> 0.2 s) is **labelled**: that cut is the reference. 148 such clips + the 7 marked by eye in October
  (`labels_eye.json`) = **155** (basquete 80, beach tennis 75, 7 recording days). Sports the app never classified were set
  by looking at a frame of each recording (`sport_fix.json`).
- Typical cut: basquete ~7.5 s (IQR 6.6–9.7), beach tennis ~10 s (8.8–12); 61–66 % of cuts end at the save.

## Signals (every 100 ms over the clip's window)

| Script | What | Runs |
|---|---|---|
| `signals.py` | picture motion (court only, blobs near the camera left out), loudness, spectral flux, sharp onsets high/low band, voice band | here (VM), ~3 s/clip |
| `people.py` | YOLOX-S (Apache-2.0, COCO) at 5 fps: people, ball, racket | here, ~15 s/clip |
| `vision-pose.swift` + `mac-vision.sh` | Apple Vision people + body pose at 5 fps (arm up = serve/smash), what the phone can run | **on the Mac** |

## Methods and scoring (`bench.py`, `startpick.py`)

Leave-one-day-out: the day being scored never trains anything (a court the model never saw).
`certo` = start and end both within 1.5 s of Victor's; `comeu_lance` = start more than 1.5 s late (part of the play
gone); `sobra_3s` = start 3 s+ early (still needs trimming); `iou` = overlap with Victor's cut.

    python3 dataset.py
    python3 signals.py -j 4                      # in chunks under 3 min on the VM (skips what is done)
    PYTHONPATH=/tmp/pylib python3 people.py -j 4
    PYTHONPATH=/tmp/pylib python3 bench.py [--det] [--pose]
    PYTHONPATH=/tmp/pylib python3 startpick.py [--det] [--pose]

## Results (155 clips)

| Method | certo | início ±1 s | início ±2 s | comeu lance | sobra 3 s+ | IoU |
|---|---|---|---|---|---|---|
| original (today) | 2 % | 6 % | 7 % | 0 % | 86 % | 48 % |
| fixo (last K s per sport) | **30 %** | 27 % | 48 % | 40 % | 4 % | **70 %** |
| outubro (prototype rule) | 17 % | 17 % | 28 % | 21 % | 39 % | 56 % |
| modelo (motion + sound) | 28 % | 25 % | 54 % | 37 % | 10 % | 69 % |
| modelo + YOLOX (people/ball/racket) | 24 % | 24 % | 50 % | 38 % | 10 % | 69 % |
| start picker + YOLOX | 27 % | 27 % | 46 % | 38 % | 13 % | 69 % |

Moving the fixed K longer trades "ate the play" for "left 3 s+": p50 40/4, p70 31/17, p90 19/51.

## Reading

- Motion, sound and a generic detector do **not** beat the fixed length: the model learns the length prior and little
  else. Event-locked averages around Victor's start are flat for beach tennis and only a slow ramp for basquete
  (people and their speed rise after the start).
- Looking at frames: in basquete the cut starts when the attack enters the half the camera films; in beach tennis, at the
  serve. Neither is "how much moved".
- Next signals to test, in order: Vision body pose (serve = arm up after a still moment), the app's own ball models
  (`ball_tiny_btpl` / `ball_tiny_gym`, far better than COCO's ball) for "ball in play", and position in the court half.
- No human ceiling yet: re-cutting ~20 clips blind would show how repeatable the reference itself is.
