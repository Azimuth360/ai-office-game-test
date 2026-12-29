"""FUSE RIOT V2-1 Tuggs Kettleby. Usage: blender -b -P gen-tuggs.py -- out=DIR [spp=96] [size=1024]
One skinned mesh SK_Tuggs, one material M_Tuggs, one skeleton SKEL_Fizzwick with the V1 joint names. Every vertex follows exactly
one joint. Origin: on the floor, centre of the body. Size: PROPORTIONS.tuggs, 1.00 m high and 0.84 m wide.
COLOR_0 is the palette mask: red = body colour, green = trim colour, blue = the texture keeps its own colour.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from frlib import *

A = args()
out, size, spp = A["out"], int(A.get("size", 1024)), int(A.get("spp", 96))
begin()
W, H = 0.84, 1.0
JOINTS = {  # name: (parent, position), from src/art/characters/rig.js and tuggs.js
    "fr_char_root": (None, (0, 0, 0)), "pivot_body": ("fr_char_root", (0, 0, 0)), "pivot_head": ("pivot_body", (0, 0.64, 0)),
    "pivot_pack": ("pivot_body", (0, 0.55, -0.27052)), "pivot_arm_L": ("pivot_body", (0.36774, 0.45, 0)),
    "pivot_arm_R": ("pivot_body", (-0.36774, 0.45, 0)), "pivot_carry_anchor": ("fr_char_root", (0, 1.30, 0)),
    "pivot_fx_crown": ("fr_char_root", (0, 1.35, 0))}
WHITE = "#F1F1F1"
GAUGE = Vector((0, 0.300, 0.300))


def enamel(n):
    """Kettle enamel: two pressed panel lines and a few speckles, neutral, so that the palette gives the colour."""
    x, y, z = n.xyz(n.pos())
    sp = n.step(n.noise(34.0, 0.0), 0.735, 0.765)
    line = n.step(n.math("ABSOLUTE", n.math("SUBTRACT", z, 0.505)), 0.0075, 0.004)
    c = n.mix(n.math("MULTIPLY", sp, 0.28), lin(WHITE), (0.42, 0.42, 0.45))
    c = n.mix(n.math("MULTIPLY", line, 0.55), c, (0.35, 0.33, 0.38))
    return {"color": c, "height": n.math("MULTIPLY", line, -0.006)}


def riveted(n):
    """Band metal with a rivet every 1/14 turn."""
    x, y, z = n.xyz(n.pos())
    a = n.math("FRACT", n.math("MULTIPLY", n.math("ADD", n.math("ARCTAN2", x, y), math.pi), 14 / math.tau))
    k = n.step(n.math("ABSOLUTE", n.math("SUBTRACT", a, 0.5)), 0.10, 0.07)
    return {"color": n.mix(n.math("MULTIPLY", k, 0.30), lin(WHITE), (0.45, 0.43, 0.42)), "height": n.math("MULTIPLY", k, 0.004)}


def eye(n):
    x, y, z = n.xyz(n.pos())
    ax = n.math("SUBTRACT", n.math("ABSOLUTE", x), 0.083)
    def disc(cx, cz, r, src=ax, soft=0.0025):
        d = n.math("SQRT", n.math("ADD", n.math("POWER", n.math("SUBTRACT", src, cx), 2.0), n.math("POWER", n.math("SUBTRACT", z, cz), 2.0)))
        return n.step(d, r + soft, r - soft)
    left = n.step(x, -0.001, 0.001)
    sx = n.math("MULTIPLY", ax, n.math("SUBTRACT", n.math("MULTIPLY", left, 2.0), 1.0))  # the real x, so both highlights sit on one side
    c = n.mix(disc(-0.006, 0.800, 0.040), lin("#FFFDF4"), lin("#1B1A24"))
    c = n.mix(disc(0.010, 0.817, 0.0125, sx), c, (1, 1, 1))
    c = n.mix(disc(-0.014, 0.785, 0.006, sx), c, (0.75, 0.78, 0.9))
    return {"color": c}


def dial(n):
    x, y, z = n.xyz(n.pos())
    v = n.math("SUBTRACT", z, GAUGE.y)
    r = n.math("SQRT", n.math("ADD", n.math("MULTIPLY", x, x), n.math("MULTIPLY", v, v)))
    a = n.math("ARCTAN2", x, v)  # 0 = up, clockwise
    ring = n.math("MULTIPLY", n.step(r, 0.034, 0.036), n.step(r, 0.050, 0.048))
    arc_ = n.math("MULTIPLY", ring, n.step(n.math("ABSOLUTE", a), 2.05, 2.0))
    col = n.mix(n.step(a, -0.75, -0.70), lin("#4FB46A"), n.mix(n.step(a, 0.70, 0.75), lin("#F2B632"), lin("#DE3B30")))
    c = n.mix(arc_, lin("#FFF8E6"), col)
    # Needle, pointing to the red part.
    t = 0.95
    al = n.math("ADD", n.math("MULTIPLY", x, math.sin(t)), n.math("MULTIPLY", v, math.cos(t)))
    ac = n.math("ABSOLUTE", n.math("SUBTRACT", n.math("MULTIPLY", x, math.cos(t)), n.math("MULTIPLY", v, math.sin(t))))
    nd = n.math("MULTIPLY", n.step(ac, 0.0055, 0.0035), n.math("MULTIPLY", n.step(al, -0.014, -0.012), n.step(al, 0.044, 0.041)))
    c = n.mix(n.math("MAXIMUM", nd, n.step(r, 0.011, 0.009)), c, lin("#26222B"))
    return {"color": c}


def grip(n):
    g = n.step(n.noise(30.0, 2.0), 0.42, 0.62)
    return {"color": n.mix(n.math("MULTIPLY", g, 0.45), lin("#9A6238"), lin("#6B3F22"))}


BODY = paint("enamel", WHITE, rough=0.30, metal=0.0, bevel=0.010, wear=0.25, cavity=0.50, detail=enamel, ao=0.10, mottle=0.03)
METAL = paint("metal", WHITE, rough=0.30, metal=0.65, bevel=0.007, wear=0.4, cavity=0.55, ao=0.08, mottle=0.03)
BAND = paint("band", WHITE, rough=0.30, metal=0.65, bevel=0.007, wear=0.4, cavity=0.55, detail=riveted, ao=0.08, mottle=0.03)
SOFT = paint("soft", WHITE, rough=0.55, metal=0.0, bevel=0.010, wear=0.2, cavity=0.55, ao=0.08, mottle=0.04)
EYE = paint("eye", "#FFFDF4", rough=0.12, bevel=0.004, wear=0, cavity=0.25, detail=eye, ao=0.04, mottle=0)
DIAL = paint("dial", "#FFF8E6", rough=0.25, bevel=0.004, wear=0, cavity=0.4, detail=dial, ao=0.03, mottle=0)
GRIP = paint("grip", "#9A6238", rough=0.7, bevel=0.008, wear=0.35, detail=grip, ao=0.06, mottle=0.04)
DARK = paint("dark", "#211C26", rough=0.9, bevel=0.004, wear=0, mottle=0)

m = Mesh("SK_Tuggs")
B, HD, PK = "pivot_body", "pivot_head", "pivot_pack"

# Belly, neck and foot ring.
m.add(lathe([(0.250, 0.050), (0.292, 0.075), (0.313, 0.150), (0.316, 0.250), (0.306, 0.360), (0.286, 0.460), (0.258, 0.550),
             (0.238, 0.600), (0.232, 0.632)], 32), BODY, sharp=50, mask="body", bone=B)
m.add(lathe([(0.232, 0.632), (0.205, 0.632), (0.195, 0.600), (0, 0.595)], 24), DARK, mask="fixed", bone=B)
m.add(lathe([(0, 0.0), (0.262, 0.0), (0.282, 0.014), (0.282, 0.046), (0.262, 0.062)], 26), METAL, mask="trim", bone=B)
for y, r in ((0.165, 0.3125), (0.440, 0.2895)):
    m.add(torus(r, 0.0175, 26, 6, at=(0, y, 0)), BAND, sharp=80, mask="trim", bone=B)
# Boots.
for s in (1, -1):
    m.add(ball(0.078, 12, 7, at=(s * 0.125, 0.0555, 0.235), scale=(1.0, 0.71, 1.38)), SOFT, sharp=80, mask="trim", bone=B)
# Spout nose with a flared lip.
sp = [(0, 0.405, 0.255), (0, 0.425, 0.335), (0, 0.465, 0.395), (0, 0.520, 0.432), (0, 0.560, 0.455)]
m.add(tube(sp, [0.088, 0.070, 0.056, 0.048, 0.046], 14, cap_end=False), BODY, sharp=60, mask="body", bone=B)
d = (Vector(sp[-1]) - Vector(sp[-2])).normalized()
m.add(torus(0.045, 0.0145, 16, 6, at=Vector(sp[-1]) + d * 0.002, axis=d), METAL, sharp=80, mask="trim", bone=B)
m.add(lathe([(0.046, 0), (0, -0.012)], 12, at=Vector(sp[-1]) + d * 0.003, axis=d), DARK, mask="fixed", bone=B)
# Pressure gauge.
m.add(lathe([(0.058, -0.02), (0.058, 0.022), (0, 0.026)], 20, at=GAUGE, axis=(0, 0, 1)), DIAL, mask="fixed", bone=B)
m.add(torus(0.060, 0.0125, 20, 6, at=GAUGE + Vector((0, 0, 0.018)), axis=(0, 0, 1)), METAL, sharp=80, mask="trim", bone=B)
# Handle over the back, leaning away from the lid, with a wooden grip.
tilt = math.radians(18)
def back(a, r=0.285):
    x, y = math.cos(a) * r, math.sin(a) * r
    return (x, 0.420 + y * math.cos(tilt), -0.255 - y * math.sin(tilt))
m.add(tube([back(math.pi * i / 14) for i in range(15)], [0.0235] * 15, 7, cap_start=True, up=(0, 0, 1)), METAL, sharp=70, mask="trim", bone=B)
g = [back(math.radians(62 + 56 * i / 6)) for i in range(7)]
m.add(tube(g, [0.031, 0.040, 0.041, 0.041, 0.041, 0.040, 0.031], 8, cap_start=True, up=(0, 0, 1)), GRIP, sharp=60, mask="fixed", bone=B)
for s in (1, -1):
    m.add(box((0.075, 0.060, 0.130), at=(s * 0.262, 0.420, -0.205), chamfer=0.014), METAL, mask="trim", bone=B)
    m.add(lathe([(0.052, 0), (0.052, 0.045), (0.036, 0.058), (0, 0.058)], 12, at=(s * 0.270, 0.45, 0), axis=(s, 0, 0)), METAL, mask="trim", bone=B)

# Lid = head.
m.add(lathe([(0, 0.632), (0.255, 0.632), (0.285, 0.650), (0.283, 0.690), (0.272, 0.750), (0.243, 0.825), (0.190, 0.890), (0.115, 0.932), (0.0, 0.950)], 32),
      BODY, sharp=60, mask="body", bone=HD)
m.add(torus(0.285, 0.0235, 28, 6, at=(0, 0.662, 0)), BAND, sharp=80, mask="trim", bone=HD)
m.add(lathe([(0.052, 0.930), (0.046, 0.948), (0.024, 0.955), (0.040, 0.965), (0.047, 0.980), (0.034, 0.995), (0, 1.0)], 14), METAL, sharp=60, mask="trim", bone=HD)
for s in (1, -1):
    ax = Vector((s * 0.22, 0.12, 1)).normalized()
    c = Vector((s * 0.083, 0.800, 0.222))
    m.add(lathe([(0.062, -0.03), (0.062, 0.010), (0.054, 0.026), (0.034, 0.038), (0, 0.043)], 18, at=c, axis=ax), EYE, sharp=80, mask="fixed", bone=HD)
    m.add(torus(0.0625, 0.0115, 20, 5, at=c + ax * 0.008, axis=ax), METAL, sharp=80, mask="trim", bone=HD)
    m.add(box((0.108, 0.024, 0.040), at=(s * 0.090, 0.884, 0.222), chamfer=0.008,
              rot=(Matrix.Rotation(math.radians(6 * s), 3, "Z") @ Matrix.Rotation(math.radians(13 * s), 3, "Y"))), METAL, mask="trim", bone=HD)

# Arms: baked apart from the body, because they move and must not leave their shadow on it.
arms = Mesh("SK_Tuggs_arms")
for s, bone in ((1, "pivot_arm_L"), (-1, "pivot_arm_R")):
    arms.add(ball(0.050, 12, 7, at=(s * 0.362, 0.448, 0)), BODY, sharp=80, mask="body", bone=bone)
    arms.add(tube([(s * 0.364, 0.445, 0), (s * 0.374, 0.380, 0.010), (s * 0.374, 0.315, 0.026), (s * 0.372, 0.268, 0.040)],
               [0.043, 0.037, 0.038, 0.046], 12, cap_end=True, up=(1, 0, 0)), BODY, sharp=60, mask="body", bone=bone)
    arms.add(ball(0.0515, 12, 8, at=(s * 0.3685, 0.222, 0.052), scale=(1, 1.02, 1.12)), SOFT, sharp=80, mask="trim", bone=bone)
    arms.add(ball(0.0205, 8, 5, at=(s * 0.350, 0.238, 0.104), scale=(1, 1.35, 1)), SOFT, sharp=80, mask="trim", bone=bone)

# Wind-up key. Its loops turn behind the handle and never touch it.
m.add(lathe([(0.034, -0.045), (0.034, 0.004), (0.018, 0.012), (0.017, 0.140), (0, 0.140)], 10, at=(0, 0.55, -0.262), axis=(0, 0, -1)), METAL, mask="trim", bone=PK)
for s in (1, -1):
    m.add(torus(0.050, 0.0165, 14, 6, at=(s * 0.060, 0.55, -0.410), axis=(0, 0, 1)), METAL, sharp=80, mask="trim", bone=PK)

ob, ob2 = m.build(), arms.build()
triangulate([ob, ob2])
unwrap([ob, ob2], 0.004)
bake("Tuggs", [ob, ob2], size, os.path.join(out, "textures"), spp, solo=True)
only([ob, ob2])
bpy.ops.object.join()
assert len(ob.material_slots) == 1 and ob.name == "SK_Tuggs"

arm = bpy.data.armatures.new("SKEL_Fizzwick")
rig = bpy.data.objects.new("SKEL_Fizzwick", arm)
bpy.context.scene.collection.objects.link(rig)
only([rig])
bpy.ops.object.mode_set(mode="EDIT")
for n_, (parent, p) in JOINTS.items():
    b = arm.edit_bones.new(n_)
    b.head = GM.to_3x3() @ Vector(p); b.tail = b.head + Vector((0, 0, 0.1)); b.roll = 0
    if parent:
        b.parent = arm.edit_bones[parent]
bpy.ops.object.mode_set(mode="OBJECT")
ob.parent = rig
mod = ob.modifiers.new("Armature", "ARMATURE"); mod.object = rig
co = np.array([(GM.inverted() @ v.co) for v in ob.data.vertices])
print("BOUNDS", co.min(0).round(4), co.max(0).round(4))
for v in ob.data.vertices:
    assert len(v.groups) == 1 and v.groups[0].weight == 1.0
t = tris(ob)
print("TOTAL SK_Tuggs", t, "cap 6000")
assert t <= 6000
finish("tuggs", out, mask=True, skins=True)
