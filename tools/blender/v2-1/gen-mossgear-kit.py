"""FUSE RIOT V2-1 Mossgear kit. Usage: blender -b -P gen-mossgear-kit.py -- part=floor|wall|crate|pillar out=DIR [spp=96] [size=1024]
Grid: CHECKER_CELL = 2 m, terrace step = 1.5 m (src/render, src/arenas/mossgear). Colours: V1 src/art/themes.js, props.js, cover.js.
floor   SM_Mossgear_Floor           2.0 x 0.1 x 2.0 m, origin at the min corner (x, y, z), top at y = 0.1
wall    SM_Mossgear_Wall            2.0 x 1.5 x 2.0 m, origin at the min corner
crate   SM_Crate_Wood, SM_Crate_Wood_Dmg1   1 x 1 x 1 m, origin at the centre, one shared material
pillar  SM_Mossgear_Pillar          0.8 x 3.0 x 0.8 m, origin at the centre
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from frlib import *
from frlib import _done

A = args()
part, out, size, spp = A["part"], A["out"], int(A.get("size", 1024)), int(A.get("spp", 96))
begin()
GRASS, GRASS_LIGHT, GRASS_DEEP = "#4FAF5B", "#74C96B", "#35854A"
TRIM, FASCIA, STEEL = "#C5CEC9", "#4F5A5E", "#B8C2C6"


def rects(rings, cap_bottom=False):
    """Stacked rectangles [(x0, x1, z0, z1, y, corner cut)] with a closed top."""
    bm = bmesh.new()
    loops = []
    for x0, x1, z0, z1, y, c in rings:
        p = [(x0, z0), (x0, z1), (x1, z1), (x1, z0)] if not c else \
            [(x0, z0 + c), (x0, z1 - c), (x0 + c, z1), (x1 - c, z1), (x1, z1 - c), (x1, z0 + c), (x1 - c, z0), (x0 + c, z0)]
        loops.append([bm.verts.new((x, y, z)) for x, z in p])
    for a, b in zip(loops, loops[1:]):
        for i in range(len(a)):
            j = (i + 1) % len(a)
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(loops[-1])
    if cap_bottom:
        bm.faces.new(loops[0][::-1])
    return bm


def square_edge(n, u, v, half):
    """Distance to the border of a square around 0, positive inside."""
    return n.math("SUBTRACT", half, n.math("MAXIMUM", n.math("ABSOLUTE", u), n.math("ABSOLUTE", v)))


def turf(n):
    """Toy turf for a 2 x 2 m cell: a mown border, a faint pressed gear and small tufts. Returns colour and height."""
    x, y, _ = n.xyz(n.pos())
    u, v = n.math("SUBTRACT", x, 1.0), n.math("SUBTRACT", n.math("MULTIPLY", y, -1.0), 1.0)
    e = square_edge(n, u, v, 1.0)
    p = n.vec(u, v, 0.0)
    c = n.mix(n.step(n.noise(2.2, 2.0, p), 0.38, 0.62), lin("#49A656"), lin("#57B862"))
    border = n.step(e, 0.125, 0.105)
    line = n.math("MULTIPLY", n.step(e, 0.100, 0.112), n.step(e, 0.142, 0.130))
    c = n.mix(n.math("MULTIPLY", border, 0.40), c, lin(GRASS_LIGHT))
    c = n.mix(n.math("MULTIPLY", line, 0.65), c, lin(GRASS_DEEP))
    g = n.gear(u, v, 0.44, 8, depth=0.2, hole=0.42, soft=0.014)
    c = n.mix(n.math("MULTIPLY", g, 0.20), c, lin(GRASS_LIGHT))
    # Tufts: short blades, one per random cell.
    vo = n.node("ShaderNodeTexVoronoi", feature="F1")
    vo.inputs["Scale"].default_value = 6.0
    n.put(vo.inputs["Vector"], n.vec(n.math("MULTIPLY", u, 2.6), v, 0.0))
    rr, _, _ = n.xyz(vo.outputs["Color"])
    tuft = n.math("MULTIPLY", n.step(vo.outputs["Distance"], 0.30, 0.20), n.step(rr, 0.70, 0.74))
    tuft = n.math("MULTIPLY", tuft, n.step(e, 0.16, 0.20))
    c = n.mix(n.math("MULTIPLY", tuft, 0.55), c, lin(GRASS_LIGHT))
    h = n.math("ADD", n.math("MULTIPLY", line, -0.010), n.math("ADD", n.math("MULTIPLY", g, 0.006), n.math("MULTIPLY", tuft, 0.006)))
    return c, h


def floor():
    b = Mesh("SM_Mossgear_Floor")

    def d(n):
        c, h = turf(n)
        return {"color": c, "height": h}
    G = paint("turf", GRASS, rough=0.88, bevel=0.018, wear=0.25, grain=0.004, grain_scale=42, detail=d, ao=0.05, mottle=0)
    b.add(rects([(0, 2, 0, 2, 0, 0), (0, 2, 0, 2, 0.08, 0), (0.02, 1.98, 0.02, 1.98, 0.10, 0)]), G)
    return [b.build()], "Mossgear_Floor", 64


def wall():
    b = Mesh("SM_Mossgear_Wall")

    def d(n):
        turf_c, turf_h = turf(n)
        u, v = n.deco()
        _, _, y = n.xyz(n.pos())
        w = n.math("SUBTRACT", u, 1.0)
        # Stone panel with two rows of big blocks.
        row = n.step(y, 0.735, 0.745)
        shift = n.math("ADD", u, n.math("MULTIPLY", row, 0.25))
        cell = n.math("ABSOLUTE", n.math("SUBTRACT", n.math("FRACT", n.math("MULTIPLY", shift, 2.0)), 0.5))
        joint = n.math("MAXIMUM", n.step(cell, 0.462, 0.488), n.step(n.math("ABSOLUTE", n.math("SUBTRACT", y, 0.74)), 0.020, 0.008))
        ident = n.math("ADD", n.math("FLOOR", n.math("MULTIPLY", shift, 2.0)), n.math("MULTIPLY", row, 7.0))
        wn = n.node("ShaderNodeTexWhiteNoise", noise_dimensions="1D"); n.put(wn.inputs["W"], ident)
        stone = n.mix(wn.outputs["Value"], lin("#56705F"), lin("#6A8471"))
        stone = n.mix(n.math("MULTIPLY", joint, 0.75), stone, lin("#33453C"))
        # A big pressed metal gear in the middle of every side.
        gv = n.math("SUBTRACT", y, 0.74)
        g = n.gear(w, gv, 0.40, 10, depth=0.2, hole=0.42, soft=0.008)
        ring = n.gear(w, gv, 0.45, 10, depth=0.2, hole=0.30, soft=0.012)
        c = n.mix(n.math("MULTIPLY", ring, 0.7), stone, lin("#2F3F38"))
        c = n.mix(g, c, lin("#A9B5AE"))
        h = n.math("ADD", n.math("MULTIPLY", joint, -0.014), n.math("MULTIPLY", g, 0.022))
        panel = n.math("MULTIPLY", n.step(y, 0.225, 0.235), n.step(y, 1.245, 1.235))
        # Trim lip and plinth, with bolts every 0.5 m.
        bolt_u = n.math("SUBTRACT", n.math("FRACT", n.math("MULTIPLY", u, 2.0)), 0.5)
        def bolts(at, r):
            q = n.math("SQRT", n.math("ADD", n.math("POWER", n.math("MULTIPLY", bolt_u, 0.5), 2.0),
                                      n.math("POWER", n.math("SUBTRACT", y, at), 2.0)))
            return n.step(q, r, r * 0.8)
        top = n.step(y, 0.75, 0.76)
        solid = n.mix(top, lin(FASCIA), lin(TRIM))
        bl = n.math("MAXIMUM", bolts(0.11, 0.035), bolts(1.325, 0.032))
        solid = n.mix(bl, solid, n.mix(top, lin("#8C999C"), lin("#7F8C88")))
        c = n.mix(panel, solid, c)
        h = n.math("ADD", n.math("MULTIPLY", h, panel), n.math("MULTIPLY", bl, 0.012))
        # Turf hangs over the lip in soft scallops. Whole waves per 2 m, so neighbours line up.
        k = math.tau / 2
        wave = n.math("ADD", n.math("MULTIPLY", n.math("SINE", n.math("MULTIPLY", u, 4 * k)), 0.022),
                      n.math("MULTIPLY", n.math("SINE", n.math("ADD", n.math("MULTIPLY", u, 7 * k), 0.9)), 0.018))
        edge = n.math("SUBTRACT", y, n.math("ADD", wave, 1.415))
        hang = n.step(edge, -0.004, 0.004)
        shade = n.math("MULTIPLY", n.step(edge, -0.035, -0.002), 0.45)
        c = n.mix(shade, c, n.mix(1.0, c, (0.35, 0.42, 0.38), "MULTIPLY"))
        side_grass = n.mix(n.step(edge, 0.0, 0.05), lin(GRASS_DEEP), lin("#4FAF5B"))
        c = n.mix(hang, c, side_grass)
        is_top = n.step(y, 1.482, 1.490)
        c = n.mix(is_top, c, turf_c)
        h = n.mix(is_top, n.math("ADD", h, n.math("MULTIPLY", hang, 0.014)), turf_h)
        metal = n.math("MULTIPLY", n.math("MULTIPLY", g, panel), 0.6)
        return {"color": c, "height": h, "metal": metal,
                "rough": n.math("SUBTRACT", 0.82, n.math("MULTIPLY", metal, 0.6))}
    M = paint("wall", "#5F7A67", rough=0.8, bevel=0.018, wear=0.35, grain=0.004, grain_scale=30, detail=d, ao=0.16, mottle=0.05)
    r = lambda i, y: (i, 2 - i, i, 2 - i, y, 0)
    b.add(rects([r(0, 0), r(0, .20), r(.04, .23), r(.04, 1.21), r(0, 1.24), r(0, 1.48), r(.02, 1.50)]), M)
    # Corner posts reach the full cell size, so the recess never opens a gap between two blocks.
    P = paint("post", "#93A399", rough=0.8, bevel=0.018, wear=0.45, grain=0.004, grain_scale=30, ao=0.10, mottle=0.08)
    for x in (0.075, 1.925):
        for z in (0.075, 1.925):
            b.add(box((0.15, 1.04, 0.15), at=(x, 0.72, z), open_faces=((0, 1, 0), (0, -1, 0))), P)
    return [b.build()], "Mossgear_Wall", 300


def crate():
    F, D = 0.13, 0.05  # frame width, panel depth

    def wood(n, along, across, base, dark, ident):
        wn = n.node("ShaderNodeTexWhiteNoise", noise_dimensions="1D"); n.put(wn.inputs["W"], ident)
        vv = n.vec(n.math("ADD", n.math("MULTIPLY", along, 3.0), n.math("MULTIPLY", ident, 9.0)), n.math("MULTIPLY", across, 26.0), 0.0)
        g = n.step(n.noise(1.0, 3.0, vv), 0.40, 0.66)
        c = n.mix(n.math("MULTIPLY", g, 0.42), lin(base), lin(dark))
        c = n.mix(1.0, c, n.mix(wn.outputs["Value"], (0.84,) * 3, (1.16,) * 3), "MULTIPLY")
        return c, n.math("MULTIPLY", g, -0.0035)

    def cracks(n):
        """Dark hairlines near the bitten corner: only the damaged crate uses them."""
        vo = n.node("ShaderNodeTexVoronoi", feature="DISTANCE_TO_EDGE")
        vo.inputs["Scale"].default_value = 2.6
        n.put(vo.inputs["Vector"], n.pos())
        near = n.node("ShaderNodeVectorMath", operation="DISTANCE")
        n.put(near.inputs[0], n.pos()); near.inputs[1].default_value = (0.5, -0.5, 0.5)
        w = n.math("MULTIPLY", n.step(near.outputs["Value"], 0.95, 0.42), 0.032)
        k = n.step(n.math("SUBTRACT", vo.outputs[0], w), 0.004, -0.006)
        return n.math("MULTIPLY", k, n.step(w, 0.003, 0.010))

    def shell(dmg):
        def d(n):
            u, v = n.deco()
            x, y, z = n.xyz(n.pos())
            m = n.math("MAXIMUM", n.math("ABSOLUTE", x), n.math("MAXIMUM", n.math("ABSOLUTE", y), n.math("ABSOLUTE", z)))
            frame = n.step(m, 0.5 - D * 0.55, 0.5 - D * 0.40)
            # Four planks per panel.
            pw = (1 - 2 * F) / 4
            t = n.math("DIVIDE", n.math("ADD", u, 0.5 - F), pw)
            c1, h1 = wood(n, v, u, "#C97A40", "#8E5430", n.math("FLOOR", t))
            gap = n.step(n.math("ABSOLUTE", n.math("SUBTRACT", n.math("FRACT", t), 0.5)), 0.445, 0.480)
            c1 = n.mix(gap, c1, lin("#5A3018"))
            h1 = n.math("ADD", h1, n.math("MULTIPLY", gap, -0.012))
            # The frame: two long uprights with two short rails between them.
            inner = 0.5 - F
            upright = n.step(n.math("ABSOLUTE", u), inner - 0.002, inner + 0.002)
            s = n.math("SIGN", n.math("ADD", n.math("MULTIPLY", u, upright), n.math("MULTIPLY", v, n.math("SUBTRACT", 1.0, upright))))
            ca, ha = wood(n, v, u, "#E3AB70", "#B87A45", n.math("ADD", s, 12.0))
            cb, hb = wood(n, u, v, "#E3AB70", "#B87A45", n.math("ADD", s, 17.0))
            c2, h2 = n.mix(upright, cb, ca), n.math("MULTIPLY", ha, 0.8)
            joint = n.math("MULTIPLY", n.step(n.math("ABSOLUTE", n.math("SUBTRACT", n.math("ABSOLUTE", u), inner)), 0.009, 0.004),
                           n.step(n.math("ABSOLUTE", v), inner, inner + 0.004))
            c2 = n.mix(joint, c2, lin("#6B3D1F"))
            q = n.math("SQRT", n.math("ADD", n.math("POWER", n.math("SUBTRACT", n.math("ABSOLUTE", u), 0.5 - F / 2), 2.0),
                                      n.math("POWER", n.math("SUBTRACT", n.math("ABSOLUTE", v), 0.5 - F / 2), 2.0)))
            nail = n.step(q, 0.030, 0.025)
            ring = n.step(q, 0.042, 0.032)
            c2 = n.mix(n.math("MULTIPLY", ring, 0.6), c2, lin("#6B3D1F"))
            c2 = n.mix(nail, c2, lin("#D9A94E"))
            h2 = n.math("ADD", n.math("ADD", h2, n.math("MULTIPLY", nail, 0.010)), n.math("MULTIPLY", joint, -0.010))
            c, h = n.mix(frame, c1, c2), n.mix(frame, h1, h2)
            met = n.math("MULTIPLY", n.math("MULTIPLY", nail, frame), 0.85)
            if dmg:
                k = cracks(n)
                c = n.mix(k, c, lin("#2E1709"))
                h = n.math("ADD", h, n.math("MULTIPLY", k, -0.02))
                met = n.math("MULTIPLY", met, n.math("SUBTRACT", 1.0, k))
            return {"color": c, "height": h, "metal": met, "rough": n.math("SUBTRACT", 0.74, n.math("MULTIPLY", met, 0.45))}
        return d

    def brace_paint(dmg):
        def d(n):
            u, v = n.deco()
            a = n.math("MULTIPLY", n.math("ADD", u, v), 0.7071)
            b = n.math("MULTIPLY", n.math("SUBTRACT", u, v), 0.7071)
            c, h = wood(n, a, b, "#DDA064", "#A96C3A", 3.3)
            if dmg:
                k = cracks(n)
                c = n.mix(k, c, lin("#2E1709")); h = n.math("ADD", h, n.math("MULTIPLY", k, -0.02))
            return {"color": c, "height": h}
        return d

    def splinter(n):
        x, y, z = n.xyz(n.pos())
        vv = n.vec(n.math("MULTIPLY", x, 22.0), n.math("MULTIPLY", y, 22.0), n.math("MULTIPLY", z, 4.0))
        g = n.step(n.noise(1.0, 3.0, vv), 0.36, 0.62)
        return {"color": n.mix(g, lin("#F2CF94"), lin("#B9783F")), "height": n.math("MULTIPLY", g, -0.012)}
    SPL = paint("splinter", "#F2CF94", rough=0.9, bevel=0.008, wear=0.2, cavity=0.7, detail=splinter, ao=0.10, mottle=0)

    def cut(ob, cutters):
        for c in cutters:
            m = ob.modifiers.new("cut", "BOOLEAN")
            m.operation, m.solver, m.object, m.material_mode = "DIFFERENCE", "EXACT", c, "TRANSFER"
            only([ob]); bpy.ops.object.modifier_apply(modifier=m.name)

    def fixed_order(bm):
        """The boolean and the inset return their parts in any order. Rebuilds the mesh in a sorted order,
        so that the UV layout and the bake are the same in every run."""
        uv = bm.loops.layers.uv["Deco"]
        spot = lambda v: tuple(round(c, 5) + 0.0 for c in v.co)
        faces = []
        for f in bm.faces:
            ring = [(spot(l.vert), tuple(round(c, 5) + 0.0 for c in l[uv].uv)) for l in f.loops]
            ring = [q for i, q in enumerate(ring) if q[0] != ring[i - 1][0]]  # drop edges without length
            if len(ring) < 3:
                continue
            k = ring.index(min(ring))
            faces.append((f.material_index, ring[k:] + ring[:k]))
        faces.sort()
        new = bmesh.new(); nuv = new.loops.layers.uv.new("Deco")
        at = {s: new.verts.new(s) for s in sorted({s for _, ring in faces for s, _ in ring})}
        for mat, ring in faces:
            f = new.faces.new([at[s] for s, _ in ring]); f.material_index = mat; f.smooth = True
            for l, (_, w) in zip(f.loops, ring):
                l[nuv].uv = w
        bm.free()
        new.normal_update()
        return new

    def cutter(bm):
        k = Mesh("cutter"); k.add(bm, SPL)
        o = k.build(); o.hide_render = True
        return o

    def bite():
        """A jagged corner bite at +x, +y, +z. The cracks around it are baked."""
        r2 = random.Random(SEED + 7)
        bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.40)
        for v in bm.verts:
            v.co = v.co * r2.uniform(0.82, 1.22) + Vector((0.5, 0.5, 0.5))
        _done(bm)
        res = [cutter(bm)]
        return res

    obs = []
    for dmg in (False, True):
        name = "SM_Crate_Wood" + ("_Dmg1" if dmg else "")
        S = paint("crate" + str(dmg), "#C97A40", bevel=0.014, wear=0.45, cavity=0.65, detail=shell(dmg), ao=0.14, mottle=0.03)
        B = paint("brace" + str(dmg), "#DDA064", rough=0.74, bevel=0.014, wear=0.45, cavity=0.6, detail=brace_paint(dmg), ao=0.12, mottle=0.03)
        bm = box((1, 1, 1), chamfer=0.028)
        big = [f for f in bm.faces if f.calc_area() > 0.5]
        for f in big:  # a frame ring with the panel sunk between its bars
            nrm = f.normal.copy()
            bmesh.ops.inset_region(bm, faces=[f], thickness=F - 0.028, depth=0)
            ex = bmesh.ops.inset_region(bm, faces=[f], thickness=0.012, depth=0)
            for v in f.verts:
                v.co -= nrm * D
        parts = [(bm, S)]
        L, W = (1 - 2 * F) * math.sqrt(2) - 0.16, 0.125
        for ax in range(3):
            for sgn in (1, -1):
                n_ = Vector([sgn if k == ax else 0 for k in range(3)])
                # The Deco plane is (z, y), (x, z) or (x, y); the brace runs along u = v in it.
                du = Vector((0, 0, 1)) if ax == 0 else Vector((1, 0, 0))
                dv = Vector((0, 0, 1)) if ax == 1 else Vector((0, 1, 0))
                a, c = (du + dv).normalized(), (du - dv).normalized()
                rot = Matrix((a, n_, a.cross(n_))).transposed()
                t = 0.050
                parts.append((box((L, t, W), at=n_ * (0.5 - D - 0.02 + t / 2), rot=rot), B))
        pieces = []
        ks = bite() if dmg else []
        for bm_, mat in parts:
            k = Mesh(name); o = k.add(bm_, mat)
            if dmg:
                cut(o, ks)
            b2 = bmesh.new(); b2.from_mesh(o.data)
            if mat is B:  # drop what is hidden inside the box
                lim = 0.5 - D - 0.005
                gone = []
                for f in b2.faces:
                    if f.material_index == 0 or len(o.data.materials) == 1:
                        cs = [max(abs(v.co.x), abs(v.co.y), abs(v.co.z)) for v in f.verts]
                        if max(cs) < lim:
                            gone.append(f)
                bmesh.ops.delete(b2, geom=gone, context="FACES")
            b2 = fixed_order(b2)
            for e in b2.edges:
                hard = len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(32)
                e.smooth = not hard; e.seam = e.seam or hard
            b2.to_mesh(o.data); b2.free()
            if "UVMap" not in o.data.uv_layers:
                o.data.uv_layers.new(name="UVMap")
            if len(o.data.vertices):
                pieces.append(o)
        final = Mesh(name); final.parts = pieces
        obs.append(final.build())
        for k in ks:
            bpy.data.objects.remove(k)
    return obs, "Crate_Wood", 300


def pillar():
    b = Mesh("SM_Mossgear_Pillar")

    def d(n):
        x, y, z = n.xyz(n.pos())
        az = n.math("ABSOLUTE", z)
        u, v = n.deco()
        # Shaft blocks: joints every 0.45 m in height.
        end = n.step(az, 1.195, 1.205)
        band = n.step(n.math("ABSOLUTE", n.math("SUBTRACT", az, 0.80)), 0.108, 0.104)
        c = n.mix(n.step(n.noise(3.0), 0.40, 0.62), lin("#7B8E83"), lin("#8C9E92"))
        j = n.step(n.math("ABSOLUTE", n.math("SUBTRACT", az, 0.45)), 0.014, 0.006)
        c = n.mix(n.math("MULTIPLY", j, 0.7), c, lin("#3F4C46"))
        c = n.mix(end, c, lin("#566266"))
        c = n.mix(band, c, lin(STEEL))
        q = n.math("SQRT", n.math("ADD", n.math("POWER", n.math("SUBTRACT", n.math("ABSOLUTE", u), 0.20), 2.0),
                                  n.math("POWER", n.math("SUBTRACT", az, 0.80), 2.0)))
        bolt = n.math("MULTIPLY", n.step(q, 0.045, 0.038), band)
        c = n.mix(bolt, c, lin("#6E7A7E"))
        h = n.math("ADD", n.math("MULTIPLY", j, -0.012), n.math("MULTIPLY", bolt, 0.012))
        # Moss climbs from the foot and sits on the ledges.
        line = n.math("ADD", -1.18, n.math("MULTIPLY", n.math("SUBTRACT", n.noise(3.4, 0.5), 0.5), 1.25))
        moss = n.step(n.math("SUBTRACT", z, line), 0.012, -0.012)
        up = n.node("ShaderNodeNewGeometry"); _, _, nz = n.xyz(up.outputs["Normal"])
        ledge = n.math("MULTIPLY", n.step(nz, 0.3, 0.6), n.step(n.noise(4.0, 0.5), 0.46, 0.50))
        moss = n.math("MAXIMUM", moss, ledge)
        c = n.mix(moss, c, n.mix(n.step(n.noise(16.0), 0.4, 0.6), lin(GRASS_DEEP), lin(GRASS)))
        # A steel gear on both end faces: the top is what the game camera sees most.
        cap = n.math("MULTIPLY", n.gear(x, y, 0.27, 8, depth=0.2, hole=0.40, soft=0.008), n.step(az, 1.492, 1.496))
        moss = n.math("MULTIPLY", moss, n.math("SUBTRACT", 1.0, cap))
        c = n.mix(cap, c, lin(TRIM))
        h = n.math("ADD", h, n.math("ADD", n.math("MULTIPLY", moss, 0.010), n.math("MULTIPLY", cap, 0.014)))
        met = n.math("MULTIPLY", band, n.math("SUBTRACT", 1.0, moss))
        return {"color": c, "height": h, "metal": n.math("MULTIPLY", met, 0.75), "rough": n.math("SUBTRACT", 0.78, n.math("MULTIPLY", met, 0.40))}
    M = paint("pillar", "#7F8F86", bevel=0.018, wear=0.45, grain=0.004, grain_scale=26, detail=d, ao=0.14, mottle=0.05)
    G = paint("gear", "#C99A4A", rough=0.38, metal=0.8, bevel=0.012, wear=0.7, ao=0.10)
    r = lambda h, y, c=0.07: (-h, h, -h, h, y, c)
    half = [r(.40, 1.5 - .02), r(.40, 1.24), r(.34, 1.18), r(.34, .91), r(.375, .90), r(.375, .70), r(.34, .69)]
    rings = [r(.38, -1.5)] + [(*q[:4], -q[4], q[5]) for q in half] + half[::-1] + [r(.38, 1.5)]
    b.add(rects(rings, cap_bottom=True), M)
    for ax in ((1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1)):
        g = gear(0.225, 0.165, 6, 0.05, at=tuple(v * 0.365 for v in ax), axis=ax)
        a = Vector(ax)
        bmesh.ops.delete(g, geom=[f for f in g.faces if f.normal.dot(a) < -0.9], context="FACES")
        b.add(g, G)
    return [b.build()], "Mossgear_Pillar", 600


obs, tex, cap = {"floor": floor, "wall": wall, "crate": crate, "pillar": pillar}[part]()
triangulate(obs)
unwrap(obs, 0.006)
bake(tex, obs, size, os.path.join(out, "textures"), spp, solo=len(obs) > 1)
for o in obs:
    t = tris(o)
    print("TOTAL", o.name, t, "cap", cap)
    assert t <= cap, (o.name, t)
finish({"floor": "mossgear-floor", "wall": "mossgear-wall", "crate": "crate", "pillar": "mossgear-pillar"}[part], out)
