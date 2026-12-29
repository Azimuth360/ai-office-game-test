"""FUSE RIOT V2-3 shared props and hazard parts. blender -b -P gen-props.py -- out=DIR [spp=96] [size=1024]
SM_Prop_Barrel (r 0.40, h 0.90), SM_Prop_Crystal (r 0.35, h 0.80), SM_Prop_Mine (r 0.35, h 0.10), SM_Hazard_BouncePad (r 0.56, h 0.16) and
SM_Hazard_BounceSpring (r 0.415): origins in the centre, exactly where V1's own geometries have them.
The base colour is a light neutral detail map. The game multiplies it with V1's own colour (armed, primed, idle, active, arena theme),
so what a colour means, and the colour-blind contrast, stay V1's decision.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fr23 import *

A = args(); out, size, spp = A["out"], int(A.get("size", 1024)), int(A.get("spp", 96)); begin()
W, G1, G2, DK = "#FFFFFF", "#D9D9D9", "#9C9C9C", "#4A4A4A"


def staves(n):
    s = S(n); x, yb, z = n.xyz(n.pos()); a = n.math("DIVIDE", n.math("ARCTAN2", yb, x), math.tau / 12)
    g = n.step(n.noise(1.0, 3.0, n.vec(s.mul(a, 9.0), s.mul(z, 2.5), 0.0)), 0.40, 0.68)
    c = s.over(g, s.tint((1, 1, 1), s.rnd(s.floor(a), 2.0), 0.88, 1.0), "#C8C8C8", 0.35)
    j = s.below(s.abs(s.sub(s.fract(s.add(a, 0.5)), 0.5)), 0.045, 0.02)
    return {"color": s.over(j, c, DK, 0.75), "height": s.add(s.mul(j, -0.008), s.mul(g, -0.002))}


STAVE = paint("stave", W, rough=0.58, bevel=0.012, wear=0.0, cavity=0.55, detail=staves, ao=0.08, mottle=0)
HOOP = paint("hoop", G2, rough=0.34, metal=0.7, bevel=0.008, wear=0.5, cavity=0.6, ao=0.06, mottle=0.03)
WHITE_ = paint("white", W, rough=0.42, metal=0.2, bevel=0.012, wear=0.0, cavity=0.55, ao=0.08, mottle=0)
GREY = paint("grey", G1, rough=0.40, metal=0.4, bevel=0.010, wear=0.4, cavity=0.6, ao=0.08, mottle=0.02)
DARK = paint("dark", DK, rough=0.6, metal=0.4, bevel=0.008, wear=0.3, cavity=0.5, ao=0.06)


def barrel():
    b = Mesh("SM_Prop_Barrel")
    R = lambda y: 0.330 + 0.062 * (1 - (y / 0.45) ** 2)
    ys = [-0.45, -0.225, 0.0, 0.225, 0.45]
    b.add(lathe([(R(y), y) for y in ys] + [(0.300, 0.45), (0.292, 0.425), (0, 0.425)], 12), STAVE, sharp=40)
    b.add(lathe([(0, -0.45), (0.33, -0.45)], 12), STAVE)
    for y, h in ((-0.31, 0.055), (0.31, 0.055), (0.0, 0.050)):
        lo, hi = R(y - h / 2) - 0.004, R(y + h / 2) - 0.004
        b.add(lathe([(lo, y - h / 2), (lo + 0.012, y - h / 2), (hi + 0.012, y + h / 2), (hi, y + h / 2)], 12), HOOP, sharp=40)
    b.add(lathe([(0.065, 0.42), (0.060, 0.448), (0, 0.45)], 8), GREY, sharp=40)
    return b.build()


def crystal():
    b = Mesh("SM_Prop_Crystal")

    def facet(n):
        s = S(n); x, yb, z = n.xyz(n.pos())
        return {"color": n.mix(n.step(z, -0.40, 0.38), lin("#BDBDBD"), (1, 1, 1)), "height": s.mul(n.noise(4.0), 0.006)}
    C = paint("crystal", W, rough=0.14, bevel=0.010, wear=0.0, cavity=0.35, detail=facet, ao=0.10, mottle=0)

    def shard(h, r, sides, at, lean, yaw, foot):
        bm = lathe([(0, -h * foot), (r * 0.80, -h * foot * 0.45), (r, h * 0.12), (r * 0.86, h * 0.52), (0, h)], sides, phase=0.2)
        b.add(xf(bm, Matrix.Translation(at) @ Matrix.Rotation(math.radians(yaw), 4, "Y") @ Matrix.Rotation(math.radians(lean), 4, "X")), C, sharp=5)
    shard(0.620, 0.205, 6, (0, -0.22, 0), 0, 10, 0.290)
    for k, (yaw, h, r, lean) in enumerate([(20, 0.36, 0.105, 34), (92, 0.30, 0.090, 42), (165, 0.40, 0.110, 30), (238, 0.28, 0.085, 44), (305, 0.34, 0.100, 36)]):
        shard(h, r, 5, (0.05 * math.sin(math.radians(yaw)), -0.30, 0.05 * math.cos(math.radians(yaw))), lean, yaw, 0.20)
    return b.build()


def mine():
    b = Mesh("SM_Prop_Mine")
    b.add(lathe([(0, -0.05), (0.315, -0.05), (0.35, -0.028), (0.35, -0.006), (0.325, 0.010), (0.170, 0.020), (0.150, 0.034), (0.120, 0.034)], 18), WHITE_, sharp=35)
    b.add(lathe([(0.122, 0.030), (0.100, 0.050), (0, 0.050)], 12), GREY, sharp=40)
    for k in range(6):
        a = math.tau * k / 6; d = Vector((math.sin(a), 0, math.cos(a)))
        b.add(lathe([(0.030, 0.008), (0, 0.030)], 5, at=d * 0.287), DARK, sharp=40)
    return b.build()


def pad():
    b = Mesh("SM_Hazard_BouncePad")

    def arrows(n):
        """Four chevrons that point outwards and up: jump here."""
        s = S(n); x, yb, z = n.xyz(n.pos()); m = s.max(s.abs(x), s.abs(yb)); q = s.min(s.abs(x), s.abs(yb))
        t = s.add(m, s.mul(q, 0.9)); top = s.above(z, 0.055)
        k = s.mul(s.max(s.band(t, 0.185, 0.245), s.band(t, 0.310, 0.370)), s.below(q, 0.135), top)
        return {"color": s.over(k, (1, 1, 1), "#5A5A5A", 0.85), "height": s.mul(k, 0.004)}
    P = paint("pad", W, rough=0.36, metal=0.15, bevel=0.014, wear=0.0, cavity=0.5, detail=arrows, ao=0.08, mottle=0)
    b.add(lathe([(0, -0.08), (0.53, -0.08), (0.56, -0.060), (0.553, -0.020), (0.525, 0.000)], 20), GREY, sharp=35)
    b.add(lathe([(0.530, 0.000), (0.518, 0.058), (0.488, 0.080), (0.445, 0.080), (0.430, 0.066), (0, 0.066)], 20), P, sharp=35)
    for k in range(6):
        a = math.tau * (k + 0.5) / 6; d = Vector((math.sin(a), 0, math.cos(a)))
        b.add(lathe([(0.028, -0.004), (0, 0.012)], 5, at=d * 0.548 + Vector((0, -0.038, 0)), axis=d), DARK, sharp=40)
    return b.build()


def spring():
    b = Mesh("SM_Hazard_BounceSpring")
    n = 36; p = [(0.36 * math.sin(math.tau * 2.25 * i / n), -0.055 + 0.110 * i / n, 0.36 * math.cos(math.tau * 2.25 * i / n)) for i in range(n + 1)]
    b.add(tube(p, [0.034] * (n + 1), 5, cap_start=True, cap_end=True, up=(0, 1, 0)), paint("coil", W, rough=0.30, metal=0.75, bevel=0.01, wear=0, cavity=0.4, ao=0.05, mottle=0), sharp=100)
    return b.build()


obs = [barrel(), crystal(), mine(), pad(), spring()]
triangulate(obs); print('TOTAL', [(o.name, tris(o)) for o in obs])
if A.get('count') == '1': sys.exit(0)
unwrap_scaled(obs, lambda o, p: 0.45 if p.normal.z < -0.9 else 1.0, 0.004)
bake("Props", obs, size, os.path.join(out, "textures"), spp, solo=True)
inv = G3.inverted()
for o, cap in zip(obs, (420, 220, 420, 460, 420)):
    v = np.array([inv @ q.co for q in o.data.vertices]); t = tris(o)
    print("BOUNDS", o.name, v.min(0).round(4), v.max(0).round(4), "r", round(float(np.hypot(v[:, 0], v[:, 2]).max()), 4)); print("TOTAL", o.name, t, "cap", cap); assert t <= cap, (o.name, t)
finish("props", out)
