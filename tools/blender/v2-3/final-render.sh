#!/usr/bin/env bash
# Preview pictures from the finished .web.glb files, foreground, four at a time.
cd "$(dirname "$0")"; export TMPDIR=$PWD/tmp PYTHONDONTWRITEBYTECODE=1; F=$PWD/final; P=$F/preview; mkdir -p $P; B="timeout 170 blender -b -t 12 --factory-startup --python-exit-code 7"
r() { n=$1; shift; $B "$@" out=$P/$n.png > $F/logs/$n.render.log 2>&1 || echo "FAILED $n"; }
AR="tidelock cinderkettle nullspire wickwell clockloft"
for i in $AR; do echo "r $i-kit -P render-kit.py -- id=$i dir=$F ext=web spp=40 w=1200 h=760"; echo "r $i-backdrop -P render-backdrop.py -- id=$i dir=$F ext=web spp=32 w=1300 h=640"; done > tmp/jobs
echo "r kilnmaw-front -P render-boss.py -- dir=$F ext=web spp=40 w=1500 h=640 dist=9.2
r kilnmaw-back -P render-boss.py -- dir=$F ext=web spp=40 w=1500 h=640 dist=9.2 yaw=205 open=1
r props -P render-props.py -- dir=$F ext=web spp=40 w=1200 h=680 dist=8" >> tmp/jobs
export B F P; export -f r; xargs -P 4 -I{} bash -c "{}" < tmp/jobs; ls $P | wc -l; date +"renders %T"
