"""Mean and spread of the floor-top colour in a kit .glb, against V1's floorA. python3 measure-floor.py DIR EXT [gain.json to update]"""
import io, json, os, struct, sys
import numpy as np
from PIL import Image
D, EXT = sys.argv[1:3]; V1 = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "v1.json"))); G = sys.argv[3] if len(sys.argv) > 3 else None
gain = json.load(open(G)) if G and os.path.exists(G) else {}
to_lin = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
hexl = lambda h: to_lin(np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]))
to_hex = lambda l: "#" + "".join(f"{int(round(255 * (12.92 * v if v <= .0031308 else 1.055 * v ** (1 / 2.4) - .055))):02X}" for v in np.clip(l, 0, 1))
lum = lambda c: c @ np.array([.2126, .7152, .0722])
res = {}
for a in ("tidelock", "cinderkettle", "nullspire", "wickwell", "clockloft"):
    p = f"{D}/{a}-kit.{EXT}.glb"
    if not os.path.exists(p): continue
    b = open(p, "rb").read(); n = struct.unpack("<I", b[12:16])[0]; g = json.loads(b[20:20 + n]); bn = b[28 + n:]
    def acc(i):
        q = g["accessors"][i]; v = g["bufferViews"][q["bufferView"]]; dt = {5126: "<f4", 5123: "<u2", 5125: "<u4"}[q["componentType"]]; c = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[q["type"]]
        o = v.get("byteOffset", 0) + q.get("byteOffset", 0); w = np.dtype(dt).itemsize * c; st = v.get("byteStride") or w
        return np.lib.stride_tricks.as_strided(np.frombuffer(bn, np.uint8)[o:], (q["count"], w), (st, 1)).copy().view(dt).reshape(-1, c)
    im = next(i for i in g["images"] if i["name"].endswith("_BC")); v = g["bufferViews"][im["bufferView"]]; img = np.asarray(Image.open(io.BytesIO(bn[v.get("byteOffset", 0):][:v["byteLength"]])).convert("RGB")) / 255.
    out = {}
    for part, yy in (("Floor", 0.1), ("Wall", 1.5)):
        me = next(m for m in g["meshes"] if m["name"].endswith(part)); pr = me["primitives"][0]; P, U, I = acc(pr["attributes"]["POSITION"]), acc(pr["attributes"]["TEXCOORD_0"]), acc(pr["indices"]).ravel().reshape(-1, 3)
        top = [t for t in I if np.all(P[t, 1] > yy - 1e-4)]; rng = np.random.default_rng(1); s = []
        for t in top:
            ar = np.linalg.norm(np.cross(P[t[1]] - P[t[0]], P[t[2]] - P[t[0]])) / 2; k = int(40000 * ar / 4); r = np.sort(rng.random((k, 2)), 1); w = np.stack([r[:, 0], r[:, 1] - r[:, 0], 1 - r[:, 1]], 1); s.append(w @ U[t])
        uv = np.concatenate(s); px = to_lin(img[np.clip((uv[:, 1] * img.shape[0]).astype(int), 0, img.shape[0] - 1), np.clip((uv[:, 0] * img.shape[1]).astype(int), 0, img.shape[1] - 1)])
        L = lum(px); m = px.mean(0); out[part] = m
        q = np.percentile(L, [5, 25, 75, 95]); bands = [to_hex(px[(L >= lo) & (L <= hi)].mean(0)) for lo, hi in ((-1, q[0]), (q[1], q[2]), (q[3], 9))]
        res.setdefault(a, {})[part] = dict(mean=to_hex(m), low=bands[0], mid=bands[1], high=bands[2], p5=round(float(q[0]), 4), p95=round(float(q[3]), 4))
    A = hexl(V1["arenas"][a]["theme"]["floorA"]); k = A / out["Floor"]
    print(f"{a:13} floorA {V1['arenas'][a]['theme']['floorA']} mean floor {res[a]['Floor']['mean']} wall {res[a]['Wall']['mean']} needs gain {k.round(3)} low/mid/high {res[a]['Floor']['low']} {res[a]['Floor']['mid']} {res[a]['Floor']['high']}")
    gain[a] = (np.array(gain.get(a, [1, 1, 1])) * k).round(4).tolist()
if G: json.dump(gain, open(G, "w"))
json.dump(res, open(f"{D}/floor-colours.json", "w"), indent=1)
