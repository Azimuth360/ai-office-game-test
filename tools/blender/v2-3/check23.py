"""V2-3 contract check: reads the GLB bytes, not Blender. python3 check23.py DIR [assets/v2 of the repo] -> table + check.json, exit 1 on any failure."""
import glob, hashlib, json, math, os, re, struct, sys
import numpy as np
D = sys.argv[1]; REPO = sys.argv[2] if len(sys.argv) > 2 else None; HERE = os.path.dirname(os.path.abspath(__file__)); V1 = json.load(open(f"{HERE}/v1.json"))
DT = {5120: "i1", 5121: "u1", 5122: "i2", 5123: "u2", 5125: "u4", 5126: "f4"}; NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
def load(p):
    b = open(p, "rb").read(); assert b[:4] == b"glTF" and struct.unpack("<II", b[4:12]) == (2, len(b)); n = struct.unpack("<I", b[12:16])[0]; return json.loads(b[20:20 + n]), b[28 + n:], b
def acc(g, bin_, i):
    a = g["accessors"][i]; v = g["bufferViews"][a["bufferView"]]; dt = np.dtype("<" + DT[a["componentType"]]); c = NC[a["type"]]; st = v.get("byteStride") or dt.itemsize * c; o = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.lib.stride_tricks.as_strided(np.frombuffer(bin_, np.uint8)[o:], (a["count"], dt.itemsize * c), (st, 1)).copy().view(dt).reshape(a["count"], c)
def soup(g, b, pr):
    p = np.concatenate([acc(g, b, pr["attributes"][k]) for k in ("POSITION", "NORMAL", "TEXCOORD_0")], 1); t = p[acc(g, b, pr["indices"]).ravel()].reshape(-1, 24).round(5); return t[np.lexsort(t.T)]
def dims(d, mime):
    if mime == "image/png": return struct.unpack(">II", d[16:24])
    k = d[12:16]
    if k == b"VP8L": x = struct.unpack("<I", d[21:25])[0]; return (x & 0x3FFF) + 1, ((x >> 14) & 0x3FFF) + 1
    if k == b"VP8X": return 1 + int.from_bytes(d[24:27], "little"), 1 + int.from_bytes(d[27:30], "little")
    return tuple(v & 0x3FFF for v in struct.unpack("<HH", d[26:30]))
def images(g, bn): return [(i["name"], i["mimeType"], dims(bn[(v := g["bufferViews"][i["bufferView"]]).get("byteOffset", 0):][:v["byteLength"]], i["mimeType"])) for i in g.get("images", [])]
gpu = lambda ims: sum(w * h * 4 * 4 / 3 for _, _, (w, h) in ims)
fails, rep, total_gpu, total_b = [], {}, 0, 0
AR = [a for a in V1["arenas"] if a != "mossgear"]
for stem in [f"{a}-{k}" for a in AR for k in ("kit", "backdrop")] + ["kilnmaw", "props"]:
    def need(ok, what):
        if not ok: fails.append(f"{stem}: {what}")
    g, bn, raw = load(f"{D}/{stem}.web.glb"); g0, bn0, raw0 = load(f"{D}/{stem}.raw.glb"); aid = stem.split("-")[0]; N = aid.capitalize()
    need(g.get("extensionsUsed") == ["EXT_texture_webp"] and not g0.get("extensionsUsed"), f"extensions {g.get('extensionsUsed')} {g0.get('extensionsUsed')}")
    need(b'"uri"' not in raw[:struct.unpack("<I", raw[12:16])[0] + 20], "uri"); need(len(raw) <= 8388608, "over MAX_GLB_BYTES"); need(len(g["materials"]) == 1, "one material")
    mt = g["materials"][0]; need("emissiveTexture" not in mt and not any(mt.get("emissiveFactor", [0])) and mt.get("alphaMode", "OPAQUE") == "OPAQUE", "glow or alpha"); need(re.fullmatch(r"\w+", mt["name"]) is not None, "material name")
    names = [n["name"] for n in g["nodes"]]; need(len(set(names)) == len(names) and all(re.fullmatch(r"\w+", n) for n in names), "node names")
    ims = images(g, bn); need(len(ims) == 3 and all(m == "image/webp" for _, m, _ in ims), "three webp textures")
    want = {"kilnmaw": (2048, 2048, 1024), "props": (1024, 512, 512)}.get(stem, (1024, 1024, 1024) if stem.endswith("kit") else (1024, 512, 512)); got = {n.rsplit("_", 1)[1]: s for n, _, s in ims}
    need([got.get(k) for k in ("BC", "N", "ORM")] == [(w, w) for w in want], f"texture sizes {got}")
    par = {c: i for i, n in enumerate(g["nodes"]) for c in n.get("children", [])}
    def origin(i): p = np.array(g["nodes"][i].get("translation", [0, 0, 0]), float); need(not any(k in g["nodes"][i] for k in ("rotation", "scale", "matrix")), "node with rotation or scale"); return p + (origin(par[i]) if i in par else 0)
    R = {}; mb = {m["name"]: m for m in g0["meshes"]}
    for i, n in enumerate(g["nodes"]):
        if "mesh" not in n: continue
        m = g["meshes"][n["mesh"]]; need(len(m["primitives"]) == 1, "one primitive"); pr = m["primitives"][0]; need(set(pr["attributes"]) == {"POSITION", "NORMAL", "TEXCOORD_0"}, f"attributes {set(pr['attributes'])}")
        q = acc(g, bn, pr["attributes"]["POSITION"]); R[n["name"]] = dict(p=q.astype(float), o=origin(i), tris=g["accessors"][pr["indices"]]["count"] // 3, mesh=n["mesh"], parent=g["nodes"][par[i]]["name"] if i in par else None)
        need(np.array_equal(soup(g, bn, pr), soup(g0, bn0, mb[m["name"]]["primitives"][0])), f"{n['name']} geometry changed by the chain")
    box = lambda n: (R[n]["p"].min(0), R[n]["p"].max(0)); near = lambda a, b, t: np.all(np.abs(np.array(a) - np.array(b)) <= t); extra = {}
    if stem.endswith("kit"):
        need(set(R) == {f"SM_{N}_{q}" for q in ("Floor", "Wall", "Pillar")}, f"meshes {set(R)}"); P = (2, 1.5, .6) if aid == "cinderkettle" else (.8, 1.5, .8)
        for q, lo, hi, cap in (("Floor", (0, 0, 0), (2, .1, 2), 64), ("Wall", (0, 0, 0), (2, 1.5, 2), 300), ("Pillar", [-v / 2 for v in P], [v / 2 for v in P], 600)):
            a, b = box(f"SM_{N}_{q}"); dev = max(np.abs(a - lo).max(), np.abs(b - hi).max()); out_ = max((np.array(lo) - a).max(), (b - hi).max()); extra[q] = f"bounds off by {dev * 1000:.1f} mm, outwards {max(out_, 0) * 1000:.1f} mm"; need(dev <= .02 and R[f"SM_{N}_{q}"]["tris"] <= cap, f"{q} {dev} {R[f'SM_{N}_{q}']['tris']}"); need(near(R[f"SM_{N}_{q}"]["o"], 0, 1e-6), "origin")
    elif stem.endswith("backdrop"):
        need(set(R) == {f"SM_{N}_Backdrop_{q}" for q in ("Far", "Left", "Right", "Move")}, f"meshes {set(R)}"); a = V1["arenas"][aid]; lo, hi = [np.array([a[k][c] for c in "xyz"]) for k in ("min", "max")]; m = R[f"SM_{N}_Backdrop_Move"]; need(m["parent"] == "pivot_move", "pivot")
        bad = 0; gap = 9
        for q, r in R.items():
            for t in (np.radians(np.arange(0, 360, 5)) if q.endswith("Move") else [0]):
                c, s = math.cos(t), math.sin(t); v = r["p"] @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]]) + r["o"]; bad += int(((v[:, 0] > lo[0]) & (v[:, 0] < hi[0]) & (v[:, 2] > lo[2]) & (v[:, 2] < hi[2]) & (v[:, 1] > lo[1])).sum() + (v[:, 2] > hi[2]).sum())
                gap = min(gap, float(np.maximum(np.abs(v[:, 0]) - hi[0], np.maximum(lo[2] - v[:, 2], v[:, 2] - hi[2])).min()))
        extra = dict(pivot=[round(float(v), 3) for v in m["o"]], gap=round(gap, 3)); need(bad == 0, f"{bad} vertices inside the arena"); need(sum(r["tris"] for r in R.values()) <= 25000, "tris")
    elif stem == "kilnmaw":
        w = {f"SM_Kilnmaw_S{i}_{q}": f"pivot_stage_{i}" for i in (1, 2, 3) for q in ("Body", "EyeOpen", "EyeClosed", "ClosedGrate")} | {f"SM_Kilnmaw_S{i}_OpenDoors": f"pivot_exposed_{i}" for i in (1, 2, 3)}
        need({k: r["parent"] for k, r in R.items()} == w, "parents"); need(all(near(r["o"], 0, 1e-6) for r in R.values()), "origins"); need(len(g["meshes"]) == 7, "shared meshes")
        pn = {n["name"]: (g["nodes"][par[i]]["name"] if i in par else None) for i, n in enumerate(g["nodes"]) if "mesh" not in n}; need(pn == {"BOSS_Kilnmaw": None, "pivot_boss": "BOSS_Kilnmaw", **{f"pivot_stage_{i}": "pivot_boss" for i in (1, 2, 3)}, **{f"pivot_exposed_{i}": f"pivot_stage_{i}" for i in (1, 2, 3)}}, f"pivots {pn}")
        for i in (1, 2, 3):
            a, b = box(f"SM_Kilnmaw_S{i}_Body"); t = {q: R[f"SM_Kilnmaw_S{i}_{q}"]["tris"] for q in ("Body", "EyeOpen", "EyeClosed", "ClosedGrate", "OpenDoors")}; vis = t["Body"] + max(t["EyeOpen"], t["EyeClosed"]) + max(t["ClosedGrate"], t["OpenDoors"]); need(vis <= 15000, "visible"); H = V1["bosses"]["kilnmaw"]["stageHeights"][i - 1]
            p = R[f"SM_Kilnmaw_S{i}_Body"]["p"]; win = (np.abs(p[:, 0]) < .33) & (p[:, 1] > .945) & (p[:, 1] < 1.895) & (p[:, 2] < -1.08); need(not win.any(), "body covers V1's open grate"); need(abs(a[1]) < 1e-4 and b[1] <= H + 1e-3 and (i == 3 or abs(b[1] - H) < .02), f"height {b[1]} {H}")
            extra[f"stage {i}"] = dict(visible=vis, height=round(float(b[1]), 3), radius=round(float(np.hypot(p[:, 0], p[:, 2]).max()), 3), lo=a.round(3).tolist(), hi=b.round(3).tolist())
    else:
        W = {"SM_Prop_Barrel": (.4, .9), "SM_Prop_Crystal": (.35, .8), "SM_Prop_Mine": (.35, .1), "SM_Hazard_BouncePad": (.56, .16), "SM_Hazard_BounceSpring": (.415, .2)}; need(set(R) == set(W), "meshes")
        for q, (r, h) in W.items():
            a, b = box(q); rr = float(np.hypot(R[q]["p"][:, 0], R[q]["p"][:, 2]).max()); extra[q] = f"r {rr:.3f}/{r} h {b[1] - a[1]:.3f}/{h}"; need(rr <= r + 1e-3 and b[1] - a[1] <= h + 1e-3 and (q.endswith("Spring") or abs(b[1] - a[1] - h) < .02 and abs(a[1] + b[1]) < .02), extra[q])
    meshes = {n: r["tris"] for n, r in R.items()}; uniq = sum({r["mesh"]: r["tris"] for r in R.values()}.values()); mem = gpu(ims); total_gpu += mem; total_b += len(raw)
    V = {}
    for kind, f in (("web", f"{D}/logs/{stem}.validate.txt"), ("raw", f"{D}/logs/{stem}.raw.validate.txt")):
        if os.path.exists(f): t = open(f).read(); V[kind] = "No errors found" in t.split("WARNING")[0]; need(V[kind], f"validator {kind}"); extra.setdefault("notes", sorted(set(re.findall(r"[A-Z]+(?:_[A-Z]+){2,}", t))))
    rep[stem] = dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest(), raw_bytes=len(raw0), raw_sha256=hashlib.sha256(raw0).hexdigest(), tris=uniq, meshes=meshes, material=mt["name"], textures=[f"{n} {w}" for n, _, (w, h) in ims], gpu_mb=round(mem / 1e6, 1), valid=V, extra=extra)
    print(f"{stem:22}{len(raw):>9}{uniq:>7} tris  {mem / 1e6:5.1f} MB GPU  {extra}")
if REPO:
    og = ob = 0
    for f in sorted(glob.glob(f"{REPO}/**/*.glb", recursive=True)): g, bn, raw = load(f); og += gpu(images(g, bn)); ob += len(raw)
    print(f"repo now {ob} bytes, {og / 1e6:.0f} MB GPU; with V2-3 {ob + total_b} bytes, {(og + total_gpu) / 1e6:.0f} MB GPU (limit 512 MB, 60 MB files)"); rep["_total"] = dict(new_bytes=total_b, repo_bytes=ob, sum_bytes=ob + total_b, gpu_mb=round((og + total_gpu) / 1e6), gpu_new_mb=round(total_gpu / 1e6)); need(ob + total_b <= 60e6 and og + total_gpu <= 512 * 2 ** 20, "totals")
json.dump(rep, open(f"{D}/check.json", "w"), indent=1); print("FAILS", fails or "none"); sys.exit(bool(fails))
