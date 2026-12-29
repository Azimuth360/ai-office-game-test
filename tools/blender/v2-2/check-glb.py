"""V2-2 contract check: reads the GLB bytes, not Blender. python3 check-glb.py DIR -> table + check.json, exit 1 on any failure."""
import json, os, re, struct, sys, hashlib
import numpy as np
D = sys.argv[1]; HERE = os.path.dirname(os.path.abspath(__file__)); V1 = json.load(open(f"{HERE}/v1.json"))
JO = ["fr_char_root", "pivot_body", "pivot_head", "pivot_pack", "pivot_arm_L", "pivot_arm_R", "pivot_carry_anchor", "pivot_fx_crown"]
R, G, K, U = (1., 0., 0.), (0., 1., 0.), (0., 0., 0.), (0., 0., 1.)
DT = {5120: "i1", 5121: "u1", 5122: "i2", 5123: "u2", 5125: "u4", 5126: "f4"}; NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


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
    return tuple(v & 0x3FFF for v in struct.unpack("<HH", d[26:30]))


def boss_nodes(bid):
    """name -> (parent, position) with V1's own numbers."""
    T, src = bid.capitalize(), {n["name"].split(":", 2)[2]: n for n in V1["bosses"][bid]["nodes"] if n["name"].count(":") >= 2}
    out = {f"BOSS_{T}": (None, [0, 0, 0]), "pivot_boss": (f"BOSS_{T}", [0, 0, 0])}
    for i in (1, 2, 3):
        st, ex = f"pivot_stage_{i}", f"pivot_exposed_{i}"; out[st] = ("pivot_boss", [0, 0, 0]); out[ex] = (st, [0, 0, 0])
        for q in ("Body", "EyeOpen", "EyeClosed"): out[f"SM_{T}_S{i}_{q}"] = (st, [0, 0, 0])
        out[f"SM_{T}_S{i}_Cap"] = (st, src[f"{'cap' if bid == 'overwick' else 'crown'}:{i}"]["position"]); out[f"SM_{T}_S{i}_HoverCap"] = (ex, src[f"hoverCap:{i}"]["position"])
        for a, b in ((("", "flame"),) if bid == "overwick" else (("_A", "flameA"), ("_B", "flameB"))): out[f"pivot_flame{a}_{i}"] = (ex, src[f"{b}:{i}"]["position"])
    return out


fails, report = [], {}
for stem in ("pipla", "mox", "dob", "fenn", "gildy", "overwick", "grandwick"):
    boss = stem in V1["bosses"]; T = stem.capitalize(); lim = 2048 if boss else 1024
    def need(ok, what):
        if not ok: fails.append(f"{stem}: {what}")
    g, bn, raw = load(f"{D}/{stem}.web.glb"); g0, bn0, raw0 = load(f"{D}/{stem}.raw.glb")
    if boss: want = boss_nodes(stem)
    else:
        J = V1["characters"][stem]["joints"]
        want = {"SKEL_Fizzwick": (None, [0, 0, 0]), f"SK_{T}": ("SKEL_Fizzwick", [0, 0, 0]), **{j: ("SKEL_Fizzwick" if j == "fr_char_root" else "fr_char_root" if j in ("pivot_body", "pivot_carry_anchor", "pivot_fx_crown") else "pivot_body", J[j]) for j in JO}}
        if stem == "dob": want["SM_Dob_Canopy"] = ("pivot_head", [0, 0, 0])
    worst = 0.0
    for gg, tag in ((g, "web"), (g0, "raw")):
        nn = [n.get("name", "") for n in gg["nodes"]]
        need(sorted(nn) == sorted(want), f"{tag} nodes {set(nn) ^ set(want)}"); need(len(set(nn)) == len(nn), f"{tag} names not unique")
        par = {c: i for i, n in enumerate(gg["nodes"]) for c in n.get("children", [])}
        for i, n in enumerate(gg["nodes"]):
            p, pos = want.get(n["name"], (None, [0, 0, 0])); got = nn[par[i]] if i in par else None
            need(got == p, f"{tag} {n['name']} hangs on {got}, not {p}")
            e = np.abs(np.array(n.get("translation", [0, 0, 0])) - pos).max(); worst = max(worst, e); need(e < 1e-6, f"{tag} {n['name']} is {e * 1000:.5f} mm off V1")
            need(np.allclose(n.get("scale", [1] * 3), 1, atol=1e-6) and np.allclose(np.abs(n.get("rotation", [0, 0, 0, 1])), [0, 0, 0, 1], atol=1e-6) and "matrix" not in n, f"{tag} {n['name']} has scale or rotation")
        need(all(re.fullmatch(r"[A-Za-z0-9_]+", x) for x in nn + [m["name"] for m in gg["materials"]]), f"{tag} illegal characters")
        need('"uri"' not in json.dumps(gg), f"{tag} has a uri"); need([m["name"] for m in gg["materials"]] == [f"M_{T}"], f"{tag} materials"); need(not gg.get("animations") and not gg.get("cameras"), f"{tag} extras")
    ext = set(g.get("extensionsUsed", [])) | set(g.get("extensionsRequired", [])); need(ext == {"EXT_texture_webp"}, f"extensions {ext}"); need(not g0.get("extensionsUsed"), f"raw extensions {g0.get('extensionsUsed')}")
    m = g["materials"][0]; pbr = m["pbrMetallicRoughness"]
    need({"normalTexture", "occlusionTexture"} <= set(m) and {"baseColorTexture", "metallicRoughnessTexture"} <= set(pbr), "a texture slot is empty")
    need(m["occlusionTexture"]["index"] == pbr["metallicRoughnessTexture"]["index"], "occlusion and roughness do not share a texture"); need("doubleSided" not in m or not m["doubleSided"], "double sided")
    tx, gpu = [], 0
    for im in g["images"]:
        v = g["bufferViews"][im["bufferView"]]; d = bn[v.get("byteOffset", 0):][:v["byteLength"]]; w, h = dims(d, im["mimeType"])
        need(im["mimeType"] == "image/webp" and w == h == lim, f"image {im['name']} {w}x{h}"); tx.append(f"{im['name']} {w}x{h} {len(d) // 1024} KB"); gpu += w * h * 4 * 4 / 3
    raw_by = {n["name"]: n["mesh"] for n in g0["nodes"] if "mesh" in n}; meshes, masks = {}, {}
    for n in g["nodes"]:
        if "mesh" not in n: continue
        me = g["meshes"][n["mesh"]]; nm = n["name"]; need(len(me["primitives"]) == 1, f"{nm} more than one primitive")
        need(me["name"] == nm or nm.endswith("_HoverCap") and me["name"] == nm.replace("Hover", ""), f"{nm} mesh name {me['name']}")
        pr = me["primitives"][0]; p = acc(g, bn, pr["attributes"]["POSITION"]).astype(float); t = g["accessors"][pr["indices"]]["count"] // 3
        q, q0 = soup(g, bn, pr), soup(g0, bn0, g0["meshes"][raw_by[nm]]["primitives"][0]); need(q.shape == q0.shape and np.abs(q - q0).max() < 1e-5, f"{nm}: geometry changed after export")
        nr = acc(g, bn, pr["attributes"]["NORMAL"]); need(np.allclose(np.linalg.norm(nr, axis=1), 1, atol=1e-3), f"{nm} bad normals"); uv = acc(g, bn, pr["attributes"]["TEXCOORD_0"]); need(uv.min() > -1e-4 and uv.max() < 1.0001, f"{nm} uv outside 0..1")
        ids = acc(g, bn, pr["indices"]).ravel().reshape(-1, 3); area = np.linalg.norm(np.cross(p[ids[:, 1]] - p[ids[:, 0]], p[ids[:, 2]] - p[ids[:, 0]]), axis=1); need((area < 1e-12).sum() == 0, f"{nm} {(area < 1e-12).sum()} empty triangles")
        meshes[nm] = dict(tris=t, verts=len(p), min=p.min(0).round(4).tolist(), max=p.max(0).round(4).tolist())
        if boss: need("COLOR_0" not in pr["attributes"], f"{nm} has a mask")
        else:
            c = acc(g, bn, pr["attributes"]["COLOR_0"])[:, :3].round(3); cols = [tuple(x) for x in c]; masks[nm] = {k: cols.count(v) for k, v in (("red", R), ("green", G), ("black", K), ("blue", U))}
            need(sum(masks[nm].values()) == len(cols), f"{nm} mask is not pure")
    if not boss:
        i = [n["name"] for n in g["nodes"]].index(f"SK_{T}"); pr = g["meshes"][g["nodes"][i]["mesh"]]["primitives"][0]
        w, j = acc(g, bn, pr["attributes"]["WEIGHTS_0"]), acc(g, bn, pr["attributes"]["JOINTS_0"]); need(np.allclose(w.max(1), 1) and np.allclose(w.sum(1), 1), "a vertex follows more than one joint")
        jn = [g["nodes"][k]["name"] for k in g["skins"][0]["joints"]]; need(len(g["skins"]) == 1 and sorted(jn) == sorted(JO), f"joints {jn}")
        used = {jn[k] for k in np.unique(j[np.arange(len(j)), w.argmax(1)])}; need(used == {"pivot_body", "pivot_pack", "pivot_arm_L", "pivot_arm_R"} | (set() if stem == "dob" else {"pivot_head"}), f"used joints {used}")
        total = sum(x["tris"] for x in meshes.values()); need(total <= 6000, f"{total} triangles"); black = sum(x["black"] for x in masks.values()); need((black > 0) == (len(V1["characters"][stem]["tones"]) == 3), f"{black} black vertices")
        lo = np.array(meshes[f"SK_{T}"]["min"]); hi = np.array(meshes[f"SK_{T}"]["max"])
        if stem == "dob": lo, hi = np.minimum(lo, np.array(meshes["SM_Dob_Canopy"]["min"]) + J["pivot_head"]), np.maximum(hi, np.array(meshes["SM_Dob_Canopy"]["max"]) + J["pivot_head"])
        s = V1["characters"][stem]["size"]; need(abs(hi[0] - lo[0] - s["x"]) < 0.02 * s["x"] and abs(hi[1] - s["y"]) < 0.02 * s["y"] and abs(lo[1]) < 0.002, f"size {lo} {hi}")
        vis = [total]
    else:
        vis = []; src = {n["name"].split(":", 2)[2]: n for n in V1["bosses"][stem]["nodes"] if "box" in n}; lo, hi = np.full(3, 9.), np.full(3, -9.)
        for i in (1, 2, 3):
            M = {q: meshes[f"SM_{T}_S{i}_{q}"] for q in ("Body", "EyeOpen", "EyeClosed", "Cap", "HoverCap")}
            vis.append(M["Body"]["tris"] + max(M["EyeOpen"]["tris"], M["EyeClosed"]["tris"]) + M["Cap"]["tris"]); need(vis[-1] <= 15000, f"stage {i} {vis[-1]} triangles")
            top = M["Cap"]["max"][1] + V1["bosses"][stem]["stageTops"][i - 1]; hw = V1["bosses"][stem]["stageHeights"][i - 1]; need(abs(top - hw) < 0.02 * hw, f"stage {i} height {top}")
            b1, b2 = src[f"body:{i}"]["box"], M["Body"]; w1, w2 = b1["max"][0] - b1["min"][0], b2["max"][0] - b2["min"][0]; need(abs(w1 - w2) < 0.02 * w1, f"stage {i} width {w2} V1 {w1}")
            lo, hi = np.minimum(lo, b2["min"]), np.maximum(hi, [b2["max"][0], top, b2["max"][2]])
        total = sum(v["tris"] for k, v in meshes.items() if not k.endswith("HoverCap"))
    need(len(raw) <= 8388608, "over MAX_GLB_BYTES")
    val = {k: open(f"{D}/logs/{stem}{k}.validate.txt").read() for k in ("", ".raw")}
    for k, v in val.items(): need(" ERROR" in v and re.search(r"ERROR\s*─*\s*info: No errors found", v) is not None, f"validator{k}: errors or no report")
    report[stem] = dict(tris=total, visible=vis, bytes=len(raw), raw_bytes=len(raw0), min=lo.round(4).tolist(), max=hi.round(4).tolist(), meshes=meshes, masks=masks, material=f"M_{T}", textures=tx, gpu_mb=round(gpu / 1048576, 1), pivot_error_mm=worst * 1000,
                        nodes={k: [p, np.round(np.array(v, float), 6).tolist()] for k, (p, v) in want.items()}, sha256=hashlib.sha256(raw).hexdigest(), raw_sha256=hashlib.sha256(raw0).hexdigest(), extensions=sorted(ext))
    print(f"{stem:10} tris {vis} {len(raw):8} B  raw {len(raw0):9} B  size {np.round(hi - lo, 3).tolist()}  pivots off by {worst * 1000:.6f} mm  gpu {gpu / 1048576:.1f} MB")
json.dump(report, open(f"{D}/check.json", "w"), indent=1)
print("TOTAL web bytes", sum(r["bytes"] for r in report.values()), "FAILURES", len(fails)); [print(" -", f) for f in fails]
sys.exit(bool(fails))
