"""Renders previews from exported .glb files (not from the .blend masters).
blender -b -P render-preview.py -- items="FILE@x,y,z,yaw[,only=NODE][,hide=NODE];..." out=X.png cam=tx,ty,tz,dist,pitch,yaw [w=1280 h=720 spp=48 fov=35 floor=#hex palette=0]
Positions are in game space. `only` keeps one top node of the file, `hide` drops nodes by name part. The yaw turns around Y.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from frlib import *

PALETTES = [("#1FA6A0", "#C89B3C"), ("#3B6FD1", "#D9D9E0"), ("#2E4050", "#E36A2E"), ("#FAE9AC", "#8C1F24"), ("#DC9E26", "#18243F")]
A = args()
s = begin()
s.render.resolution_x, s.render.resolution_y = int(A.get("w", 1280)), int(A.get("h", 720))
s.cycles.samples = int(A.get("spp", 48))
try:
    s.cycles.use_denoising = True
    s.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception as e:
    s.cycles.use_denoising = False
    print("no denoiser:", e)
s.cycles.max_bounces = 5
s.cycles.sample_clamp_indirect = 1.5
s.cycles.sample_clamp_direct = 6


def tint(mat, pal):
    """The palette mask in COLOR_0: red = body colour, green = trim colour, blue = texture as it is."""
    t = mat.node_tree
    b = next(n for n in t.nodes if n.type == "BSDF_PRINCIPLED")
    tex = None
    for n in t.nodes:
        if n.type == "TEX_IMAGE" and "_BC" in n.image.name:
            tex = n
    n = N(mat)
    a = n.node("ShaderNodeVertexColor"); a.layer_name = ""
    r, g, bl = n.xyz(a.outputs[0])
    c = n.mix(r, (1, 1, 1), lin(PALETTES[pal][0]))
    c = n.mix(g, c, lin(PALETTES[pal][1]))
    t.links.new(n.mix(1.0, tex.outputs[0], c, "MULTIPLY"), b.inputs["Base Color"])


for item in A["items"].split(";"):
    path, rest = item.split("@")
    f = rest.split(",")
    x, y, z, yaw = (float(v) for v in f[:4])
    opt = dict(v.split("=") for v in f[4:])
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        if o.type == "MESH" and o.name.startswith("Icosphere"):
            o.hide_render = True
    for key, keep in (("only", True), ("hide", False)):
        if key in opt:
            for o in new:
                if o.type == "MESH" and (opt[key] == o.name.split(".")[0] if keep else opt[key] in o.name) is not keep:
                    o.hide_render = True
    piv = bpy.data.objects.new("at", None); s.collection.objects.link(piv)
    piv.location = GM.to_3x3() @ Vector((x, y, z)); piv.rotation_euler = (0, 0, math.radians(yaw))
    for o in new:
        if o.parent is None:
            o.parent = piv
    if "label" in opt:
        c = bpy.data.curves.new("label", "FONT"); c.body = opt["label"].replace("_", " ").replace("|", "\n")
        c.size = float(A.get("text", 0.16)); c.align_x = "CENTER"
        lb = bpy.data.objects.new("label", c); s.collection.objects.link(lb)
        lb.location = GM.to_3x3() @ Vector((x + float(opt.get("lx", 0)), float(A.get("floory", 0)) + 0.01, z + float(opt.get("lz", 1))))
        lm = bpy.data.materials.new("label"); lm.use_nodes = True
        lm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.9, 0.9, 0.9, 1)
        c.materials.append(lm)
    if "SK_" in "".join(o.name for o in new):
        for m in {sl.material for o in new if o.type == "MESH" for sl in o.material_slots if sl.material}:
            tint(m, int(opt.get("pal", 0)))

fl = A.get("floor", "#6E7780")
if fl != "none":
    bpy.ops.mesh.primitive_plane_add(size=60)
    p = bpy.context.object
    m = bpy.data.materials.new("floor"); m.use_nodes = True
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*lin(fl), 1)
    m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.95
    p.data.materials.append(m); p.location.z = float(A.get("floory", 0))
w = bpy.data.worlds.new("w"); s.world = w; w.use_nodes = True
nt = w.node_tree; bg = nt.nodes.get("Background") or nt.nodes.new("ShaderNodeBackground")
class WN(N):
    def __init__(self, t): self.t = t
wn = WN(nt)
_, _, up = wn.xyz(nt.nodes.new("ShaderNodeTexCoord").outputs["Generated"])
nt.links.new(wn.mix(wn.step(up, -0.25, 0.6), lin("#6E8A72"), lin("#D6ECFF")), bg.inputs[0])
bg.inputs[1].default_value = 0.75
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); s.collection.objects.link(sun)
sun.data.energy = 3.0; sun.data.angle = 0.06; sun.data.color = lin("#FFF2D6")
sun.rotation_euler = (GM.to_3x3() @ Vector((12, 16, 9))).to_track_quat("Z", "Y").to_euler()
tx, ty, tz, dist, pitch, yaw = (float(v) for v in A["cam"].split(","))
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); s.collection.objects.link(cam); s.camera = cam
cam.data.sensor_fit = "VERTICAL"; cam.data.angle = math.radians(float(A.get("fov", 35)))
P, Y = math.radians(pitch), math.radians(yaw)
d = Vector((math.cos(P) * math.sin(Y), math.sin(P), math.cos(P) * math.cos(Y)))
cam.location = GM.to_3x3() @ (Vector((tx, ty, tz)) + d * dist)
cam.rotation_euler = (GM.to_3x3() @ d).to_track_quat("Z", "Y").to_euler()
s.render.image_settings.file_format = "PNG"
s.render.filepath = A["out"]
bpy.ops.render.render(write_still=True)
print("RENDERED", A["out"])
