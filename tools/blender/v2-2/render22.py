"""Previews from exported .glb files, V2-2 version of render-preview.py: knows all six palettes and the black third tone.
blender -b -P render22.py -- items="FILE@x,y,z,yaw[,char=ID][,pal=N][,hide=A+B][,label=T];..." out=X.png cam=tx,ty,tz,dist,pitch,yaw [w= h= spp= fov= floor= text=]
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fr22 import *

A = args()
s = begin()
s.render.resolution_x, s.render.resolution_y = int(A.get("w", 1280)), int(A.get("h", 720))
s.cycles.samples = int(A.get("spp", 48)); s.cycles.use_denoising = False  # this Blender build has no denoiser
s.cycles.max_bounces = 5; s.cycles.sample_clamp_indirect = 1.5; s.cycles.sample_clamp_direct = 6


def tint(mat, cid, pal):
    """red * tone 1 + green * tone 2 + blue * white + (1 - red - green - blue) * tone 3."""
    t = mat.node_tree
    b = next(n for n in t.nodes if n.type == "BSDF_PRINCIPLED")
    tex = next(n for n in t.nodes if n.type == "TEX_IMAGE" and "_BC" in n.image.name)
    n = N(mat); tones = [lin(v) for v in V1["characters"][cid]["palettes"][pal].values()]
    a = n.node("ShaderNodeVertexColor"); a.layer_name = ""
    r, g, bl = n.xyz(a.outputs[0])
    c = n.mix(bl, tones[2] if len(tones) > 2 else (1, 0, 1), (1, 1, 1))
    c = n.mix(g, n.mix(r, c, tones[0]), tones[1])
    t.links.new(n.mix(1.0, tex.outputs[0], c, "MULTIPLY"), b.inputs["Base Color"])


for item in A["items"].split(";"):
    path, rest = item.split("@"); f = rest.split(",")
    x, y, z, yaw = (float(v) for v in f[:4]); opt = dict(v.split("=") for v in f[4:])
    before = set(bpy.data.objects); mats = set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        if o.type == "MESH" and (o.name.startswith("Icosphere") or any(h in o.name for h in opt.get("hide", "").split("+") if h)):
            o.hide_render = True
    piv = bpy.data.objects.new("at", None); s.collection.objects.link(piv)
    piv.location = G3 @ Vector((x, y, z)); piv.rotation_euler = (0, 0, math.radians(yaw))
    for o in new:
        if o.parent is None:
            o.parent = piv
    if "label" in opt:
        c = bpy.data.curves.new("label", "FONT"); c.body = opt["label"].replace("_", " ").replace("|", "\n"); c.size = float(A.get("text", 0.16)); c.align_x = "CENTER"
        lb = bpy.data.objects.new("label", c); s.collection.objects.link(lb)
        lb.location = G3 @ Vector((x + float(opt.get("lx", 0)), 0.01, z + float(opt.get("lz", 1))))
        lm = bpy.data.materials.new("label"); lm.use_nodes = True; lm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.9, 0.9, 0.9, 1); c.materials.append(lm)
    if "char" in opt:
        for m in [k for k in bpy.data.materials if k not in mats and k.name.startswith("M_")]:
            tint(m, opt["char"], int(opt.get("pal", 0)))
fl = A.get("floor", "#6E7780")
bpy.ops.mesh.primitive_plane_add(size=80)
p = bpy.context.object; m = bpy.data.materials.new("floor"); m.use_nodes = True
m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*lin(fl), 1); m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.95
p.data.materials.append(m)
w = bpy.data.worlds.new("w"); s.world = w; w.use_nodes = True
nt = w.node_tree; bg = nt.nodes.get("Background") or nt.nodes.new("ShaderNodeBackground")
class WN(N):
    def __init__(self, t): self.t = t
wn = WN(nt); _, _, up = wn.xyz(nt.nodes.new("ShaderNodeTexCoord").outputs["Generated"])
nt.links.new(wn.mix(wn.step(up, -0.25, 0.6), lin("#6E8A72"), lin("#D6ECFF")), bg.inputs[0]); bg.inputs[1].default_value = 0.75
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); s.collection.objects.link(sun)
sun.data.energy = 3.0; sun.data.angle = 0.06; sun.data.color = lin("#FFF2D6"); sun.rotation_euler = (G3 @ Vector((9, 16, 12))).to_track_quat("Z", "Y").to_euler()
tx, ty, tz, dist, pitch, yaw = (float(v) for v in A["cam"].split(","))
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); s.collection.objects.link(cam); s.camera = cam
cam.data.sensor_fit = "VERTICAL"; cam.data.angle = math.radians(float(A.get("fov", 35)))
P, Y = math.radians(pitch), math.radians(yaw)
d = Vector((math.cos(P) * math.sin(Y), math.sin(P), math.cos(P) * math.cos(Y)))
cam.location = G3 @ (Vector((tx, ty, tz)) + d * dist); cam.rotation_euler = (G3 @ d).to_track_quat("Z", "Y").to_euler()
s.render.image_settings.file_format = "PNG"; s.render.filepath = A["out"]
bpy.ops.render.render(write_still=True)
print("RENDERED", A["out"])
