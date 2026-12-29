#!/usr/bin/env bash
# <asset>.raw.glb -> <asset>.web.glb, the V2-1 chain. Never optimize, meshopt, quantize or Draco. bash postprocess.sh OUT [id...]
set -eu
cd "$(dirname "$0")"; OUT=$PWD/${1:-final}; shift || true; export TMPDIR=$PWD/tmp; T=/data/media-stack/node/node_modules/.bin/gltf-transform
one() { n=$1; S=1024; case $n in overwick|grandwick) S=2048;; esac; w=$OUT/steps/$n; mkdir -p "$w"; {
  $T dedup "$OUT/$n.raw.glb" "$w/1.glb" --materials false --meshes false --skins false
  $T prune "$w/1.glb" "$w/2.glb" --keep-leaves true --keep-attributes true --keep-solid-textures true
  $T resize "$w/2.glb" "$w/3.glb" --width $S --height $S
  $T webp "$w/3.glb" "$w/4.glb" --quality 90 --slots baseColorTexture
  $T webp "$w/4.glb" "$OUT/$n.web.glb" --lossless true --formats png
  } > "$OUT/logs/$n.chain.log" 2>&1
  $T validate "$OUT/$n.web.glb" > "$OUT/logs/$n.validate.txt" 2>&1 || true
  $T validate "$OUT/$n.raw.glb" > "$OUT/logs/$n.raw.validate.txt" 2>&1 || true
  $T inspect "$OUT/$n.web.glb" > "$OUT/logs/$n.inspect.txt" 2>&1; echo "CHAIN OK $n $(stat -c %s "$OUT/$n.web.glb")"; }
[ $# -gt 0 ] || set -- pipla mox dob fenn gildy overwick grandwick
for n in "$@"; do one $n & done; wait
