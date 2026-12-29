"""FUSE RIOT V2-3 additions on top of fr22.py and frlib.py (unchanged copies from V2-2). Game space: metres, Y up, front +Z."""
from fr22 import *


class S:
    """Short names for shader maths, so patterns stay readable."""

    def __init__(self, n):
        self.n = n
        m = n.math
        self.add = lambda *a: self._fold("ADD", a)
        self.mul = lambda *a: self._fold("MULTIPLY", a)
        self.max = lambda *a: self._fold("MAXIMUM", a)
        self.min = lambda *a: self._fold("MINIMUM", a)
        self.sub = lambda a, b: m("SUBTRACT", a, b)
        self.abs = lambda a: m("ABSOLUTE", a)
        self.sin = lambda a: m("SINE", a)
        self.floor = lambda a: m("FLOOR", a)
        self.fract = lambda a: m("FRACT", a)
        self.inv = lambda a: m("SUBTRACT", 1.0, a)

    def _fold(self, op, a):
        r = a[0]
        for b in a[1:]:
            r = self.n.math(op, r, b)
        return r

    def below(self, x, at, soft=0.006):
        """1 where x < at."""
        return self.n.step(x, at + soft, at - soft)

    def above(self, x, at, soft=0.006):
        return self.n.step(x, at - soft, at + soft)

    def band(self, x, lo, hi, soft=0.006):
        return self.mul(self.above(x, lo, soft), self.below(x, hi, soft))

    def near(self, x, period, at=0.0):
        """Distance in metres to the nearest line x = at + k * period."""
        f = self.fract(self.add(self.n.math("DIVIDE", self.sub(x, at), period), 0.5))
        return self.mul(self.abs(self.sub(f, 0.5)), period)

    def lines(self, x, period, half, at=0.0, soft=0.005):
        return self.below(self.near(x, period, at), half, soft)

    def cell(self, x, period, at=0.0):
        return self.floor(self.n.math("DIVIDE", self.sub(x, at), period))

    def rnd(self, a, b=0.0):
        w = self.n.node("ShaderNodeTexWhiteNoise", noise_dimensions="2D")
        self.n.put(w.inputs["Vector"], self.n.vec(self.add(a, 0.37), self.add(b, 0.61), 0.0))
        return w.outputs["Value"]

    def hyp(self, a, b):
        return self.n.math("SQRT", self.add(self.mul(a, a), self.mul(b, b)))

    def dots(self, u, v, pu, pv, r, au=0.0, av=0.0, soft=0.004):
        return self.below(self.hyp(self.near(u, pu, au), self.near(v, pv, av)), r, soft)

    def over(self, f, a, b, k=1.0):
        """Colour b over a, where f is 1."""
        return self.n.mix(f if k == 1.0 else self.mul(f, k), a, lin(b) if isinstance(b, str) else b)

    def tint(self, c, r, lo=0.88, hi=1.12):
        """Multiplies a colour by a random grey from r (0..1)."""
        return self.n.mix(1.0, c, self.n.mix(r, (lo,) * 3, (hi,) * 3), "MULTIPLY")

    def lerp(self, f, a, b):
        """Numbers: a where f is 0, b where f is 1."""
        return self.add(a, self.mul(f, self.sub(b, a)))

    def edge(self, u, v, half=1.0):
        return self.sub(half, self.max(self.abs(u), self.abs(v)))


def rects(rings, cap_bottom=False, cap_top=True):
    """Stacked rectangles [(x0, x1, z0, z1, y, corner cut)] with a closed top (as in V2-1)."""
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
    if cap_top:
        bm.faces.new(loops[-1])
    if cap_bottom:
        bm.faces.new(loops[0][::-1])
    return bm


def unwrap_scaled(objs, scale, margin=0.004, concave=True):
    """Unwraps and packs all objects into one square. scale(object, polygon) -> texture detail factor for its island (same for a whole island)."""
    only(objs)
    for o in objs:
        o.data.uv_layers.active = o.data.uv_layers["UVMap"]; o.data.uv_layers["UVMap"].active_render = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.0)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    for o in objs:
        uv = o.data.uv_layers["UVMap"].data
        for p in o.data.polygons:
            k = scale(o, p)
            if k != 1:
                for i in p.loop_indices:
                    uv[i].uv = uv[i].uv * k
    only(objs)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE" if concave else "CONVEX")
    bpy.ops.object.mode_set(mode="OBJECT")


def assemble(name, parts, parent=None, origin=(0, 0, 0)):
    """Joins copies of baked library objects into one mesh. parts: [(library object, Matrix in game space)]. All share one material and its UV layout."""
    obs = []
    for lib, m in parts:
        assert m.determinant() > 0, name
        c = lib.copy(); c.data = lib.data.copy()
        bpy.context.scene.collection.objects.link(c)
        c.data.transform(GM @ Matrix.Translation(-Vector(origin)) @ m @ GM.inverted())
        c.matrix_world = Matrix.Identity(4)
        obs.append(c)
    only(obs)
    if len(obs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = name
    return place(ob, origin, parent)


def T(x=0, y=0, z=0, yaw=0.0, s=1.0, rx=0.0, rz=0.0):
    """Placement matrix. Angles in degrees; s is a number or (x, y, z) for axis-aligned stretching of the part itself."""
    r = math.radians
    k = (s, s, s) if not hasattr(s, "__len__") else s
    return Matrix.Translation((x, y, z)) @ Matrix.Rotation(r(yaw), 4, "Y") @ Matrix.Rotation(r(rx), 4, "X") @ Matrix.Rotation(r(rz), 4, "Z") @ Matrix.Diagonal((*k, 1))


def drop_library(objs):
    for o in objs:
        bpy.data.objects.remove(o)
