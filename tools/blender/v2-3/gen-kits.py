"""FUSE RIOT V2-3 arena kits. blender -b -P gen-kits.py -- id=tidelock|cinderkettle|nullspire|wickwell|clockloft out=DIR [spp=64] [size=1024]
One file per arena, one material M_<Name>_Kit, same grid and origins as the V2-1 Mossgear pieces:
SM_<Name>_Floor    2.0 x 0.1 x 2.0 m, origin at the min corner, top at y = 0.1
SM_<Name>_Wall     2.0 x 1.5 x 2.0 m, origin at the min corner
SM_<Name>_Pillar   the arena's own pillar box (0.8 x 1.5 x 0.8 m; Cinderkettle 2.0 x 1.5 x 0.6 m), origin at the centre
Nothing glows: warnings, belts, lava, water and wind stay V1. Floor tops average to V1's floorA (GAIN), so V1's floorB / floorA tint still works.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fr23 import *

A = args()
aid, out, size, spp = A["id"], A["out"], int(A.get("size", 1024)), int(A.get("spp", 64))
begin()
NAME = aid.capitalize()
GAIN = json.load(open(os.path.join(HERE, "gain.json"))).get(aid, [1, 1, 1]) if os.path.exists(os.path.join(HERE, "gain.json")) else [1, 1, 1]


def wood(n, s, along, across, base, dark, ident):
    vv = n.vec(s.add(s.mul(along, 3.0), s.mul(ident, 9.0)), s.mul(across, 24.0), 0.0)
    g = n.step(n.noise(1.0, 3.0, vv), 0.40, 0.68)
    return s.tint(s.over(g, lin(base), dark, 0.40), s.rnd(ident, 3.0), 0.86, 1.14), s.mul(g, -0.003)


# ---------------------------------------------------------------- floor tops: u, v in -1..1 over one 2 m cell
def top_tidelock(n, s, u, v):
    """Glazed bath tiles, sixteen to a cell, with a lighter tile cross. No rings: those belong to the warnings."""
    c = n.mix(s.rnd(s.cell(u, 0.5), s.cell(v, 0.5)), lin("#40B1C2"), lin("#50C1D0"))
    mid = s.below(s.max(s.abs(u), s.abs(v)), 0.5, 0.002)
    c = s.over(mid, c, "#7FD6E0", 0.30)
    pip = s.dots(u, v, 1.0, 1.0, 0.075, 0.5, 0.5); c = s.over(pip, c, "#A6E6EC", 0.35)
    grout = s.max(s.lines(u, 0.5, 0.013), s.lines(v, 0.5, 0.013))
    c = s.over(grout, c, "#2C8593", 0.75)
    return c, s.mul(grout, -0.007), 0.36, 0.0


def top_cinderkettle(n, s, u, v):
    """An iron deck plate: riveted frame, tread pattern, a little rust."""
    m = s.max(s.abs(u), s.abs(v))
    frame = s.above(m, 0.845)
    a, b = s.mul(s.add(u, v), 0.7071), s.mul(s.sub(u, v), 0.7071)
    P = 0.2020
    odd = s.abs(n.math("MODULO", s.add(s.cell(a, P), s.cell(b, P), 40.0), 2.0))
    la, lb = s.sub(s.fract(n.math("DIVIDE", a, P)), 0.5), s.sub(s.fract(n.math("DIVIDE", b, P)), 0.5)
    d = s.add(s.mul(odd, s.hyp(la, s.mul(lb, 3.4))), s.mul(s.inv(odd), s.hyp(s.mul(la, 3.4), lb)))
    tread = s.mul(s.below(d, 0.37, 0.05), s.below(m, 0.80))
    c = n.mix(n.step(n.noise(2.4, 2.0), 0.35, 0.65), lin("#483C44"), lin("#4F434B"))
    c = s.over(tread, c, "#6A5B66", 0.60)
    c = s.over(frame, c, "#54474F", 0.9)
    rust = s.mul(n.step(n.noise(3.4, 4.0), 0.56, 0.72), s.inv(tread))
    c = s.over(rust, c, "#6E4636", 0.42)
    groove = s.below(s.abs(s.sub(m, 0.835)), 0.010)
    riv = s.mul(s.dots(u, v, 0.46, 0.46, 0.036), frame)
    c = s.over(groove, c, "#2A2126", 0.8); c = s.over(riv, c, "#8A7A83")
    seam = s.above(m, 0.985); c = s.over(seam, c, "#2A2126", 0.8)
    h = s.add(s.mul(tread, 0.007), s.mul(groove, -0.008), s.mul(riv, 0.012), s.mul(seam, -0.008))
    return c, h, s.add(0.60, s.mul(rust, 0.2)), s.mul(s.inv(rust), 0.30)


def top_nullspire(n, s, u, v):
    """Dark slabs with a cut octagon and small light studs. The studs are paint, they do not glow."""
    m = s.max(s.abs(u), s.abs(v))
    o = s.max(m, s.mul(s.add(s.abs(u), s.abs(v)), 0.7071))
    c = n.mix(s.below(o, 0.70), lin("#2A3045"), lin("#323850"))
    c = n.mix(s.mul(n.step(n.noise(5.0, 2.0), 0.45, 0.60), 0.5), c, lin("#363D57"))
    line = s.below(s.abs(s.sub(o, 0.70)), 0.014)
    inner = s.below(s.abs(s.sub(o, 0.34)), 0.010)
    spoke = s.mul(s.max(s.below(s.abs(u), 0.010), s.below(s.abs(v), 0.010)), s.band(o, 0.34, 0.70))
    c = s.over(s.max(inner, spoke), c, "#1D2235", 0.8)
    c = s.over(line, c, "#5877A0", 0.38)
    q = s.hyp(s.sub(s.abs(u), 0.83), s.sub(s.abs(v), 0.83))
    c = s.over(s.below(q, 0.075), c, "#1D2235", 0.8); c = s.over(s.below(q, 0.034), c, "#35A6C0", 0.55)
    seam = s.above(m, 0.984); c = s.over(seam, c, "#171B2B", 0.85)
    h = s.add(s.mul(line, -0.006), s.mul(s.max(inner, spoke), -0.007), s.mul(seam, -0.009), s.mul(s.below(q, 0.042), 0.006))
    return c, h, 0.46, 0.25


def top_wickwell(n, s, u, v):
    """Four odd rusty plates, bolted, with a few drops of old wax."""
    up = s.above(v, 0.18, 0.001)
    cut = s.add(s.mul(up, 0.36), s.mul(s.inv(up), -0.30))
    right = n.math("GREATER_THAN", u, cut)
    ident = s.add(s.mul(up, 2.0), right)
    c = n.mix(s.rnd(ident, 5.0), lin("#735340"), lin("#84614C"))
    c = s.over(n.step(n.noise(2.8, 4.0), 0.50, 0.70), c, "#94603F", 0.40)
    c = s.over(n.step(n.noise(7.0, 3.0), 0.58, 0.72), c, "#5B4033", 0.45)
    du, dv = s.abs(s.sub(u, cut)), s.abs(s.sub(v, 0.18))
    m = s.max(s.abs(u), s.abs(v))
    seam = s.max(s.below(s.min(du, dv), 0.012), s.above(m, 0.986))
    near = s.min(s.min(du, dv), s.sub(1.0, m))
    ring = s.below(s.abs(s.sub(near, 0.085)), 0.030)
    along = s.max(s.mul(s.lines(u, 0.34, 0.030, 0.11), s.max(s.below(s.abs(s.sub(dv, 0.085)), 0.030), s.below(s.abs(s.sub(s.abs(v), 0.915)), 0.030))),
                  s.mul(s.lines(v, 0.34, 0.030, 0.05), s.max(s.below(s.abs(s.sub(du, 0.085)), 0.030), s.below(s.abs(s.sub(s.abs(u), 0.915)), 0.030))))
    riv = s.mul(along, ring)
    c = s.over(seam, c, "#38261F", 0.85); c = s.over(riv, c, "#A5815F", 0.8)
    vo = n.node("ShaderNodeTexVoronoi", feature="F1"); vo.inputs["Scale"].default_value = 3.2
    n.put(vo.inputs["Vector"], n.vec(u, v, 0.0))
    rr, _, _ = n.xyz(vo.outputs["Color"])
    wax = s.mul(s.below(vo.outputs["Distance"], 0.24, 0.02), n.step(rr, 0.80, 0.82), s.above(near, 0.10))
    c = s.over(wax, c, "#D8C3A0", 0.55)
    return c, s.add(s.mul(seam, -0.010), s.mul(riv, 0.010), s.mul(wax, 0.008)), s.sub(0.70, s.mul(wax, 0.25)), s.mul(s.inv(wax), 0.18)


def top_clockloft(n, s, u, v):
    """Loft boards with staggered joints and a gear laid in darker wood."""
    row = s.cell(v, 0.25)
    shift = s.mul(s.sub(s.rnd(row, 8.0), 0.5), 1.3)
    side = n.math("GREATER_THAN", u, shift)
    c, h = wood(n, s, u, v, "#AE7C50", "#8E5F3A", s.add(s.mul(row, 2.0), side, 20.0))
    g = n.gear(u, v, 0.60, 12, depth=0.17, hole=0.48, soft=0.008)
    hub = s.below(s.hyp(u, v), 0.13)
    c = s.over(s.max(g, hub), c, "#82522F", 0.42)
    joint = s.max(s.lines(v, 0.25, 0.007), s.below(s.abs(s.sub(u, shift)), 0.007), s.above(s.abs(u), 0.992))
    c = s.over(joint, c, "#5A3822", 0.75)
    nail = s.mul(s.lines(v, 0.25, 0.018, 0.125), s.max(s.below(s.abs(s.sub(s.abs(s.sub(u, shift)), 0.055)), 0.017), s.below(s.abs(s.sub(s.abs(u), 0.945)), 0.017)))
    c = s.over(nail, c, "#D2A24A", 0.85)
    return c, s.add(h, s.mul(joint, -0.009), s.mul(nail, 0.005)), s.sub(0.62, s.mul(nail, 0.25)), s.mul(nail, 0.6)


TOP = globals()["top_" + aid]


def gained(n, s, u, v):
    c, h, r, m = TOP(n, s, u, v)
    return n.mix(1.0, c, tuple(GAIN), "MULTIPLY"), h, r, m


# ---------------------------------------------------------------- wall sides: u 0..2 along the wall, y 0..1.5
def side_tidelock(n, s, u, y):
    row = s.cell(y, 0.168, 0.06)
    uu = s.add(u, s.mul(n.math("MODULO", s.add(row, 20.0), 2.0), 0.125))
    c = n.mix(s.rnd(s.cell(uu, 0.25), row), lin("#2B8C9D"), lin("#3FA9BA"))
    grout = s.max(s.lines(uu, 0.25, 0.008), s.lines(y, 0.168, 0.008, 0.06))
    c = s.over(grout, c, "#1F6573", 0.8)
    band = s.band(y, 0.615, 0.865)
    wave = s.below(s.abs(s.sub(s.sub(y, 0.74), s.mul(s.sin(s.mul(u, math.tau)), 0.055))), 0.026, 0.008)
    w = s.over(wave, n.mix(0.5, lin("#E6F1F4"), lin("#D6E8ED")), "#2F93A6")
    c = n.mix(band, c, w)
    lip = s.max(s.below(s.abs(s.sub(y, 0.615)), 0.012), s.below(s.abs(s.sub(y, 0.865)), 0.012))
    c = s.over(lip, c, "#1F6573", 0.7)
    return c, s.add(s.mul(grout, s.inv(band), -0.007), s.mul(band, 0.006), s.mul(wave, band, 0.005)), 0.34, 0.0


def side_cinderkettle(n, s, u, y):
    w = s.abs(s.sub(u, 1.0))
    c = n.mix(n.step(n.noise(2.6, 3.0), 0.40, 0.66), lin("#4F434B"), lin("#5C4E57"))
    c = s.over(n.step(n.noise(3.6, 4.0), 0.56, 0.70), c, "#7A4A38", 0.45)
    box_ = s.mul(s.below(w, 0.52), s.band(y, 0.36, 0.86))
    slot = s.mul(s.lines(u, 0.13, 0.034, 1.0), s.below(w, 0.46), s.band(y, 0.42, 0.80))
    c = s.over(box_, c, "#3A3037", 0.9)
    c = s.over(slot, c, "#1A1417")
    rim_ = s.mul(s.max(s.below(s.abs(s.sub(w, 0.52)), 0.018), s.below(s.min(s.abs(s.sub(y, 0.36)), s.abs(s.sub(y, 0.86))), 0.018)), s.below(w, 0.538), s.band(y, 0.342, 0.878))
    c = s.over(rim_, c, "#80707A", 0.8)
    riv = s.mul(s.dots(u, y, 0.25, 0.20, 0.022, 0.0, 0.31), s.above(w, 0.58))
    c = s.over(riv, c, "#8A7A83")
    return c, s.add(s.mul(slot, -0.022), s.mul(rim_, 0.010), s.mul(riv, 0.012)), 0.60, s.mul(s.inv(slot), 0.35)


def side_nullspire(n, s, u, y):
    c = n.mix(s.rnd(s.cell(u, 0.5), s.cell(y, 0.52, 0.22)), lin("#2A3049"), lin("#343B57"))
    joint = s.max(s.lines(u, 0.5, 0.009), s.below(s.abs(s.sub(y, 0.74)), 0.072))
    c = s.over(joint, c, "#181C2C", 0.9)
    strip = s.mul(s.below(s.abs(s.sub(y, 0.74)), 0.026), s.above(s.near(u, 0.5), 0.045))
    c = s.over(strip, c, "#35C6DC", 0.85)
    w = s.sub(s.near(u, 0.5, 0.25), 0.0)
    notch = s.mul(s.below(w, 0.090), s.max(s.band(y, 0.395, 0.425), s.band(y, 1.055, 1.085)))
    c = s.over(notch, c, "#5877A0", 0.8)
    return c, s.add(s.mul(joint, -0.010), s.mul(strip, 0.008), s.mul(notch, 0.006)), 0.44, 0.30


def side_wickwell(n, s, u, y):
    """Corrugated rusty sheet with a patch."""
    ph = s.mul(u, math.tau * 6)
    ridge = s.sin(ph)
    c = n.mix(n.step(ridge, -0.7, 0.8), lin("#69432F"), lin("#8F5F44"))
    c = s.over(n.step(n.noise(2.2, 4.0), 0.48, 0.70), c, "#A8683F", 0.45)
    c = s.over(n.step(s.sub(0.55, s.add(y, s.mul(n.noise(5.0), 0.3))), 0.0, 0.25), c, "#4A3129", 0.6)
    px, py = s.abs(s.sub(u, 1.42)), s.abs(s.sub(y, 0.62))
    patch = s.mul(s.below(px, 0.30), s.below(py, 0.24))
    c = s.over(patch, c, n.mix(n.noise(6.0), lin("#6E6058"), lin("#8A7868")))
    rim_ = s.mul(patch, s.max(s.above(px, 0.275), s.above(py, 0.215)))
    riv = s.below(s.hyp(s.sub(px, 0.245), s.sub(py, 0.185)), 0.026)
    c = s.over(rim_, c, "#4F423B", 0.5); c = s.over(riv, c, "#C9A468")
    h = s.lerp(patch, s.mul(ridge, 0.013), s.add(0.012, s.mul(riv, 0.010)))
    return c, h, 0.68, s.mul(patch, 0.3)


def side_clockloft(n, s, u, y):
    c, h = wood(n, s, y, u, "#94643D", "#74492A", s.add(s.cell(u, 0.25), 40.0))
    joint = s.lines(u, 0.25, 0.008)
    c = s.over(joint, c, "#462A19", 0.85)
    w, gv = s.sub(u, 1.0), s.sub(y, 0.735)
    ring = n.gear(w, gv, 0.445, 12, depth=0.18, hole=0.32, soft=0.014)
    g = s.max(n.gear(w, gv, 0.40, 12, depth=0.18, hole=0.62, soft=0.008), s.below(s.hyp(w, gv), 0.115),
              s.mul(s.below(s.min(s.abs(w), s.abs(gv)), 0.026), s.below(s.hyp(w, gv), 0.28)))
    c = s.over(ring, c, "#3A2214", 0.55); c = s.over(g, c, "#D0A045")
    c = s.over(s.below(s.hyp(w, gv), 0.045), c, "#6B4520")
    return c, s.add(s.mul(joint, -0.010), h, s.mul(g, 0.020)), s.sub(0.66, s.mul(g, 0.32)), s.mul(g, 0.62)


SIDE = globals()["side_" + aid]
#            plinth     coping     bolt low   bolt high  post       metal of coping
TRIM = {"tidelock": ("#2A7482", "#E9F1F4", "#1F5B68", "#B9D3DB", "#DCE9EE", 0.0),
        "cinderkettle": ("#352A31", "#7F6F78", "#6A5B63", "#A7969F", "#6A5B64", 0.45),
        "nullspire": ("#1E2336", "#46507A", "#3B4566", "#7C8CC0", "#3A4365", 0.35),
        "wickwell": ("#3D2C28", "#A37A48", "#6B5446", "#D8B364", "#7C5A45", 0.35),
        "clockloft": ("#51321F", "#C2924A", "#8A6234", "#EBC469", "#6C4429", 0.25)}[aid]


def floor():
    b = Mesh(f"SM_{NAME}_Floor")

    def d(n):
        s = S(n); x, y, _ = n.xyz(n.pos())
        c, h, r, m = gained(n, s, s.sub(x, 1.0), s.sub(s.mul(y, -1.0), 1.0))
        return {"color": c, "height": h, "rough": r, "metal": m}
    G = paint("floor", "#808080", bevel=0.016, wear=0.22, grain=0.0025, grain_scale=42, detail=d, ao=0.05, mottle=0)
    b.add(rects([(0, 2, 0, 2, 0, 0), (0, 2, 0, 2, 0.08, 0), (0.02, 1.98, 0.02, 1.98, 0.10, 0)]), G)
    return b.build()


def wall():
    b = Mesh(f"SM_{NAME}_Wall")

    def d(n):
        s = S(n); x, yb, y = n.xyz(n.pos()); u, _ = n.deco()
        ct, ht, rt, mt = gained(n, s, s.sub(x, 1.0), s.sub(s.mul(yb, -1.0), 1.0))
        c, h, r, m = SIDE(n, s, u, y)
        panel = s.band(y, 0.23, 1.24)
        hi = s.above(y, 0.75)
        bl = s.max(s.dots(u, y, 0.5, 9.0, 0.034, 0.25, 0.11), s.dots(u, y, 0.5, 9.0, 0.030, 0.25, 1.345))
        solid = n.mix(hi, lin(TRIM[0]), lin(TRIM[1]))
        if aid == "tidelock":  # soft grey veins in the marble
            vein = n.step(s.abs(s.sub(n.noise(2.6, 4.0, None, 0.6), 0.5)), 0.022, 0.002)
            solid = s.over(s.mul(vein, hi), solid, "#B4C6CF", 0.55)
        if aid in ("clockloft", "wickwell"):
            solid = n.mix(s.mul(n.step(n.noise(4.0, 3.0), 0.45, 0.7), 0.4), solid, n.mix(1.0, solid, (0.55, 0.5, 0.45), "MULTIPLY"))
        solid = n.mix(bl, solid, n.mix(hi, lin(TRIM[2]), lin(TRIM[3])))
        c = n.mix(panel, solid, c)
        h = s.add(s.mul(h, panel), s.mul(bl, 0.010))
        metal = s.lerp(panel, s.mul(hi, TRIM[5]), m)
        rough = s.lerp(panel, 0.52, r)
        if aid == "wickwell":  # wax runs over the lip. Whole waves per 2 m, so neighbours line up
            k = math.pi
            wv = s.add(s.mul(s.sin(s.mul(u, 4 * k)), 0.040), s.mul(s.sin(s.add(s.mul(u, 7 * k), 0.9)), 0.032), s.mul(s.sin(s.add(s.mul(u, 11 * k), 2.1)), 0.018))
            e = s.sub(y, s.add(wv, 1.385))
            hang = n.step(e, -0.006, 0.006)
            c = n.mix(s.mul(n.step(e, -0.045, -0.002), 0.5), c, n.mix(1.0, c, (0.40, 0.34, 0.34), "MULTIPLY"))
            c = n.mix(hang, c, n.mix(n.step(e, 0.0, 0.09), lin("#CDAE80"), lin("#E7D6B6")))
            h = s.add(h, s.mul(hang, 0.014)); metal = s.mul(metal, s.inv(hang)); rough = s.lerp(hang, rough, 0.42)
        top = s.above(y, 1.4812, 0.0008)
        rough = s.lerp(top, rough, rt)
        return {"color": n.mix(top, c, ct), "height": s.lerp(top, h, ht), "metal": s.lerp(top, metal, mt), "rough": rough}
    M = paint("wall", "#808080", bevel=0.018, wear=0.30, cavity=0.55, grain=0.003, grain_scale=30, detail=d, ao=0.16, mottle=0.03)
    r = lambda i, y: (i, 2 - i, i, 2 - i, y, 0)
    b.add(rects([r(0, 0), r(0, .20), r(.04, .23), r(.04, 1.21), r(0, 1.24), r(0, 1.48), r(.02, 1.50)]), M)
    P = paint("post", TRIM[4], rough=0.55, metal=TRIM[5], bevel=0.018, wear=0.45, grain=0.003, grain_scale=30, ao=0.10, mottle=0.07)
    for x in (0.075, 1.925):
        for z in (0.075, 1.925):
            b.add(box((0.15, 1.04, 0.15), at=(x, 0.72, z), open_faces=((0, 1, 0), (0, -1, 0))), P)
    if aid == "cinderkettle":  # a copper pipe in every recess, still inside the cell
        C = paint("copper", "#B5704A", rough=0.34, metal=0.6, bevel=0.01, wear=0.4, ao=0.08, mottle=0.08)
        for ax in range(4):
            q = [(0.15, 1.04), (1.85, 1.04)]
            pos = lambda t: {0: (t, 1.04, 0.036), 1: (t, 1.04, 1.964), 2: (0.036, 1.04, t), 3: (1.964, 1.04, t)}[ax]
            b.add(tube([pos(0.15), pos(1.85)], [0.034, 0.034], 6, cap_end=False, up=(0, 1, 0)), C, sharp=80)
    return b.build()


def pillar():
    b = Mesh(f"SM_{NAME}_Pillar")
    r = lambda h, y, c=0.07: (-h, h, -h, h, y, c)
    ends = lambda n, s, z: s.above(s.abs(z), 0.742, 0.004)
    if aid == "tidelock":  # a short marble column with a tiled belt
        def d(n):
            s = S(n); x, yb, z = n.xyz(n.pos()); u, _ = n.deco(); az = s.abs(z)
            c = n.mix(n.noise(2.0, 2.0), lin("#E2ECF0"), lin("#F2F6F8"))
            c = s.over(n.step(s.abs(s.sub(n.noise(3.0, 4.0, None, 0.6), 0.5)), 0.026, 0.002), c, "#A9BEC8", 0.6)
            belt = s.below(az, 0.13); c = n.mix(belt, c, n.mix(s.rnd(s.cell(u, 0.112), s.cell(z, 0.13)), lin("#2F97A9"), lin("#4DBBCB")))
            gr = s.mul(belt, s.max(s.lines(u, 0.112, 0.007), s.below(az, 0.006)))
            c = s.over(gr, c, "#1F6573", 0.8)
            fl = s.mul(s.band(az, 0.17, 0.50), s.lines(u, 0.112, 0.020, 0.056, 0.012))
            c = s.over(fl, c, "#B7CAD3", 0.6)
            rr = s.hyp(x, yb); cap = s.mul(ends(n, s, z), s.max(s.below(s.abs(s.sub(rr, 0.24)), 0.022), s.below(rr, 0.07)))
            c = s.over(cap, c, "#3CA6B5")
            return {"color": c, "height": s.add(s.mul(fl, -0.012), s.mul(gr, -0.006), s.mul(cap, -0.006)), "rough": 0.34}
        M = paint("pillar", "#EEF4F7", bevel=0.018, wear=0.15, cavity=0.45, detail=d, ao=0.14, mottle=0)
        half = [r(.40, .735, .09), r(.40, .60, .09), r(.355, .545, .09), r(.355, .165, .09), r(.375, .150, .09), r(.375, .130, .09)]
        b.add(rects([r(.385, -.75, .09)] + [(*q[:4], -q[4], q[5]) for q in half] + half[::-1] + [r(.385, .75, .09)], cap_bottom=True), M)
    elif aid == "nullspire":  # a cut monolith
        def d(n):
            s = S(n); x, yb, z = n.xyz(n.pos()); u, _ = n.deco(); az = s.abs(z)
            c = n.mix(n.step(n.noise(3.0, 2.0), 0.4, 0.6), lin("#3A4263"), lin("#444D72"))
            slot = s.mul(s.below(s.abs(u), 0.050), s.below(az, 0.44))
            c = s.over(slot, c, "#171B2B"); lit = s.mul(s.below(s.abs(u), 0.022), s.below(az, 0.41)); c = s.over(lit, c, "#35C6DC", 0.9)
            j = s.mul(s.below(s.abs(s.sub(az, 0.27)), 0.008), s.above(s.abs(u), 0.05)); c = s.over(j, c, "#1D2235", 0.85)
            o = s.max(s.max(s.abs(x), s.abs(yb)), s.mul(s.add(s.abs(x), s.abs(yb)), 0.7071))
            cap = s.mul(ends(n, s, z), s.below(s.abs(s.sub(o, 0.22)), 0.018)); c = s.over(cap, c, "#35C6DC", 0.8)
            return {"color": c, "height": s.add(s.mul(slot, -0.015), s.mul(j, -0.008), s.mul(cap, -0.005)), "rough": 0.42, "metal": 0.35}
        M = paint("pillar", "#3A4263", bevel=0.018, wear=0.5, detail=d, ao=0.14, mottle=0.04)
        half = [r(.40, .735, .10), r(.40, .62, .10), r(.345, .55, .10)]
        b.add(rects([r(.385, -.75, .10)] + [(*q[:4], -q[4], q[5]) for q in half] + [r(.33, 0, .10)] + half[::-1] + [r(.385, .75, .10)], cap_bottom=True), M)
    elif aid == "wickwell":  # a giant candle stub in a scrap collar
        def d(n):
            s = S(n); x, yb, z = n.xyz(n.pos()); az = s.abs(z)
            a = n.math("ARCTAN2", yb, x)
            c = n.mix(n.step(n.noise(3.0, 2.0), 0.35, 0.7), lin("#E9DABC"), lin("#D8BE92"))
            run = s.add(0.36, s.mul(s.sin(s.mul(a, 5.0)), 0.13), s.mul(s.sin(s.add(s.mul(a, 9.0), 1.3)), 0.09))
            e = s.sub(z, run); hang = n.step(e, -0.010, 0.010)
            c = n.mix(s.mul(n.step(e, -0.05, 0.0), 0.35), c, n.mix(1.0, c, (0.6, 0.5, 0.42), "MULTIPLY")); c = n.mix(hang, c, lin("#F0E5CE"))
            pool = s.mul(ends(n, s, z), s.below(s.hyp(x, yb), 0.27)); c = s.over(pool, c, "#E0A65C", 0.7)
            wick = s.mul(ends(n, s, z), s.below(s.hyp(x, yb), 0.045)); c = s.over(wick, c, "#2B201C")
            return {"color": c, "height": s.add(s.mul(hang, 0.016), s.mul(pool, -0.010)), "rough": 0.44}
        M = paint("pillar", "#E9DABC", bevel=0.030, wear=0.12, cavity=0.45, detail=d, ao=0.16, mottle=0.03)
        half = [r(.40, .735, .13), r(.40, .58, .13), r(.37, .50, .13), r(.36, 0, .13)]
        b.add(rects([r(.385, -.75, .13), r(.40, -.735, .13), r(.40, -.60, .13), r(.37, -.55, .13)] + half[::-1] + [r(.385, .75, .13)], cap_bottom=True), M)
        B = paint("brass", "#B08A4C", rough=0.40, metal=0.55, bevel=0.012, wear=0.5, ao=0.10, mottle=0.12)
        b.add(rects([r(.36, -.40, .13), r(.395, -.39, .13), r(.395, -.21, .13), r(.36, -.20, .13)], cap_top=False), B)
        for k in range(8):
            a = math.tau * k / 8; f = 0.395 if k % 2 == 0 else (0.395 * 2 - 0.13) * 0.7071
            dx = Vector((math.sin(a), 0, math.cos(a))); b.add(lathe([(0.036, -0.01), (0.030, 0.004), (0, 0.005)], 6, at=dx * f + Vector((0, -0.30, 0)), axis=dx), B)
    elif aid == "clockloft":  # a loft post with brass bands and gears
        def d(n):
            s = S(n); x, yb, z = n.xyz(n.pos()); u, _ = n.deco(); az = s.abs(z)
            c, h = wood(n, s, z, u, "#9A6840", "#74492A", s.add(s.cell(u, 0.20), 60.0))
            j = s.lines(u, 0.20, 0.006); c = s.over(j, c, "#462A19", 0.8)
            band = s.band(az, 0.44, 0.60); c = s.over(band, c, "#CFA046")
            bolt = s.mul(s.lines(u, 0.22, 0.024, 0.11), s.below(s.abs(s.sub(az, 0.52)), 0.024)); c = s.over(bolt, c, "#8A6428")
            cap = s.mul(ends(n, s, z), s.max(n.gear(x, yb, 0.27, 10, depth=0.18, hole=0.45, soft=0.008), s.below(s.hyp(x, yb), 0.06))); c = s.over(cap, c, "#D8AA4C")
            met = s.max(band, cap)
            return {"color": c, "height": s.add(h, s.mul(j, -0.008), s.mul(bolt, 0.010), s.mul(cap, 0.012)), "metal": s.mul(met, 0.6), "rough": s.sub(0.62, s.mul(met, 0.28))}
        M = paint("pillar", "#9A6840", bevel=0.016, wear=0.35, detail=d, ao=0.14, mottle=0.03)
        half = [r(.40, .735, .06), r(.40, .64, .06), r(.365, .61, .06), r(.385, .60, .06), r(.385, .44, .06), r(.35, .43, .06)]
        b.add(rects([r(.385, -.75, .06)] + [(*q[:4], -q[4], q[5]) for q in half] + half[::-1] + [r(.385, .75, .06)], cap_bottom=True), M)
        Gm = paint("gear", "#D8AA4C", rough=0.34, metal=0.65, bevel=0.012, wear=0.6, ao=0.10)
        for ax in ((1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1)):
            g = gear(0.255, 0.20, 8, 0.045, at=tuple(v * 0.372 for v in ax), axis=ax); a = Vector(ax)
            bmesh.ops.delete(g, geom=[f for f in g.faces if f.normal.dot(a) < -0.9], context="FACES"); b.add(g, Gm)
    else:  # cinderkettle: a low iron barricade, 2.0 x 1.5 x 0.6 m
        def d(n):
            s = S(n); x, yb, z = n.xyz(n.pos()); u, _ = n.deco()
            face = s.above(s.abs(yb), 0.20)
            c = n.mix(n.step(n.noise(2.6, 3.0), 0.4, 0.66), lin("#665862"), lin("#776872"))
            c = s.over(n.step(n.noise(3.6, 4.0), 0.55, 0.70), c, "#8A5038", 0.5)
            hz = s.mul(s.band(z, -0.36, 0.36), s.below(s.abs(x), 0.80), face)
            slot = s.mul(hz, s.lines(x, 0.20, 0.048, 0.10), s.band(z, -0.30, 0.30))
            c = s.over(hz, c, "#463A42", 0.85); c = s.over(slot, c, "#1A1417")
            riv = s.mul(s.dots(x, z, 0.30, 1.10, 0.030, 0.0, 0.55), face); c = s.over(riv, c, "#A7969F")
            cap = ends(n, s, z); ln = s.mul(cap, s.max(s.dots(x, yb, 0.30, 0.36, 0.030, 0.0, 0.18))); c = s.over(cap, c, "#7F6F78", 0.75); c = s.over(ln, c, "#B3A2AB")
            return {"color": c, "height": s.add(s.mul(slot, -0.02), s.mul(riv, 0.012), s.mul(ln, 0.010)), "metal": s.mul(s.inv(slot), 0.4), "rough": 0.55}
        M = paint("pillar", "#665862", bevel=0.018, wear=0.5, detail=d, ao=0.14, mottle=0.04)
        q = lambda i, y, c=0.06: (-1 + i, 1 - i, -0.3 + i, 0.3 - i, y, c)
        half = [q(0, .735), q(0, .60), q(.045, .56), q(.045, .44), q(.06, .42)]
        b.add(rects([q(.015, -.75)] + [(*k[:4], -k[4], k[5]) for k in half] + half[::-1] + [q(.015, .75)], cap_bottom=True), M)
        C = paint("copper", "#B5704A", rough=0.34, metal=0.6, bevel=0.01, wear=0.4, ao=0.08, mottle=0.08)
        for sg in (1, -1):
            for y in (0.50, -0.50):
                b.add(tube([(-0.93, y, sg * 0.262), (0.93, y, sg * 0.262)], [0.032, 0.032], 6, cap_start=True, up=(0, 1, 0)), C, sharp=80)
    return b.build()


obs = [floor(), wall(), pillar()]
triangulate(obs)
unwrap_scaled(obs, lambda o, p: 1.7 if o is obs[0] and p.normal.z > 0.9 else 1.5 if o is obs[1] and p.normal.z > 0.9 else 0.25 if o is obs[0] else 0.35 if p.normal.z < -0.9 else 1.0, 0.004)
bake(f"{NAME}_Kit", obs, size, os.path.join(out, "textures"), spp, solo=True)
for o, cap in zip(obs, (64, 300, 600)):
    t = tris(o); print("TOTAL", o.name, t, "cap", cap); assert t <= cap, (o.name, t)
finish(f"{aid}-kit", out)
