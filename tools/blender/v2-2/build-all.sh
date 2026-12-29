#!/usr/bin/env bash
# Builds every V2-2 asset into OUT. Seven independent Blender processes share the 48 CPU threads. bash build-all.sh OUT
set -u
cd "$(dirname "$0")"; OUT=$PWD/${1:-final}; mkdir -p "$OUT/logs" tmp; export TMPDIR=$PWD/tmp PYTHONDONTWRITEBYTECODE=1
b() { blender -b -t "$2" --factory-startup --python-exit-code 7 -P "$3" -- id="$1" out="$OUT" size="$4" spp="$5" > "$OUT/logs/$1.log" 2>&1 || echo "FAILED $1"; }
b overwick 14 gen-bosses.py 2048 64 & b grandwick 14 gen-bosses.py 2048 64 &
for c in pipla mox dob fenn gildy; do b $c 6 gen-chars.py 1024 96 & done
wait
grep -hE "TOTAL|DONE|Error|line [0-9]" "$OUT"/logs/{pipla,mox,dob,fenn,gildy,overwick,grandwick}.log; date +"built %T"
