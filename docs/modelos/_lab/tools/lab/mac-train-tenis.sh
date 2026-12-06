#!/bin/bash
# Modo Foco lab, ON THE MAC: the first tennis ball detector (2026-11-29). Same recipe as beach tennis' btpl (test 48),
# started from the app's beach tennis model (ball_tiny_btpl, which already finds ~90% of the tennis balls zero-shot):
#   tenis : btpl + the public beach tennis sets (kept so it does not forget) + the 21 tennis training clips' crops with
#           every real ball marked (btpl-tenis-own-t-*; Victor reviewed the ball in play), 1,000 iterations.
# The 6 test clips (tenis-own-a-*) are never used here. Writes lab/models/ball_tiny_tenis.pth and .onnx. Keep the Mac awake.
#   cd docs/modelos/_lab && bash tools/lab/mac-train-tenis.sh 2>&1 | tee lab/train-tenis.log
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "$(uname -s)" = "Darwin" ] || { echo "Run this on the Mac (macOS)."; exit 1; }
PY=lab/.venv/bin/python
[ -x "$PY" ] || { echo "lab/.venv not found (tools/lab/setup-mac.sh makes it)."; exit 1; }
T=$(sysctl -n hw.perflevel0.physicalcpu 2>/dev/null || sysctl -n hw.physicalcpu)
PUB=pub-bt01,pub-bt02,neg-bt01
OWN=$(python3 tools/lab/caminhos.py trainglob 'btpl-tenis-own-t-*' | tr ' ' '\n' | xargs -n1 basename | paste -sd, -)
echo "== tenis ($(date +%H:%M)): $(echo "$OWN" | tr ',' '\n' | wc -l | tr -d ' ') own clips"
if [ ! -f "$(python3 tools/lab/caminhos.py model lab/models/ball_tiny_tenis.pth)" ]; then
  "$PY" tools/lab/ball_train_pub.py train --model tiny --out tenis --threads "$T" --init ball_tiny_btpl --sets "$PUB" \
    --extra "$OWN" --iters 1000
fi
"$PY" tools/lab/ball_train_pub.py export --model tiny --out tenis
echo "Done ($(date +%H:%M)). Tell Claude."
