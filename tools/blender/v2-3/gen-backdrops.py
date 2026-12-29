"""FUSE RIOT V2-3 arena backdrops. blender -b -P gen-backdrops.py -- id=tidelock|cinderkettle|nullspire|wickwell|clockloft out=DIR [spp=64] [size=1024] [count=1]
A few toys are modelled and baked once each and then placed many times around the arena, so all copies share texture space.
SM_<Name>_Backdrop_Far, _Left and _Right stand still, SM_<Name>_Backdrop_Move sits under pivot_move. Coordinates are the arena's own.
Nothing stands inside the arena bounds or in front of them. One material M_<Name>_Backdrop, no glow, no shadows needed.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fr23 import *

A = args(); aid, out, size, spp = A["id"], A["out"], int(A.get("size", 1024)), int(A.get("spp", 64)); begin()
NAME = aid.capitalize(); AR = V1["arenas"][aid]; TH = AR["theme"]
XB, ZB, Y0 = AR["max"]["x"], AR["max"]["z"], AR["min"]["y"]
GAP = 0.35
LIB, SCALE = {}, {}
rnd = random.Random(SEED + 77)


def lib(name, scale=1.0):
    """Collects a library mesh. The decorated function fills it."""
    def go(fn):
        m = Mesh("lib_" + name); fn(m); LIB[name] = m.build(); SCALE["lib_" + name] = scale
    return go


def L(p, seg, **k): return lathe(p, seg, **k)


def grain(base, dark, axis=1, freq=20.0, planks=0.0):
    """Painted wood; axis: the game axis the grain follows. planks: board width across it."""
    def d(n):
        s = S(n); x, yb, z = n.xyz(n.pos()); g = (x, z, yb)  # game x, y, z
        al, (p, q) = g[axis], [g[i] for i in range(3) if i != axis]
        w = n.step(n.noise(1.0, 3.0, n.vec(s.mul(al, 1.6), s.mul(p, freq), s.mul(q, freq))), 0.40, 0.68)
        c = s.over(w, lin(base), dark, 0.45); h = s.mul(w, -0.006)
        if planks:
            j = s.lines(p, planks, 0.018, 0.0, 0.01); c = s.over(j, s.tint(c, s.rnd(s.cell(p, planks), 3.0), 0.84, 1.14), "#1E1410", 0.8); h = s.sub(h, s.mul(j, 0.02))
        return {"color": c, "height": h}
    return d


def patchy(base, other, amount=0.6, scale=1.6, bump=0.01):
    def d(n):
        s = S(n); f = n.step(n.noise(scale, 4.0), 0.46, 0.66)
        return {"color": s.over(f, lin(base), other, amount), "height": s.mul(n.noise(5.0, 3.0), bump)}
    return d


def bricks(base, alt, mortar, w=0.42, h=0.20, r=0.0):
    def d(n):
        s = S(n); x, yb, z = n.xyz(n.pos())
        u = s.mul(n.math("ARCTAN2", yb, x), r) if r else s.add(x, yb)
        row = s.cell(z, h); uu = s.add(u, s.mul(n.math("MODULO", s.add(row, 40.0), 2.0), w / 2))
        j = s.max(s.lines(uu, w, 0.020, 0.0, 0.01), s.lines(z, h, 0.018, 0.0, 0.01))
        c = n.mix(s.rnd(s.cell(uu, w), row), lin(base), lin(alt)); return {"color": s.over(j, c, mortar, 0.85), "height": s.mul(j, -0.018)}
    return d


P = lambda name, col, rough=0.5, metal=0.0, detail=None, bevel=0.035, wear=0.4, mottle=0.05, ao=0.4: paint(name, col, rough=rough, metal=metal, bevel=bevel, wear=wear, cavity=0.55, detail=detail, ao=ao, mottle=mottle)
FAR, LEFT, RIGHT, MOVE = [], [], [], []
PIVOT = [0, 0, 0]


def far(name, x, y, back, **k): FAR.append((name, T(x, y, -(ZB + GAP + back), **k)))
def left(name, z, y, back, **k): LEFT.append((name, T(-(XB + GAP + back), y, z, **k)))
def right(name, z, y, back, **k): RIGHT.append((name, T(XB + GAP + back, y, z, **k)))


# ================================================================ Tidelock: a flooded bath house, with toys
def tidelock():
    def veined(n):
        s = S(n); x, yb, z = n.xyz(n.pos()); w = s.mul(s.sub(n.noise(1.2, 3.0), 0.5), 1.4)
        v = s.below(s.abs(n.math("SINE", s.add(s.mul(z, 2.0), s.mul(x, 1.3), s.mul(w, 6.0)))), 0.05, 0.05); return {"color": s.over(v, lin("#EEF1EE"), "#A9BFC6", 0.55)}
    MARB = P("marble", "#EEF1EE", 0.30, detail=veined); AQUA = P("aqua", "#3FAFC0", 0.28, detail=bricks("#3BA8B9", "#4DBECD", "#DCEBEC", 0.5, 0.5))
    BR = P("brass", "#C9983F", 0.32, 0.6, mottle=0.08); DEEP = P("deep", "#256673", 0.5); YEL = P("yellow", "#F4C32F", 0.35, wear=0.1); ORG = P("orange", "#EE7B2A", 0.35, wear=0.1); WD = P("wood", "#8A5E3B", 0.6, detail=grain("#8A5E3B", "#5C3A24", 0))
    INK = P("ink", "#1C2A33", 0.3, wear=0)

    @lib("column")
    def _(m):
        m.add(box((1.30, 0.35, 1.30), at=(0, 0.175, 0), chamfer=0.05), MARB)
        m.add(L([(0.58, 0.35), (0.60, 0.45), (0.50, 0.56), (0.46, 0.62), (0.41, 5.10), (0.44, 5.16), (0.52, 5.22), (0.60, 5.38), (0.60, 5.45)], 14), MARB, sharp=35)
        for y in (0.62, 5.10): m.add(torus(0.455 if y < 1 else 0.42, 0.045, 14, 5, at=(0, y, 0)), BR, sharp=90)
        m.add(box((1.35, 0.25, 1.35), at=(0, 5.56, 0), chamfer=0.05), MARB)

    @lib("stump")
    def _(m):
        m.add(box((1.30, 0.35, 1.30), at=(0, 0.175, 0), chamfer=0.05), MARB)
        C = 14; h = [1.8 + 0.35 * math.sin(math.tau * k / C) + 0.12 * math.sin(5 * math.tau * k / C) for k in range(C)]
        ring = lambda r, y: [(r * math.sin(math.tau * k / C), y if not hasattr(y, "__len__") else y[k], r * math.cos(math.tau * k / C)) for k in range(C)]
        bm, vs = grid([ring(0.58, 0.35), ring(0.60, 0.45), ring(0.46, 0.62), ring(0.44, h)]); bm.faces.new(vs[-1]); seam_col(bm, vs, 7); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); m.add(bm, MARB, sharp=35)

    @lib("beam", 0.8)
    def _(m):
        m.add(box((5.4, 0.55, 1.0), at=(0, 0.275, 0), chamfer=0.05), MARB); m.add(box((5.7, 0.28, 1.35), at=(0, 0.69, 0), chamfer=0.06), MARB); m.add(box((5.0, 0.24, 0.06), at=(0, 0.28, 0.52)), AQUA)

    @lib("shelf", 0.45)
    def _(m):
        m.add(box((5.0, 2.4, 2.6), at=(0, -1.33, 0), open_faces=((0, -1, 0),)), AQUA); m.add(box((5.0, 0.20, 2.9), at=(0, -0.10, 0), chamfer=0.05), MARB)

    @lib("urn", 1.2)
    def _(m):
        m.add(L([(0, 0), (0.42, 0), (0.42, 0.10), (0.22, 0.20), (0.24, 0.30), (0.62, 0.75), (0.68, 1.15), (0.52, 1.52), (0.36, 1.68), (0.50, 1.84), (0.52, 1.90), (0.38, 1.88), (0.30, 1.60)], 16), P("glaze", "#2F8EA0", 0.22, detail=patchy("#2F8EA0", "#5FC3CC", 0.5, 2.0)), sharp=45)
        m.add(torus(0.665, 0.035, 16, 4, at=(0, 1.15, 0)), BR, sharp=90)
        for sd in (1, -1): m.add(tube([(sd * 0.40, 1.66, 0), (sd * 0.72, 1.70, 0), (sd * 0.84, 1.45, 0), (sd * 0.64, 1.16, 0)], [0.05] * 4, 6, up=(0, 0, 1)), BR, sharp=90)

    @lib("pipe")
    def _(m):
        m.add(tube([(0, -1.4, 0), (0, 2.2, 0), (0.10, 2.75, 0), (0.40, 3.12, 0), (0.95, 3.25, 0), (2.3, 3.25, 0), (2.75, 3.12, 0), (2.95, 2.75, 0), (2.98, 2.3, 0)], [0.24] * 9, 12, up=(0, 0, 1)), BR, sharp=70)
        for at, ax in (((0, 0.9, 0), (0, 1, 0)), ((0, 2.1, 0), (0, 1, 0)), ((1.6, 3.25, 0), (1, 0, 0)), ((2.98, 2.42, 0), (0, 1, 0))): m.add(L([(0.24, -0.10), (0.33, -0.08), (0.33, 0.08), (0.24, 0.10)], 12, at=at, axis=ax), DEEP, sharp=40)
        m.add(torus(0.30, 0.045, 14, 5, at=(0, 1.5, 0.42), axis=(0, 0, 1)), ORG, sharp=90); m.add(L([(0.05, -0.25), (0.05, 0.03), (0, 0.05)], 6, at=(0, 1.5, 0.42), axis=(0, 0, 1)), DEEP)
        for a in (0, math.pi / 2): m.add(tube([(-0.29 * math.cos(a), 1.5 - 0.29 * math.sin(a), 0.42), (0.29 * math.cos(a), 1.5 + 0.29 * math.sin(a), 0.42)], [0.03, 0.03], 5, up=(0, 0, 1)), ORG)

    @lib("duck", 1.3)
    def _(m):
        m.add(xf(ball(1.0, 18, 10), Matrix.Translation((0, 0.62, 0)) @ Matrix.Diagonal((0.80, 0.62, 1.05, 1))), YEL, sharp=90)
        m.add(ball(0.52, 16, 10, at=(0, 1.55, 0.50)), YEL, sharp=90)
        m.add(L([(0.40, -0.30), (0.20, 0.10), (0, 0.45)], 10, at=(0, 0.90, -0.95), axis=(0, 0.6, -0.8)), YEL, sharp=90)
        for sd in (1, -1):
            m.add(xf(ball(1.0, 10, 6), Matrix.Translation((sd * 0.74, 0.72, -0.10)) @ Matrix.Rotation(sd * 0.2, 4, "Z") @ Matrix.Diagonal((0.16, 0.32, 0.55, 1))), YEL, sharp=90); m.add(ball(0.085, 8, 5, at=(sd * 0.24, 1.68, 0.93)), INK, sharp=90)
        m.add(xf(ball(1.0, 10, 6), Matrix.Translation((0, 1.46, 1.02)) @ Matrix.Diagonal((0.26, 0.09, 0.22, 1))), ORG, sharp=90)

    @lib("wheel")
    def _(m):
        for z in (-0.38, 0.38): m.add(torus(1.75, 0.10, 28, 5, at=(0, 0, z), axis=(0, 0, 1)), WD, sharp=90)
        for k in range(12):
            a = math.tau * k / 12; r = Matrix.Rotation(a, 3, "Z"); m.add(box((0.55, 0.07, 0.80), at=r @ Vector((1.72, 0, 0)), rot=r), AQUA if k % 3 == 0 else WD)
        for k in range(6):
            a = math.tau * k / 6; r = Matrix.Rotation(a, 3, "Z")
            for z in (-0.38, 0.38): m.add(box((1.60, 0.13, 0.09), at=r @ Vector((0.85, 0, z)), rot=r), WD)
        m.add(L([(0, -0.62), (0.18, -0.60), (0.18, -0.48), (0.28, -0.46), (0.28, 0.46), (0.18, 0.48), (0.18, 0.60), (0, 0.62)], 12, axis=(0, 0, 1)), BR, sharp=40)

    @lib("stand")
    def _(m):
        for z in (-0.62, 0.62):
            for sd in (1, -1): m.add(tube([(sd * 1.05, -2.1, z), (sd * 0.05, 0.12, z)], [0.12, 0.11], 6, cap_start=True, up=(0, 0, 1)), WD, sharp=50)
            m.add(box((1.3, 0.12, 0.10), at=(0, -1.15, z)), WD)

    for x in (-15.2, -10.0, -4.8, 4.8, 10.0, 15.2): far("shelf", x, -1.6, 1.5)
    far("shelf", 0, -1.6, 1.5, s=(1.0, 1, 1))
    for x in (-14.4, -9.4): far("column", x, -1.6, 1.0)
    far("beam", -11.9, 4.09, 1.0); far("column", 14.4, -1.6, 1.0); far("stump", 9.4, -1.6, 1.0, yaw=200); far("column", 4.7, -1.6, 1.3, s=0.8); far("column", -4.7, -1.6, 1.3, s=0.8)
    far("urn", -6.6, -1.6, 0.9); far("urn", 12.0, -1.6, 0.9, s=1.15, yaw=40); far("duck", 7.0, -1.6, 1.5, s=1.1, yaw=-22); far("pipe", -17.6, -1.6, 0.8); far("stand", 0, 0.5, 1.5)
    MOVE.append(("wheel", T(0, 0, 0))); PIVOT[:] = [0, 0.5, -(ZB + GAP + 1.5)]
    for side, sd in ((left, -1), (right, 1)):
        for z in (-12.6, -7.4, -2.2): side("shelf", z, -1.9, 1.5, yaw=90)
        side("column", -13.2, -1.9, 1.3); side("stump", -8.4, -1.9, 1.3, yaw=sd * 70); side("urn", -5.6, -1.9, 1.2)
    left("duck", -2.0, -1.9, 1.6, s=1.2, yaw=50); right("pipe", -1.2, -1.9, 1.2, yaw=90, s=0.8)


# ================================================================ Cinderkettle: a giant's kitchen range
def cinderkettle():
    IR = P("iron", "#5A505A", 0.45, 0.35, patchy("#5A505A", "#7E4C3A", 0.45, 1.2)); DK = P("dark", "#372D35", 0.6, 0.3); CO = P("copper", "#B8673F", 0.34, 0.6, patchy("#B8673F", "#6E9A84", 0.35, 1.0)); BR = P("brass", "#C2923F", 0.34, 0.6)
    BK = P("brick", "#8A4636", 0.8, detail=bricks("#7E3E30", "#9A5542", "#4B3A38", 0.52, 0.26)); BKR = P("brickr", "#8A4636", 0.8, detail=bricks("#7E3E30", "#9A5542", "#4B3A38", 0.52, 0.26, r=0.85))
    CL = P("coal", "#2B2228", 0.85, detail=lambda n: {"color": (lambda s, f: n.mix(n.step(f, 0.57, 0.70), n.mix(n.step(f, 0.47, 0.56), lin("#2B2228"), lin("#A83C1E")), lin("#F08A34")))(S(n), n.noise(1.8, 3.0))}, wear=0.1)

    @lib("kettle", 1.1)
    def _(m):
        m.add(L([(0, 0), (1.25, 0), (1.42, 0.18), (1.45, 0.60), (1.30, 1.20), (0.92, 1.70), (0.60, 1.85), (0.60, 1.95)], 20), CO, sharp=50)
        m.add(L([(0.68, 1.90), (0.66, 1.98), (0.36, 2.16), (0, 2.22)], 18), IR, sharp=50); m.add(ball(0.17, 10, 7, at=(0, 2.36, 0)), BR, sharp=90); m.add(torus(1.44, 0.07, 20, 5, at=(0, 0.42, 0)), BR, sharp=90)
        m.add(tube([(1.15, 0.75, 0), (1.75, 0.95, 0), (2.05, 1.45, 0), (2.35, 1.72, 0)], [0.34, 0.24, 0.17, 0.15], 10, up=(0, 0, 1)), CO, sharp=80)
        m.add(tube([(-0.95, 1.62, 0), (-0.98, 2.35, 0), (-0.55, 2.90, 0), (0, 3.05, 0), (0.55, 2.90, 0), (0.98, 2.35, 0), (0.95, 1.62, 0)], [0.09] * 7, 8, up=(0, 0, 1)), DK, sharp=80)

    @lib("chimney", 0.8)
    def _(m):
        m.add(box((1.9, 1.3, 1.9), at=(0, 0.65, 0), chamfer=0.05), BK); m.add(L([(0.86, 1.3), (0.70, 6.4)], 14), BKR, sharp=60)
        for y, r in ((1.42, 0.87), (3.9, 0.80), (6.2, 0.73)): m.add(L([(r - 0.05, y - 0.13), (r + 0.06, y - 0.11), (r + 0.06, y + 0.11), (r - 0.05, y + 0.13)], 14), IR, sharp=40)
        m.add(L([(0.70, 6.35), (0.92, 6.50), (0.92, 6.85), (0.62, 6.85), (0.55, 6.30), (0, 6.30)], 14), DK, sharp=40)

    @lib("coals", 0.9)
    def _(m):
        r = random.Random(5)
        for x, y, z, s_ in ((-0.95, 0.25, 0.1, 0.62), (0, 0.45, 0.0, 0.80), (0.95, 0.22, 0.15, 0.60), (-0.45, 0.85, -0.2, 0.55), (0.45, 0.80, -0.25, 0.52), (0.05, 1.25, -0.15, 0.45), (-0.4, 0.15, 0.75, 0.42), (0.55, 0.12, 0.72, 0.40)):
            bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=1, radius=s_)
            for v in bm.verts: v.co = v.co * r.uniform(0.82, 1.12) + Vector((x, y, z))
            m.add(bm, CL, sharp=10)

    @lib("shelf", 0.45)
    def _(m):
        m.add(box((5.4, 1.6, 2.8), at=(0, -0.95, 0), open_faces=((0, -1, 0),)), BK); m.add(box((5.4, 0.22, 3.0), at=(0, -0.11, 0), chamfer=0.05), IR)

    @lib("pipes")
    def _(m):
        for q, (o, r, mat) in enumerate(((0, 0.24, CO), (0.62, 0.17, IR))):
            m.add(tube([(-2.6, 0.3, o), (-2.6, 2.2 - q * 0.5, o), (-2.45, 2.55 - q * 0.5, o), (-2.1, 2.7 - q * 0.5, o), (2.1, 2.7 - q * 0.5, o), (2.45, 2.55 - q * 0.5, o), (2.6, 2.2 - q * 0.5, o), (2.6, 0.3, o)], [r] * 8, 10, up=(0, 0, 1)), mat, sharp=70)
            for x in (-1.1, 1.1): m.add(L([(r, -0.09), (r + 0.08, -0.07), (r + 0.08, 0.07), (r, 0.09)], 10, at=(x, 2.7 - q * 0.5, o), axis=(1, 0, 0)), BR, sharp=40)
            for x in (-2.6, 2.6): m.add(L([(r + 0.14, 0), (r + 0.14, 0.14), (r, 0.20)], 10, at=(x, 0, o)), DK, sharp=40); m.add(L([(r, 0.0), (r, 0.4)], 10, at=(x, 0, o)), mat)

    @lib("gear")
    def _(m):
        m.add(gear(1.25, 1.02, 12, 0.32, at=(0, 1.25, -0.16), axis=(0, 0, 1)), IR); m.add(L([(0.42, 0.10), (0.36, 0.26), (0.16, 0.28), (0, 0.24)], 12, at=(0, 1.25, 0), axis=(0, 0, 1)), BR, sharp=40)

    @lib("gantry")
    def _(m):
        for x in (-2.0, 2.0): m.add(box((0.34, 7.6, 0.34), at=(x, 3.8, 0), chamfer=0.04), IR); m.add(box((0.9, 0.25, 0.9), at=(x, 0.12, 0), chamfer=0.04), DK); m.add(box((0.2, 1.5, 0.2), at=(x * 0.78, 6.95, 0), rot=Matrix.Rotation(math.copysign(0.72, x), 3, "Z")), DK)
        m.add(box((4.9, 0.42, 0.46), at=(0, 7.6, 0), chamfer=0.05), IR); m.add(L([(0.26, -0.33), (0.26, 0.33), (0, 0.36)], 10, at=(0, 7.4, 0), axis=(0, 0, 1)), BR)

    @lib("ladle", 1.1)
    def _(m):
        m.add(tube([(0, 0, 0), (0, -2.6, 0)], [0.07, 0.07], 6, up=(0, 0, 1)), DK); m.add(tube([(-0.78, -3.75, 0), (-0.72, -3.0, 0), (0, -2.6, 0), (0.72, -3.0, 0), (0.78, -3.75, 0)], [0.07] * 5, 6, up=(0, 0, 1)), DK, sharp=90)
        m.add(L([(0, -4.75), (0.50, -4.70), (0.74, -4.35), (0.82, -3.70), (0.88, -3.62), (0.74, -3.62), (0.70, -3.95), (0, -3.95)], 16), IR, sharp=45); m.add(L([(0.71, -3.93), (0, -3.90)], 14), CL, sharp=90); m.add(torus(0.80, 0.05, 16, 4, at=(0, -4.0, 0)), BR, sharp=90)

    for x in (-16.2, -10.8, -5.4, 0, 5.4, 10.8, 16.2): far("shelf", x, -3.3, 1.55)
    far("kettle", -13.0, -3.3, 1.9, yaw=25, s=1.35); far("chimney", -7.4, -3.3, 1.5); far("coals", -4.3, -3.3, 1.3, s=1.1); far("gantry", 0.3, -3.3, 1.5); far("chimney", 8.6, -3.3, 1.7, s=1.12); far("coals", 5.2, -3.3, 1.3, yaw=120); far("kettle", 13.4, -3.3, 1.8, yaw=205, s=1.15); far("gear", 11.0, -3.3, 0.7, rz=8); far("gear", -10.1, -3.3, 0.6, s=0.8, rz=20); far("pipes", 17.4, -3.3, 1.4)
    PIVOT[:] = [0.3, 4.1, -(ZB + GAP + 1.5)]; MOVE.append(("ladle", T(0, 0, 0)))
    for side, sd in ((left, -1), (right, 1)):
        for z in (-11.6, -6.2, -0.8): side("shelf", z, -3.45, 1.55, yaw=90)
        side("pipes", -7.6, -3.45, 1.0, yaw=90); side("coals", -2.6, -3.45, 1.4, yaw=sd * 80)
    left("chimney", -12.4, -3.45, 1.5, s=0.9); left("gear", 0.4, -3.45, 0.7, yaw=90, s=0.9); right("kettle", -11.8, -3.45, 1.9, yaw=-60, s=1.1); right("gear", 0.4, -3.45, 0.7, yaw=-90, s=0.9)


# ================================================================ Nullspire: broken pieces of a floating tower
def nullspire():
    ST = P("stone", "#4C5474", 0.6, detail=patchy("#454D6B", "#5E6888", 0.6, 1.1, 0.02)); SD = P("stoned", "#2A3047", 0.7, detail=patchy("#262C42", "#39415E", 0.6, 1.4, 0.03)); CY = P("cyan", "#3FB9D0", 0.25, wear=0.6); SV = P("silver", "#9AA6C4", 0.32, 0.5); VI = P("violet", "#7C62C4", 0.25, wear=0.6)

    def carved(n):
        s = S(n); x, yb, z = n.xyz(n.pos()); a = s.lines(z, 1.10, 0.030, 0.35, 0.01); u = s.mul(x, yb)
        k = s.mul(s.band(s.fract(s.mul(z, 0.9)), 0.30, 0.62, 0.02), s.max(s.below(s.abs(x), 0.045, 0.01), s.below(s.abs(yb), 0.045, 0.01)))
        c = n.mix(n.step(n.noise(1.1, 3.0), 0.4, 0.65), lin("#454D6B"), lin("#5E6888")); c = s.over(a, c, "#22283C", 0.8); return {"color": s.over(k, c, "#49C2D8", 0.85), "height": s.sub(0.0, s.mul(s.max(a, k), 0.02))}
    CV = P("carved", "#4C5474", 0.5, detail=carved)

    @lib("obelisk")
    def _(m):
        m.add(box((1.5, 0.4, 1.5), at=(0, 0.2, 0), chamfer=0.06), ST); m.add(rects([(-0.52, 0.52, -0.52, 0.52, 0.4, 0.08), (-0.38, 0.38, -0.38, 0.38, 5.0, 0.07), (-0.02, 0.02, -0.02, 0.02, 5.7, 0.005)]), CV, sharp=25); m.add(L([(0.46, 4.86), (0.56, 4.93), (0.46, 5.0)], 4, phase=math.pi / 4), SV, sharp=20)

    @lib("rock", 0.7)
    def _(m):
        r = random.Random(9); C = 9
        rows = [[((R_ * q) * math.sin(math.tau * k / C + 0.2 * j), y + r.uniform(-0.12, 0.12) * (j > 0), (R_ * q) * math.cos(math.tau * k / C + 0.2 * j)) for k in range(C) for q in (r.uniform(0.86, 1.12),)] for j, (R_, y) in enumerate(((1.75, 0), (1.95, -0.45), (1.35, -1.3), (0.7, -2.2), (0.15, -3.1)))]
        bm, vs = grid(rows); bm.faces.new(vs[0][::-1]); bm.faces.new(vs[-1]); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); m.add(bm, SD, sharp=12)
        m.add(L([(1.55, -0.04), (1.55, 0.10), (1.45, 0.16), (0, 0.16)], 6), ST, sharp=30); m.add(L([(0.80, 0.155), (0.74, 0.20), (0.62, 0.20), (0.58, 0.165)], 6), CY, sharp=30)

    @lib("shard")
    def _(m):
        for x, z, h, r_, t, mat in ((0, 0, 2.4, 0.42, 0.06, VI), (0.52, 0.12, 1.5, 0.28, -0.30, CY), (-0.50, 0.16, 1.3, 0.26, 0.34, CY), (0.08, 0.5, 0.9, 0.22, 0.05, VI)): m.add(xf(L([(r_ * 0.7, -0.2), (r_, h * 0.35), (r_ * 0.8, h * 0.72), (0, h)], 6), Matrix.Translation((x, 0, z)) @ Matrix.Rotation(t, 4, "Z")), mat, sharp=8)

    @lib("arch")
    def _(m):
        for x in (-1.9, 1.9): m.add(box((0.8, 3.6, 0.9), at=(x, 1.8, 0), chamfer=0.05), CV); m.add(box((1.05, 0.28, 1.15), at=(x, 3.70, 0), chamfer=0.05), SV)
        for k in range(7):
            if k == 5: continue  # one stone has come loose
            a = math.pi * (k + 0.5) / 7; m.add(box((0.80, 0.88, 0.9), at=(1.9 * math.cos(a), 3.84 + 1.9 * math.sin(a), 0), rot=Matrix.Rotation(a, 3, "Z"), chamfer=0.05), ST if k != 3 else CY)
        m.add(box((0.80, 0.85, 0.9), at=(-1.75, 6.25, 0.1), rot=Matrix.Rotation(2.7, 3, "Z"), chamfer=0.05), ST)

    @lib("spire")
    def _(m):
        m.add(L([(1.5, 0), (1.5, 0.35), (1.15, 0.55), (0.95, 3.3), (1.10, 3.45), (1.10, 3.75), (0.82, 3.9), (0.70, 5.9), (0.52, 6.1)], 8), CV, sharp=25); m.add(L([(0.50, 5.8), (0.62, 6.3), (0.40, 7.3), (0, 8.2)], 6), CY, sharp=8)
        for y, r_ in ((0.46, 1.36), (3.6, 1.14)): m.add(L([(r_ - 0.06, y - 0.09), (r_ + 0.07, y - 0.06), (r_ + 0.07, y + 0.06), (r_ - 0.06, y + 0.09)], 8), SV, sharp=30)

    @lib("ring")
    def _(m):
        m.add(torus(2.2, 0.17, 36, 6, axis=(0, 0, 1)), SV, sharp=90); m.add(torus(1.55, 0.09, 28, 5, axis=(0, 0, 1)), ST, sharp=90)
        for k in range(8):
            a = math.tau * k / 8; r = Matrix.Rotation(a, 3, "Z")
            m.add(box((0.55, 0.42, 0.52), at=r @ Vector((2.2, 0, 0)), rot=r, chamfer=0.06), CY if k % 4 == 0 else ST)
            if k % 2: m.add(box((0.62, 0.10, 0.10), at=r @ Vector((1.84, 0, 0)), rot=r), SV)

    for x, y, b, k, yaw in ((-14.0, -1.2, 2.6, 1.3, 0), (-8.0, -2.2, 2.4, 1.15, 40), (8.2, -2.0, 2.5, 1.2, 70), (14.2, -1.0, 2.6, 1.25, 20), (0, -2.6, 2.9, 1.5, 15)): far("rock", x, y, b, s=k, yaw=yaw)
    far("obelisk", -14.0, -1.0, 2.6); far("arch", -8.0, -2.0, 2.4, s=0.9); far("spire", 8.2, -1.8, 2.5, s=0.95); far("obelisk", 14.2, -0.8, 2.6, s=0.85, yaw=45); far("shard", -11.3, 1.2, 2.2, s=0.8, rz=12); far("shard", 4.2, 0.4, 1.8, s=0.7, rz=-10); far("shard", 11.4, 2.0, 2.0, s=0.75, rz=16); far("shard", -4.3, 2.6, 2.4, s=0.6, rz=-20); far("shard", 1.4, -2.35, 2.4, s=0.9); far("shard", -1.4, -2.35, 2.4, s=0.8, yaw=130)
    PIVOT[:] = [0, 2.6, -(ZB + GAP + 2.6)]; MOVE.append(("ring", T(0, 0, 0)))
    for side, sd in ((left, -1), (right, 1)):
        side("rock", -13.0, -2.0, 2.5, s=1.2); side("rock", -5.5, -2.8, 2.4, s=1.1, yaw=50); side("shard", -5.5, -2.6, 2.3, s=0.9, yaw=30); side("shard", -9.4, 0.6, 1.8, s=0.7, rz=sd * 14); side("rock", 1.0, -3.3, 2.3, s=0.9, yaw=100); side("shard", -1.8, -0.8, 1.8, s=0.6, rz=-sd * 12)
    left("spire", -13.0, -1.8, 2.5, s=0.8); right("obelisk", -13.0, -1.8, 2.5, s=1.0); right("arch", -5.3, -2.6, 2.3, yaw=90, s=0.6); left("obelisk", 1.0, -3.1, 2.3, s=0.55, yaw=30)


# ================================================================ Wickwell: a candle-lit scrap yard
def wickwell():
    WX = P("wax", "#EBD3A2", 0.40, wear=0.15, detail=patchy("#EBD3A2", "#D9B47A", 0.5, 1.2)); WR = P("waxr", "#C4573E", 0.40, wear=0.15, detail=patchy("#C4573E", "#9C3E30", 0.5, 1.2)); FL = P("flame", "#FFC24A", 0.6, wear=0, mottle=0, detail=lambda n: {"color": n.mix(n.step(n.xyz(n.pos())[2], 0.1, 0.75), lin("#FF8E2E"), lin("#FFE79A"))}); WI = P("wick", "#2A1D1C", 0.9, wear=0)
    RU = P("rust", "#8A5237", 0.65, 0.25, patchy("#8A5237", "#5E6266", 0.6, 1.1)); IR = P("iron", "#4B4148", 0.5, 0.35); BR = P("brass", "#C99B45", 0.34, 0.6); GR = P("ground", "#5A4238", 0.85, detail=patchy("#4C3832", "#6E5243", 0.7, 0.9, 0.05)); TE = P("teal", "#4F8078", 0.5, 0.2, patchy("#4F8078", "#8A5237", 0.6, 1.3))

    def cndl(m, x, z, r, h, mat):
        m.add(L([(r * 1.10, 0), (r * 1.04, 0.10), (r, 0.22), (r * 0.98, h - 0.08), (r * 1.02, h), (r * 0.80, h + 0.02), (r * 0.62, h - 0.10), (0, h - 0.12)], 14, at=(x, 0, z)), mat, sharp=60)
        for k in range(6):
            a = math.tau * k / 6 + x; l = 0.22 * h + 0.26 * h * abs(math.sin(3.7 * k + x + 1)); d = Vector((math.sin(a), 0, math.cos(a))) * r * 1.0; q = Vector((x, 0, z)) + d
            m.add(L([(0, -l), (0.09, -l + 0.05), (0.075, -l * 0.5), (0.09, 0.0), (0.0, 0.05)], 6, at=q + Vector((0, h, 0))), mat, sharp=90)
        m.add(tube([(x, h - 0.15, z), (x + 0.02, h + 0.16, z)], [0.035, 0.03], 5), WI)

    def flame(m, x, y, z, k): m.add(L([(0, -0.02), (0.13 * k, 0.12 * k), (0.15 * k, 0.24 * k), (0.07 * k, 0.48 * k), (0, 0.72 * k)], 9, at=(x, y, z)), FL, sharp=90)

    @lib("candles")
    def _(m):
        cndl(m, 0, 0, 0.72, 3.3, WX); cndl(m, 1.15, 0.35, 0.52, 2.0, WR); cndl(m, -1.0, 0.45, 0.45, 1.4, WX)

    @lib("flame", 1.3)
    def _(m): flame(m, 0, 0, 0, 1.0)

    @lib("lamp")
    def _(m):
        m.add(L([(0.48, 0), (0.48, 0.16), (0.26, 0.26), (0.14, 0.55), (0.11, 4.2)], 10), IR, sharp=40); m.add(tube([(0, 4.1, 0), (0.05, 4.7, 0), (0.45, 5.05, 0), (0.95, 4.95, 0), (1.05, 4.62, 0)], [0.09] * 5, 7, up=(0, 0, 1)), IR, sharp=80)
        c = (1.05, 0, 0); m.add(L([(0, 4.66), (0.12, 4.64), (0.46, 4.40), (0.50, 4.32), (0.42, 4.32)], 8, at=c), BR, sharp=30); m.add(L([(0.36, 4.34), (0.30, 3.70)], 8, at=c), FL, sharp=30); m.add(L([(0.42, 3.72), (0.38, 3.60), (0.12, 3.52), (0, 3.44)], 8, at=c), BR, sharp=30)
        for k in range(4):
            a = math.tau * (k + 0.5) / 4; m.add(tube([(1.05 + 0.40 * math.sin(a), 4.36, 0.40 * math.cos(a)), (1.05 + 0.34 * math.sin(a), 3.68, 0.34 * math.cos(a))], [0.035, 0.035], 4), BR)

    @lib("scrap", 0.9)
    def _(m):
        r = random.Random(4); m.add(xf(ball(1.0, 12, 6), Matrix.Diagonal((1.9, 0.9, 1.1, 1))), GR, sharp=20)
        for k in range(9):
            a = math.tau * k / 9; rad = r.uniform(0.7, 1.5); q = Vector((rad * math.sin(a), 0.75 - 0.25 * rad + r.uniform(0, 0.2), rad * 0.55 * math.cos(a))); rt = Euler3(r)
            if k % 3 == 0: m.add(gear(0.55, 0.42, 9, 0.14, at=q, axis=rt @ Vector((0, 0, 1))), BR if k else RU)
            elif k % 3 == 1: m.add(box((0.95, 0.07, 0.65), at=q, rot=rt), TE if k % 2 else RU)
            else: m.add(tube([tuple(q - rt @ Vector((0.6, 0, 0))), tuple(q + rt @ Vector((0.6, 0, 0)))], [0.12, 0.12], 8, cap_start=True), IR, sharp=50)
        m.add(gear(0.80, 0.62, 10, 0.18, at=(0.1, 1.15, 0), axis=(0.3, 0.35, 1)), RU)

    @lib("fence")
    def _(m):
        for x, h, t, mat in ((-2.0, 2.5, 0.04, RU), (-1.0, 2.9, -0.05, TE), (0.0, 2.3, 0.02, RU), (1.0, 2.8, 0.06, IR), (2.0, 2.4, -0.03, RU)): m.add(box((0.96, h, 0.09), at=(x, h / 2, 0), rot=Matrix.Rotation(t, 3, "Z"), chamfer=0.02), mat)
        for y in (0.6, 1.8): m.add(box((5.0, 0.16, 0.12), at=(0, y, -0.10)), IR)

    @lib("shelf", 0.45)
    def _(m):
        r = random.Random(6); bm = box((5.4, 2.4, 3.0), at=(0, -1.2, 0), open_faces=((0, -1, 0),)); bmesh.ops.subdivide_edges(bm, edges=bm.edges, cuts=2, use_grid_fill=True)
        for v in bm.verts:
            if abs(v.co.x) < 2.6: v.co.y += r.uniform(-0.10, 0.0)
        m.add(bm, GR, sharp=25)

    @lib("crane")
    def _(m):
        m.add(box((1.5, 0.3, 1.5), at=(0, 0.15, 0), chamfer=0.05), IR); m.add(box((0.42, 7.6, 0.42), at=(0, 3.9, 0), chamfer=0.05), RU); m.add(box((4.6, 0.36, 0.36), at=(1.55, 7.4, 0), chamfer=0.04), RU); m.add(box((0.22, 2.3, 0.22), at=(0.85, 6.65, 0), rot=Matrix.Rotation(-0.86, 3, "Z")), IR); m.add(L([(0.34, -0.12), (0.26, 0), (0.34, 0.12)], 12, at=(3.4, 7.05, 0), axis=(0, 0, 1)), BR, sharp=30); m.add(box((0.10, 0.5, 0.34), at=(3.4, 7.2, 0)), IR)

    @lib("bucket", 1.1)
    def _(m):
        m.add(tube([(0, 0, 0), (0, -3.0, 0)], [0.045, 0.045], 5, up=(0, 0, 1)), IR); m.add(tube([(-0.68, -3.9, 0), (-0.55, -3.3, 0), (0, -3.0, 0), (0.55, -3.3, 0), (0.68, -3.9, 0)], [0.05] * 5, 6, up=(0, 0, 1)), IR, sharp=90)
        m.add(L([(0, -5.0), (0.50, -5.0), (0.70, -3.90), (0.76, -3.84), (0.66, -3.84), (0.62, -4.15), (0, -4.15)], 14), RU, sharp=45); m.add(torus(0.64, 0.05, 14, 4, at=(0, -4.35, 0)), BR, sharp=90)
        m.add(gear(0.42, 0.32, 8, 0.12, at=(0.12, -4.05, 0.05), axis=(0.5, 0.4, 1)), BR); m.add(box((0.5, 0.06, 0.4), at=(-0.25, -3.95, -0.1), rot=Matrix.Rotation(0.6, 3, "Z")), TE)

    def candles(put, a, y, b, s, yaw=0):
        put("candles", a, y, b, s=s, yaw=yaw); base = (FAR if put is far else LEFT if put is left else RIGHT)[-1][1]
        for x, z, h, k in ((0, 0, 3.3, 1.35), (1.15, 0.35, 2.0, 1.05), (-1.0, 0.45, 1.4, 0.95)): (FAR if put is far else LEFT if put is left else RIGHT).append(("flame", base @ Matrix.Translation((x + 0.02, h + 0.10, z)) @ Matrix.Scale(k, 4)))
    for x in (-13.4, -8.04, -2.68, 2.68, 8.04, 13.4): far("shelf", x, -1.6, 1.65)
    candles(far, -11.0, -1.7, 1.4, 1.35); far("scrap", -6.6, -1.7, 1.3, s=1.1); far("lamp", -4.2, -1.7, 0.9, s=1.1); far("crane", -0.4, -1.7, 1.7); far("fence", 5.6, -1.7, 1.9); far("fence", -14.0, -1.7, 2.6); candles(far, 8.6, -1.7, 1.5, 1.0, 30); far("scrap", 12.4, -1.7, 1.7, s=1.35, yaw=140); far("lamp", 15.0, -1.7, 0.9, yaw=180, s=1.1); far("scrap", 4.6, -1.7, 1.1, s=0.75, yaw=60)
    PIVOT[:] = [3.0, 5.0, -(ZB + GAP + 1.7)]; MOVE.append(("bucket", T(0, 0, 0, s=0.9)))
    for side, sd in ((left, -1), (right, 1)):
        for z in (-12.6, -7.2, -1.8): side("shelf", z, -1.9, 1.65, yaw=90)
        candles(side, -11.6, -2.0, 1.5, 0.95, -sd * 70); side("scrap", -7.0, -2.0, 1.5, s=0.95, yaw=90); side("lamp", -4.0, -2.0, 0.9, yaw=90)
    left("fence", -1.6, -2.0, 1.4, yaw=90, s=0.8); right("scrap", -1.0, -2.0, 1.4, yaw=70, s=0.8)


def Euler3(r):
    from mathutils import Euler
    return Euler((r.uniform(-0.7, 0.7), r.uniform(-1.5, 1.5), r.uniform(-0.7, 0.7))).to_matrix()


# ================================================================ Clockloft: inside a bell tower
def clockloft():
    W1 = P("wood", "#8A5A38", 0.6, detail=grain("#8A5A38", "#55331F", 1, 9.0)); W2 = P("woodh", "#7A4D30", 0.6, detail=grain("#7A4D30", "#4A2C1B", 0, 9.0)); PL = P("plank", "#9A6A43", 0.6, detail=grain("#9A6A43", "#6A432A", 0, 9.0, planks=0.42)); BR = P("brass", "#CFA145", 0.30, 0.6, mottle=0.08); BD = P("bronze", "#94652F", 0.36, 0.6); IR = P("iron", "#51464A", 0.45, 0.4)
    RO = P("rope", "#C9A877", 0.8, detail=lambda n: (lambda s, z, x: {"color": s.over(s.lines(s.add(z, s.mul(x, 0.8)), 0.12, 0.02, 0.0, 0.02), lin("#C9A877"), "#7E623E", 0.7)})(S(n), n.xyz(n.pos())[2], n.xyz(n.pos())[0]))

    def dial(n):
        s = S(n); x, yb, z = n.xyz(n.pos()); y = s.sub(z, 0.0); r = s.hyp(x, y); a = n.math("ARCTAN2", x, y)
        tick = s.mul(s.lines(a, math.tau / 12, 0.055, 0.0, 0.01), s.band(r, 1.38, 1.72)); mn = s.mul(s.lines(a, math.tau / 60, 0.012, 0.0, 0.006), s.band(r, 1.62, 1.72)); rg = s.max(s.band(r, 1.76, 1.80), s.band(r, 0.98, 1.01))
        return {"color": s.over(s.max(tick, mn, rg), n.mix(n.step(n.noise(1.0, 3.0), 0.4, 0.7), lin("#F2E6C8"), lin("#E3CFA2")), "#3A2618", 0.92)}
    DI = P("dial", "#F2E6C8", 0.4, detail=dial, wear=0, bevel=0.01)

    @lib("clock", 1.2)
    def _(m):
        m.add(L([(1.95, 0.0), (1.95, 0.10), (0, 0.10)], 32, axis=(0, 0, 1)), DI, sharp=40); m.add(torus(2.02, 0.17, 32, 6, at=(0, 0, 0.08), axis=(0, 0, 1)), BR, sharp=90); m.add(L([(0, -0.02), (2.05, -0.02)], 24, axis=(0, 0, 1)), W2)
        for a, l, w in ((-0.95, 0.95, 0.10), (0.62, 1.45, 0.07)): m.add(prism([(-w, -0.25), (w, -0.25), (w * 1.5, l * 0.72), (0, l), (-w * 1.5, l * 0.72)], 0.05, 0.012, Matrix.Translation((0, 0, 0.13)) @ Matrix.Rotation(-a, 4, "Z")), IR, sharp=30)
        m.add(L([(0.15, 0.10), (0.13, 0.24), (0, 0.27)], 10, axis=(0, 0, 1)), BR, sharp=50)

    def gr(name, R_, t, h, mat, hub):
        @lib(name)
        def _(m):
            g = gear(R_, R_ * 0.84, t, h, at=(0, 0, -h / 2), axis=(0, 0, 1)); m.add(g, mat)
            for z in (h / 2,): m.add(torus(R_ * 0.70, R_ * 0.045, 24, 4, at=(0, 0, z), axis=(0, 0, 1)), hub, sharp=90)
            m.add(L([(R_ * 0.30, 0), (R_ * 0.27, h * 0.9), (R_ * 0.12, h), (0, h * 0.9)], 12, axis=(0, 0, 1)), hub, sharp=40)
            for k in range(5): a = math.tau * k / 5; r = Matrix.Rotation(a, 3, "Z"); m.add(box((R_ * 0.40, R_ * 0.10, h * 0.35), at=r @ Vector((R_ * 0.48, 0, h * 0.5)), rot=r), hub)
    gr("gearA", 1.7, 16, 0.42, BR, BD); gr("gearB", 1.05, 11, 0.36, BD, BR)

    @lib("post")
    def _(m):
        m.add(box((0.62, 9.0, 0.62), at=(0, 4.5, 0), chamfer=0.05), W1); m.add(box((0.95, 0.45, 0.95), at=(0, 0.22, 0), chamfer=0.05), IR)
        for y in (3.0, 6.6): m.add(box((0.70, 0.22, 0.70), at=(0, y, 0), chamfer=0.03), IR)

    @lib("beam", 0.8)
    def _(m): m.add(box((6.4, 0.55, 0.52), at=(0, 0, 0), chamfer=0.05), W2)

    @lib("brace")
    def _(m): m.add(box((2.4, 0.32, 0.32), at=(0, 0, 0), chamfer=0.04), W2)

    @lib("shelf", 0.5)
    def _(m):
        m.add(box((5.4, 0.28, 3.0), at=(0, -0.14, 0), chamfer=0.03, open_faces=((0, -1, 0),)), PL)
        for x in (-1.9, 1.9): m.add(box((0.45, 0.55, 2.7), at=(x, -0.52, 0), chamfer=0.04), W2); m.add(box((0.4, 1.8, 0.4), at=(x, -1.6, 0.9)), W1)

    @lib("weight")
    def _(m):
        m.add(tube([(0, 0, 0), (0, 3.6, 0)], [0.06, 0.06], 6), RO); m.add(L([(0, -1.5), (0.36, -1.48), (0.40, -1.40), (0.40, -0.22), (0.34, -0.12), (0.12, -0.05), (0.09, 0.08), (0, 0.1)], 14), BR, sharp=45)
        for y in (-1.15, -0.5): m.add(torus(0.40, 0.035, 14, 4, at=(0, y, 0)), BD, sharp=90)

    @lib("crate", 0.9)
    def _(m):
        m.add(box((1.3, 1.3, 1.3), at=(0, 0.65, 0)), PL)
        for x in (-0.6, 0.6):
            for z in (-0.6, 0.6): m.add(box((0.2, 1.36, 0.2), at=(x, 0.68, z), chamfer=0.02), W1)
        for y in (0.1, 1.27):
            for z in (-0.62, 0.62): m.add(box((1.3, 0.18, 0.12), at=(0, y, z)), W2)

    @lib("bell", 1.1)
    def _(m):
        m.add(box((2.5, 0.36, 0.40), at=(0, 0.05, 0), chamfer=0.05), W2)
        m.add(L([(0.16, -0.14), (0.50, -0.30), (0.66, -0.55), (0.74, -1.20), (0.90, -1.70), (1.22, -2.02), (1.24, -2.14), (1.10, -2.14), (0.80, -1.75), (0.62, -1.10), (0.50, -0.50), (0, -0.45)], 22), BR, sharp=45)
        for y, r_ in ((-0.62, 0.68), (-1.62, 0.88)): m.add(torus(r_, 0.045, 22, 4, at=(0, y, 0)), BD, sharp=90)
        m.add(tube([(0, -0.5, 0), (0, -2.1, 0)], [0.07, 0.07], 6), IR); m.add(ball(0.24, 10, 7, at=(0, -2.2, 0)), IR, sharp=90)
        for sd in (1, -1): m.add(L([(0.13, 0), (0.13, 0.18), (0, 0.2)], 8, at=(sd * 1.24, 0.05, 0), axis=(sd, 0, 0)), IR, sharp=40)

    for x in (-13.4, -8.04, -2.68, 2.68, 8.04, 13.4): far("shelf", x, -1.6, 1.65)
    for x in (-15.6, -8.6, -3.0, 3.0, 8.6, 15.6): far("post", x, -1.6, 2.4)
    for x in (-12.1, -5.8, 0.0, 5.8, 12.1): far("beam", x, 6.7, 2.4, s=(1.16 if abs(x) > 10 else 1, 1, 1))
    for x, r_ in ((-7.7, -50), (-9.5, 50), (7.7, 50), (9.5, -50)): far("brace", x, 5.7, 2.4, rz=-r_)
    far("clock", -5.8, 3.2, 1.7); far("gearA", 5.7, 2.6, 1.7, rz=5); far("gearB", 7.9, 0.95, 1.6, rz=12); far("gearA", 12.2, 1.2, 1.6, s=1.15); far("weight", 14.3, 2.8, 1.8); far("weight", -13.8, 2.2, 1.8, s=1.1); far("gearB", -11.4, -0.4, 1.2, s=1.15, rx=-12); far("crate", -13.6, -1.6, 1.0, yaw=12); far("crate", 9.9, -1.6, 0.9, yaw=-15, s=0.85); far("crate", 4.0, -1.6, 0.9, yaw=20, s=0.8)
    far("beam", 0, 5.0, 2.4)
    PIVOT[:] = [0, 4.45, -(ZB + GAP + 1.5)]; MOVE.append(("bell", T(0, 0, 0)))
    for side, sd in ((left, -1), (right, 1)):
        for z in (-13.54, -8.18, -2.82): side("shelf", z, -1.9, 1.65, yaw=90)
        side("post", -14.4, -1.9, 1.9, s=(1, 0.9, 1)); side("gearA", -10.8, -0.2, 1.4, yaw=-sd * 62, rx=-10); side("gearB", -7.8, -0.9, 1.2, yaw=-sd * 75, rx=-12); side("crate", -5.0, -1.9, 1.3, yaw=sd * 20)
    left("weight", -13.0, 2.4, 1.2); right("crate", -3.0, -1.9, 1.5, yaw=30, s=0.8); left("gearB", -2.6, -0.95, 1.2, yaw=70, rx=-12)


globals()[aid]()
if MOVE and aid == "clockloft":  # posts that carry the bell
    pass
objs = list(LIB.values()); triangulate(objs)
cnt = {k: tris(o) for k, o in LIB.items()}; tot = {q: sum(cnt[n] for n, _ in l) for q, l in (("Far", FAR), ("Left", LEFT), ("Right", RIGHT), ("Move", MOVE))}
print("TOTAL", aid, "library", cnt); print("TOTAL", aid, "placed", tot, "sum", sum(tot.values()))
zc = -(ZB + 0.05)
def check(name, list_, piv=(0, 0, 0), spin=False):
    """The V1 rule, per vertex: outside the bounds, nothing in front of them."""
    inv = G3.inverted(); bad = 0; lo = np.full(3, 1e9); hi = -lo
    for n, m in list_:
        v = np.array([m @ (inv @ q.co) for q in LIB[n].data.vertices]) + np.array(piv); lo, hi = np.minimum(lo, v.min(0)), np.maximum(hi, v.max(0))
        ins = (np.abs(v[:, 0]) < XB + 0.05) & (v[:, 2] > zc) & ((v[:, 1] > Y0 - 0.05) | (np.abs(v[:, 0]) < 0)); k = int(ins.sum() + (v[:, 2] > ZB).sum())
        if k: print("BAD", aid, name, n, k, v.min(0).round(2), v.max(0).round(2))
        bad += k
    print("BOUNDS", aid, name, lo.round(2), hi.round(2)); return bad
bad = check("Far", FAR) + check("Left", LEFT) + check("Right", RIGHT) + check("Move", MOVE, PIVOT)
if A.get("count") == "1": sys.exit(0)
assert bad == 0 and sum(tot.values()) <= 25000
unwrap_scaled(objs, lambda o, p: SCALE[o.name], 0.004)
bake(f"{NAME}_Backdrop", objs, size, os.path.join(out, "textures"), spp, solo=True)
pv = empty("pivot_move", tuple(PIVOT))
for q, l in (("Far", FAR), ("Left", LEFT), ("Right", RIGHT)): assemble(f"SM_{NAME}_Backdrop_{q}", [(LIB[n], m) for n, m in l])
assemble(f"SM_{NAME}_Backdrop_Move", [(LIB[n], Matrix.Translation(PIVOT) @ m) for n, m in MOVE], pv, tuple(PIVOT))
drop_library(objs); finish(f"{aid}-backdrop", out)
