#!/usr/bin/env bash
# Preview PNGs from the final .web.glb files. bash render-all.sh final
set -u
cd "$(dirname "$0")"; F=${1:-final}; O=$PWD/$F/previews; mkdir -p "$O"; export TMPDIR=$PWD/tmp
R="blender -b -t 15 --factory-startup --python-exit-code 7 -P render-preview.py -- spp=${2:-64}"
g() { echo "$F/$1.web.glb"; }
$R items="$(g bomb-tier1)@-5.6,0.32,0,0,label=Bomb_tier_1|752_tris;$(g bomb-tier2)@-4.2,0.5,0,0,label=Bomb_tier_2|819_tris;$(g bomb-tier3)@-2.4,0.75,0,0,label=Bomb_tier_3|837_tris;$(g tuggs)@-0.7,0,0.1,20,label=Tuggs|5864_tris,lz=0.9;$(g crate)@0.7,0.5,0,20,only=SM_Crate_Wood,label=Crate|200_tris;$(g crate)@2.2,0.5,0,-15,only=SM_Crate_Wood_Dmg1,label=Crate_damaged|241_tris;$(g mossgear-pillar)@3.7,1.5,0,25,label=Pillar|532_tris;$(g mossgear-wall)@4.7,0,-1.2,0,label=Wall_2x1.5x2_m|82_tris,lx=1,lz=2.2;$(g mossgear-floor)@7.2,0,-1.2,0,label=Floor_2x2_m|18_tris,lx=1,lz=2.2" cam=1.5,0.7,0,10.4,26,0 w=1920 h=720 out=$O/contact-sheet.png > $F/logs/r1.log 2>&1 &
I=""; for x in -4 -2 0 2; do for z in -4 -2 0; do I="$I;$(g mossgear-floor)@$x,-0.1,$z,0"; done; done
W=""; for x in -4 -2 0 2; do W="$W;$(g mossgear-wall)@$x,0,-6,0"; done
$R items="${I#;}$W;$(g crate)@-1,0.5,-1.4,0,only=SM_Crate_Wood;$(g crate)@-2.3,0.5,-1.4,0,only=SM_Crate_Wood_Dmg1;$(g mossgear-pillar)@2.4,1.5,-2.4,0;$(g tuggs)@0.4,0,-1.2,15;$(g tuggs)@-0.8,1.5,-4.8,-20,pal=1;$(g bomb-tier1)@1.4,0.32,-0.6,0,hide=Remote;$(g bomb-tier2)@1.0,0.5,-2.9,0,hide=Remote;$(g bomb-tier3)@-3,0.75,-3,0,hide=Remote" cam=-0.2,0.7,-2.5,9.5,50,0 w=1600 h=900 floor=none out=$O/diorama-game-camera.png > $F/logs/r2.log 2>&1 &
T=$(g tuggs)
$R items="$T@-2.4,0,0,15,pal=0;$T@-1.2,0,0,15,pal=1;$T@0,0,0,15,pal=2;$T@1.2,0,0,15,pal=3;$T@2.4,0,0,15,pal=4;$T@-2.4,0,-1.7,-45;$T@-1.2,0,-1.7,-90;$T@0,0,-1.7,180;$T@1.2,0,-1.7,135;$T@2.4,0,-1.7,45" cam=0,0.45,-0.7,6.2,30,0 w=1920 h=1000 out=$O/tuggs-turnaround-palettes.png > $F/logs/r3.log 2>&1 &
wait; grep -hE "RENDERED|Error|line [0-9]" $F/logs/r[123].log
