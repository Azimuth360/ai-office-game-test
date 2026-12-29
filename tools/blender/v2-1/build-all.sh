#!/usr/bin/env bash
# Builds every V2-1 asset into OUT. Seven independent Blender processes share the 48 CPU threads.
set -u
cd "$(dirname "$0")"; OUT=$PWD/${1:-final}; SPP=${2:-128}; mkdir -p "$OUT/logs" tmp; export TMPDIR=$PWD/tmp
b() { log=$1; th=$2; shift 2; blender -b -t "$th" --factory-startup --python-exit-code 7 -P "$@" out="$OUT" spp="$SPP" > "$OUT/logs/$log.log" 2>&1 || echo "FAILED $log"; }
b tuggs 10 gen-tuggs.py -- &
b wall 8 gen-mossgear-kit.py -- part=wall &
b crate 8 gen-mossgear-kit.py -- part=crate &
b pillar 7 gen-mossgear-kit.py -- part=pillar &
b floor 5 gen-mossgear-kit.py -- part=floor &
(b bomb1 5 gen-bombs.py -- tier=1; b bomb2 5 gen-bombs.py -- tier=2) &
b bomb3 5 gen-bombs.py -- tier=3 &
wait
grep -hE "TOTAL|BOUNDS|DONE|Error|line [0-9]" "$OUT"/logs/{bomb1,bomb2,bomb3,floor,wall,crate,pillar,tuggs}.log
