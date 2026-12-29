"""Preview scene helpers for V2-3: imports finished .glb files once and places linked copies. Lights as in render22.py."""
from fr23 import *


def start(A):
    s = begin()
    s.render.resolution_x, s.render.resolution_y = int(A.get("w", 1600)), int(A.get("h", 900))
    s.cycles.samples = int(A.get("spp", 48)); s.cycles.use_denoising = False
    s.cycles.max_bounces = 5; s.cycles.sample_clamp_indirect = 1.5; s.cycles.sample_clamp_direct = 6
    return s


def load(path):
    """name -> mesh object, unlinked from the scene, transforms relative to the file root."""
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]; bpy.context.view_layer.update()
    res = {}
    for o in new:
        if o.type == "MESH" and not o.name.startswith("Icosphere"):
            res[o.name.split(".")[0]] = (o.data, o.matrix_world.copy())
    for o in new:
        bpy.data.objects.remove(o)
    return res


def put(part, m=None, mat=None):
    """Places a copy at a game-space matrix."""
    data, mw = part
    o = bpy.data.objects.new("copy", data); bpy.context.scene.collection.objects.link(o)
    o.matrix_world = GM @ (m if m is not None else Matrix.Identity(4)) @ GM.inverted() @ mw
    if mat:
        o.material_slots[0].link = "OBJECT"; o.material_slots[0].material = mat
    return o


def tinted(part, rgb, name):
    m = part[0].materials[0].copy(); m.name = name; n = N(m)
    b = next(q for q in m.node_tree.nodes if q.type == "BSDF_PRINCIPLED"); src = b.inputs["Base Color"].links[0].from_socket
    m.node_tree.links.new(n.mix(1.0, src, tuple(rgb), "MULTIPLY"), b.inputs["Base Color"]); return m


def plain(hexa, rough=0.85, metal=0.0, glow=None):
    m = bpy.data.materials.new("plain"); m.use_nodes = True; b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*lin(hexa), 1); b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal
    if glow:
        b.inputs["Emission Color"].default_value = (*lin(glow), 1); b.inputs["Emission Strength"].default_value = 1
    return m


def block(lo, hi, mat):
    me = bpy.data.meshes.new("block"); bm = box([b - a for a, b in zip(lo, hi)], at=[(a + b) / 2 for a, b in zip(lo, hi)])
    bmesh.ops.transform(bm, matrix=GM, verts=bm.verts); bm.to_mesh(me); bm.free(); me.materials.append(mat)
    o = bpy.data.objects.new("block", me); bpy.context.scene.collection.objects.link(o); return o


def label(text, at, size=0.3, col=(0.95, 0.95, 0.95, 1)):
    c = bpy.data.curves.new("label", "FONT"); c.body = text; c.size = size; c.align_x = "CENTER"
    o = bpy.data.objects.new("label", c); bpy.context.scene.collection.objects.link(o); o.location = G3 @ Vector(at)
    m = bpy.data.materials.new("label"); m.use_nodes = True; b = m.node_tree.nodes["Principled BSDF"]; b.inputs["Base Color"].default_value = col; b.inputs["Emission Color"].default_value = col; b.inputs["Emission Strength"].default_value = 0.4; c.materials.append(m)
    return o


def light(s, theme=None):
    key, sky, ground = (theme["keyLight"], theme["sky"], theme["ground"]) if theme else ("#FFF2D6", "#D6ECFF", "#6E8A72")
    w = bpy.data.worlds.new("w"); s.world = w; w.use_nodes = True; nt = w.node_tree; bg = nt.nodes.get("Background") or nt.nodes.new("ShaderNodeBackground")

    class WN(N):
        def __init__(self, t): self.t = t
    wn = WN(nt); _, _, up = wn.xyz(nt.nodes.new("ShaderNodeTexCoord").outputs["Generated"])
    soft = wn.mix(wn.step(up, -0.25, 0.6), tuple(0.5 * a + 0.1 for a in lin(ground)), tuple(0.6 * a + 0.3 for a in lin(sky)))
    lp = nt.nodes.new("ShaderNodeLightPath"); nt.links.new(wn.mix(lp.outputs[0], soft, lin(sky)), bg.inputs[0]); bg.inputs[1].default_value = 0.8
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); s.collection.objects.link(sun)
    sun.data.energy = 3.0; sun.data.angle = 0.06; sun.data.color = lin(key); sun.rotation_euler = (G3 @ Vector((9, 16, 12))).to_track_quat("Z", "Y").to_euler()


def shoot(s, A, cam, out):
    tx, ty, tz, dist, pitch, yaw = cam
    c = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); s.collection.objects.link(c); s.camera = c
    c.data.sensor_fit = "VERTICAL"; c.data.angle = math.radians(float(A.get("fov", 35))); c.data.clip_end = 500
    P, Y = math.radians(pitch), math.radians(yaw); d = Vector((math.cos(P) * math.sin(Y), math.sin(P), math.cos(P) * math.cos(Y)))
    c.location = G3 @ (Vector((tx, ty, tz)) + d * dist); c.rotation_euler = (G3 @ d).to_track_quat("Z", "Y").to_euler()
    s.render.image_settings.file_format = "PNG"; s.render.filepath = out; bpy.ops.render.render(write_still=True); print("RENDERED", out)
