"""FUSE RIOT V2-1 shared asset library for Blender 5.0.1 (headless, no network, fixed seed).

All shapes are written in GAME space: metres, Y up, front +Z, exactly as they appear in the .glb and in the browser.
`GM` turns that into Blender space (Z up, front -Y); the glTF exporter (+Y up) turns it back.
Every asset gets one material and one texture set (BC, N, ORM and, when something glows, E), baked with Cycles
from the small procedural materials below. Rounded toy edges come from a bevel shader baked into the normal map.
"""
import shutil
import bpy, bmesh, math, os, random, sys
import numpy as np
from mathutils import Matrix, Vector

SEED = 20261228
GM = Matrix.Rotation(math.pi / 2, 4, "X")  # game (x, y, z) -> Blender (x, -z, y)
rng = random.Random(SEED)


def args():
    a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    return dict(p.split("=", 1) for p in a if "=" in p)


def begin():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.unit_settings.system = "METRIC"
    s.unit_settings.scale_length = 1.0
    bpy.ops.preferences.addon_enable(module="cycles")
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.seed = SEED % 100000
    s.view_settings.view_transform = "Standard"
    rng.seed(SEED)
    return s


def lin(h):
    h = h.lstrip("#")
    f = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(f(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4))


# ---------------------------------------------------------------- shapes (game space)
def _done(bm, matrix=None, recalc=True):
    if matrix is not None:
        bmesh.ops.transform(bm, matrix=matrix, verts=bm.verts)
    if recalc:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def lathe(profile, seg, at=(0, 0, 0), axis=None, scale=(1, 1, 1), seam_rings=(), phase=0.0):
    """Revolves [(radius, y)] around Y. Radius 0 closes a pole. `axis` points the lathe's +Y somewhere else."""
    bm = bmesh.new()
    rings = []
    for r, y in profile:
        if r < 1e-6:
            rings.append([bm.verts.new((0, y, 0))])
        else:
            rings.append([bm.verts.new((r * math.sin(phase + math.tau * i / seg), y,
                                        r * math.cos(phase + math.tau * i / seg))) for i in range(seg)])
    for a, b in zip(rings, rings[1:]):
        for i in range(seg):
            j = (i + 1) % seg
            if len(a) == 1:
                bm.faces.new((a[0], b[j], b[i]))
            elif len(b) == 1:
                bm.faces.new((a[i], a[j], b[0]))
            else:
                bm.faces.new((a[i], a[j], b[j], b[i]))
    half = seg // 2  # the seam runs down the back (-Z)
    for a, b in zip(rings, rings[1:]):
        va, vb = a[half % len(a)], b[half % len(b)]
        e = bm.edges.get((va, vb))
        if e:
            e.seam = True
    for k in seam_rings:
        ring = rings[k]
        for i in range(seg):
            bm.edges.get((ring[i], ring[(i + 1) % seg])).seam = True
    m = Matrix.Translation(at)
    if axis is not None:
        m = m @ Vector((0, 1, 0)).rotation_difference(Vector(axis)).to_matrix().to_4x4()
    return _done(bm, m @ Matrix.Diagonal((*scale, 1)))


def ball(r, seg, rings, **kw):
    p = [(r * math.sin(math.pi * i / rings), -r * math.cos(math.pi * i / rings)) for i in range(rings + 1)]
    p[0] = (0, -r); p[-1] = (0, r)
    cut = max(1, round(rings * 0.25))
    return lathe(p, seg, seam_rings=(cut, rings - cut), **kw)


def box(size, at=(0, 0, 0), chamfer=0.0, rot=None, open_faces=()):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if open_faces:
        gone = [f for f in bm.faces for n in open_faces if f.normal.dot(Vector(n)) > 0.9]
        bmesh.ops.delete(bm, geom=gone, context="FACES")
    if chamfer:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=chamfer, segments=1, affect="EDGES", clamp_overlap=True)
    m = Matrix.Translation(at)
    if rot is not None:
        m = m @ rot.to_4x4()
    return _done(bm, m, recalc=not open_faces)


def tube(points, radii, sides, cap_start=False, cap_end=True, up=(1, 0, 0)):
    """A tube along points, with a stable frame. Radii per point."""
    bm = bmesh.new()
    pts = [Vector(p) for p in points]
    rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        a = Vector(up) - t * Vector(up).dot(t)
        a.normalize()
        b = t.cross(a)
        rings.append([bm.verts.new(p + (a * math.cos(math.tau * k / sides) + b * math.sin(math.tau * k / sides)) * radii[i])
                      for k in range(sides)])
    for a, b in zip(rings, rings[1:]):
        for k in range(sides):
            f = bm.faces.new((a[k], a[(k + 1) % sides], b[(k + 1) % sides], b[k]))
        bm.edges.get((a[0], b[0])).seam = True
    if cap_start:
        bm.faces.new(rings[0][::-1])
    if cap_end:
        bm.faces.new(rings[-1])
    for f in bm.faces:
        f.normal_update()
    first = bm.faces[0] if hasattr(bm.faces, "__getitem__") and not bm.faces.ensure_lookup_table() else None
    c = (pts[0] + pts[1]) / 2
    if first is not None and first.normal.dot(first.calc_center_median() - c) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    return bm


def arc(centre, radius, a0, a1, n, plane="xy"):
    out = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n
        c, s = math.cos(a) * radius, math.sin(a) * radius
        d = (c, s, 0) if plane == "xy" else (c, 0, s) if plane == "xz" else (0, s, c)
        out.append(tuple(centre[k] + d[k] for k in range(3)))
    return out


def torus(R, r, maj, mino, at=(0, 0, 0), axis=(0, 1, 0)):
    bm = bmesh.new()
    vs = [[bm.verts.new(((R + r * math.cos(math.tau * j / mino)) * math.sin(math.tau * i / maj), r * math.sin(math.tau * j / mino),
                         (R + r * math.cos(math.tau * j / mino)) * math.cos(math.tau * i / maj))) for j in range(mino)] for i in range(maj)]
    for i in range(maj):
        for j in range(mino):
            bm.faces.new((vs[i][j], vs[(i + 1) % maj][j], vs[(i + 1) % maj][(j + 1) % mino], vs[i][(j + 1) % mino]))
    inner = mino // 2
    for i in range(maj):
        bm.edges.get((vs[i][inner], vs[(i + 1) % maj][inner])).seam = True
    for j in range(mino):
        bm.edges.get((vs[maj // 2][j], vs[maj // 2][(j + 1) % mino])).seam = True
    m = Matrix.Translation(at) @ Vector((0, 1, 0)).rotation_difference(Vector(axis)).to_matrix().to_4x4()
    return _done(bm, m)


def gear(R, root, teeth, h, at=(0, 0, 0), axis=(0, 1, 0)):
    """A flat gear, thickness h along the axis."""
    bm = bmesh.new()
    pts = []
    for i in range(teeth):
        a = math.tau * i / teeth
        s = math.tau / teeth
        pts += [(root, a - 0.32 * s), (R, a - 0.19 * s), (R, a + 0.19 * s), (root, a + 0.32 * s)]
    lo = [bm.verts.new((r * math.sin(a), -h / 2, r * math.cos(a))) for r, a in pts]
    hi = [bm.verts.new((r * math.sin(a), h / 2, r * math.cos(a))) for r, a in pts]
    n = len(pts)
    for i in range(n):
        bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
    bm.faces.new(hi)
    bm.faces.new(lo[::-1])
    m = Matrix.Translation(at) @ Vector((0, 1, 0)).rotation_difference(Vector(axis)).to_matrix().to_4x4()
    return _done(bm, m)


def sparkle(r, slim=0.26):
    """Three crossed long octahedra: a cartoon spark, 24 triangles."""
    bm = bmesh.new()
    for ax in range(3):
        v = []
        for k in range(3):
            for s in (1, -1):
                p = [0, 0, 0]; p[k] = s * (r if k == ax else r * slim)
                v.append(bm.verts.new(p))
        for a in (0, 1):
            for b in (2, 3):
                for c in (4, 5):
                    bm.faces.new((v[a], v[b], v[c]))
    return _done(bm)


# ---------------------------------------------------------------- objects
MASKS = {"body": (1, 0, 0, 1), "trim": (0, 1, 0, 1), "fixed": (0, 0, 1, 1)}


class Mesh:
    """Collects parts, then joins them into one object whose origin is `origin` (game space)."""

    def __init__(self, name, origin=(0, 0, 0)):
        self.name, self.origin, self.parts = name, Vector(origin), []

    def add(self, bm, mat, sharp=32, mask=None, bone=None):
        for e in bm.edges:
            hard = len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(sharp)
            e.smooth = not hard
            e.seam = e.seam or hard
        for f in bm.faces:
            f.smooth = True
        deco = bm.loops.layers.uv.new("Deco")
        for f in bm.faces:
            f.normal_update()
            ax = max(range(3), key=lambda k: abs(f.normal[k]))
            for l in f.loops:
                p = l.vert.co
                l[deco].uv = (p.z, p.y) if ax == 0 else (p.x, p.z) if ax == 1 else (p.x, p.y)
        me = bpy.data.meshes.new(self.name + "_part")
        bmesh.ops.transform(bm, matrix=GM @ Matrix.Translation(-self.origin), verts=bm.verts)
        bm.to_mesh(me); bm.free()
        me.uv_layers.new(name="UVMap")
        me.materials.append(mat)
        if mask:
            c = me.color_attributes.new("Mask", "FLOAT_COLOR", "CORNER")
            c.data.foreach_set("color", np.tile(np.array(MASKS[mask], np.float32), len(me.loops)))
        ob = bpy.data.objects.new(self.name + "_part", me)
        bpy.context.scene.collection.objects.link(ob)
        if bone:
            g = ob.vertex_groups.new(name=bone)
            g.add(range(len(me.vertices)), 1.0, "REPLACE")
        self.parts.append(ob)
        return ob

    def build(self, parent=None):
        only(self.parts)
        if len(self.parts) > 1:
            bpy.ops.object.join()
        ob = bpy.context.view_layer.objects.active
        ob.name = ob.data.name = self.name
        for m in ob.modifiers:
            pass
        place(ob, self.origin, parent)
        return ob


def only(obs):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]


def world_game(ob):
    return Vector(ob["game_origin"]) if "game_origin" in ob else Vector((0, 0, 0))


def place(ob, origin, parent=None):
    """Puts an object's origin at a point in game space and parents it without any rotation or scale."""
    ob["game_origin"] = tuple(origin)
    rel = Vector(origin) - (world_game(parent) if parent else Vector((0, 0, 0)))
    ob.location = GM.to_3x3() @ rel
    if parent:
        ob.parent = parent
    return ob


def empty(name, origin=(0, 0, 0), parent=None):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_size = 0.1
    bpy.context.scene.collection.objects.link(ob)
    return place(ob, origin, parent)


# ---------------------------------------------------------------- bake materials
class N:
    """Tiny node-graph helper: sockets in, socket out."""

    def __init__(self, mat):
        self.t = mat.node_tree

    def node(self, kind, **props):
        n = self.t.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def put(self, sock, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.t.links.new(v, sock)
        elif v is not None:
            sock.default_value = (*v, 1.0) if hasattr(v, "__len__") and len(v) == 3 and sock.type == "RGBA" else v

    def math(self, op, a, b=None, c=None, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b, c)):
            if v is not None:
                self.put(n.inputs[i], v)
        return n.outputs[0]

    def step(self, x, lo, hi):
        """Smooth 0..1 between lo and hi. lo may be larger than hi."""
        n = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        flip = lo > hi
        self.put(n.inputs[0], x)
        n.inputs[1].default_value, n.inputs[2].default_value = (hi, lo) if flip else (lo, hi)
        n.inputs[3].default_value, n.inputs[4].default_value = (1, 0) if flip else (0, 1)
        return n.outputs[0]

    def mix(self, f, a, b, blend="MIX"):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type=blend)
        self.put(n.inputs[0], f); self.put(n.inputs[6], a); self.put(n.inputs[7], b)
        return n.outputs[2]

    def noise(self, scale, detail=2.0, vec=None, rough=0.5):
        n = self.node("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        self.put(n.inputs["Vector"], vec if vec is not None else self.pos())
        return n.outputs["Fac" if "Fac" in n.outputs else 0]

    def pos(self):
        """Position in the object, Blender axes: x, -front, up."""
        return self.node("ShaderNodeTexCoord").outputs["Object"]

    def xyz(self, v):
        n = self.node("ShaderNodeSeparateXYZ"); self.put(n.inputs[0], v)
        return n.outputs[0], n.outputs[1], n.outputs[2]

    def vec(self, x, y, z):
        n = self.node("ShaderNodeCombineXYZ")
        for i, v in enumerate((x, y, z)):
            self.put(n.inputs[i], v)
        return n.outputs[0]

    def deco(self):
        """Flat position on the dominant face plane, in metres."""
        x, y, _ = self.xyz(self.node("ShaderNodeUVMap", uv_map="Deco").outputs[0])
        return x, y

    def gear(self, u, v, R, teeth, depth=0.16, hole=0.38, soft=0.012):
        """1 inside a gear drawn in the (u, v) plane, 0 outside."""
        r = self.math("SQRT", self.math("ADD", self.math("MULTIPLY", u, u), self.math("MULTIPLY", v, v)))
        a = self.math("ARCTAN2", v, u)
        t = self.step(self.math("SINE", self.math("MULTIPLY", a, float(teeth))), -0.35, 0.35)
        edge = self.math("ADD", self.math("MULTIPLY", t, R * depth), R * (1 - depth))
        outer = self.step(self.math("SUBTRACT", r, edge), soft, -soft)
        return self.math("MULTIPLY", outer, self.step(r, R * hole - soft, R * hole + soft))


def paint(name, color, rough=0.45, metal=0.0, glow=None, glow_power=1.0, bevel=0.012, wear=0.35, cavity=0.55,
          grain=0.0, grain_scale=60, detail=None, ao=0.12, mottle=0.06):
    """A toy surface: flat colour, lighter worn edges, darker creases, soft edges in the normal.

    detail(n) may return a dict: color (socket), height (socket, metres), rough, metal, glow (socket 0..1).
    """
    m = bpy.data.materials.new("bake_" + name)
    m.use_nodes = True
    m.node_tree.nodes.clear()
    n = N(m)
    d = detail(n) if detail else {}
    base = d.get("color", lin(color))
    bev = n.node("ShaderNodeBevel", samples=8)
    bev.inputs[0].default_value = bevel
    geo = n.node("ShaderNodeNewGeometry")
    dot = n.node("ShaderNodeVectorMath", operation="DOT_PRODUCT")
    n.put(dot.inputs[0], bev.outputs[0]); n.put(dot.inputs[1], geo.outputs["Normal"])
    edge = n.step(dot.outputs["Value"], 0.995, 0.86)
    aon = n.node("ShaderNodeAmbientOcclusion", samples=8)
    aon.inputs["Distance"].default_value = ao
    occ = aon.outputs["AO"]
    open_ = n.step(occ, 0.35, 0.95)
    c = base
    if mottle:
        c = n.mix(mottle * 2, c, n.mix(1.0, c, n.mix(n.noise(5.0), (0.55,) * 3, (1.35,) * 3), "MULTIPLY"))
    c = n.mix(n.math("MULTIPLY", n.math("MULTIPLY", edge, open_), wear), c, n.mix(0.55, c, (1, 1, 1)))
    c = n.mix(n.math("MULTIPLY", n.math("SUBTRACT", 1.0, open_), cavity), c, n.mix(1.0, c, (0.28, 0.24, 0.30), "MULTIPLY"))
    h = d.get("height")
    if grain:
        g = n.math("MULTIPLY", n.noise(grain_scale, 3.0), grain)
        h = g if h is None else n.math("ADD", h, g)
    nrm = bev.outputs[0]
    if h is not None:
        b = n.node("ShaderNodeBump")
        b.inputs["Strength"].default_value = 1.0
        b.inputs["Distance"].default_value = 1.0
        n.put(b.inputs["Height"], h); n.put(b.inputs["Normal"], nrm)
        nrm = b.outputs[0]
    r = d.get("rough", rough)
    r = n.math("SUBTRACT", r, n.math("MULTIPLY", edge, 0.08), clamp=True)
    orm = n.node("ShaderNodeCombineColor")
    n.put(orm.inputs[0], occ); n.put(orm.inputs[1], r); n.put(orm.inputs[2], d.get("metal", metal))
    g = d.get("glow")
    glow_c = n.mix(g if g is not None else (1.0 if glow else 0.0), (0, 0, 0), tuple(v * glow_power for v in lin(glow or "#000000")))
    em = n.node("ShaderNodeEmission")
    bs = n.node("ShaderNodeBsdfDiffuse"); n.put(bs.inputs["Normal"], nrm)
    out = n.node("ShaderNodeOutputMaterial")
    img = n.node("ShaderNodeTexImage")
    PASSES[m.name] = {"BC": c, "ORM": orm.outputs[0], "E": glow_c, "em": em, "bs": bs, "out": out, "img": img}
    return m


PASSES = {}


def unwrap(obs, margin=0.008):
    only(obs)
    for o in obs:
        o.data.uv_layers.active = o.data.uv_layers["UVMap"]
        o.data.uv_layers["UVMap"].active_render = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.0)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def bake(name, obs, size, outdir, spp=96, glow=False, solo=False, shy=()):
    """Bakes all objects into one texture set and gives them one shared material M_<name>.

    solo: every object is baked alone. shy: objects that may be hidden or move away, so they leave no shadow on the others.
    """
    scene = bpy.context.scene
    images = {}
    os.makedirs(outdir, exist_ok=True)
    for p in ["BC", "N", "ORM"] + (["E"] if glow else []):
        im = bpy.data.images.new(f"T_{name}_{p}", size, size, alpha=False, float_buffer=(p in ("N", "ORM")))
        im.colorspace_settings.name = "sRGB" if p in ("BC", "E") else "Non-Color"
        im.generated_color = (0.5, 0.5, 1, 1) if p == "N" else (0, 0, 0, 1) if p == "E" else (0.5, 0.5, 0.5, 1)
        images[p] = im
        reuse = os.path.join(os.environ.get("FR_REUSE", ""), f"T_{name}_{p}.png")
        if p != "N" and os.environ.get("FR_REUSE"):  # colour and ORM repeat exactly on many threads: take them from the first build
            shutil.copyfile(reuse, os.path.join(outdir, f"T_{name}_{p}.png")); im.filepath_raw = os.path.join(outdir, f"T_{name}_{p}.png")
            continue
        used = {s.material.name for o in obs for s in o.material_slots}
        for mn in used:
            q, t = PASSES[mn], bpy.data.materials[mn].node_tree
            if p == "N":
                t.links.new(q["bs"].outputs[0], q["out"].inputs[0])
            else:
                t.links.new(q[p] if isinstance(q[p], bpy.types.NodeSocket) else q[p], q["em"].inputs[0])
                t.links.new(q["em"].outputs[0], q["out"].inputs[0])
            q["img"].image = im
            t.nodes.active = q["img"]
        scene.cycles.samples = 16 if p == "E" else spp
        n1 = os.environ.get("FR_NORMAL_ONE_THREAD") == "1" and p == "N"  # many threads: last-digit noise in large normal maps
        if os.environ.get("FR_THREADS"):
            scene.render.threads_mode = "FIXED"; scene.render.threads = 1 if n1 else int(os.environ["FR_THREADS"])
        scene.cycles.use_denoising = False
        scene.render.bake.margin = max(4, size // 170)
        scene.render.bake.use_clear = False
        for o in obs:
            for k in obs:
                k.hide_render = k is not o and (solo or k in shy)
            only([o])
            bpy.ops.object.bake(type="NORMAL" if p == "N" else "EMIT", use_clear=False, margin=scene.render.bake.margin)
        for k in obs:
            k.hide_render = False
        im.filepath_raw = os.path.join(outdir, f"T_{name}_{p}.png")
        im.file_format = "PNG"
        im.save()
    # Reload the saved 8-bit files, so that the .blend, the export and the disk agree.
    final = {}
    for p, im in images.items():
        path = im.filepath_raw
        im.name = "float_" + im.name
        f = bpy.data.images.load(path)
        f.name = f"T_{name}_{p}"
        f.colorspace_settings.name = "sRGB" if p in ("BC", "E") else "Non-Color"
        f.pack()
        final[p] = f
    m = bpy.data.materials.new("M_" + name)
    m.use_nodes = True
    t = m.node_tree
    b = t.nodes["Principled BSDF"]
    b.inputs["Emission Color"].default_value = (0, 0, 0, 1)
    m.use_backface_culling = True

    def tex(p):
        x = t.nodes.new("ShaderNodeTexImage"); x.image = final[p]; return x.outputs[0]
    t.links.new(tex("BC"), b.inputs["Base Color"])
    sep = t.nodes.new("ShaderNodeSeparateColor")
    t.links.new(tex("ORM"), sep.inputs[0])
    t.links.new(sep.outputs[1], b.inputs["Roughness"]); t.links.new(sep.outputs[2], b.inputs["Metallic"])
    nm = t.nodes.new("ShaderNodeNormalMap"); nm.uv_map = "UVMap"
    t.links.new(tex("N"), nm.inputs["Color"]); t.links.new(nm.outputs[0], b.inputs["Normal"])
    if glow:
        t.links.new(tex("E"), b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value = 1.0
    # The exporter reads occlusion from a node group with exactly this name.
    g = bpy.data.node_groups.get("glTF Material Output")
    if g is None:
        g = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        g.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    gn = t.nodes.new("ShaderNodeGroup"); gn.node_tree = g
    t.links.new(sep.outputs[0], gn.inputs["Occlusion"])
    for o in obs:
        me = o.data
        me.materials.clear(); me.materials.append(m)
        me.polygons.foreach_set("material_index", np.zeros(len(me.polygons), np.int32))
        me.uv_layers.remove(me.uv_layers["Deco"])
    return m


def tris(ob):
    ob.data.calc_loop_triangles()
    return len(ob.data.loop_triangles)


def triangulate(obs):
    """Fixed triangulation, so tangents, the bake and both engines agree."""
    for o in obs:
        bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.triangulate(bm, faces=bm.faces, quad_method="BEAUTY", ngon_method="BEAUTY")
        bm.to_mesh(o.data); bm.free()


def finish(stem, outdir, mask=False, skins=False):
    """Saves the master .blend and exports <stem>.raw.glb. Stops on any exporter option this Blender does not know."""
    for o in bpy.context.scene.objects:
        if "game_origin" in o:
            del o["game_origin"]
    for block in (bpy.data.materials, bpy.data.images, bpy.data.meshes):
        for x in list(block):
            if x.users == 0:
                block.remove(x)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(outdir, stem + ".blend"), compress=True)
    opts = dict(filepath=os.path.join(outdir, stem + ".raw.glb"), export_format="GLB", export_yup=True, export_apply=not skins,
                export_texcoords=True, export_normals=True, export_tangents=False, export_materials="EXPORT",
                export_image_format="AUTO", export_vertex_color="NAME" if mask else "NONE", export_vertex_color_name="Mask",
                export_all_vertex_colors=False, export_active_vertex_color_when_no_material=False, export_attributes=False,
                export_cameras=False, export_lights=False, export_extras=False, export_animations=False, export_skins=skins,
                export_def_bones=False, export_rest_position_armature=True, export_influence_nb=4,
                export_draco_mesh_compression_enable=False)
    known = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    unknown = [k for k in opts if k not in known]
    if unknown:
        raise SystemExit(f"exporter does not know {unknown}")
    bpy.ops.export_scene.gltf(**opts)
    for o in bpy.context.scene.objects:
        if o.type == "MESH":
            print("TRIS", o.name, tris(o))
    print("DONE", stem)
