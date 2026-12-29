"""blender -b -P render-kit.py -- id=ARENA dir=DIR ext=web|raw out=X.png : a corner of an arena built from the kit as the game builds it."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scene23 import *
A = args(); s = start(A); aid = A["id"]; NAME = aid.capitalize(); th = V1["arenas"][aid]["theme"]
k = load(f"{A['dir']}/{aid}-kit.{A.get('ext', 'raw')}.glb"); F, W, P = (k[f"SM_{NAME}_{q}"] for q in ("Floor", "Wall", "Pillar"))
odd = tinted(F, [b / a for a, b in zip(lin(th["floorA"]), lin(th["floorB"]))], "odd")
for ix in range(7):
    for iz in range(5):
        put(F, T(-7 + 2 * ix, -0.09, -5 + 2 * iz), odd if (ix + iz) % 2 else None)
for x, z, h in [(-7, -5, 2), (-5, -5, 2), (-3, -5, 1), (-1, -5, 1), (1, -5, 1), (-7, -3, 1), (-7, -1, 1), (5, -5, 1), (5, -3, 1)]:
    for y in range(h):
        put(W, T(x, 1.5 * y, z))
if aid == "cinderkettle": put(P, T(1.4, 0.76, 0.6)); put(P, T(-3.2, 0.76, 2.6, 90)); put(P, T(-0.5, 2.25, -4.2))
else: put(P, T(1.2, 0.76, 0.4)); put(P, T(-3.0, 0.76, 1.6)); put(P, T(-0.6, 2.25, -4.0))
tr = plain(th["trim"], 0.55, 0.18)
block((-7, -.21, 5), (7, .01, 5.22), tr); block((-7, -4, -5), (7, -.1, 5), plain(th["fascia"])); block((-3, 1.28, -3), (3, 1.5, -2.78), tr)
light(s, th); shoot(s, A, (0, 0.4, -0.6, float(A.get("dist", 17)), 50, 0), A["out"])
