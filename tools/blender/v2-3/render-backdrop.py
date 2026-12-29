"""blender -b -P render-backdrop.py -- id=ARENA dir=DIR kits=DIR out=X.png : the backdrop around a flat arena of kit floors, seen from the game camera's side."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scene23 import *
A = args(); s = start(A); aid = A["id"]; NAME = aid.capitalize(); AR = V1["arenas"][aid]; th = AR["theme"]; ext = A.get("ext", "raw")
b = load(f"{A['dir']}/{aid}-backdrop.{ext}.glb")
for k in b: put(b[k])
X, Z = AR["max"]["x"] - 1.5, AR["max"]["z"] - 1.5
block((-X, -4, -Z), (X, 0, Z), plain(th["floorA"], 0.7)); block((-X, 0, -Z), (X, 0.12, -Z + 0.2), plain(th["trim"], 0.5))
light(s, th); shoot(s, A, (0, 0.5, -Z + 7, float(A.get("dist", 27)), float(A.get("pitch", 34)), float(A.get("yaw", 0))), A["out"])
