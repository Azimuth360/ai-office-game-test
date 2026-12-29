#!/usr/bin/env bash
# bash backdrops.sh OUT SIZE SPP [preview] : five backdrops side by side, in the foreground. SIZE=count only counts.
cd "$(dirname "$0")"; OUT=$PWD/$1; mkdir -p "$OUT/logs" tmp; export TMPDIR=$PWD/tmp PYTHONDONTWRITEBYTECODE=1; X="size=$2"; [ "$2" = count ] && X="count=1"
for i in tidelock cinderkettle nullspire wickwell clockloft; do (
timeout 500 blender -b -t 9 --factory-startup --python-exit-code 7 -P gen-backdrops.py -- id=$i out="$OUT" $X spp=${3:-8} > "$OUT/logs/$i-backdrop.log" 2>&1 || echo "FAILED $i"
[ -z "$4" ] || timeout 300 blender -b -t 9 --factory-startup --python-exit-code 7 -P render-backdrop.py -- id=$i dir="$OUT" spp=20 w=1300 h=640 out="$OUT/$i-backdrop.png" > "$OUT/logs/$i-backdrop.render.log" 2>&1 || echo "RENDER FAILED $i" ) & done; wait
grep -hE "BAD|BOUNDS|TOTAL|Error|line [0-9]" "$OUT"/logs/*-backdrop.log "$OUT"/logs/*-backdrop.render.log 2>/dev/null; date +"backdrops %T"
