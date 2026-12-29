"""FUSE RIOT V2-3 Kilnmaw. blender -b -P gen-kilnmaw.py -- out=DIR [spp=64] [size=2048]
BOSS_Kilnmaw > pivot_boss > pivot_stage_1..3, each with SM_Kilnmaw_S<n>_Body, _EyeOpen, _EyeClosed, _ClosedGrate and pivot_exposed_<n> with _OpenDoors.
All origins are V1's: (0, 0, 0). Eyes, grate and doors share one mesh for all stages, as in V1. One material M_Kilnmaw.
Not here, still V1: open grate glow, beam, stage-3 fire, floor ring and every warning. Hot coals are paint, not light, because V1's hit flash owns the glow.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fr23 import *

A = args(); out, size, spp = A["out"], int(A.get("size", 2048)), int(A.get("spp", 64)); begin()
IRON, IRON_D, STEEL, RUST = "#5C5562", "#3D3843", "#8C8996", "#8A5340"
MY, MA, MB = 1.30, 0.640, 0.330  # maw centre height and half axes
EY, EX, ER = 2.015, 0.300, 0.158


def cast(base, rust=0.4, crack=0.0):
    def d(n):
        s = S(n)
        c = n.mix(n.step(n.noise(3.0, 3.0), 0.38, 0.66), lin(base), n.mix(1.0, lin(base), (1.28, 1.24, 1.22), "MULTIPLY"))
        c = s.over(n.step(n.noise(3.4, 4.0), 0.55, 0.70), c, RUST, rust)
        h = s.mul(n.noise(16.0, 2.0), 0.003)
        res = {"rough": s.add(0.44, s.mul(n.noise(6.0, 2.0), 0.2)), "metal": 0.32}
        if crack:  # glowing-looking cracks, painted
            vo = n.node("ShaderNodeTexVoronoi", feature="DISTANCE_TO_EDGE"); vo.inputs["Scale"].default_value = 1.7
            n.put(vo.inputs["Vector"], s_warp(n, s))
            m = n.step(n.noise(1.3, 1.0), 0.50, 0.60)
            k = s.mul(s.below(vo.outputs[0], 0.030, 0.008), m); hot = s.mul(s.below(vo.outputs[0], 0.014, 0.006), m)
            c = s.over(k, c, "#2A1A18"); c = s.over(hot, c, "#FF7A2E"); h = s.sub(h, s.mul(k, 0.018))
        return {**res, "color": c, "height": h}
    return d


def s_warp(n, s):
    x, y, z = n.xyz(n.pos()); w = s.mul(s.sub(n.noise(3.0, 2.0), 0.5), 0.35)
    return n.vec(s.add(x, w), s.add(y, w), s.add(z, w))


def coal(n):
    s = S(n); f = n.noise(7.0, 3.0)
    c = n.mix(n.step(f, 0.38, 0.52), lin("#2A1613"), lin("#F0541E")); return {"color": n.mix(n.step(f, 0.54, 0.66), c, lin("#FFC64A")), "height": s.mul(f, -0.03)}


BODY = [paint(f"body{i}", IRON, bevel=0.022, wear=0.45, cavity=0.55, detail=cast(IRON, 0.35 + 0.15 * i, i), ao=0.26, mottle=0.03) for i in range(3)]
DARKI = paint("darkiron", IRON_D, bevel=0.020, wear=0.55, cavity=0.5, detail=cast(IRON_D, 0.30), ao=0.20, mottle=0.03)
RUSTY = paint("rusty", RUST, bevel=0.018, wear=0.5, cavity=0.55, detail=cast("#7E4C3A", 0.6), ao=0.20, mottle=0.05)
STEELP = paint("steel", STEEL, rough=0.30, metal=0.65, bevel=0.012, wear=0.5, cavity=0.55, ao=0.14, mottle=0.04)
BRASSP = paint("brass", "#C2923F", rough=0.34, metal=0.6, bevel=0.012, wear=0.5, cavity=0.55, ao=0.12, mottle=0.06)
COPPER = paint("copper", "#B5704A", rough=0.34, metal=0.6, bevel=0.012, wear=0.45, cavity=0.55, ao=0.14, mottle=0.08)
SOOT = paint("soot", "#1D1519", rough=0.95, bevel=0.01, wear=0.1, cavity=0.3, ao=0.2)
COAL = paint("coal", "#F0541E", rough=0.9, bevel=0.02, wear=0, cavity=0.35, detail=coal, ao=0.12, mottle=0)
HOT = paint("hot", "#FF8A35", rough=0.8, bevel=0.01, wear=0, cavity=0.5, ao=0.25, mottle=0.10)
TOOTH = paint("tooth", "#E2D2B2", rough=0.42, bevel=0.016, wear=0.35, cavity=0.55, ao=0.12, mottle=0.06)
SLIT = paint("slit", "#8A4A2E", rough=0.8, bevel=0.006, wear=0, cavity=0.4, ao=0.08)

P_FULL = curve([(0.62, 0.54), (0.80, 0.585), (0.96, 0.74), (1.075, 1.10), (1.080, 1.52), (0.985, 1.95), (0.79, 2.24), (0.55, 2.35)], 60)
RY, RR = [p[1] for p in P_FULL], [p[0] for p in P_FULL]
R = lambda y: float(np.interp(y, RY, RR))
zs = lambda x, y: math.sqrt(max(0.0, R(y) ** 2 - x * x))
ang = lambda a: (a + math.pi) % math.tau - math.pi


def rivets(m, y, n, r=0.030, mat=None, skip=lambda a: False, out_=0.0, top=lambda a: 9):
    for k in range(n):
        a = math.tau * (k + 0.5) / n
        if skip(ang(a)) or y > top(ang(a)): continue
        d = Vector((math.sin(a), 0, math.cos(a))); knob(m, d * (R(y) + out_) + Vector((0, y, 0)), d, r, r * 0.9, mat or STEELP, seg=6)


in_maw = lambda x, y, z, k=1.0: z > 0 and (x / (MA * k)) ** 2 + ((y - MY) / (MB * k)) ** 2 < 1
in_door = lambda x, y, z, g=0.0: z < 0 and abs(x) < 0.36 + g and 0.93 - g < y < 1.91 + g


def drum(m, i):
    """The shell. Openings for the maw and the back doors are cut out and framed. Stage 3 is broken open."""
    C = 80; ys = list(np.linspace(0.54, 2.35, 21))
    def rim(a):  # stage 3: height of the torn edge; the face keeps its wall, the left back is open
        g = math.exp(-((ang(a + 1.75) / 0.62) ** 2)); front = math.exp(-((ang(a) / 0.55) ** 4))
        jag = 0.13 * math.sin(7 * a + 0.6) + 0.09 * math.sin(13 * a + 2)
        back = math.exp(-((ang(a + math.pi) / 0.60) ** 4)); y = max(1.02, 1.93 + jag - 0.95 * g) * (1 - front) + 2.30 * front
        return y * (1 - back) + (2.10 + 0.3 * jag) * back
    bm = bmesh.new(); vs = []
    for y in ys:
        row = []
        for k in range(C):
            a = math.tau * k / C; yy = y if i < 2 else 0.54 + (y - 0.54) * (min(2.35, rim(a)) - 0.54) / 1.81
            r = R(yy) + (0.035 * math.exp(-((ang(a + 1.75) / 0.9) ** 2)) * (yy - 0.54) if i == 2 else 0); row.append(bm.verts.new((r * math.sin(a), yy, r * math.cos(a))))
        vs.append(row)
    for a, b in zip(vs, vs[1:]):
        for k in range(C):
            q = (k + 1) % C; f = (a[k], a[q], b[q], b[k])
            if any(in_maw(*v.co, 1.02) or in_door(*v.co, 0.0) for v in f): continue
            bm.faces.new(f)
    if i < 2:
        bm.faces.new(vs[-1])
    bm.faces.new(vs[0][::-1])
    for a, b in zip(vs, vs[1:]):
        e = bm.edges.get((a[C // 4], b[C // 4])) ; f = bm.edges.get((a[3 * C // 4], b[3 * C // 4]))
        for q in (e, f):
            if q: q.seam = True
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.normal_update()
    if i == 2:  # an inner wall, so the torn shell has thickness
        inner = bm.copy()
        bmesh.ops.delete(inner, geom=[f for f in inner.faces if len(f.verts) > 4], context="FACES")
        for v in inner.verts:
            r = math.hypot(v.co.x, v.co.z); k = (r - 0.055) / r; v.co.x *= k; v.co.z *= k
        edge = [(vs[-1][k].co.copy(), vs[-1][(k + 1) % C].co.copy()) for k in range(C)]
        bmesh.ops.reverse_faces(inner, faces=inner.faces)
        m.add(inner, SOOT, sharp=60)
        lip = bmesh.new()
        for a, b in edge:
            sh = lambda p: Vector((p.x * (1 - 0.055 / math.hypot(p.x, p.z)), p.y, p.z * (1 - 0.055 / math.hypot(p.x, p.z))))
            lip.faces.new([lip.verts.new(q) for q in (a, b, sh(b), sh(a))])
        bmesh.ops.remove_doubles(lip, verts=lip.verts, dist=1e-5); m.add(lip, STEELP, sharp=60)
    m.add(bm, BODY[i], sharp=50)
    return rim if i == 2 else (lambda a: 9)


def legs(m):
    for k in range(4):
        a = math.tau * k / 4 + math.pi / 4; x, z = 0.86 * math.cos(a), 0.86 * math.sin(a); q = lambda p, s, mat, **kw: m.add(lathe(p, s, at=(x, 0, z)), mat, **kw)
        q([(0, 0.0), (0.265, 0.0), (0.285, 0.030), (0.275, 0.085), (0.175, 0.130)], 12, DARKI, sharp=40)
        q([(0.170, 0.120), (0.165, 0.430), (0.203, 0.450), (0.203, 0.500), (0.150, 0.520)], 12, BODY[0], sharp=40)
        q([(0.105, 0.50), (0.105, 1.02)], 10, STEELP)
        q([(0.150, 0.70), (0.215, 0.73), (0.200, 1.02)], 12, DARKI, sharp=40)
        n = 24; m.add(tube([(x + 0.128 * math.cos(math.tau * 3 * t / n), 0.52 + 0.19 * t / n, z + 0.128 * math.sin(math.tau * 3 * t / n)) for t in range(n + 1)], [0.020] * (n + 1), 4, up=(0, 1, 0)), BRASSP, sharp=100)
        for j in (0, 1, 3):
            b = math.tau * j / 4 + a; m.add(lathe([(0.030, 0.07), (0.030, 0.118), (0, 0.124)], 6, at=(x + 0.215 * math.cos(b), 0, z + 0.215 * math.sin(b))), STEELP, sharp=40)


def maw(m, i):
    n = 36
    def ring(k, z, rel=False):
        res = []
        for j in range(n):
            t = math.tau * j / n; x, y = MA * k * math.cos(t), MY + MB * k * math.sin(t)
            res.append((x, y, (zs(x, y) + z) if rel else z))
        return res
    bm, vs = grid([ring(1.30, -0.05, True), ring(1.27, 0.035, True), ring(1.16, 1.135), ring(1.05, 1.165), ring(0.96, 1.150), ring(0.92, 1.09)])
    for k in range(n): bm.edges.get((vs[3][k], vs[3][(k + 1) % n])).seam = True
    seam_col(bm, vs, 3 * n // 4); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if sum(f.normal.z for f in bm.faces) < 0: bmesh.ops.reverse_faces(bm, faces=bm.faces)
    m.add(bm, DARKI, sharp=42)
    bm, vs = grid([ring(0.93, 1.12), ring(0.90, 0.92), ring(0.78, 0.70)]); bm.faces.new(vs[-1])
    for f in bm.faces:
        f.normal_update()
        c = f.calc_center_median()
        if f.normal.dot(Vector((0, MY, 1.25)) - c) < 0: f.normal_flip()
    seam_col(bm, vs, 3 * n // 4); m.add(bm, HOT, sharp=60)
    r = random.Random(SEED + 3)
    for k in range(9):  # coals
        x = -0.46 + 0.115 * k; bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r.uniform(0.085, 0.115))
        for v in bm.verts: v.co *= r.uniform(0.85, 1.12)
        bmesh.ops.translate(bm, vec=(x, MY - MB * 0.80 * math.sqrt(1 - (x / 0.60) ** 2) + 0.02, 0.90 + 0.05 * (k % 2)), verts=bm.verts); m.add(_flat(bm), COAL, sharp=25)
    for up, xs, h in ((1, (-0.40, -0.14, 0.14, 0.40), 0.215), (-1, (-0.27, 0.0, 0.27), 0.185)):
        for q, x in enumerate(xs):
            y = MY + up * MB * 0.93 * math.sqrt(1 - (x / (MA * 0.93)) ** 2); hh = h * (1 - 0.10 * (q % 2)) * (0.72 if abs(x) > 0.35 else 1)
            m.add(xf(lathe([(0.082, -0.05), (0.078, 0.02), (0.050, hh * 0.62), (0.014, hh * 0.97), (0, hh)], 8), Matrix.Translation((x, y, 1.115)) @ Matrix.Rotation(math.pi if up > 0 else 0, 4, "X") @ Matrix.Rotation(0.12 * (1 if x > 0 else -1), 4, "Z")), TOOTH, sharp=60)
    for k in range(12):
        t = math.tau * (k + 0.5) / 12; x, y = MA * 1.215 * math.cos(t), MY + MB * 1.215 * math.sin(t); knob(m, (x, y, (zs(x, y) + 1.135) / 2 + 0.030), Vector((0.45 * math.cos(t), 0.45 * math.sin(t), 1)), 0.030, 0.028, STEELP, seg=7)


def _flat(bm):
    for f in bm.faces: f.normal_update()
    return bm


def face(m, i):
    for sd in (1, -1):
        ax = Vector((sd * 0.24, 0.30, 1)); p = Vector((sd * EX, EY, zs(EX, EY) - 0.005))
        m.add(xf(torus(ER * 1.12, ER * 0.24, 22, 7), basis(p, ax) @ Matrix.Translation((0, 0, 0.02)) @ OUT), DARKI, sharp=90)
        br = basis(p + ax.normalized() * 0.085 + Vector((-sd * 0.01, ER * 0.98, 0)), ax, roll=sd * 0.42)
        m.add(xf(box((ER * 2.55, ER * 0.52, 0.085), chamfer=0.020), br), RUSTY if i else STEELP)
        for q in (-0.13, 0.13): knob(m, br @ Vector((q, 0, 0.042)), br.to_3x3() @ Vector((0, 0, 1)), 0.020, 0.018, BRASSP, seg=6)


def door_frame(m):
    """The back opening: a dark recess with an iron frame. V1's bright grate (z -1.08 to -1.19) shows in it when the doors are open."""
    m.add(box((0.80, 1.06, 0.30), at=(0, 1.42, -0.86), open_faces=((0, 0, -1),)), SOOT)
    bm = m.parts[-1].data  # the recess must face outwards: flip it
    bm.flip_normals()
    for x in (-0.405, 0.405): m.add(box((0.095, 1.14, 0.20), at=(x, 1.42, -1.005), chamfer=0.018), DARKI)
    for y in (0.885, 1.955): m.add(box((0.90, 0.095, 0.24), at=(0, y, -0.985 if y < 1.2 else -0.93), chamfer=0.018), DARKI)
    for x in (-0.405, 0.405):
        for y in (0.99, 1.85): m.add(lathe([(0.045, -0.075), (0.045, 0.075), (0, 0.080)], 9, at=(x * 1.09, y, -1.095)), STEELP, sharp=40)


def pipes(m, i):
    for sd in (1, -1):
        if i == 2 and sd < 0: continue
        a0 = sd * 1.42; d = Vector((math.sin(a0), 0, math.cos(a0))); q = lambda y, o: d * (R(y) + o) + Vector((0, y, 0))
        pts = [q(0.80, -0.04), q(0.80, 0.10), q(0.86, 0.155), q(1.00, 0.165), q(1.45, 0.165), q(1.72, 0.175), q(1.92, 0.150), q(2.02, 0.09), q(2.05, -0.05)]
        if i == 2: pts = pts[:5] + [q(1.66, 0.175)]  # broken off
        m.add(tube([tuple(p) for p in pts], [0.072] * len(pts), 10, up=(0, 0, 1)), COPPER, sharp=80)
        for y in (1.02, 1.64): m.add(torus(0.076, 0.022, 14, 6, at=q(y, 0.166)), BRASSP, sharp=90)
        if sd > 0:  # a valve wheel
            c = q(1.33, 0.26); m.add(torus(0.105, 0.019, 18, 6, at=c, axis=d), RUSTY, sharp=90); m.add(lathe([(0.022, -0.09), (0.022, 0.015), (0, 0.02)], 8, at=c, axis=d), STEELP)
            t = Vector((0, 1, 0)); u = d.cross(t)
            for v in (t, u): m.add(tube([tuple(c - v * 0.10), tuple(c + v * 0.10)], [0.013, 0.013], 5, up=tuple(d)), RUSTY, sharp=90)


def gauge(m, i):
    a0 = 0.93; y = 1.88; d = Vector((math.sin(a0), 0.30, math.cos(a0))).normalized(); p = Vector((R(y) * math.sin(a0), y, R(y) * math.cos(a0))) + d * 0.02
    def dial(n):
        s = S(n); x, yy = local2(n, p, d); r = s.hyp(x, yy); a = n.math("ARCTAN2", x, yy)
        tick = s.mul(s.lines(a, 0.40, 0.05, 0.0, 0.02), s.band(r, 0.082, 0.104), s.below(s.abs(a), 2.3)); red = s.mul(s.band(r, 0.088, 0.104), s.band(a, 1.1, 2.3, 0.02)); an = (0.4, 1.9, 2.4)[i]
        al = s.add(s.mul(x, math.sin(an)), s.mul(yy, math.cos(an))); ac = s.abs(s.sub(s.mul(x, math.cos(an)), s.mul(yy, math.sin(an))))
        c = s.over(red, lin("#F3E8CF"), "#C8452E"); c = s.over(tick, c, "#33211A"); return {"color": s.over(s.max(s.mul(s.below(ac, 0.008, 0.003), s.band(al, -0.02, 0.085)), s.below(r, 0.018)), c, "#33211A")}
    m.add(lathe([(0.125, -0.08), (0.125, 0.030), (0, 0.036)], 22, at=p, axis=d), paint(f"dial{i}", "#F3E8CF", rough=0.3, bevel=0.006, wear=0, cavity=0.4, detail=dial, ao=0.06, mottle=0), sharp=60)
    m.add(torus(0.130, 0.026, 24, 6, at=p + d * 0.030, axis=d), BRASSP, sharp=90)


def bands(m, i, top):
    skip = lambda y: lambda a: (abs(a) < 0.80 and 0.80 < y < 1.80) or (abs(ang(a + math.pi)) < 0.46 and 0.86 < y < 2.0)
    for y, h, o, mat in ((0.72, 0.10, 0.030, DARKI), (1.72, 0.085, 0.030, RUSTY), (2.22, 0.075, 0.030, DARKI)):
        if i == 2 and y > 1.0: continue
        sk = skip(y); N_ = 48; run = [k for k in range(N_) if not (sk(ang(math.tau * k / N_)) and sk(ang(math.tau * (k + 1) / N_)))]
        prof = [(R(y - h / 2) - 0.02, y - h / 2), (R(y - h / 2) + o, y - h / 2 + 0.006), (R(y + h / 2) + o, y + h / 2 - 0.006), (R(y + h / 2) - 0.02, y + h / 2)]
        bm = bmesh.new(); cols = {}
        def col(k):
            k %= N_
            if k not in cols:
                a = math.tau * k / N_; cols[k] = [bm.verts.new((r * math.sin(a), yy, r * math.cos(a))) for r, yy in prof]
            return cols[k]
        for k in run:
            a, b = col(k), col(k + 1)
            for j in range(3): bm.faces.new((a[j], b[j], b[j + 1], a[j + 1]))
        m.add(bm, mat, sharp=35); rivets(m, y, 18, 0.027, BRASSP if mat is RUSTY else STEELP, sk, o)


def chimney(m, i):
    cx, cz = -0.20, -0.16; at = (cx, 0, cz)
    m.add(lathe([(0.40, 2.28), (0.385, 2.37), (0.345, 2.40), (0.335, 2.46), (0.285, 2.50)], 24, at=at), DARKI, sharp=40)
    if i == 0:
        m.add(lathe([(0.285, 2.48), (0.262, 2.70), (0.255, 3.12), (0.275, 3.20)], 24, at=at), BODY[0], sharp=40)
        for y in (2.74, 3.02): m.add(torus(0.266, 0.024, 24, 6, at=(cx, y, cz)), BRASSP, sharp=90)
        m.add(lathe([(0.262, 3.17), (0.330, 3.225), (0.352, 3.25), (0.352, 3.375), (0.330, 3.400), (0.262, 3.400), (0.235, 3.375), (0.215, 3.10)], 26, at=at), RUSTY, sharp=40)
        m.add(lathe([(0.225, 3.12), (0, 3.12)], 20, at=at), HOT)
        for k in range(8):
            a = math.tau * k / 8; d = Vector((math.sin(a), 0, math.cos(a))); knob(m, Vector(at) + d * 0.352 + Vector((0, 3.312, 0)), d, 0.024, 0.022, STEELP, seg=6)
    else:  # torn off
        C = 24; hs = [2.62 + 0.10 * math.sin(5 * math.tau * k / C + 1) + 0.09 * math.sin(9 * math.tau * k / C) for k in range(C)]; hs[5] = 2.82; hs[17] = 2.80
        pt = lambda r, k, y: (cx + r * math.sin(math.tau * k / C), y, cz + r * math.cos(math.tau * k / C))
        bm, vs = grid([[pt(0.285, k, 2.46) for k in range(C)], [pt(0.268, k, hs[k]) for k in range(C)], [pt(0.228, k, hs[k] - 0.01) for k in range(C)], [pt(0.225, k, 2.42) for k in range(C)]]); bm.faces.new(vs[-1])
        seam_col(bm, vs, 12); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); m.add(bm, RUSTY, sharp=40)


def patches(m, i):
    """Stage 2: bolted plates over the damage and loose shards."""
    r = random.Random(SEED + 40 + i)
    for a, y, roll in ((1.95, 1.18, 0.12), (-1.05, 1.02, -0.20), (-2.05, 1.50, 0.16), (2.45, 1.95, -0.1)) if i == 1 else ((1.98, 1.12, 0.14), (2.55, 1.55, -0.12)):
        d = Vector((math.sin(a), 0.0, math.cos(a))); b = basis(d * (R(y) + 0.012) + Vector((0, y, 0)), d, roll=roll); w, h = r.uniform(0.40, 0.50), r.uniform(0.38, 0.52)
        bm = bmesh.new(); nx = 5; f = lambda u, v, z: b @ Vector((u, v, z - (R(y) - math.sqrt(max(0.01, R(y) ** 2 - u * u)))))
        for zz in (0.030,):
            g = [[bm.verts.new(f(-w / 2 + w * p / nx, sv * h / 2, zz)) for p in range(nx + 1)] for sv in (-1, 1)]; lo = [[bm.verts.new(f(-w / 2 + w * p / nx, sv * h / 2, -0.03)) for p in range(nx + 1)] for sv in (-1, 1)]
            for p in range(nx):
                bm.faces.new((g[0][p], g[0][p + 1], g[1][p + 1], g[1][p])); bm.faces.new((lo[0][p], lo[0][p + 1], g[0][p + 1], g[0][p])); bm.faces.new((g[1][p], g[1][p + 1], lo[1][p + 1], lo[1][p]))
            for p, o in ((0, 1), (nx, -1)): q = (lo[0][p], g[0][p], g[1][p], lo[1][p]); bm.faces.new(q if o > 0 else q[::-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces); m.add(bm, RUSTY if r.random() < 0.6 else STEELP, sharp=35)
        for u in (-0.42, 0.42):
            for v in (-0.40, 0.40): knob(m, f(u * w, v * h, 0.030), d, 0.024, 0.022, BRASSP, seg=6)


def shards(m, rim):
    for a, tilt, k in ((-1.05, 0.5, 1.0), (-2.35, -0.6, 0.85), (1.6, 0.25, 0.8), (2.6, -0.3, 0.9)):
        y = rim(a) - 0.03; d = Vector((math.sin(a), 0, math.cos(a)))
        m.add(prism([(-0.15 * k, -0.12), (0.14 * k, -0.15), (0.11 * k, 0.12), (0.02, 0.30 * k), (-0.10 * k, 0.09)], 0.045, 0.010, basis(d * (R(min(y, 2.3)) + 0.01) + Vector((0, y, 0)), d + Vector((0, 0.25, 0)), roll=tilt)), RUSTY, sharp=30)


def body(i):
    m = Mesh(f"SM_Kilnmaw_S{i + 1}_Body"); legs(m); rim = drum(m, i); maw(m, i); face(m, i); door_frame(m); bands(m, i, rim); pipes(m, i); gauge(m, i)
    if i < 2: chimney(m, i)
    if i: patches(m, i)
    if i == 2:
        shards(m, rim); m.add(lathe([(0.96, 0.70), (0.80, 0.82), (0.45, 0.90), (0, 0.93)], 26), COAL, sharp=70)
    return m


def eyes_():
    o, c = Mesh("SM_Kilnmaw_S1_EyeOpen"), Mesh("SM_Kilnmaw_S1_EyeClosed")
    for sd in (1, -1):
        ax = Vector((sd * 0.24, 0.30, 1)); p = Vector((sd * EX, EY, zs(EX, EY) - 0.005))
        eye(o, f"open{sd}", p, ax, ER, None, None, org=(0, 0, 0), look=(-sd * 0.06, -0.10), white="#FFC857", iris="#FFE7A0", pupil="#3A170E", pr=0.52, slim=0.55)
        lid(o, p, ax, ER, 0.44, STEELP, None, tilt=-sd * 0.36, seg=20)
        b = basis(p, ax); r = ER
        c.add(xf(lathe([(0, -0.45 * r), (r, -0.48 * r), (r, 0.16 * r), (0.90 * r, 0.44 * r), (0.60 * r, 0.64 * r), (0, 0.72 * r)], 20), b @ OUT), STEELP, sharp=80)
        dome = lambda x: 0.72 * r * math.sqrt(max(0.0, 1 - (x / (1.07 * r)) ** 2)) + 0.004
        c.add(tube([b @ Vector((x * r, -0.12 * r, dome(math.hypot(x * r, 0.12 * r)))) for x in np.linspace(-0.88, 0.88, 11)], [0.075 * r] * 11, 6, cap_start=True, up=(0, 1, 0)), SOOT, sharp=90)
    return o, c


def grate_leaf(m, b, sd):
    """One door leaf in local coordinates: x from the hinge inwards (0..0.355), y centred, z out of the kiln."""
    add = lambda bm, mat, **k: m.add(xf(bm, b), mat, **k); c = 0.1775
    add(box((0.350, 0.93, 0.040), at=(c, 0, 0.020), chamfer=0.010), DARKI)
    for y in (0.30, 0.0, -0.30):
        add(box((0.235, 0.060, 0.014), at=(c, y, 0.043)), SLIT)
    for y in (0.15, -0.15, 0.435, -0.435): add(box((0.330, 0.050, 0.024), at=(c, y, 0.050), chamfer=0.007), STEELP if abs(y) > 0.4 else RUSTY)
    add(xf(torus(0.045, 0.013, 12, 5), Matrix.Translation((0.300, 0.0, 0.062)) @ OUT), BRASSP, sharp=90)


def doors():
    g, d = Mesh("SM_Kilnmaw_S1_ClosedGrate"), Mesh("SM_Kilnmaw_S1_OpenDoors")
    for sd in (1, -1):
        # Local x runs from the hinge to the middle. A mirror matrix is undone by xf(), so both leaves keep outward faces.
        hinge = Vector((sd * 0.357, 1.42, -1.082))
        shut = Matrix.Translation(hinge) @ Matrix(((-sd, 0, 0, 0), (0, 1, 0, 0), (0, 0, -1, 0), (0, 0, 0, 1)))
        grate_leaf(g, shut, sd)
        th = math.radians(128); hinge2 = Vector((sd * 0.455, 1.42, -1.10))
        ex = Vector((-sd * math.cos(th), 0, -math.sin(th))); nrm = Vector((sd * math.sin(th), 0, -math.cos(th)))  # the shut leaf, turned by th
        op = Matrix(((ex.x, 0, nrm.x, hinge2.x), (0, 1, 0, hinge2.y), (ex.z, 0, nrm.z, hinge2.z), (0, 0, 0, 1)))
        grate_leaf(d, op, sd)
    return g, d


bodies = [body(i) for i in range(3)]
eo, ec = eyes_(); cg, od = doors()
root = empty("BOSS_Kilnmaw"); pivot = empty("pivot_boss", parent=root); st, ex = [], []
for i in (1, 2, 3):
    st.append(empty(f"pivot_stage_{i}", parent=pivot)); ex.append(empty(f"pivot_exposed_{i}", parent=st[-1]))
objs = [b.build(st[i]) for i, b in enumerate(bodies)] + [eo.build(st[0]), ec.build(st[0]), cg.build(st[0]), od.build(ex[0])]
triangulate(objs)
t = [tris(o) for o in objs]; vis = [t[i] + max(t[3], t[4]) + max(t[5], t[6]) for i in range(3)]; print("TOTAL", t, "visible", vis, "cap 15000")
if A.get("count") == "1": sys.exit(0)
assert max(vis) <= 15000
unwrap_scaled(objs, lambda o, p: 1.7 if o in objs[3:5] else 1.0, 0.002)
bake("Kilnmaw", objs, size, os.path.join(out, "textures"), spp, solo=True)
for i in (2, 3):  # the shared meshes again under the other stages
    for o, q, par in ((objs[3], "EyeOpen", st), (objs[4], "EyeClosed", st), (objs[5], "ClosedGrate", st), (objs[6], "OpenDoors", ex)):
        h = bpy.data.objects.new(f"SM_Kilnmaw_S{i}_{q}", o.data); bpy.context.scene.collection.objects.link(h); place(h, (0, 0, 0), par[i - 1])
inv = G3.inverted(); H = V1["bosses"]["kilnmaw"]["stageHeights"]
for i in range(3):
    v = np.array([inv @ q.co for q in objs[i].data.vertices])
    print("BOUNDS", i + 1, v.min(0).round(3), v.max(0).round(3), "r", round(float(np.hypot(v[:, 0], v[:, 2]).max()), 3), "V1 height", H[i])
finish("kilnmaw", out)
