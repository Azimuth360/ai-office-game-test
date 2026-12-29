#!/usr/bin/env bash
# bash kits.sh OUT SIZE SPP [preview] : five arena kits side by side, in the foreground.
cd "$(dirname "$0")"; OUT=$PWD/$1; mkdir -p "$OUT/logs" tmp; export TMPDIR=$PWD/tmp PYTHONDONTWRITEBYTECODE=1
for i in tidelock cinderkettle nullspire wickwell clockloft; do (
timeout 500 blender -b -t 9 --factory-startup --python-exit-code 7 -P gen-kits.py -- id=$i out="$OUT" size=$2 spp=$3 > "$OUT/logs/$i-kit.log" 2>&1 || echo "FAILED $i"
[ -z "$4" ] || timeout 300 blender -b -t 9 --factory-startup --python-exit-code 7 -P render-kit.py -- id=$i dir="$OUT" ext=raw spp=24 w=1200 h=760 out="$OUT/$i-kit.png" > "$OUT/logs/$i-kit.render.log" 2>&1 || echo "RENDER FAILED $i" ) & done; wait
grep -hE "TOTAL|Error|line [0-9]" "$OUT"/logs/*-kit.log "$OUT"/logs/*-kit.render.log; date +"kits %T"
