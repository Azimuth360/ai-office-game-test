"""Independent contract check: reads the GLB bytes, not Blender. python3 check-glb.py DIR -> table + check.json, exit 1 on any failure."""
import json, os, re, struct, sys, hashlib
import numpy as np
D = sys.argv[1]
B = lambda t: [f"SM_Bomb_Tier{t}", f"SM_Bomb_Tier{t}_Body", "pivot_fuse", f"SM_Bomb_Tier{t}_Fuse", "pivot_spark", f"SM_Bomb_Tier{t}_Spark", "pivot_remote", f"SM_Bomb_Tier{t}_Remote"]
JO = ["fr_char_root", "pivot_body", "pivot_head", "pivot_pack", "pivot_arm_L", "pivot_arm_R", "pivot_carry_anchor", "pivot_fx_crown"]
SPEC = {  # nodes, triangle cap per file or mesh, bounding box size of a mesh (None = measured only)
    "bomb-tier1": (B(1), 900), "bomb-tier2": (B(2), 900), "bomb-tier3": (B(3), 900),
    "mossgear-floor": (["SM_Mossgear_Floor"], 64), "mossgear-wall": (["SM_Mossgear_Wall"], 300),
    "crate": (["SM_Crate_Wood", "SM_Crate_Wood_Dmg1"], 300), "mossgear-pillar": (["SM_Mossgear_Pillar"], 600),
    "tuggs": (["SKEL_Fizzwick", "SK_Tuggs", *JO], 6000)}
WANT = {"SM_Mossgear_Floor": ((0, 0, 0), (2, .1, 2)), "SM_Mossgear_Wall": ((0, 0, 0), (2, 1.5, 2)), "SM_Crate_Wood": ((-.5,) * 3, (.5,) * 3),
        "SM_Crate_Wood_Dmg1": ((-.5,) * 3, (.5,) * 3), "SM_Mossgear_Pillar": ((-.4, -1.5, -.4), (.4, 1.5, .4)), "SK_Tuggs": ((-.42, 0, None), (.42, 1, None)),
        **{f"SM_Bomb_Tier{t}_Body": ((None, -r, None), (None, None, None)) for t, r in ((1, .32), (2, .5), (3, .75))}}
VJ = {"pivot_head": (0, .64, 0), "pivot_pack": (0, .55, -.27052), "pivot_arm_L": (.36774, .45, 0), "pivot_arm_R": (-.36774, .45, 0), "pivot_carry_anchor": (0, 1.3, 0), "pivot_fx_crown": (0, 1.35, 0)}
DT = {5120: "i1", 5121: "u1", 5122: "i2", 5123: "u2", 5125: "u4", 5126: "f4"}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def load(p):
    b = open(p, "rb").read()
    assert b[:4] == b"glTF" and struct.unpack("<I", b[4:8])[0] == 2 and struct.unpack("<I", b[8:12])[0] == len(b)
    n = struct.unpack("<I", b[12:16])[0]
    return json.loads(b[20:20 + n]), b[28 + n:], b


def acc(g, bin_, i):
    a = g["accessors"][i]; v = g["bufferViews"][a["bufferView"]]
    dt = np.dtype("<" + DT[a["componentType"]]); c = NC[a["type"]]; st = v.get("byteStride") or dt.itemsize * c
    o = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    r = np.lib.stride_tricks.as_strided(np.frombuffer(bin_, np.uint8)[o:], (a["count"], dt.itemsize * c), (st, 1)).copy().view(dt).reshape(a["count"], c)
    return r.astype(float) / np.iinfo(dt).max if a.get("normalized") else r


def soup(g, b, prim):
    p = acc(g, b, prim["attributes"]["POSITION"]); ix = acc(g, b, prim["indices"]).ravel()
    t = p[ix].reshape(-1, 9).round(5); return t[np.lexsort(t.T)]


def dims(d, mime):
    if mime == "image/png": return struct.unpack(">II", d[16:24])
    k = d[12:16]
    if k == b"VP8L":
        x = struct.unpack("<I", d[21:25])[0]; return (x & 0x3FFF) + 1, ((x >> 14) & 0x3FFF) + 1
    if k == b"VP8X": return 1 + int.from_bytes(d[24:27], "little"), 1 + int.from_bytes(d[27:30], "little")
    return struct.unpack("<HH", d[26:30])


fails, report = [], {}
for stem, (names, cap) in SPEC.items():
    def need(ok, what):
        if not ok: fails.append(f"{stem}: {what}")
    g, bn, raw = load(f"{D}/{stem}.web.glb"); g0, bn0, _ = load(f"{D}/{stem}.raw.glb")
    nn = [n.get("name", "") for n in g["nodes"]]
    need(sorted(nn) == sorted(names), f"nodes {nn}"); need(len(set(nn)) == len(nn), "names not unique")
    need(all(re.fullmatch(r"[A-Za-z0-9_]+", x) for x in nn + [m["name"] for m in g["materials"]]), "illegal characters")
    need(sorted(nn) == sorted(n.get("name", "") for n in g0["nodes"]), "a node was lost between raw and web")
    need('"uri"' not in json.dumps(g), "has a uri")
    ext = set(g.get("extensionsUsed", [])) | set(g.get("extensionsRequired", []))
    need(ext <= {"EXT_texture_webp"}, f"extensions {ext}")
    need(all(np.allclose(n.get("scale", [1] * 3), 1, atol=1e-6) and np.allclose(np.abs(n.get("rotation", [0, 0, 0, 1])), [0, 0, 0, 1], atol=1e-6) and "matrix" not in n for n in g["nodes"]), "a node has scale or rotation")
    need(len(g["materials"]) == 1, "more than one material")
    m = g["materials"][0]
    need({"normalTexture", "occlusionTexture", "pbrMetallicRoughness"} <= set(m) and "baseColorTexture" in m["pbrMetallicRoughness"] and "metallicRoughnessTexture" in m["pbrMetallicRoughness"], "a texture slot is empty")
    need(m.get("occlusionTexture", {}).get("index") == m["pbrMetallicRoughness"].get("metallicRoughnessTexture", {}).get("index"), "occlusion and roughness do not share a texture")
    tx = []
    for im in g["images"]:
        v = g["bufferViews"][im["bufferView"]]; d = bn[v.get("byteOffset", 0):][:v["byteLength"]]
        w, h = dims(d, im["mimeType"]); w &= 0x3FFF; h &= 0x3FFF
        need(im["mimeType"] == "image/webp" and w <= 1024 and h <= 1024, f"image {im}"); tx.append(f"{im.get('name','?')} {w}x{h} {len(d)//1024} KB")
    par = {c: i for i, n in enumerate(g["nodes"]) for c in n.get("children", [])}
    def world(i):
        t = np.zeros(3)
        while i is not None: t += g["nodes"][i].get("translation", [0, 0, 0]); i = par.get(i)
        return t
    meshes, lo, hi, total = {}, np.full(3, 1e9), np.full(3, -1e9), 0
    raw_by = {n["name"]: n["mesh"] for n in g0["nodes"] if "mesh" in n}
    for i, n in enumerate(g["nodes"]):
        if "mesh" not in n: continue
        me = g["meshes"][n["mesh"]]; need(len(me["primitives"]) == 1, "more than one primitive"); need(me["name"] == n["name"], f"mesh name {me['name']}")
        pr = me["primitives"][0]; p = acc(g, bn, pr["attributes"]["POSITION"]).astype(float); t = g["accessors"][pr["indices"]]["count"] // 3; total += t
        need({"POSITION", "NORMAL", "TEXCOORD_0"} <= set(pr["attributes"]), f"attributes {list(pr['attributes'])}")
        q = soup(g, bn, pr); q0 = soup(g0, bn0, g0["meshes"][raw_by[n["name"]]]["primitives"][0])
        need(q.shape == q0.shape and np.abs(q - q0).max() < 1e-5, f"{n['name']}: geometry changed after export")
        l, h = p.min(0), p.max(0)
        if n["name"] in WANT:
            need(all(w is None or abs(w - v) < 5e-4 for w, v in zip(WANT[n["name"]][0] + WANT[n["name"]][1], [*l, *h])), f"{n['name']} box {l} {h}")
        o = np.zeros(3) if "skin" in n else world(i)
        lo, hi = np.minimum(lo, l + o), np.maximum(hi, h + o)
        meshes[n["name"]] = dict(tris=t, verts=len(p), min=l.round(4).tolist(), max=h.round(4).tolist())
        if stem == "crate": need(t <= cap, f"{n['name']} {t} triangles")
        if stem == "tuggs":
            c = acc(g, bn, pr["attributes"]["COLOR_0"]); w = acc(g, bn, pr["attributes"]["WEIGHTS_0"]); j = acc(g, bn, pr["attributes"]["JOINTS_0"])
            need(set(map(tuple, c[:, :3].round(3))) == {(1., 0., 0.), (0., 1., 0.), (0., 0., 1.)}, "mask is not pure red, green, blue")
            need(np.allclose(w.max(1), 1) and np.allclose(w.sum(1), 1), "a vertex follows more than one joint")
            sk = g["skins"][0]; jn = [g["nodes"][k]["name"] for k in sk["joints"]]; need(sorted(jn) == sorted(JO), f"joints {jn}")
            used = {jn[k] for k in np.unique(j[np.arange(len(j)), w.argmax(1)])}; report.setdefault("tuggs_joints_with_vertices", sorted(used))
            need(used == {"pivot_body", "pivot_head", "pivot_pack", "pivot_arm_L", "pivot_arm_R"}, f"used joints {used}")
            for k, v in VJ.items(): need(np.allclose(world(nn.index(k)), v, atol=1e-5), f"{k} at {world(nn.index(k))}")
    if stem != "crate": need(total <= cap, f"{total} triangles over {cap}")
    kb = len(raw) / 1024; need(kb <= 8192, "over 8 MB")
    val = open(f"{D}/logs/{stem}.validate.txt").read()
    report[stem] = dict(tris=total, cap=cap, kb=round(kb, 1), raw_kb=round(os.path.getsize(f"{D}/{stem}.raw.glb") / 1024, 1), min=lo.round(4).tolist(), max=hi.round(4).tolist(), nodes=nn,
                        pivots={x: world(i).round(4).tolist() for i, x in enumerate(nn) if x.startswith("pivot") or x == "fr_char_root"}, meshes=meshes, materials=[m["name"]], extensions=sorted(ext), textures=tx,
                        sha256=hashlib.sha256(raw).hexdigest(), validator_error="ERROR" in val.upper().replace("NO ERRORS", "").replace("0 ERROR", ""))
    print(f"{stem:16} tris {total:5}/{cap:<5} {kb:7.0f} KB  size {np.round(hi-lo,3).tolist()}  nodes {len(nn)}  {sorted(ext)}")
json.dump(report, open(f"{D}/check.json", "w"), indent=1)
print("FAILURES", len(fails)); [print(" -", f) for f in fails]
sys.exit(bool(fails))
