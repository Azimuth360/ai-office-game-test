"""FUSE RIOT V2-1 bombs, tiers 1 to 3. Usage: blender -b -P gen-bombs.py -- tier=1 out=DIR [spp=96] [size=512]
Origin: centre of the body. Colours: V1 src/art/bombs.js. Body radii: BOMB.radius 0.32 / 0.50 / 0.75 m.
Nodes: SM_Bomb_TierN > SM_Bomb_TierN_Body, pivot_fuse > SM_Bomb_TierN_Fuse + pivot_spark > SM_Bomb_TierN_Spark, pivot_remote > SM_Bomb_TierN_Remote
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from frlib import *

A = args()
tier, out, size, spp = int(A["tier"]), A["out"], int(A.get("size", 512)), int(A.get("spp", 96))
begin()
R = {1: 0.32, 2: 0.50, 3: 0.75}[tier]
body_c = {1: "#24304F", 2: "#7A2BB8", 3: "#D91E2A"}[tier]
accent = {1: "#C99A4A", 2: "#BFC5D4", 3: "#4A3038"}[tier]
glow = {1: "#FFE169", 2: "#FF6B2B", 3: "#FF6A00"}[tier]
fuse_c = {1: "#8A6A48", 2: "#8A6A48", 3: "#7A5038"}[tier]
name = f"SM_Bomb_Tier{tier}"
bev = R * 0.035


def body_detail(n):
    x, y, z = n.xyz(n.pos())
    d = {}
    if tier == 1:
        # A brass gear badge on the front, turned up towards the camera.
        c, s = math.cos(math.radians(38)), math.sin(math.radians(38))
        v = n.math("SUBTRACT", n.math("MULTIPLY", z, c), n.math("MULTIPLY", n.math("MULTIPLY", y, -1.0), s))
        front = n.step(n.math("ADD", n.math("MULTIPLY", y, -c), n.math("MULTIPLY", z, s)), 0.0, R * 0.2)
        g = n.math("MULTIPLY", n.gear(x, v, R * 0.44, 8, depth=0.2, hole=0.46, soft=R * 0.018), front)
        d["color"] = n.mix(g, lin(body_c), lin(accent))
        d["metal"] = n.math("ADD", 0.12, n.math("MULTIPLY", g, 0.78))
        d["rough"] = n.math("SUBTRACT", 0.36, n.math("MULTIPLY", g, 0.04))
        d["height"] = n.math("MULTIPLY", g, R * 0.02)
    if tier == 2:
        # Two glowing seams, one on each side of the steel band.
        a = n.math("ABSOLUTE", n.math("SUBTRACT", n.math("ABSOLUTE", z), R * 0.31))
        g = n.step(a, R * 0.045, R * 0.030)
        rim = n.step(a, R * 0.085, R * 0.055)
        d["color"] = n.mix(rim, lin(body_c), n.mix(g, lin("#2C0F45"), lin(glow)))
        d["glow"] = g
        d["height"] = n.math("MULTIPLY", rim, -R * 0.02)
    if tier == 3:
        # Two molten sawtooth belts. The teeth point at the studs and between them.
        ang = n.math("ARCTAN2", x, n.math("MULTIPLY", y, -1.0))
        saw = n.math("ABSOLUTE", n.math("SUBTRACT", n.math("FRACT", n.math("ADD", n.math("MULTIPLY", ang, 10 / math.tau), 0.5)), 0.5))
        mid = n.math("ADD", R * 0.36, n.math("MULTIPLY", saw, R * 0.26))
        a = n.math("ABSOLUTE", n.math("SUBTRACT", n.math("ABSOLUTE", z), mid))
        g = n.step(a, R * 0.058, R * 0.044)
        dark = n.step(a, R * 0.115, R * 0.085)
        d["color"] = n.mix(dark, lin(body_c), n.mix(g, lin("#4A0C10"), lin(glow)))
        d["glow"] = g
        d["height"] = n.math("MULTIPLY", dark, -R * 0.018)
    return d


BODY = paint("body", body_c, rough=0.36 if tier < 3 else 0.42, metal=0.12, glow=glow if tier > 1 else None, bevel=bev,
             detail=body_detail, mottle=0.08, ao=R * 0.35)
METAL = paint("metal", accent, rough=0.30, metal=0.9 if tier < 3 else 0.7, bevel=bev, wear=0.7, ao=R * 0.25)


def rope(n):
    _, _, z = n.xyz(n.pos())
    x, y, _ = n.xyz(n.pos())
    w = n.math("SINE", n.math("MULTIPLY", n.math("ADD", z, n.math("ADD", x, y)), 26.0 / R))
    t = n.step(w, -0.4, 0.6)
    return {"color": n.mix(t, lin("#4A3426"), lin(fuse_c)), "height": n.math("MULTIPLY", t, R * 0.012)}


ROPE = paint("rope", fuse_c, rough=0.85, bevel=bev * 0.5, detail=rope, mottle=0)
SPARK = paint("spark", glow, rough=0.5, glow=glow, wear=0, cavity=0, mottle=0)
LAMP = paint("lamp", "#8FF5D2", rough=0.25, glow="#6CF0C4", glow_power=0.9, wear=0, cavity=0.2, mottle=0)

root = empty(name)
b = Mesh(name + "_Body")
b.add(ball(R, 24, 12 if tier == 1 else 10), BODY, sharp=60)
if tier == 1:
    b.add(lathe([(R * 0.44, R * 0.84), (R * 0.47, R * 0.93), (R * 0.38, R * 1.03), (R * 0.24, R * 1.05), (0, R * 1.02)], 16), METAL)
    top = R * 1.03
elif tier == 2:
    b.add(lathe([(R * 0.965, -R * 0.17), (R * 1.045, -R * 0.13), (R * 1.045, R * 0.13), (R * 0.965, R * 0.17)], 24), METAL)
    for i in range(6):
        a = math.tau * (i + 0.5) / 6
        b.add(box((R * 0.17, R * 0.17, R * 0.06), rot=Matrix.Rotation(a, 3, "Y"), at=(math.sin(a) * R * 1.028, 0, math.cos(a) * R * 1.028)), METAL)
    b.add(lathe([(R * 0.42, R * 0.86), (R * 0.42, R * 1.00), (R * 0.30, R * 1.09), (0, R * 1.06)], 14), METAL)
    top = R * 1.07
else:
    for i in range(10):
        a = math.tau * (i + 0.5) / 10
        d = (math.sin(a), 0, math.cos(a))
        b.add(lathe([(R * 0.125, -R * 0.06), (R * 0.105, R * 0.045), (0, R * 0.10)], 6,
                    at=(d[0] * R * 0.94, 0, d[2] * R * 0.94), axis=d), METAL)
    b.add(lathe([(R * 0.46, R * 0.80), (R * 0.50, R * 0.95), (R * 0.36, R * 1.00), (R * 0.30, R * 1.12), (0, R * 1.10)], 12), METAL)
    for i in range(4):
        a = math.tau * (i + 0.5) / 4
        b.add(box((R * 0.15, R * 0.20, R * 0.13), at=(math.sin(a) * R * 0.42, R * 1.02, math.cos(a) * R * 0.42),
                  rot=Matrix.Rotation(a, 3, "Y"), chamfer=0, open_faces=((0, -1, 0),)), METAL)
    top = R * 1.11
body = b.build(root)

fuse_r = R * {1: 0.075, 2: 0.075, 3: 0.085}[tier]
tip = (R * 0.60, R * {1: 1.36, 2: 1.40, 3: 1.40}[tier], 0)
pts = [(0, top - R * 0.03, 0), (R * 0.02, top + R * 0.14, 0), (R * 0.13, top + R * 0.30, 0), (R * 0.32, top + R * 0.37, 0),
       (R * 0.49, (top + R * 0.36 + tip[1]) / 2 + R * 0.02, 0), tip]
pf = empty("pivot_fuse", (0, top, 0), root)
f = Mesh(name + "_Fuse", (0, top, 0))
f.add(tube(pts, [fuse_r] * 5 + [fuse_r * 0.9], 6 if tier == 1 else 5, up=(0, 0, 1)), ROPE, sharp=75)
fuse = f.build(pf)
ps = empty("pivot_spark", tip, pf)
s = Mesh(name + "_Spark", tip)
sp = sparkle(R * {1: 0.27, 2: 0.25, 3: 0.24}[tier])
bmesh.ops.transform(sp, matrix=Matrix.Translation(tip), verts=sp.verts)
s.add(sp, SPARK, sharp=20)
spark = s.build(ps)
la = Vector((0.52, 0.62, 0.42)).normalized()
at = la * R * 0.985
pr = empty("pivot_remote", at, root)
r = Mesh(name + "_Remote", at)
r.add(lathe([(R * 0.13, -R * 0.03), (R * 0.12, R * 0.05), (0, R * 0.10)], 8, at=at, axis=la), LAMP, sharp=80)
lamp = r.build(pr)

obs = [body, fuse, spark, lamp]
triangulate(obs)
unwrap(obs, 0.010)
bake(f"Bomb_Tier{tier}", obs, size, os.path.join(out, "textures"), spp, glow=True, shy=(lamp,))
total = sum(tris(o) for o in obs)
print("TOTAL", name, total)
assert total <= 900, total
finish(f"bomb-tier{tier}", out)
