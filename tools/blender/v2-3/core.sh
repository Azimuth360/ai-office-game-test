#!/usr/bin/env bash
# bash core.sh OUT [FROM] : props and Kilnmaw at final size. With FROM: Kilnmaw on one thread, colour and ORM reused from FROM (byte-exact normal map).
cd "$(dirname "$0")"; OUT=$PWD/$1; mkdir -p "$OUT/logs" tmp; export TMPDIR=$PWD/tmp PYTHONDONTWRITEBYTECODE=1; B="timeout 560 blender -b --factory-startup --python-exit-code 7"
( $B -t 8 -P gen-props.py -- out="$OUT" size=1024 spp=64 > "$OUT/logs/props.log" 2>&1; echo props $? ) &
if [ -n "${2:-}" ]; then FR_REUSE=$PWD/$2/textures $B -t 1 -P gen-kilnmaw.py -- out="$OUT" size=2048 spp=64 > "$OUT/logs/kilnmaw.log" 2>&1; echo kilnmaw exact $?
else $B -t 40 -P gen-kilnmaw.py -- out="$OUT" size=2048 spp=64 > "$OUT/logs/kilnmaw.log" 2>&1; echo kilnmaw $?; fi; wait; date +"core %T"
