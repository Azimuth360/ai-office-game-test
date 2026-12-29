"""blender -b -P render-boss.py -- dir=DIR out=PREFIX : Kilnmaw, its three stages side by side, front and back."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scene23 import *
A = args(); s = start(A); k = load(f"{A['dir']}/kilnmaw.{A.get('ext', 'raw')}.glb"); th = V1["arenas"]["cinderkettle"]["theme"]
yaw = float(A.get("yaw", 18)); open_ = A.get("open") == "1"
for i in (1, 2, 3):
    x = (i - 2) * 2.75
    for q in ("Body", "EyeClosed" if open_ else "EyeOpen", "OpenDoors" if open_ else "ClosedGrate"): put(k[f"SM_Kilnmaw_S{i}_{q}"], T(x, 0, 0, yaw))
block((-9, -.1, -6), (9, 0, 6), plain(th["floorA"], 0.8, 0))
light(s, th); shoot(s, A, (0, 1.55, 0, float(A.get("dist", 10.5)), float(A.get("pitch", 20)), 0), A["out"])
