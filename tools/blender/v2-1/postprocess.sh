#!/usr/bin/env bash
# <asset>.raw.glb -> <asset>.web.glb. Never optimize, meshopt, quantize or Draco.
set -eu
cd "$(dirname "$0")"; OUT=$PWD/${1:-final}; export TMPDIR=$PWD/tmp; T=/data/media-stack/node/node_modules/.bin/gltf-transform
one() { n=$1; w=$OUT/steps/$n; mkdir -p "$w"; {
  $T dedup "$OUT/$n.raw.glb" "$w/1.glb" --materials false --meshes false --skins false
  $T prune "$w/1.glb" "$w/2.glb" --keep-leaves true --keep-attributes true --keep-solid-textures true
  $T resize "$w/2.glb" "$w/3.glb" --width 1024 --height 1024
  $T webp "$w/3.glb" "$w/4.glb" --quality 90 --slots baseColorTexture
  $T webp "$w/4.glb" "$OUT/$n.web.glb" --lossless true --formats png
  } > "$OUT/logs/$n.chain.log" 2>&1
  $T validate "$OUT/$n.web.glb" > "$OUT/logs/$n.validate.txt" 2>&1 || true
  $T inspect "$OUT/$n.web.glb" > "$OUT/logs/$n.inspect.txt" 2>&1; echo "CHAIN OK $n"; }
for n in bomb-tier1 bomb-tier2 bomb-tier3 mossgear-floor mossgear-wall crate mossgear-pillar tuggs; do one $n & done
wait
