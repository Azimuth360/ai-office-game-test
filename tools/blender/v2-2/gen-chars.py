"""FUSE RIOT V2-2 characters. Usage: blender -b -P gen-chars.py -- id=pipla|mox|dob|fenn|gildy out=DIR [spp=96] [size=1024]
One skinned mesh SK_<Name>, one material M_<Name>, one skeleton SKEL_Fizzwick with V1's joints. Every vertex follows exactly one joint.
Dob's whole head is the rigid mesh SM_Dob_Canopy on pivot_head, because V1 mirrors that joint when he is stunned.
COLOR_0 is the palette mask: red = first tone, green = second tone, black = third tone, blue = the texture keeps its own colour.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fr22 import *

A = args()
cid, out, size, spp = A["id"], A["out"], int(A.get("size", 1024)), int(A.get("spp", 96))
begin()
TITLE = cid.capitalize()
J = V1["characters"][cid]["joints"]
L = Look()
BODY, METAL, SOFT, DARK = L.BODY, L.METAL, L.SOFT, L.DARK
B, HD, PK = "pivot_body", "pivot_head", "pivot_pack"
m = Mesh(f"SK_{TITLE}")
arms = Mesh(f"SK_{TITLE}_arms")
rigid = None


def paper(valleys, half):
    """Lantern paper: fine fibres, and round pleats between the given valley heights."""
    def detail(n):
        x, y, z = n.xyz(n.pos())
        f = n.noise(70.0, 3.0)
        near = None  # distance to the nearest valley, 0 to 1
        for v in valleys:
            d = n.math("DIVIDE", n.math("ABSOLUTE", n.math("SUBTRACT", z, v)), half)
            near = d if near is None else n.math("MINIMUM", near, d)
        near = n.math("MINIMUM", near, 1.0)
        k = n.math("SUBTRACT", 1.0, near)
        c = n.mix(n.math("MULTIPLY", n.step(f, 0.45, 0.75), 0.14), lin(WHITE), (0.62, 0.60, 0.62))
        c = n.mix(n.math("MULTIPLY", n.step(near, 0.42, 0.0), 0.52), c, (0.26, 0.23, 0.30))
        hump = n.math("SQRT", n.math("SUBTRACT", 1.001, n.math("MULTIPLY", k, k)))
        return {"color": c, "height": n.math("ADD", n.math("MULTIPLY", hump, half * 0.62), n.math("MULTIPLY", f, 0.0010))}
    return detail


def pleated(name, profile, n, seg, mask, bone):
    """One lantern tier: the pleats are in the outline and in the normal map."""
    ys = [y for i, (_, y) in enumerate(curve(profile, n * 2)) if i % 2 == 0]
    half = (ys[-1] - ys[0]) / n / 2
    mat = paint("paper_" + name, WHITE, rough=0.62, bevel=0.004, wear=0.12, cavity=0.45, detail=paper(ys, half), ao=0.06, mottle=0.03)
    m.add(lathe(pleats(profile, n, 0.0095), seg), mat, sharp=95, mask=mask, bone=bone)
    return mat


def pipla():
    """Red = body (paper), green = dark (middle tier, sleeves), black = trim (hoops, brim, knob, key)."""
    AT = (0, 0.655, 0.2975)
    def charm(n):
        x, y = local2(n, AT, (0, 0.10, 1))
        d = lambda cx, cy: n.math("SQRT", n.math("ADD", n.math("POWER", n.math("SUBTRACT", x, cx), 2.0), n.math("POWER", n.math("SUBTRACT", y, cy), 2.0)))
        moon = n.math("MULTIPLY", n.step(d(0, 0.012), 0.0325, 0.0305), n.step(d(0.014, 0.019), 0.0245, 0.0265))
        rim = n.step(n.math("MAXIMUM", n.math("DIVIDE", n.math("ABSOLUTE", x), 0.046), n.math("DIVIDE", n.math("ABSOLUTE", y), 0.074)), 0.86, 0.90)
        dots = n.step(d(0, -0.043), 0.0085, 0.0070)
        c = n.mix(n.math("MAXIMUM", moon, dots), lin("#FFF3D6"), lin("#D9433A"))
        return {"color": n.mix(n.math("MULTIPLY", rim, 0.75), c, lin("#D9433A"))}
    CHARM = paint("charm", "#FFF3D6", rough=0.6, bevel=0.003, wear=0, cavity=0.4, detail=charm, ao=0.03, mottle=0.02)
    m.add(lathe([(0, 0), (0.262, 0), (0.282, 0.012), (0.282, 0.040), (0.258, 0.056)], 26), METAL, mask="third", bone=B)
    pleated("low", [(0.262, 0.050), (0.338, 0.105), (0.3870, 0.215), (0.350, 0.360), (0.266, 0.495)], 8, 28, "body", B)
    m.add(torus(0.262, 0.0165, 24, 6, at=(0, 0.505, 0)), METAL, sharp=80, mask="third", bone=B)
    pleated("mid", [(0.262, 0.512), (0.292, 0.570), (0.297, 0.650), (0.268, 0.750), (0.222, 0.822)], 6, 28, "trim", B)
    m.add(lathe([(0.222, 0.822), (0.205, 0.832), (0, 0.832)], 20), DARK, mask="fixed", bone=B)
    m.add(torus(0.222, 0.0155, 24, 6, at=(0, 0.826, 0)), METAL, sharp=80, mask="third", bone=B)
    slab(m, AT, (0, 0.10, 1), (0.092, 0.148, 0.012), 0, CHARM, "fixed", B, chamfer=0.003)
    slab(m, (0, 0.733, 0.2915), (0, 0.10, 1), (0.108, 0.020, 0.022), 0, METAL, "third", B, chamfer=0.005)
    # Top tier = head: wide shoulders, a flat brim and a lantern knob.
    m.add(lathe([(0, 0.838), (0.214, 0.838), (0.222, 0.846)], 28), SOFT, mask="body", bone=HD)
    pleated("top", [(0.224, 0.846), (0.272, 0.892), (0.264, 0.965), (0.212, 1.055), (0.142, 1.120), (0.080, 1.166)], 7, 28, "body", HD)
    # The flat brim: a thin upturned ring round the upper cone.
    m.add(lathe([(0.176, 1.074), (0.262, 1.083), (0.272, 1.092), (0.262, 1.101), (0.150, 1.108)], 28), METAL, sharp=60, mask="third", bone=HD)
    m.add(lathe([(0.088, 1.158), (0.090, 1.172), (0.060, 1.182), (0.022, 1.187), (0.034, 1.196), (0.036, 1.207), (0.022, 1.218), (0, 1.22)], 14), METAL, sharp=60, mask="third", bone=HD)
    for s in (1, -1):
        eye(m, f"eye{s}", (s * 0.092, 0.968, 0.2375), (s * 0.30, 0.16, 1), 0.049, METAL, "third", HD, tall=1.55, white="#FFF0B8", iris="#FFC24A", pupil="#3A2140", pr=0.56, slim=0.62, ring_r=0.17)
        arm(arms, s, [(0.268, 0.700, 0), (0.318, 0.678, 0.004), (0.344, 0.605, 0.008), (0.3425, 0.520, 0.012), (0.3400, 0.470, 0.014)], [0.030, 0.032, 0.033, 0.040, 0.0465],
            ((0.2620, 0.7075, 0), 0.036), None, SOFT, "trim", SOFT, "body")
        bone = "pivot_arm_L" if s > 0 else "pivot_arm_R"
        arms.add(torus(0.0425, 0.0065, 14, 5, at=(s * 0.340, 0.473, 0.014)), METAL, sharp=80, mask="third", bone=bone)
        arms.add(lathe([(0, 0.468), (0.020, 0.468), (0.029, 0.450), (0.027, 0.434), (0.019, 0.425), (0.030, 0.395), (0.040, 0.338), (0.034, 0.330), (0, 0.334)], 12, at=(s * 0.340, 0, 0.014)), SOFT, sharp=60, mask="body", bone=bone)
    key(m, J[PK], 0.90, METAL, "third")


def mox():
    """Red = paint, green = dark (base, battery, gloves), black = steel (tips, bands, bolt, key). Copper coils keep their own colour."""
    COPPER = paint("copper", "#C8743A", rough=0.28, metal=0.7, bevel=0.004, wear=0.4, cavity=0.7, ao=0.04, mottle=0.03)
    m.add(lathe([(0, 0), (0.315, 0), (0.345, 0.018), (0.345, 0.098), (0.330, 0.128), (0.296, 0.150)], 28), METAL, sharp=40, mask="trim", bone=B)
    m.add(torus(0.314, 0.0195, 26, 6, at=(0, 0.146, 0)), METAL, sharp=80, mask="third", bone=B)
    for i in range(8):
        a = math.tau * (i + 0.5) / 8
        knob(m, (math.sin(a) * 0.343, 0.058, math.cos(a) * 0.343), (math.sin(a), 0, math.cos(a)), 0.0175, 0.014, METAL, "third", B, seg=6)
    m.add(lathe([(0.298, 0.150), (0.291, 0.185), (0.284, 0.300), (0.283, 0.395), (0.262, 0.404)], 28), BODY, sharp=50, mask="body", bone=B)
    for y in (0.419, 0.452, 0.485):
        m.add(torus(0.262, 0.0195, 26, 6, at=(0, y, 0)), COPPER, sharp=80, mask="fixed", bone=B)
    m.add(lathe([(0.258, 0.498), (0.300, 0.506), (0.310, 0.522), (0.310, 0.545), (0.292, 0.562), (0.170, 0.574), (0, 0.576)], 28), BODY, sharp=40, mask="body", bone=B)
    m.add(lathe([(0.150, 0.570), (0.146, 0.590), (0.118, 0.598), (0.140, 0.612), (0.114, 0.626), (0.134, 0.640), (0.106, 0.654), (0, 0.660)], 18), SOFT, sharp=70, mask="trim", bone=B)
    bolt = [(0.012, 0.085), (-0.050, -0.012), (-0.008, -0.012), (-0.024, -0.085), (0.050, 0.020), (0.008, 0.020), (0.040, 0.085)]
    m.add(prism(bolt, 0.022, 0.004, basis((0, 0.284, 0.276), (0, 0.03, 1))), METAL, mask="third", bone=B)
    # Battery on the back.
    m.add(box((0.190, 0.290, 0.125), at=(0, 0.350, -0.336), chamfer=0.016), SOFT, mask="trim", bone=B)
    m.add(box((0.200, 0.052, 0.135), at=(0, 0.300, -0.336), chamfer=0.008), METAL, mask="third", bone=B)
    for s in (1, -1):
        m.add(lathe([(0.026, 0.490), (0.026, 0.505), (0.018, 0.512), (0.018, 0.530), (0, 0.532)], 10, at=(s * 0.050, 0, -0.336)), METAL, mask="third", bone=B)
        m.add(box((0.060, 0.062, 0.075), at=(s * 0.300, J["pivot_arm_L"][1], 0), chamfer=0.012), METAL, mask="trim", bone=B)
    # Horseshoe magnet = head.
    R, r, cy = 0.200, 0.0735, 0.880
    path = [(-R, 1.062, 0), (-R, 0.970, 0)] + arc((0, cy, 0), R, math.pi, math.tau, 14) + [(R, 0.970, 0), (R, 1.062, 0)]
    m.add(tube(path, [r] * len(path), 14, cap_start=True, up=(0, 0, 1)), BODY, sharp=70, mask="body", bone=HD)
    for s in (1, -1):
        m.add(box((0.166, 0.074, 0.166), at=(s * R, 1.083, 0), chamfer=0.014), METAL, mask="third", bone=HD)
        m.add(torus(r * 1.0, 0.0115, 18, 5, at=(s * R, 1.036, 0)), METAL, sharp=80, mask="trim", bone=HD)
        eye(m, f"eye{s}", (s * 0.193, 0.935, 0.066), (s * -0.02, 0.16, 1), 0.055, METAL, "third", HD)
        slab(m, (s * 0.190, 1.008, 0.0865), (0, 0.30, 1), (0.108, 0.026, 0.034), s * 0.20, METAL, "trim", HD)
    knob(m, (0, cy - R + 0.004, r * 0.96), (0, 0.05, 1), 0.026, 0.020, METAL, "third", HD, seg=6)
    for s in (1, -1):
        arm(arms, s, [(0.3503, 0.488, 0), (0.3590, 0.430, 0.006), (0.3600, 0.345, 0.018), (0.3570, 0.285, 0.030)], [0.043, 0.036, 0.037, 0.047], ((0.3503, 0.4928, 0), 0.050),
            ((0.3535, 0.224, 0.040), 0.0565), BODY, "body", SOFT, "trim")
    key(m, J[PK], 0.95, METAL, "third")


def dob():
    """Red = main (canopy, body), green = cream (lining, ribs, shaft), black = trim (hem, collar, gloves)."""
    global rigid
    # Crank-handle body.
    m.add(lathe([(0, 0), (0.152, 0), (0.174, 0.014), (0.174, 0.036), (0.150, 0.058), (0.092, 0.084), (0.074, 0.118)], 20), BODY, sharp=60, mask="body", bone=B)
    m.add(torus(0.170, 0.0130, 20, 5, at=(0, 0.036, 0)), METAL, sharp=80, mask="trim", bone=B)
    m.add(lathe([(0.072, 0.112), (0.100, 0.165), (0.112, 0.240), (0.108, 0.330), (0.086, 0.410), (0.056, 0.455), (0.046, 0.490), (0, 0.492)], 18), BODY, sharp=60, mask="body", bone=B)
    for y, r in ((0.120, 0.076), (0.352, 0.1035)):
        m.add(torus(r, 0.0125, 16, 5, at=(0, y, 0)), METAL, sharp=80, mask="trim", bone=B)
    m.add(torus(0.055, 0.0265, 16, 6, at=(0, 0.462, 0)), SOFT, sharp=80, mask="third", bone=B)
    m.add(lathe([(0.027, 0.480), (0.027, 0.606), (0.020, 0.616), (0, 0.618)], 10), METAL, mask="trim", bone=B)
    for y in (0.205, 0.280):
        knob(m, (0, y, 0.108 if y < 0.25 else 0.1105), (0, 0.02, 1), 0.0195, 0.016, SOFT, "third", B, seg=12)
    ay = J["pivot_arm_L"][1]
    m.add(tube([(-0.262, ay, 0), (-0.09, ay + 0.004, 0), (0.09, ay + 0.004, 0), (0.262, ay, 0)], [0.0185] * 4, 8, cap_start=True, up=(0, 0, 1)), METAL, sharp=70, mask="trim", bone=B)
    m.add(tube([(0.095, 0.262, 0.020), (0.150, 0.262, 0.032), (0.166, 0.262, 0.060), (0.166, 0.262, 0.088)], [0.0135] * 4, 7, up=(0, 1, 0)), METAL, sharp=70, mask="trim", bone=B)
    m.add(ball(0.027, 10, 6, at=(0.166, 0.262, 0.106), scale=(1, 1, 1.25)), SOFT, sharp=80, mask="third", bone=B)
    key(m, J[PK], 0.90, METAL, "trim")
    for s in (1, -1):
        arm(arms, s, [(0.2851, 0.396, 0), (0.2920, 0.330, 0.006), (0.2930, 0.255, 0.016), (0.2915, 0.205, 0.024)], [0.036, 0.029, 0.030, 0.038], ((0.2851, 0.40, 0), 0.042),
            ((0.2895, 0.1525, 0.032), 0.0490), BODY, "body", SOFT, "third")

    # Umbrella = head, rigid. Everything here hangs on pivot_head.
    c = rigid = Mesh("SM_Dob_Canopy", origin=J[HD])
    RIM, TOP, COLS = 0.4685, 0.955, 40
    def at(t, a, drop=0.0, inset=1.0):
        lobe = (1 - math.cos(8 * a)) / 2
        r = t * (RIM + 0.018 * lobe) * inset
        y = TOP - 0.372 * t ** 1.75 - 0.026 * lobe * t ** 3 - 0.016 * abs(math.sin(4 * a)) ** 0.8 * math.sin(math.pi * min(1, t * 1.05)) ** 0.8 - drop
        return (r * math.sin(a), y, r * math.cos(a))
    angs = [math.tau * i / COLS for i in range(COLS)]
    def cloth(ts, mat, mask, drop, inset, flip):
        bm, vs = grid([[at(t, a, drop, inset) for a in angs] for t in ts])
        seam_col(bm, vs, COLS // 2 + 2)  # at the back, between two ribs
        for f in bm.faces:
            f.normal_update()
        up = sum(f.normal.y for f in bm.faces) > 0
        if up == flip:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
        c.add(bm, mat, sharp=48, mask=mask)
    cloth([0.045, 0.20, 0.37, 0.53, 0.67, 0.80, 0.91, 1.0], BODY, "body", 0, 1, False)
    cloth([0.07, 0.35, 0.62, 0.84, 0.995], SOFT, "trim", 0.016, 0.985, True)
    c.add(loop_tube([at(1.0, a, 0.008) for a in angs], 0.0115, 4), SOFT, sharp=90, mask="third")
    for k in range(8):
        a = math.tau * k / 8
        ts = [0.08, 0.37, 0.67, 0.86, 0.985]
        c.add(tube([tuple(Vector(at(t, a)) + Vector((0, 0.003, 0))) for t in ts], [0.0085] * 5, 4, cap_end=False, up=(math.cos(a), 0, -math.sin(a))), METAL, sharp=90, mask="trim")
        p = Vector(at(1.0, a, 0.006)) * 1.0
        c.add(ball(0.0185, 6, 4, at=(p.x * 0.985, p.y, p.z * 0.985)), METAL, sharp=80, mask="third")
        c.add(tube([(0.034 * math.sin(a), 0.735, 0.034 * math.cos(a)), tuple(Vector(at(0.60, a, 0.020)))], [0.0075, 0.0075], 4, cap_end=False, up=(math.cos(a), 0, -math.sin(a))), METAL, sharp=100, mask="trim")
    c.add(lathe([(0.034, 0.498), (0.040, 0.502), (0.040, 0.525), (0.032, 0.532), (0.032, 0.935)], 12), METAL, sharp=60, mask="trim")
    c.add(torus(0.040, 0.013, 14, 5, at=(0, 0.735, 0)), METAL, sharp=80, mask="third")
    c.add(lathe([(0.050, 0.938), (0.050, 0.954), (0.030, 0.964), (0.017, 0.970), (0.015, 0.988), (0.008, 1.0), (0, 1.0)], 12), METAL, sharp=50, mask="third")
    for s in (1, -1):
        a = s * math.radians(21)
        p = Vector(at(0.735, a)); q = Vector(at(0.80, a)) - Vector(at(0.67, a)); side = Vector((math.cos(a), 0, -math.sin(a)))
        nrm = q.cross(side).normalized(); nrm = nrm if nrm.y > 0 else -nrm
        ax = (nrm + Vector((0, 0.05, 0.25))).normalized()
        p = p + nrm * 0.006
        eye(c, f"eye{s}", p, ax, 0.068, METAL, "trim", look=(0, -0.10), pr=0.60)
        lid(c, p, ax, 0.068, 0.10, BODY, "body", tilt=s * 0.12)


def fenn():
    """Red = body (wooden bobbin), green = thread. Two tones only."""
    def wound(n):
        x, y, z = n.xyz(n.pos())
        a = n.math("DIVIDE", n.math("ARCTAN2", x, y), math.tau)
        w = n.math("FRACT", n.math("ADD", n.math("MULTIPLY", z, 34.0), a))
        k = n.math("ABSOLUTE", n.math("SUBTRACT", w, 0.5))  # 0 in the middle of a strand, 0.5 between two
        f = n.math("SINE", n.math("ADD", n.math("MULTIPLY", a, 420.0), n.math("MULTIPLY", z, 900.0)))
        gap = n.step(k, 0.33, 0.50)
        c = n.mix(n.math("MULTIPLY", gap, 0.62), lin(WHITE), (0.30, 0.27, 0.31))
        c = n.mix(n.math("MULTIPLY", n.step(f, 0.2, 0.9), 0.10), c, (0.5, 0.48, 0.5))
        return {"color": c, "height": n.math("MULTIPLY", n.math("SQRT", n.math("SUBTRACT", 0.2501, n.math("MULTIPLY", k, k))), 0.016)}
    THREAD = paint("thread", WHITE, rough=0.75, bevel=0.006, wear=0.1, cavity=0.5, detail=wound, ao=0.06, mottle=0.03)
    m.add(lathe([(0, 0), (0.296, 0), (0.330, 0.012), (0.341, 0.036), (0.341, 0.088), (0.328, 0.110), (0.290, 0.124), (0.150, 0.130)], 32), BODY, sharp=55, mask="body", bone=B)
    m.add(torus(0.3385, 0.0115, 30, 6, at=(0, 0.062, 0)), METAL, sharp=80, mask="trim", bone=B)
    m.add(lathe([(0.205, 0.128), (0.198, 0.150), (0.120, 0.158)], 22), METAL, mask="trim", bone=B)
    m.add(lathe([(0.114, 0.150), (0.114, 1.080)], 18), BODY, mask="body", bone=B)
    m.add(lathe([(0.112, 0.172), (0.160, 0.190), (0.184, 0.235), (0.190, 0.330), (0.184, 0.520), (0.170, 0.690), (0.150, 0.815), (0.128, 0.880), (0.112, 0.895)], 28), THREAD, sharp=70, mask="trim", bone=B)
    m.add(torus(0.117, 0.0140, 20, 6, at=(0, 0.918, 0)), METAL, sharp=80, mask="trim", bone=B)
    m.add(lathe([(0.112, 1.045), (0.150, 1.060), (0.160, 1.085), (0, 1.090)], 20), METAL, mask="trim", bone=B)
    ay = J["pivot_arm_L"][1]
    m.add(tube([(-0.262, ay, 0), (-0.13, ay + 0.006, 0), (0.13, ay + 0.006, 0), (0.262, ay, 0)], [0.022, 0.030, 0.030, 0.022], 9, cap_start=True, up=(0, 0, 1)), BODY, sharp=70, mask="body", bone=B)
    # A loose end of thread that curls down to the lower disc.
    tail = curve([(0.095, 0.560, 0.150), (0.120, 0.470, 0.195), (0.096, 0.380, 0.222), (0.128, 0.290, 0.215), (0.150, 0.200, 0.218), (0.135, 0.146, 0.250), (0.060, 0.139, 0.292), (-0.020, 0.137, 0.268), (0.005, 0.139, 0.232)], 24)
    m.add(tube(tail, [0.0090] * 24 + [0.005], 6, cap_start=True, up=(1, 0.2, 0)), SOFT, sharp=90, mask="trim", bone=B)
    # Upper disc = head.
    m.add(lathe([(0, 1.0962), (0.286, 1.0962), (0.326, 1.106), (0.341, 1.130), (0.341, 1.192), (0.327, 1.216), (0.286, 1.232), (0.120, 1.238), (0, 1.238)], 32), BODY, sharp=55, mask="body", bone=HD)
    m.add(torus(0.3375, 0.0125, 30, 6, at=(0, 1.112, 0)), METAL, sharp=80, mask="trim", bone=HD)
    m.add(lathe([(0.098, 1.234), (0.094, 1.247), (0.050, 1.251), (0.044, 1.257), (0.020, 1.26), (0, 1.26)], 16), METAL, sharp=50, mask="trim", bone=HD)
    for s in (1, -1):
        eye(m, f"eye{s}", (s * 0.108, 1.168, 0.3215), (s * 0.28, 0.14, 1), 0.0585, METAL, "trim", HD, look=(0, 0.04))
        slab(m, (s * 0.116, 1.2415, 0.3115), (s * 0.28, 0.20, 1), (0.100, 0.021, 0.036), -s * 0.16, METAL, "trim", HD, chamfer=0.007)
        arm(arms, s, [(0.2800, 0.978, 0), (0.3030, 0.905, 0.004), (0.3060, 0.810, 0.014), (0.3030, 0.735, 0.026)], [0.029, 0.0235, 0.0235, 0.032], ((0.2800, 0.9828, 0), 0.036),
            ((0.3000, 0.686, 0.034), 0.0450), BODY, "body", SOFT, "trim")
        arms.add(torus(0.031, 0.0085, 14, 5, at=(s * 0.3030, 0.737, 0.026)), METAL, sharp=80, mask="trim", bone="pivot_arm_L" if s > 0 else "pivot_arm_R")
    key(m, J[PK], 0.90, METAL, "trim")


def gildy():
    """Red = metal (gear, bands, boots), green = dark (hub, spokes, legs, head). Two tones only."""
    CY, HT = J[PK][1], 0.060
    def outline(k, z, s=1.0, n=16):
        """k: 1 = teeth, 0 = the round root line. s: inset."""
        row = []
        for j in range(n):
            for o, tip in ((-0.33, 0), (-0.17, 1), (0.17, 1), (0.33, 0)):
                a = (j + o) * math.tau / n
                ax, ay = (0.5, 0.243) if tip and k else (0.432, 0.2035)
                row.append(((ax * math.cos(a) - s * math.cos(a)), CY + ay * math.sin(a) - s * math.sin(a), z))
        return row
    rows = [outline(0, HT - 0.024, 0.098), outline(0, HT - 0.004, 0.094), outline(0, HT, 0.088), outline(1, HT, 0.011), outline(1, HT - 0.011, 0), outline(1, -HT + 0.011, 0),
            outline(1, -HT, 0.011), outline(0, -HT, 0.088), outline(0, -HT + 0.004, 0.094), outline(0, -HT + 0.024, 0.098)]
    bm, vs = grid(rows)
    seam_col(bm, vs, 49)  # below, between the legs
    bm.faces.new(vs[0]); bm.faces.new(vs[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m.add(bm, METAL, sharp=30, mask="body", bone=B)
    for z, k in ((HT - 0.024, 1), (-HT + 0.024, -1)):
        e = Matrix.Translation((0, CY, z)) @ Matrix.Diagonal((1, 0.60, k, 1))
        m.add(xf(lathe([(0.165, -0.01), (0.165, 0.030), (0.148, 0.044), (0.086, 0.050), (0, 0.052)], 24), e @ OUT), SOFT, sharp=50, mask="trim", bone=B)
    m.add(lathe([(0.052, 0.0), (0.052, 0.020), (0.040, 0.034), (0, 0.040)], 14, at=(0, CY, HT + 0.022), axis=(0, 0, 1)), METAL, sharp=50, mask="body", bone=B)
    for i in range(8):
        a = math.tau * i / 8
        d = Vector((0.335 * math.cos(a), 0.108 * math.sin(a), 0)); p0 = Vector((0.13 * math.cos(a), 0.078 * math.sin(a), 0))
        mid = (d + p0) / 2; ln = (d - p0).length + 0.03; ang = math.atan2(d.y - p0.y, d.x - p0.x)
        m.add(box((ln, 0.036, 0.030), at=(mid.x, CY + mid.y, HT - 0.012), chamfer=0.007, rot=Matrix.Rotation(ang, 3, "Z")), SOFT, mask="trim", bone=B)
        b = a + math.pi / 8
        knob(m, (0.388 * math.cos(b), CY + 0.1585 * math.sin(b), HT), (0, 0, 1), 0.0175, 0.014, METAL, "body", B, seg=8)
    for s in (1, -1):
        m.add(lathe([(0.066, 0.055), (0.070, 0.100), (0.068, 0.200), (0.074, 0.290), (0, 0.300)], 14, at=(s * 0.200, 0, 0)), SOFT, sharp=60, mask="trim", bone=B)
        m.add(torus(0.074, 0.0165, 16, 5, at=(s * 0.200, 0.252, 0)), METAL, sharp=80, mask="body", bone=B)
        m.add(torus(0.072, 0.0135, 16, 5, at=(s * 0.200, 0.092, 0.004)), METAL, sharp=80, mask="body", bone=B)
        m.add(ball(0.090, 12, 7, at=(s * 0.200, 0.0495, 0.034), scale=(1.0, 0.55, 1.36)), METAL, sharp=80, mask="body", bone=B)
        m.add(tube([(s * 0.405, 0.540, 0.040), (s * 0.432, 0.540, 0.112)], [0.034, 0.030], 10, cap_start=True, up=(0, 1, 0)), METAL, mask="trim", bone=B)
    # Square key-wind head.
    m.add(lathe([(0.052, 0.690), (0.052, 0.752)], 14), METAL, mask="body", bone=HD)
    m.add(box((0.256, 0.142, 0.178), at=(0, 0.812, 0), chamfer=0.020), SOFT, mask="trim", bone=HD)
    for y in (0.7500, 0.8720):
        m.add(box((0.274, 0.027, 0.196), at=(0, y, 0), chamfer=0.007), METAL, mask="body", bone=HD)
    m.add(box((0.078, 0.020, 0.078), at=(0, 0.890, 0), chamfer=0.007), METAL, mask="body", bone=HD)
    for s in (1, -1):
        eye(m, f"eye{s}", (s * 0.0665, 0.810, 0.090), (s * 0.05, 0.10, 1), 0.0490, METAL, "body", HD)
        slab(m, (s * 0.068, 0.868, 0.106), (0, 0.15, 1), (0.098, 0.022, 0.030), s * 0.14, METAL, "body", HD, chamfer=0.006)
        knob(m, (s * 0.128, 0.810, 0), (s, 0, 0), 0.030, 0.018, METAL, "body", HD, seg=12)
        arm(arms, s, [(0.4400, 0.534, 0.120), (0.4500, 0.470, 0.124), (0.4530, 0.395, 0.134), (0.4500, 0.345, 0.142)], [0.036, 0.031, 0.032, 0.040], ((0.4400, 0.540, 0.120), 0.042),
            ((0.4470, 0.3040, 0.148), 0.0510), SOFT, "trim", METAL, "body")
    key(m, J[PK], 0.95, METAL, "body")


{"pipla": pipla, "mox": mox, "dob": dob, "fenn": fenn, "gildy": gildy}[cid]()
finish_character(cid, TITLE, m, arms, out, size, spp, rigid)
