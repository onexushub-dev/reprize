#!/bin/bash
# Cut bench, ON THE MAC: Vision people + body pose for every labelled clip (vision-pose.swift). Skips clips already done.
#   cd docs/modelos/corte-automatico && bash mac-vision.sh
set -euo pipefail
cd "$(dirname "$0")"
[ "$(uname -s)" = "Darwin" ] || { echo "Run this on the Mac (macOS)."; exit 1; }
mkdir -p _claude
swiftc -O vision-pose.swift -o _claude/vision-pose
_claude/vision-pose
