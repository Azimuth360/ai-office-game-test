"""FUSE RIOT V2-2 additions on top of the V2-1 library (frlib.py is an unchanged copy). Game space: metres, Y up, front +Z.
Exact V1 joints, sizes, palettes and boss pivots come from v1.json, which measure-v1.mjs reads from V1's own code.
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from frlib import *

V1 = json.load(open(os.path.join(HERE, "v1.json")))
MASKS["third"] = (0, 0, 0, 1)  # COLOR_0 black = the character's third palette tone
WHITE = "#F1F1F1"
G3 = GM.to_3x3()
JOINT_PARENT = {"fr_char_root": None, "pivot_body": "fr_char_root", "pivot_head": "pivot_body", "pivot_pack": "pivot_body",
                "pivot_arm_L": "pivot_body", "pivot_arm_R": "pivot_body", "pivot_carry_anchor": "fr_char_root", "pivot_fx_crown": "fr_char_root"}


# ---------------------------------------------------------------- shapes
def frame(ax, up=(0, 1, 0)):
    """(right, up, ax): a right-handed frame that looks along ax."""
    ax = Vector(ax).normalized()
    v = Vector(up) - ax * ax.dot(Vector(up)); v.normalize()
    return v.cross(ax), v, ax


def basis(at, ax, up=(0, 1, 0), scale=(1, 1, 1), roll=0.0):
    """Matrix from local (right, up, out) to game space at a point."""
    u, v, w = frame(ax, up)
    m = Matrix((u, v, w)).transposed() @ Matrix.Rotation(roll, 3, "Z") @ Matrix.Diagonal(scale)
    return Matrix.Translation(at) @ m.to_4x4()


OUT = Matrix.Rotation(math.pi / 2, 4, "X")  # a lathe's +Y becomes local +Z (out of the surface)


def xf(bm, m):
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    if m.determinant() < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    return bm


def curve(pts, n):
    """n + 1 points on a Catmull-Rom curve through (r, y) pairs, spaced by chord length."""
    p = [np.array(q, float) for q in pts]
    p = [2 * p[0] - p[1]] + p + [2 * p[-1] - p[-2]]
    fine = []
    for i in range(1, len(p) - 2):
        for t in np.linspace(0, 1, 24, endpoint=False):
            a, b, c, d = p[i - 1:i + 3]
            fine.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    fine.append(p[-2]); fine = np.array(fine)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(fine, axis=0), axis=1))])
    q = np.linspace(0, s[-1], n + 1)
    return [tuple(np.interp(q, s, fine[:, k]) for k in range(fine.shape[1]))][0] if False else [tuple(float(np.interp(x, s, fine[:, k])) for k in range(fine.shape[1])) for x in q]


def pleats(profile, n, depth):
    """A paper lantern: n soft horizontal pleats along a profile."""
    c = curve(profile, n * 2)
    return [(max(0.0, r - (depth if i % 2 == 0 else 0.0)), y) for i, (r, y) in enumerate(c)]


def grid(rows, closed=True):
    """Quads between rows of points. Each row has the same number of points and runs round once when closed."""
    bm = bmesh.new()
    vs = [[bm.verts.new(p) for p in row] for row in rows]
    n = len(rows[0])
    for a, b in zip(vs, vs[1:]):
        for i in range(n if closed else n - 1):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    return bm, vs


def seam_col(bm, vs, i):
    for a, b in zip(vs, vs[1:]):
        e = bm.edges.get((a[i], b[i]))
        if e:
            e.seam = True


def loop_tube(points, r, sides, up=(0, 1, 0)):
    """A closed tube through a ring of points."""
    pts = [Vector(p) for p in points]; n = len(pts); rows = []
    for i, p in enumerate(pts):
        t = (pts[(i + 1) % n] - pts[i - 1]).normalized()
        a = Vector(up) - t * t.dot(Vector(up)); a.normalize(); b = t.cross(a)
        rows.append([p + (a * math.cos(math.tau * k / sides) + b * math.sin(math.tau * k / sides)) * r for k in range(sides)])
    bm, vs = grid(rows + [rows[0]])
    for i in range(n):
        bm.edges.get((vs[i][0], vs[i + 1][0])).seam = True
    for k in range(sides):
        bm.edges.get((vs[0][k], vs[0][(k + 1) % sides])).seam = True
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def prism(pts, depth, chamfer, m):
    """An extruded flat shape. pts: (x, y) counterclockwise, local z from 0 to depth, front edges chamfered."""
    bm = bmesh.new()
    lo = [bm.verts.new((x, y, 0)) for x, y in pts]
    hi = [bm.verts.new((x, y, depth)) for x, y in pts]
    n = len(pts)
    for i in range(n):
        bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
    f = bm.faces.new(hi)
    if chamfer:
        bmesh.ops.bevel(bm, geom=list(f.edges), offset=chamfer, segments=1, affect="EDGES", clamp_overlap=True)
    return xf(bm, m)


# ---------------------------------------------------------------- shared parts
class Look:
    """The materials every toy shares, white where the palette gives the colour."""

    def __init__(self, scale=1.0):
        def enamel(n):
            sp = n.step(n.noise(34.0 / scale, 0.0), 0.735, 0.765)
            return {"color": n.mix(n.math("MULTIPLY", sp, 0.28), lin(WHITE), (0.42, 0.42, 0.45))}
        s = scale
        self.BODY = paint("enamel", WHITE, rough=0.30, bevel=0.010 * s, wear=0.25, cavity=0.50, detail=enamel, ao=0.10 * s, mottle=0.03)
        self.METAL = paint("metal", WHITE, rough=0.30, metal=0.65, bevel=0.007 * s, wear=0.4, cavity=0.55, ao=0.08 * s, mottle=0.03)
        self.SOFT = paint("soft", WHITE, rough=0.55, bevel=0.010 * s, wear=0.2, cavity=0.55, ao=0.08 * s, mottle=0.04)
        self.DARK = paint("dark", "#211C26", rough=0.9, bevel=0.004 * s, wear=0, mottle=0)


def local2(n, at, ax, up=(0, 1, 0), org=(0, 0, 0)):
    """Shader coordinates (right, up) in metres around a point, for decals. org: the origin of the mesh being baked."""
    u, v, _ = frame(ax, up)
    p = n.pos(); c = Vector(at) - Vector(org); out = []
    for d in (u, v):
        k = n.node("ShaderNodeVectorMath", operation="DOT_PRODUCT")
        n.put(k.inputs[0], p); k.inputs[1].default_value = G3 @ d
        out.append(n.math("SUBTRACT", k.outputs["Value"], c.dot(d)))
    return out


def eye_paint(name, at, ax, r, org=(0, 0, 0), white="#FFFDF4", pupil="#1B1A24", iris=None, look=(0, 0), pr=0.64, slim=1.0, tall=1.0, rough=0.12):
    def detail(n):
        x, y = local2(n, at, ax, org=org)
        y0 = n.math("DIVIDE", y, tall)
        def disc(cx, cy, rad, sx=1.0, yy=y0):
            a = n.math("DIVIDE", n.math("SUBTRACT", x, cx * r), sx)
            b = n.math("SUBTRACT", yy, cy * r)
            d = n.math("SQRT", n.math("ADD", n.math("MULTIPLY", a, a), n.math("MULTIPLY", b, b)))
            return n.step(d, rad * r * 1.04, rad * r * 0.96)
        c = lin(white)
        if iris:
            c = n.mix(disc(look[0], look[1], pr * 1.32, slim), c, lin(iris))
        c = n.mix(disc(look[0], look[1], pr, slim), c, lin(pupil))
        c = n.mix(disc(look[0] + 0.20 * min(1, slim * 1.3), look[1] + 0.27, 0.20, min(1, slim * 1.5)), c, (1, 1, 1))
        c = n.mix(disc(look[0] - 0.18 * min(1, slim * 1.3), look[1] - 0.26, 0.095, min(1, slim * 1.5)), c, (0.75, 0.78, 0.9))
        return {"color": c}
    return paint(name, white, rough=rough, bevel=0.004, wear=0, cavity=0.25, detail=detail, ao=0.04, mottle=0)


def eye(m, name, at, ax, r, ring, ring_mask, bone=None, tall=1.0, seg=18, org=None, mask="fixed", ring_r=0.185, ring_seg=20, **kw):
    """A domed eye with a metal ring, as on Tuggs."""
    org = m.origin if org is None else org
    mat = eye_paint(name, at, ax, r, org=org, tall=tall, **kw)
    b = basis(at, ax, scale=(1, tall, 1))
    m.add(xf(lathe([(r, -0.48 * r), (r, 0.16 * r), (0.87 * r, 0.42 * r), (0.55 * r, 0.61 * r), (0, 0.69 * r)], seg), b @ OUT), mat, sharp=80, mask=mask, bone=bone)
    if ring:
        m.add(xf(torus(r * 1.005, r * ring_r, ring_seg, 5), b @ Matrix.Translation((0, 0, 0.13 * r)) @ OUT), ring, sharp=80, mask=ring_mask, bone=bone)
    return b


def lid(m, at, ax, r, cut, mat, mask, bone=None, tilt=0.0, seg=18, grow=1.10, flip=False):
    """An eyelid: a slightly larger dome, cut off below `cut` (share of r, 0 = half shut)."""
    bm = lathe([(0, -0.45 * r), (grow * r, -0.45 * r), (grow * r, 0.20 * r), (0.96 * r, 0.52 * r), (0.62 * r, 0.74 * r), (0, 0.84 * r)], seg)
    xf(bm, OUT)
    no = Vector((math.sin(tilt), math.cos(tilt), 0)) * (-1 if flip else 1)
    geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    res = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, cut * r, 0), plane_no=no, clear_inner=True)
    edges = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
    bmesh.ops.holes_fill(bm, edges=edges, sides=0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m.add(xf(bm, basis(at, ax)), mat, sharp=50, mask=mask, bone=bone)


def slab(m, at, ax, size, roll, mat, mask=None, bone=None, chamfer=0.008):
    """A small box that lies on a surface: brows, plates, brackets."""
    m.add(xf(box(size, chamfer=chamfer), basis(at, ax, roll=roll)), mat, mask=mask, bone=bone)


def knob(m, at, ax, r, h, mat, mask=None, bone=None, seg=10):
    """A rivet, bolt or button on a surface."""
    m.add(lathe([(r, -0.4 * h), (r, 0.45 * h), (0.72 * r, 0.86 * h), (0, h)], seg, at=at, axis=ax), mat, sharp=60, mask=mask, bone=bone)


def key(m, joint, s, mat, mask, bone="pivot_pack"):
    """Tuggs' wind-up key at another joint."""
    x, y, z = joint
    m.add(lathe([(0.034 * s, -0.045), (0.034 * s, 0.004), (0.018 * s, 0.012), (0.017 * s, 0.140 * s), (0, 0.140 * s)], 10, at=(x, y, z + 0.008), axis=(0, 0, -1)), mat, mask=mask, bone=bone)
    for k in (1, -1):
        m.add(torus(0.050 * s, 0.0165 * s, 14, 6, at=(x + k * 0.060 * s, y, z - 0.140 * s), axis=(0, 0, 1)), mat, sharp=80, mask=mask, bone=bone)


def arm(m, s, pts, radii, shoulder, hand, sleeve, sleeve_mask, glove, glove_mask, sides=11, thumb=True):
    """Shoulder ball, tube and mitten. Points are for the left arm (+X); s = -1 mirrors them."""
    bone = "pivot_arm_L" if s > 0 else "pivot_arm_R"
    mir = lambda p: (s * p[0], p[1], p[2])
    m.add(ball(shoulder[1], 11, 6, at=mir(shoulder[0])), sleeve, sharp=80, mask=sleeve_mask, bone=bone)
    m.add(tube([mir(p) for p in pts], radii, sides, cap_end=True, up=(1, 0, 0)), sleeve, sharp=60, mask=sleeve_mask, bone=bone)
    if hand:
        c, r = hand
        m.add(ball(r, 11, 7, at=mir(c), scale=(1, 1.02, 1.12)), glove, sharp=80, mask=glove_mask, bone=bone)
        if thumb:
            m.add(ball(r * 0.4, 8, 5, at=(s * (c[0] - 0.36 * r), c[1] + 0.31 * r, c[2] + 1.0 * r), scale=(1, 1.35, 1)), glove, sharp=80, mask=glove_mask, bone=bone)


# ---------------------------------------------------------------- characters
def finish_character(cid, title, body, arms, out, size, spp, rigid=None, margin=0.004):
    """Unwraps, bakes, joins, binds to SKEL_Fizzwick at V1's own joints and exports. rigid: a mesh that hangs on pivot_head unskinned."""
    info = V1["characters"][cid]
    J = info["joints"]
    ob, ob2 = body.build(), arms.build()
    obs = [ob, ob2] + ([rigid.build()] if rigid else [])
    triangulate(obs)
    unwrap(obs, margin)
    bake(title, obs, size, os.path.join(out, "textures"), spp, solo=True)
    only([ob, ob2])
    bpy.ops.object.join()
    assert len(ob.material_slots) == 1 and ob.name == f"SK_{title}"
    arm_ = bpy.data.armatures.new("SKEL_Fizzwick")
    rig = bpy.data.objects.new("SKEL_Fizzwick", arm_)
    bpy.context.scene.collection.objects.link(rig)
    only([rig])
    bpy.ops.object.mode_set(mode="EDIT")
    for n_, parent in JOINT_PARENT.items():
        b = arm_.edit_bones.new(n_)
        b.head = G3 @ Vector(J[n_]); b.tail = b.head + Vector((0, 0, 0.1)); b.roll = 0
        if parent:
            b.parent = arm_.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    ob.parent = rig
    mod = ob.modifiers.new("Armature", "ARMATURE"); mod.object = rig
    for v in ob.data.vertices:
        assert len(v.groups) == 1 and v.groups[0].weight == 1.0
    pts = [G3.inverted() @ v.co for v in ob.data.vertices]
    total = tris(ob)
    if rigid:
        r = obs[2]
        r.parent = rig; r.parent_type = "BONE"; r.parent_bone = "pivot_head"
        r.matrix_parent_inverse = Matrix.Identity(4)
        # A bone parent puts the child at the bone's tail, in bone axes. Undo both, so the mesh sits exactly on the joint.
        bone = arm_.bones["pivot_head"]
        r.location = (0, 0, 0); r.rotation_euler = (0, 0, 0)
        tail = Matrix.Translation(bone.tail_local) @ bone.matrix_local.to_3x3().to_4x4()
        r.matrix_basis = tail.inverted() @ Matrix.Translation(bone.head_local)
        bpy.context.view_layer.update()
        assert (r.matrix_world.translation - G3 @ Vector(J["pivot_head"])).length < 1e-6, r.matrix_world
        pts += [G3.inverted() @ (r.matrix_world @ v.co) for v in r.data.vertices]
        total += tris(r)
    co = np.array(pts)
    lo, hi = co.min(0), co.max(0)
    want = info["size"]
    print("BOUNDS", cid, lo.round(4), hi.round(4), "V1", {k: round(v, 3) for k, v in want.items()})
    print("TOTAL", cid, total, "cap 6000")
    assert total <= 6000, total
    assert abs(hi[1] - want["y"]) < 0.02 * want["y"] and abs(lo[1]) < 0.002, "height"
    assert abs(hi[0] - lo[0] - want["x"]) < 0.02 * want["x"], "width"
    finish(cid, out, mask=True, skins=True)
