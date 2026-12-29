"""FUSE RIOT V2-2 bosses. Usage: blender -b -P gen-bosses.py -- id=overwick|grandwick out=DIR [spp=96] [size=2048]
BOSS_<Name> > pivot_boss > pivot_stage_1..3, each with SM_<Name>_S<n>_Body, _EyeOpen, _EyeClosed, _Cap and pivot_exposed_<n> with _HoverCap
and empty flame pivots. All pivots sit where V1 has them (v1.json). One material M_<Name>. Flames, target ring and warnings are not here: they stay V1.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fr22 import *

A = args()
bid, out, size, spp = A["id"], A["out"], int(A.get("size", 2048)), int(A.get("spp", 96))
begin()
T = bid.capitalize()
OV = bid == "overwick"
info = V1["bosses"][bid]
NODE = {n["name"].split(":", 2)[2]: n for n in info["nodes"] if n["name"].count(":") >= 2}
HEIGHTS, TOPS = info["stageHeights"], info["stageTops"]
COL = [0.58, 0.64, 0.74] if OV else [0.60, 0.58, 0.66]
BASE = [0.95, 1.22, 1.48] if OV else [0.78, 0.74, 0.80]
CAPH = [h - t for h, t in zip(HEIGHTS, TOPS)]


def wax(n):
    """Cream wax. Melted runs (attribute Drip) are amber, and the wax near the wick is warmer."""
    d = n.node("ShaderNodeAttribute", attribute_name="Drip").outputs["Fac"]
    f = n.noise(3.2, 3.0)
    c = n.mix(n.step(f, 0.35, 0.70), lin("#F4EBDA"), lin("#EBDCC0"))
    c = n.mix(n.math("MULTIPLY", n.step(d, 0.10, 0.85), 0.92), c, n.mix(n.step(n.noise(5.0, 2.0), 0.35, 0.65), lin("#EDB468"), lin("#E09F4E")))
    return {"color": c, "height": n.math("MULTIPLY", n.noise(4.0, 2.0), 0.007), "rough": n.math("SUBTRACT", 0.46, n.math("MULTIPLY", d, 0.12))}


def brassy(base, dark):
    def detail(n):
        f = n.noise(4.0, 4.0)
        return {"color": n.mix(n.math("MULTIPLY", n.step(f, 0.46, 0.72), 0.55), lin(base), lin(dark)), "rough": n.math("ADD", 0.26, n.math("MULTIPLY", f, 0.16))}
    return detail


WAX = paint("wax", "#F2E8D5", rough=0.46, bevel=0.030, wear=0.10, cavity=0.42, detail=wax, ao=0.30, mottle=0.03)
BRASS = paint("brass", "#C79A3E", rough=0.32, metal=0.65, bevel=0.018, wear=0.5, cavity=0.6, detail=brassy("#CFA044", "#A97A2C"), ao=0.20, mottle=0.03)
BRASS_D = paint("brassdark", "#8A6428", rough=0.38, metal=0.60, bevel=0.018, wear=0.5, cavity=0.55, detail=brassy("#97702E", "#76521F"), ao=0.20, mottle=0.03)
BRASS_L = paint("brasslight", "#E3B341", rough=0.28, metal=0.65, bevel=0.018, wear=0.5, cavity=0.55, detail=brassy("#EBBC4C", "#D09C33"), ao=0.20, mottle=0.03)
def amber(n):
    return {"color": n.mix(n.step(n.noise(5.0, 2.0), 0.35, 0.65), lin("#EDB468"), lin("#E09F4E")), "rough": 0.34}


AMBER = paint("amber", "#E5A95C", rough=0.34, bevel=0.02, wear=0.15, cavity=0.35, detail=amber, ao=0.15, mottle=0.03)
INSIDE = paint("inside", "#4A3517", rough=0.7, metal=0.3, bevel=0.01, wear=0.1, cavity=0.5, ao=0.3)
MOUTH = paint("mouth", "#3A2016", rough=0.8, bevel=0.01, wear=0, cavity=0.2, ao=0.1)
WICK = paint("wick", "#2A211E", rough=0.95, bevel=0.01, wear=0.3, cavity=0.4, grain=0.004, grain_scale=30, ao=0.1)
VELVET = paint("velvet", "#8E2A3A", rough=0.85, bevel=0.03, wear=0.25, cavity=0.55, ao=0.25, mottle=0.08)
GEM = paint("gem", "#C8303C", rough=0.12, bevel=0.012, wear=0.5, cavity=0.3, ao=0.1)
LIDW = paint("lidwax", "#E6D0A8", rough=0.5, bevel=0.012, wear=0.1, cavity=0.45, ao=0.12)
objs = []


def body_radius(i):
    """V1's own profile, smoothed. The foot swells to V1's half width."""
    h, top, b, c = HEIGHTS[i], TOPS[i], BASE[i], COL[i]
    if OV:
        p = [(b * 1.00, 0.0), (b * 0.985, 0.10 * h), (b * 0.90, 0.20 * h), (c * 1.20, 0.35 * h), (c * 1.03, 0.54 * h), (c * 1.0, 0.78 * h), (c * 0.93, top)]
    else:
        p = [(b * 1.02, 0.0), (b * 0.97, 0.07 * h), (c * 1.10, 0.17 * h), (c * 1.01, 0.40 * h), (c * 0.985, 0.74 * h), (c * 0.93, top)]
    q = curve(p, 120); ys = [v[1] for v in q]; rs = [v[0] for v in q]
    return lambda y: float(np.interp(y, ys, rs))


def drips(i):
    """(angle, width, length) of the runs from the rim. 0 is the front; the face stays free."""
    r = random.Random(SEED + i * 17 + (0 if OV else 5))
    top = TOPS[i]; res = []
    n = (9, 10, 11)[i] if OV else (9, 9, 10)[i]
    for k in range(n):
        a = math.tau * (k + 0.5) / n + r.uniform(-0.10, 0.10)
        a = (a + math.pi) % math.tau - math.pi
        front = max(0.0, 1 - abs(a) / 0.95)
        ln = top * r.uniform(0.16, 0.44) * (1 - 0.93 * front ** 0.5)
        res.append((a, r.uniform(0.150, 0.205) * (0.62 / COL[i]) ** 0.5, ln))
    return res


def surface(i):
    b, top, hw = body_radius(i), TOPS[i], (0.969, 1.244, 1.510)[i] if OV else (0.80, 0.76, 0.816)[i]
    dr = drips(i); L0 = 0.050 * top; TH = 0.050 * COL[i] / 0.6
    def f(a, y):
        a0 = (a + math.pi) % math.tau - math.pi
        d = 0.0
        for c, w, ln in dr:
            u = (a0 - c + math.pi) % math.tau - math.pi
            d = max(d, ln * math.exp(-(abs(u / w) ** 2.6)))
        edge = top - L0 - d
        s = min(1.0, max(0.0, (y - edge) / 0.085))
        coat = math.sqrt(max(0.0, 1 - (1 - s) ** 2))
        bead = math.exp(-(((y - edge - 0.085) / 0.075) ** 2)) * min(1.0, d / 0.25)
        r = b(y) + TH * coat + 0.030 * bead
        # The melted foot: soft folds that run out into lobes on the floor.
        low = max(0.0, 1 - y / (0.30 * HEIGHTS[i])); foot = math.exp(-((y / (0.050 * HEIGHTS[i])) ** 2))
        fold = 0.5 + 0.5 * math.cos((8 if OV else 6) * a + 0.9 * math.sin(3 * a + i))
        r += (0.055 if OV else 0.030) * BASE[i] * (fold - 0.62) * low ** 0.7
        lob = 0.955 + 0.045 * math.cos(4 * a) * (1 if OV else 0.8)
        r = r * (1 - foot) + max(r, hw * lob) * foot
        return min(r, hw), coat * min(1.0, 0.25 + d / 0.2)
    return f


def body(i, m):
    f, top, h, c = surface(i), TOPS[i], HEIGHTS[i], COL[i]
    COLS, ROWS = (76, 44) if OV else (62, 42)
    ys = [0.0, 0.012, 0.045] + [0.045 + (top - 0.03 - 0.045) * (k / ROWS) for k in range(1, ROWS + 1)]
    bm = bmesh.new(); lay = bm.verts.layers.float.new("Drip"); vs = []
    for j, y in enumerate(ys):
        row = []
        for k in range(COLS):
            a = math.tau * k / COLS
            r, d = f(a, max(y, 0.045))
            r *= {0: 0.975, 1: 0.995}.get(j, 1.0)
            v = bm.verts.new((r * math.sin(a), y, r * math.cos(a))); v[lay] = d; row.append(v)
        vs.append(row)
    rim = f(math.pi, top - 0.03)[0]
    for q, y, d in ((0.955, top - 0.004, 1), (0.88, top, 1), (0.80, top - 0.012, 1), (0.72, top - 0.045, 0.9), (0.40, top - 0.055, 0.8)):
        row = []
        for k in range(COLS):
            a = math.tau * k / COLS; r = f(a, top - 0.03)[0] * q
            v = bm.verts.new((r * math.sin(a), y, r * math.cos(a))); v[lay] = d; row.append(v)
        vs.append(row)
    for x, y in zip(vs, vs[1:]):
        for k in range(COLS):
            q = (k + 1) % COLS
            bm.faces.new((x[k], x[q], y[q], y[k]))
    bm.faces.new(vs[-1]); bm.faces.new(vs[0][::-1])
    seam_col(bm, vs, COLS // 2)
    seam = len(ys) - 1
    for k in range(COLS):
        bm.edges.get((vs[seam][k], vs[seam][(k + 1) % COLS])).seam = True
        bm.edges.get((vs[0][k], vs[0][(k + 1) % COLS])).seam = True
    mid = ys.index(min(ys, key=lambda y: abs(y - 0.30 * h)))
    for k in range(COLS):
        bm.edges.get((vs[mid][k], vs[mid][(k + 1) % COLS])).seam = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m.add(bm, WAX, sharp=180)
    m.add(tube([(0, top - 0.09, 0), (0.004, top + 0.03, 0.004), (0.022, top + 0.12, 0.010), (0.058, top + 0.185, 0.014)], [0.036, 0.032, 0.030, 0.026], 9, cap_end=True), WICK, sharp=60)
    at = lambda a, y, off=0.0: Vector(((f(a, y)[0] + off) * math.sin(a), y, (f(a, y)[0] + off) * math.cos(a)))
    ey, r = top * 0.68, c * 0.245
    sp = math.asin(0.36 * c / f(0, ey)[0])
    # Wax sockets and brows belong to the body, so both eye shapes share them.
    for s in (1, -1):
        ax = Vector((math.sin(s * sp * 0.8), 0.0, math.cos(s * sp * 0.8)))
        e = basis(at(s * sp, ey, -0.02), ax)
        m.add(xf(torus(r * 1.10, r * 0.20, 24, 7), e @ Matrix.Translation((0, 0, 0.10 * r)) @ OUT), WAX if OV else BRASS, sharp=90)
        br = basis(at(s * sp * 1.02, ey + r * 1.38, 0.015), (ax + Vector((0, 0.15, 0))), roll=s * (0.30 if OV else 0.38))
        if OV:
            m.add(xf(ball(1.0, 14, 8), br @ Matrix.Diagonal((r * 1.22, r * 0.33, r * 0.44, 1))), LIDW, sharp=90)
        else:
            m.add(xf(box((r * 2.35, r * 0.40, r * 0.60), chamfer=r * 0.10), br), BRASS_L)
    mouth(i, m, f, at)
    # Runs of wax down the skirt, thick at their lower end, as in V1.
    rr = random.Random(SEED + 99 + i); ns = (6, 7, 8)[i] if OV else (3, 4, 5)[i]
    for k in range(ns):
        a = math.tau * (k + 0.5) / ns + rr.uniform(-0.22, 0.22) - math.pi
        y1 = h * rr.uniform(0.085, 0.15); y0 = y1 + h * rr.uniform(0.10, 0.19); w = (0.074 + 0.012 * i) * rr.uniform(0.85, 1.2) * (1.0 if OV else 0.9)
        ts = [0, 0.25, 0.5, 0.70, 0.84, 0.94, 1.0]; ws = [0.25, 0.42, 0.55, 0.82, 1.0, 0.78, 0.36]
        m.add(tube([at(a + 0.05 * math.sin(3 * t + k) / c, y0 + (y1 - y0) * t, -0.012 + 0.10 * w * q) for t, q in zip(ts, ws)], [w * q for q in ws], 8, cap_end=True, up=(math.cos(a), 0, -math.sin(a))), AMBER, sharp=80)
    return f, at, ey, r, sp


def mouth(i, m, f, at):
    c = COL[i]; my = TOPS[i] * (0.505 if OV else (0.565, 0.560, 0.500)[i])
    w, hh, bend = (c * 0.50, c * 0.135, -c * 0.17) if OV else (c * 0.42, c * 0.115, -c * 0.06)
    R = f(0, my)[0]
    def spot(rho, th, off):
        dx = rho * w * math.cos(th); dy = rho * hh * math.sin(th) * (1 - 0.35 * abs(math.cos(th)) ** 3)
        return at(dx / R, my + dy + bend * (dx / w) ** 2, off)
    n = 28
    bm, vs = grid([[spot(rho, math.tau * k / n, 0.016) for k in range(n)] for rho in (1.0, 0.66, 0.33)])
    bm.faces.new(vs[-1])
    for q in bm.faces:
        q.normal_update()
    if sum(q.normal.z for q in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    m.add(bm, MOUTH, sharp=80)
    m.add(loop_tube([spot(1.03, math.tau * k / n, 0.012) for k in range(n)], c * 0.045, 6, up=(0, 0, 1)), WAX if OV else BRASS_D, sharp=100)
    if OV:  # two crooked wax teeth, one more in every stage
        for k, (x, up) in enumerate([(-0.42, 1), (0.30, 1), (-0.05, -1), (0.62, 1)][:2 + i]):
            y = my + bend * x * x + up * hh * 0.52
            m.add(xf(box((w * 0.24, hh * 0.85, 0.055), chamfer=0.014), basis(at(x * w / R, y, 0.030), (x * w / R, 0, 1), roll=0.07 * (-1) ** k)), LIDW)
    else:  # a clockwork grille
        for k in range(5):
            x = (k - 2) * 0.36
            m.add(xf(box((w * 0.115, hh * (1.75 - 0.32 * abs(k - 2)), 0.045), chamfer=0.010), basis(at(x * w / R, my + bend * x * x, 0.030), (x * w / R, 0, 1))), BRASS)


def eyes(i, f, at, ey, r, sp, opened, closed):
    for s in (1, -1):
        ax = Vector((math.sin(s * sp * 0.8), 0.0, math.cos(s * sp * 0.8))); p = at(s * sp, ey, -0.02)
        if OV:
            eye(opened, f"open{i}{s}", p, ax, r, None, None, org=(0, 0, 0), look=(0.0, -0.10), pr=0.56, iris="#B5682A", pupil="#2A1710")
            lid(opened, p, ax, r, 0.26 - 0.08 * i, LIDW, None, tilt=-s * 0.26, seg=20)
        else:
            eye(opened, f"open{i}{s}", p, ax, r, None, None, org=(0, 0, 0), look=(0.0, -0.02), white="#FFCB6B", iris="#FFE9A6", pupil="#3A1D10", pr=0.60, slim=0.42)
            lid(opened, p, ax, r, 0.52 - 0.06 * i, BRASS, None, tilt=-s * 0.30, seg=20)
        b = basis(p, ax)
        closed.add(xf(lathe([(0, -0.45 * r), (r, -0.48 * r), (r, 0.16 * r), (0.90 * r, 0.44 * r), (0.60 * r, 0.64 * r), (0, 0.72 * r)], 20), b @ OUT), LIDW if OV else BRASS, sharp=80)
        dome = lambda x: 0.72 * r * math.sqrt(max(0.0, 1 - (x / (1.07 * r)) ** 2)) + 0.004
        lash = [b @ Vector((x * r, -0.30 * r + 0.24 * r * (x / 0.86) ** 2, dome(math.hypot(x * r, -0.30 * r + 0.24 * r * (x / 0.86) ** 2)))) for x in np.linspace(-0.86, 0.86, 13)]
        closed.add(tube(lash, [0.055 * r] + [0.075 * r] * 11 + [0.055 * r], 6, cap_start=True, up=(0, 1, 0)), MOUTH, sharp=90)


def snuffer(i, m):
    """Overwick's bell-shaped snuffer cap, hollow, so that the wick fits inside."""
    h, R = CAPH[i], COL[i] * 0.95; o = m.origin
    add = lambda bm, mat, **k: m.add(xf(bm, Matrix.Translation(o)), mat, **k)
    prof = curve([(1.075 * R, 0.10 * h), (1.03 * R, 0.24 * h), (0.93 * R, 0.44 * h), (0.76 * R, 0.63 * h), (0.52 * R, 0.77 * h), (0.24 * R, 0.845 * h), (0.10 * R, 0.86 * h)], 12)
    add(lathe([(1.02 * R, 0.0), (1.12 * R, 0.0), (1.14 * R, 0.030), (1.14 * R, 0.095 * h + 0.02), (1.11 * R, 0.115 * h + 0.03), (1.07 * R, 0.115 * h + 0.03)], 36), BRASS_D, sharp=35)
    add(lathe(prof, 36), BRASS, sharp=70)
    add(lathe([(1.02 * R, 0.0), (0.98 * R, 0.24 * h), (0.86 * R, 0.46 * h), (0.60 * R, 0.68 * h), (0, 0.76 * h)], 28), INSIDE, sharp=70)
    add(torus(0.745 * R, 0.024, 32, 6, at=(0, 0.655 * h, 0)), BRASS_L, sharp=90)
    for k in range(12):
        a = math.tau * (k + 0.5) / 12; d = (math.sin(a), 0, math.cos(a))
        add(lathe([(0.030, -0.01), (0.030, 0.010), (0.020, 0.020), (0, 0.024)], 8, at=(1.14 * R * d[0], 0.055 * h + 0.022, 1.14 * R * d[2]), axis=d), BRASS_L, sharp=60)
    add(lathe([(0.15 * R, 0.84 * h), (0.155 * R, 0.875 * h), (0.075 * R, 0.90 * h), (0.075 * R, 0.915 * h)], 16), BRASS_D, sharp=45)
    k = h * 0.115 * 0.5
    add(xf(ball(1.0, 14, 8), Matrix.Translation((0, h - k * 1.25, 0)) @ Matrix.Diagonal((0.115 * R + 0.02, k * 1.25, 0.115 * R + 0.02, 1))), BRASS_L, sharp=90)


def crown(i, m):
    """Grandwick's crown: hollow band, five points with balls, velvet inside. Stage 1 has four bells."""
    h, R = CAPH[i], COL[i] * 0.95; o = m.origin
    add = lambda bm, mat, **k: m.add(xf(bm, Matrix.Translation(o)), mat, **k)
    add(lathe([(1.00 * R, 0.0), (1.055 * R, 0.0), (1.065 * R, 0.03), (1.00 * R, 0.17 * h), (0.965 * R, 0.36 * h), (0.955 * R, 0.42 * h)], 32), BRASS, sharp=45)
    add(torus(1.045 * R, 0.030, 30, 5, at=(0, 0.030, 0)), BRASS_L, sharp=90)
    add(torus(0.985 * R, 0.030, 30, 5, at=(0, 0.40 * h, 0)), BRASS_D, sharp=90)
    add(lathe([(1.00 * R, 0.0), (0.93 * R, 0.20 * h), (0.90 * R, 0.40 * h)], 24), INSIDE, sharp=70)
    add(lathe([(0.915 * R, 0.41 * h), (0.86 * R, 0.55 * h), (0.66 * R, 0.68 * h), (0.36 * R, 0.745 * h), (0, 0.76 * h)], 26), VELVET, sharp=70)
    add(lathe([(0.91 * R, 0.40 * h), (0.80 * R, 0.52 * h), (0.40 * R, 0.68 * h), (0, 0.70 * h)], 18), INSIDE, sharp=70)
    add(lathe([(0.12 * R, 0.745 * h), (0.10 * R, 0.80 * h), (0.045 * R, 0.83 * h), (0.055 * R, 0.90 * h), (0, 0.93 * h)], 14), BRASS_L, sharp=50)
    for k in range(5):
        a = math.tau * k / 5; d = Vector((math.sin(a), 0, math.cos(a))); w = R * 0.36
        pts = [(-w, 0), (-w * 0.42, -0.0), (w * 0.42, -0.0), (w, 0), (w * 0.30, 0.24 * h), (0, 0.50 * h), (-w * 0.30, 0.24 * h)]
        pts = [(-w, 0), (w, 0), (w * 0.34, 0.20 * h), (0, 0.49 * h), (-w * 0.34, 0.20 * h)]
        base = Vector((0, 0.40 * h, 0)) + d * (0.935 * R)
        up = (Vector((0, 1, 0)) + d * 0.10)
        bm = prism(pts, 0.055, 0.012, basis(base, d, up=up))
        lo = [v for v in bm.verts if len([e for e in v.link_edges if e.is_boundary]) == 2]
        bm.faces.new(sorted(lo, key=lambda v: math.atan2((v.co - base).dot(Vector((0, 1, 0))) - 0.18 * h, (v.co - base).dot(Vector((0, 1, 0)).cross(d)))))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        add(bm, BRASS if k % 2 else BRASS_L, sharp=30)
        tip = base + up.normalized() * (0.505 * h) + d * 0.027
        add(ball(0.052, 8, 6, at=(tip.x, h - 0.052, tip.z)), BRASS_L, sharp=90)
        g = d * (1.005 * R)
        add(xf(lathe([(0.062, -0.02), (0.062, 0.012), (0.036, 0.040), (0, 0.040)], 6), basis((g.x, 0.215 * h, g.z), d, scale=(1, 1, 1)) @ OUT), GEM if k == 0 or i == 0 else BRASS_D, sharp=20)
    if i == 0:
        for k in range(4):
            a = math.tau * k / 4 + math.pi / 4
            x, z = 1.0 * R * math.sin(a), 1.0 * R * math.cos(a)
            add(lathe([(0, 0.030), (0.020, 0.028), (0.030, -0.010), (0.052, -0.045), (0.060, -0.105), (0.082, -0.140), (0.076, -0.150), (0.05, -0.135), (0, -0.115)], 12, at=(x, 0, z)), BRASS_L, sharp=50)
            add(ball(0.024, 8, 6, at=(x, -0.1625, z)), BRASS_D, sharp=90)


def clockwork(i, m, f, at):
    """Stages 1 and 2: a belt, a dial, two big wheels at the sides, one behind and two small ones that mesh with them."""
    wy = TOPS[i] * 0.40; R = f(math.pi / 2, wy)[0]; big = (0.345, 0.335)[i]
    m.add(lathe([(R * 0.98, wy - 0.105), (R + 0.045, wy - 0.095), (R + 0.055, wy - 0.075), (R + 0.055, wy + 0.075), (R + 0.045, wy + 0.095), (R * 0.98, wy + 0.105)], 44), BRASS_D, sharp=35)
    for k in range(16):
        a = math.tau * (k + 0.5) / 16
        if abs((a + math.pi) % math.tau - math.pi) > 0.6:
            d = (math.sin(a), 0, math.cos(a))
            m.add(lathe([(0.026, -0.01), (0.026, 0.010), (0, 0.020)], 7, at=((R + 0.055) * d[0], wy, (R + 0.055) * d[2]), axis=d), BRASS_L, sharp=50)
    half = 1.059 if i == 0 else 1.047
    def wheel(c, axis, r, teeth, mat, hub, th=0.095, sides=(1, -1)):
        axis = Vector(axis).normalized()
        m.add(gear(r, r * 0.80, teeth, th, at=c, axis=axis), mat, sharp=30)
        for s in sides:
            e = Vector(c) + axis * s * (th / 2)
            m.add(lathe([(r * 0.62, 0.0), (r * 0.62, 0.014), (r * 0.50, 0.014), (r * 0.48, 0.002)], 18, at=e, axis=axis * s), hub, sharp=30)
            m.add(lathe([(r * 0.24, 0.0), (r * 0.24, 0.030), (r * 0.15, 0.045), (0, 0.048)], 10, at=e, axis=axis * s), hub, sharp=40)
    for s in (1, -1):
        wheel((s * (half - big), wy, 0.02), (0, 0, 1), big, 12, BRASS, BRASS_L)
        a = s * 0.80; c = at(a, wy + 0.02, 0.085)
        wheel(c, (math.sin(a), 0, math.cos(a)), big * 0.62, 9, BRASS_L, BRASS_D, 0.07, (1,))
    wheel((0, wy, -(half - big - 0.05)), (1, 0, 0), big, 12, BRASS, BRASS_L)
    p = at(0, wy, 0.055); r = 0.215
    def dial(n):
        x, y = local2(n, p, (0, 0, 1))
        rr = n.math("SQRT", n.math("ADD", n.math("MULTIPLY", x, x), n.math("MULTIPLY", y, y)))
        a = n.math("ARCTAN2", x, y)
        t = n.math("ABSOLUTE", n.math("SUBTRACT", n.math("FRACT", n.math("ADD", n.math("MULTIPLY", a, 12 / math.tau), 12.5)), 0.5))
        tick = n.math("MULTIPLY", n.step(t, 0.13, 0.09), n.math("MULTIPLY", n.step(rr, 0.72 * r, 0.75 * r), n.step(rr, 0.90 * r, 0.87 * r)))
        def hand(ang, ln, w):
            al = n.math("ADD", n.math("MULTIPLY", x, math.sin(ang)), n.math("MULTIPLY", y, math.cos(ang)))
            ac = n.math("ABSOLUTE", n.math("SUBTRACT", n.math("MULTIPLY", x, math.cos(ang)), n.math("MULTIPLY", y, math.sin(ang))))
            return n.math("MULTIPLY", n.step(ac, w * 1.15, w * 0.85), n.math("MULTIPLY", n.step(al, -0.045, -0.035), n.step(al, ln, ln - 0.012)))
        k = n.math("MAXIMUM", tick, n.math("MAXIMUM", n.step(rr, 0.034, 0.028), n.math("MAXIMUM", hand(-0.45, 0.66 * r, 0.012), hand(-0.05 - 0.9 * i, 0.44 * r, 0.017))))
        return {"color": n.mix(k, lin("#FFF4DC"), lin("#33211A"))}
    DIAL = paint(f"dial{i}", "#FFF4DC", rough=0.3, bevel=0.008, wear=0, cavity=0.4, detail=dial, ao=0.08, mottle=0.03)
    m.add(lathe([(r, -0.10), (r, 0.020), (0, 0.032)], 28, at=p, axis=(0, 0, 1)), DIAL, sharp=60)
    m.add(torus(r * 1.03, 0.036, 28, 6, at=p + Vector((0, 0, 0.012)), axis=(0, 0, 1)), BRASS_L, sharp=90)


eye_objs = []
root = empty(f"BOSS_{T}")
pivot = empty("pivot_boss", parent=root)
hover = []
for i in range(3):
    n = i + 1
    st = empty(f"pivot_stage_{n}", parent=pivot)
    b, eo, ec = Mesh(f"SM_{T}_S{n}_Body"), Mesh(f"SM_{T}_S{n}_EyeOpen"), Mesh(f"SM_{T}_S{n}_EyeClosed")
    capv = NODE[f"{'cap' if OV else 'crown'}:{n}"]
    cp = Mesh(f"SM_{T}_S{n}_Cap", origin=capv["position"])
    geo = body(i, b)
    if not OV and i < 2:
        clockwork(i, b, geo[0], geo[1])
    eyes(i, *geo, eo, ec)
    (snuffer if OV else crown)(i, cp)
    made = [q.build(st) for q in (b, eo, ec, cp)]
    objs += made; eye_objs += made[1:3]
    ex = empty(f"pivot_exposed_{n}", parent=st)
    hover.append((n, ex, made[3], NODE[f"hoverCap:{n}"]["position"]))
    for tag, name in ((("", "flame"),) if OV else (("_A", "flameA"), ("_B", "flameB"))):
        empty(f"pivot_flame{tag}_{n}", NODE[f"{name}:{n}"]["position"], ex)

triangulate(objs)
only(objs)
for o in objs:
    o.data.uv_layers.active = o.data.uv_layers["UVMap"]; o.data.uv_layers["UVMap"].active_render = True
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.0)
bpy.ops.uv.select_all(action="SELECT")
bpy.ops.uv.average_islands_scale()
bpy.ops.object.mode_set(mode="OBJECT")
for o in eye_objs:  # the face gets twice the texture detail
    uv = o.data.uv_layers["UVMap"].data; a = np.empty(len(uv) * 2, np.float32); uv.foreach_get("uv", a); uv.foreach_set("uv", a * 2)
only(objs)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.select_all(action="SELECT")
bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.002, shape_method="CONCAVE")
bpy.ops.object.mode_set(mode="OBJECT")
bake(T, objs, size, os.path.join(out, "textures"), spp, solo=True)
for o in objs:
    if "Drip" in o.data.attributes:
        o.data.attributes.remove(o.data.attributes["Drip"])
for n, ex, cap, p in hover:  # the same mesh a second time, at V1's hover position
    h = bpy.data.objects.new(f"SM_{T}_S{n}_HoverCap", cap.data)
    bpy.context.scene.collection.objects.link(h); place(h, p, ex)
inv = G3.inverted()
for i in range(3):
    b, eo, ec, cp = objs[i * 4:i * 4 + 4]
    t = [tris(o) for o in (b, eo, ec, cp)]
    v = np.array([inv @ q.co for q in b.data.vertices]); c = np.array([inv @ q.co for q in cp.data.vertices])
    print("BOUNDS", bid, i + 1, "body", v.min(0).round(3), v.max(0).round(3), "cap", c.min(0).round(3), c.max(0).round(3), "top", round(c.max(0)[1] + TOPS[i], 4), "V1", HEIGHTS[i])
    print("TOTAL", bid, i + 1, t, "visible", t[0] + max(t[1], t[2]) + t[3], "cap 15000")
    assert t[0] + max(t[1], t[2]) + t[3] <= 15000
    assert abs(c.max(0)[1] + TOPS[i] - HEIGHTS[i]) < 0.02 * HEIGHTS[i]
finish(bid, out)
