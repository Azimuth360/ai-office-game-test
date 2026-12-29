"""blender -b -P render-props.py -- dir=DIR out=X.png : props with V1's colours multiplied in, as the game does."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scene23 import *
A = args(); s = start(A); k = load(f"{A['dir']}/props.{A.get('ext', 'raw')}.glb")
rows = [("SM_Prop_Barrel", ["#B8562F", "#FF8A3C", "#FFFFFF"], 0.45), ("SM_Prop_Crystal", ["#8E63D8", "#4FC6D8", "#FFFFFF"], 0.40), ("SM_Prop_Mine", ["#D8483A", "#5A6070", "#FFFFFF"], 0.05), ("SM_Hazard_BouncePad", ["#3FA7B8", "#C9A23A", "#FFFFFF"], 0.08), ("SM_Hazard_BounceSpring", ["#8C96A8", "#C9A23A", "#FFFFFF"], 0.06)]
for i, (n, cs, y) in enumerate(rows):
    for j, c in enumerate(cs): put(k[n], T((i - 2) * 1.35, y, (j - 1) * 1.3), tinted(k[n], lin(c), f"t{i}{j}"))
block((-9, -.1, -6), (9, 0, 6), plain("#5A5560", 0.8, 0)); light(s, V1["arenas"]["wickwell"]["theme"]); shoot(s, A, (0, 0.2, 0, 9.0, 42, 0), A["out"])
