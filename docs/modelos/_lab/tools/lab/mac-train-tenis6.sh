#!/bin/bash
# Modo Foco lab, ON THE MAC: tennis ball detector v6 (2026-11-30) = v4 + lab/train/synth-tenis (1939 crops of the YouTube TRAINING clips with one small synthetic ball pasted on the far court, ../bola-tenis/lab/synth_balls.py); v4 = v1's recipe (init btpl + public beach tennis sets +
# the 21 lesson clips, btpl-tenis-own-t-*) + 25 clips of amateur matches from YouTube (13 videos, internal training
# authorized by the owners; dados/tenis/yt/treino), reviewed by Victor: clean-tenis-yv-* = their crops minus the
# 'not a ball' crops where v1 sees a ball (balls lying by the court, but also logos/shoes: ambiguous, left out).
# Not used: the test videos (dados/tenis/yt/teste, tenis-yt-*), tenis-own-a-*, Tennist (v2/v3 showed it does not help).
# Writes lab/models/ball_tiny_tenis6.pth and .onnx.
#   cd docs/modelos/_lab && caffeinate -dis -t 3600 bash tools/lab/mac-train-tenis6.sh 2>&1 | tee lab/train-tenis6.log
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "$(uname -s)" = "Darwin" ] || { echo "Run this on the Mac (macOS)."; exit 1; }
PY=lab/.venv/bin/python
[ -x "$PY" ] || { echo "lab/.venv not found (tools/lab/setup-mac.sh makes it)."; exit 1; }
T=$(sysctl -n hw.perflevel0.physicalcpu 2>/dev/null || sysctl -n hw.physicalcpu)
PUB=pub-bt01,pub-bt02,neg-bt01
OWN=$( (python3 tools/lab/caminhos.py trainglob 'btpl-tenis-own-t-*' | tr ' ' '\n'; python3 tools/lab/caminhos.py trainglob 'clean-tenis-yv-*' | tr ' ' '\n'; echo lab/train/synth-tenis) | xargs -n1 basename | paste -sd, -)
echo "== tenis6 ($(date +%H:%M)): $(echo "$OWN" | tr ',' '\n' | wc -l | tr -d ' ') own clips"
if [ ! -f "$(python3 tools/lab/caminhos.py model lab/models/ball_tiny_tenis6.pth)" ]; then
  "$PY" tools/lab/ball_train_pub.py train --model tiny --out tenis6 --threads "$T" --init ball_tiny_btpl --sets "$PUB" \
    --extra "$OWN" --iters 1200
fi
"$PY" tools/lab/ball_train_pub.py export --model tiny --out tenis6
echo "Done ($(date +%H:%M)). Tell Claude."
