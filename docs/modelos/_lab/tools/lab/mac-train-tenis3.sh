#!/bin/bash
# Modo Foco lab, ON THE MAC: tennis ball detector v3 (2026-11-30). Same recipe as v1 (mac-train-tenis.sh), plus court
# variety: the Tennist data set's side-view shots (Mendeley 75m8vz7jr2, CC BY 4.0; clay + indoor wood), 7 training
# clips tennist-t-* (Victor reviewed the ball). Their crops WITHOUT own_relabel: one ball per shot and no balls lying
# around, and the relabel's extra "balls" there were lamps, holes in the wall and shoes (../bola-tenis/lab/added.jpg). Never used here: tenis-own-a-* , tennist-in/out-* (32 Tennist shots)
# and tenis-yt-* (YouTube screen recordings: test only, never training).
# v3 = v2 with ONLY the Tennist crops that have the ball (pos-tennist-t-*): v2 used their ~960 'not a ball' crops
# around the detector's other candidates, which include balls lying by the court, and lost the far ball on clay
# (YouTube clay 70 -> 37-52%).
# Writes lab/models/ball_tiny_tenis3.pth and .onnx. Keep the Mac awake (caffeinate -dis -t 3600).
#   cd docs/modelos/_lab && bash tools/lab/mac-train-tenis3.sh 2>&1 | tee lab/train-tenis3.log
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "$(uname -s)" = "Darwin" ] || { echo "Run this on the Mac (macOS)."; exit 1; }
PY=lab/.venv/bin/python
[ -x "$PY" ] || { echo "lab/.venv not found (tools/lab/setup-mac.sh makes it)."; exit 1; }
T=$(sysctl -n hw.perflevel0.physicalcpu 2>/dev/null || sysctl -n hw.physicalcpu)
PUB=pub-bt01,pub-bt02,neg-bt01
OWN=$( (python3 tools/lab/caminhos.py trainglob 'btpl-tenis-own-t-*' | tr ' ' '\n'; python3 tools/lab/caminhos.py trainglob 'pos-tennist-t-*' | tr ' ' '\n') | xargs -n1 basename | paste -sd, -)
echo "== tenis3 ($(date +%H:%M)): $(echo "$OWN" | tr ',' '\n' | wc -l | tr -d ' ') own clips"
if [ ! -f "$(python3 tools/lab/caminhos.py model lab/models/ball_tiny_tenis3.pth)" ]; then
  "$PY" tools/lab/ball_train_pub.py train --model tiny --out tenis3 --threads "$T" --init ball_tiny_btpl --sets "$PUB" \
    --extra "$OWN" --iters 1200
fi
"$PY" tools/lab/ball_train_pub.py export --model tiny --out tenis3
echo "Done ($(date +%H:%M)). Tell Claude."
