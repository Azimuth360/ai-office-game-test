#!/usr/bin/env bash
# Collects the final files in release/: characters from final/, bosses from the reproducible build one1/. Then web chain, validators, checks and boss previews.
set -u
cd "$(dirname "$0")"; export TMPDIR=$PWD/tmp PYTHONDONTWRITEBYTECODE=1; mkdir -p release/logs release/textures previews/logs
for c in pipla mox dob fenn gildy; do cp -p final/$c.{blend,raw.glb,web.glb} release/; cp -p final/logs/$c.* release/logs/; cp -p final/textures/T_${c^}_* release/textures/; done
for c in overwick grandwick; do cp -p one1/$c.{blend,raw.glb} release/; cp -p one1/logs/$c.log release/logs/; cp -p one1/textures/T_${c^}_* release/textures/; done
bash postprocess.sh release overwick grandwick
python3 check-glb.py release
D=$PWD/release; X="+HoverCap+EyeClosed"
for c in overwick grandwick; do F=$D/$c.web.glb; [ $c = overwick ] && y=1.5 || y=1.8
blender -b -t 14 --factory-startup --python-exit-code 7 -P render22.py -- spp=96 text=0.26 items="$F@-5.6,0,0,14,hide=S2+S3$X,label=Stage_1,lz=2.1;$F@-1.9,0,0,6,hide=S1+S3$X,label=Stage_2,lz=2.1;$F@1.9,0,0,-6,hide=S1+S2$X,label=Stage_3,lz=2.1;$F@5.5,0,0,-14,hide=S2+S3+S1_Cap+EyeClosed,label=Exposed,lz=2.1;$F@-3.8,0,-4.4,180,hide=S2+S3$X;$F@3.6,0,-4.4,-10,hide=S1+S2+HoverCap+EyeOpen,label=Asleep,lx=0.45,lz=1.9" cam=0.3,1.0,-0.7,17.5,27,0 w=1920 h=1080 out=$PWD/previews/$c-stages.png > previews/logs/$c.log 2>&1 & done; wait
grep -h Error previews/logs/*.log; date +"released %T"; ls -la previews/*.png
