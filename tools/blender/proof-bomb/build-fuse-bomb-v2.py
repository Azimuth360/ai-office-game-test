"""FUSE RIOT V2 proof-of-life: hero bomb (tier 1 standard look) built headless in Blender 5.0.1.
Units: 1 unit = 1 m. Blender Z-up; glTF export converts to Y-up. Origin at the bomb centre projected to the ground (z=0).
Colours from V1 src/art/bombs.js tier1: body #1C2338, accent #C99A4A, glow #FFE169, fuse #3B2A22. V1 radius 0.32 m.
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector

OUT = sys.argv[sys.argv.index("--") + 1]
R = 0.32

def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def hexcol(h):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4)) + (1.0,)

def material(name, color, metallic, roughness, emission=None, emission_strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hexcol(color)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission:
        bsdf.inputs["Emission Color"].default_value = hexcol(emission)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    m.diffuse_color = hexcol(color)
    return m

def link(obj, mat, smooth=True):
    obj.data.materials.append(mat)
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    return obj

def bevel(obj, width, segments=3):
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)
    mod.harden_normals = False

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
scene.unit_settings.scale_length = 1.0

root = bpy.data.objects.new("fuse_bomb_v2", None)
root.empty_display_type = "PLAIN_AXES"
scene.collection.objects.link(root)

mat_body = material("M_Bomb_Body", "#1C2338", 0.35, 0.38)
mat_brass = material("M_Bomb_Brass", "#C99A4A", 1.0, 0.28)
mat_fuse = material("M_Bomb_Fuse", "#3B2A22", 0.0, 0.85)
mat_spark = material("M_Bomb_Spark", "#FFE169", 0.0, 0.4, emission="#FFE169", emission_strength=6.0)

CZ = R  # body centre height so the bomb rests on z = 0

# Body
bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=R, location=(0, 0, CZ))
body = bpy.context.active_object
body.name = "bomb_body"
link(body, mat_body)

# Brass equator band (slightly proud of the body)
bpy.ops.mesh.primitive_torus_add(major_radius=R * 0.985, minor_radius=R * 0.07, major_segments=48, minor_segments=16, location=(0, 0, CZ))
band = bpy.context.active_object
band.name = "bomb_band"
link(band, mat_brass)

# Collar on top, bevelled
collar_h = R * 0.22
collar_z = CZ + R * 0.93
bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=R * 0.46, radius2=R * 0.34, depth=collar_h, location=(0, 0, collar_z))
collar = bpy.context.active_object
collar.name = "bomb_collar"
bevel(collar, R * 0.035, 3)
link(collar, mat_brass)

# Fuse: curved tube from the collar up and over to the side
curve = bpy.data.curves.new("bomb_fuse_curve", "CURVE")
curve.dimensions = "3D"
curve.resolution_u = 12
curve.bevel_depth = R * 0.055
curve.bevel_resolution = 4
curve.use_fill_caps = True
spline = curve.splines.new("BEZIER")
pts = [(0, 0, collar_z + collar_h * 0.4), (0, 0, CZ + R * 1.22), (R * 0.28, 0, CZ + R * 1.40), (R * 0.58, 0, CZ + R * 1.30)]
spline.bezier_points.add(len(pts) - 1)
for bp, p in zip(spline.bezier_points, pts):
    bp.co = Vector(p)
    bp.handle_left_type = "AUTO"
    bp.handle_right_type = "AUTO"
fuse = bpy.data.objects.new("bomb_fuse", curve)
scene.collection.objects.link(fuse)
bpy.context.view_layer.objects.active = fuse
fuse.select_set(True)
bpy.ops.object.convert(target="MESH")
fuse = bpy.context.active_object
fuse.name = "bomb_fuse"
link(fuse, mat_fuse)

# Spark at the fuse tip
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=R * 0.12, location=(R * 0.60, 0, CZ + R * 1.29))
spark = bpy.context.active_object
spark.name = "bomb_spark"
link(spark, mat_spark)

# Four brass rivets around the band
for i in range(4):
    a = math.radians(45 + 90 * i)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=R * 0.085,
        location=(math.cos(a) * R * 1.0, math.sin(a) * R * 1.0, CZ))
    riv = bpy.context.active_object
    riv.name = f"bomb_rivet_{i + 1}"
    link(riv, mat_brass)

for o in list(scene.collection.objects):
    if o is not root:
        o.parent = root

# Apply modifiers so the saved .blend and the export agree
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
for o in list(scene.collection.objects):
    if o.type == "MESH" and o.modifiers:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        old = o.data
        o.modifiers.clear()
        o.data = me

blend = os.path.join(OUT, "fuse-bomb-v2.blend")
glb = os.path.join(OUT, "fuse-bomb-v2.raw.glb")
bpy.ops.wm.save_as_mainfile(filepath=blend)
bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", export_yup=True, export_apply=True,
                          export_materials="EXPORT", export_normals=True, export_texcoords=True)

tris = 0
for o in scene.collection.objects:
    if o.type == "MESH":
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
        print(f"PART {o.name} verts={len(o.data.vertices)} tris={len(o.data.loop_triangles)} mats={[m.name for m in o.data.materials]}")
print(f"TOTAL_TRIS {tris}")
print("WROTE", blend, glb)
