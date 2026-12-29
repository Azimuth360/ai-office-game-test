#!/usr/bin/env bash
# Byte-reproducible bosses. Blender computes tangents of meshes above about 10,000 faces on several threads, which gives last-digit noise in the
# normal map. So the whole process runs with -t 1 and takes colour and ORM (which repeat exactly) from an earlier build. bash build-bosses-exact.sh OUT FROM
set -u
cd "$(dirname "$0")"; OUT=$PWD/$1; mkdir -p "$OUT/logs" tmp; export TMPDIR=$PWD/tmp PYTHONDONTWRITEBYTECODE=1 FR_REUSE=$PWD/$2/textures
for b in overwick grandwick; do blender -b -t 1 --factory-startup --python-exit-code 7 -P gen-bosses.py -- id=$b out="$OUT" size=2048 spp=64 > "$OUT/logs/$b.log" 2>&1 || echo "FAILED $b" & done; wait
date +"exact built %T $1"
