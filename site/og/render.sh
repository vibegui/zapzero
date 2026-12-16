#!/bin/bash
# Renders og/*.html to public/*.png (1200x630) with headless Chrome. Run from site/.
set -euo pipefail
cd "$(dirname "$0")/.."
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
for f in og og-en og-parachute og-parachute-en; do
  "$CHROME" --headless=new --hide-scrollbars --window-size=1200,630 --force-device-scale-factor=1 \
    --virtual-time-budget=2000 --screenshot="$PWD/public/$f.png" "file://$PWD/og/$f.html" 2>/dev/null
done
