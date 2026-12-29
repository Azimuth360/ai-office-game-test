"""Writes V2-1-ASSETS-MANIFEST.md and SHA256SUMS from the checker's output, the Titan push log and the files themselves. No hand-typed numbers in the table."""
import glob, hashlib, json, os, sys
S, O, REPRO = sys.argv[1:4]
C = json.load(open(S + "/check.json")); B = json.load(open(S + "/browser/browser-check.json"))
push = [l.split() for l in open(S + "/titan-push.txt")]; assert all(p[0] == "OK" for p in push)
ok = {p[2]: p[1] for p in push if not p[2].endswith("/launch.sh")}
sha = lambda p: hashlib.sha256(open(p, "rb").read()).hexdigest()
files = sorted(glob.glob(O + "/*.web.glb") + glob.glob(O + "/*.png"))
for f in files: assert ok["exports/fuse-riot-v2/v2-1/" + os.path.basename(f)] == sha(f), f
open(O + "/SHA256SUMS", "w").write("".join(f"{sha(f)}  {os.path.basename(f)}\n" for f in files))
ORIGIN = {"bomb": "Centre of the body", "mossgear-floor": "Min corner (x, y, z); the walkable top is at y = 0.10", "mossgear-wall": "Min corner (x, y, z); top at y = 1.50",
          "crate": "Centre of the box", "mossgear-pillar": "Centre of the box", "tuggs": "On the floor, centre of the body"}
BUD = {"bomb": "900 (brief)", "mossgear-floor": "64 (own cap)", "mossgear-wall": "300 (own cap)", "crate": "300 per state (brief)", "mossgear-pillar": "600 (brief)", "tuggs": "6,000 (brief)"}
key = lambda s: "bomb" if s.startswith("bomb") else s
A = ["bomb-tier1", "bomb-tier2", "bomb-tier3", "crate", "mossgear-pillar", "mossgear-wall", "mossgear-floor", "tuggs"]
def tr(s): return " + ".join(f"{m['tris']}" for m in C[s]["meshes"].values()) if s == "crate" else f"{C[s]['tris']:,}"
size = lambda r: " x ".join(f"{b - a:.3f}" for a, b in zip(r["min"], r["max"]))
L = ["# FUSE RIOT V2-1 assets", "",
"Date: 2026-12-28. Source of the V1 measurements: main at `a4e11b34`. Built with Blender 5.0.1 on the 5090 from scripts with a fixed seed.", "",
"All files: glTF 2.0, 1 unit = 1 m, Y up, front +Z, metallic-roughness, no `uri`, no quantization, meshopt or Draco. The only extension is `EXT_texture_webp`. The browser files use WebP. `.raw.glb` has PNG and is the file for Unreal.", "",
"## Overview", "", "Bounding box is x, y, z in metres. Every part and pivot survived the chain. Every file is SHA-256 OK on Titan.", "",
"| File | Triangles | Budget | KB | Bounding box (m) | Origin |", "|---|---|---|---|---|---|"]
for s in A: L.append(f"| `{s}.web.glb` | {tr(s)} | {BUD[key(s)]} | {C[s]['kb']:,.0f} | {size(C[s])} | {ORIGIN[key(s)]} |")
L += ["", f"Total: {sum(C[s]['kb'] for s in A) / 1024:.1f} MB of the 60 MB allowed for `assets/v2`.", "", "## Grid and module sizes, measured in V1", "",
"| Thing | Size |", "|---|---|",
"| Floor cell, `CHECKER_CELL` | **2.0 x 2.0 m**. A slab gets `ceil(size / 2)` cells, so Mossgear also has cells of 1.5, 1.2 and 0.8 m |",
"| Terrace step | 1.5 m. One trench is 1.2 m deep, the overlook is 4.5 m high (3 steps) |", "| Base floor | 32 x 1 x 32 m |", "| Crate | 1 x 1 x 1 m, 24 of them. They do not stand on the 2 m grid |",
"| Heavy pillar | 0.8 x 3.0 x 0.8 m, 4 of them |", "| Bridge, crumbling floor | 12 x 0.2 x 3 m, 3 x 0.15 x 12 m |", "| Bomb body radius | 0.32, 0.50, 0.75 m |", "| Tuggs | 1.00 m high, 0.84 m wide |", "",
"## Each asset", ""]
NOTE = {"bomb-tier1": "Navy ball with a brass gear badge.", "bomb-tier2": "Purple with a steel band and two glowing seams.", "bomb-tier3": "Crimson with ten studs, a pronged collar and two glowing sawtooth belts.",
 "crate": "The damaged crate has a corner bitten off at +x, +y, +z, the same corner as in V1. Both states share one material.", "mossgear-pillar": "Steel bands at 0.8 m above and below the centre keep V1's sign for heavy cover.",
 "mossgear-wall": "One terrace step. Blocks close without a gap on all sides.", "mossgear-floor": "One 2 m cell. For the dark checker cells, tint the instance with `floorB / floorA` (linear).",
 "tuggs": "One skinned mesh, one material. Every vertex follows exactly one joint. `COLOR_0` is the palette mask: red = body colour, green = trim colour, blue = keep the texture. Without the palette step it looks red and green."}
for s in A:
    r = C[s]; L += [f"### {s}", "", NOTE[s], "", f"- Box: min {tuple(r['min'])}, max {tuple(r['max'])}", "- Nodes: " + ", ".join(f"`{n}`" for n in r["nodes"])]
    if len(r["meshes"]) > 1: L.append("- Triangles per mesh: " + ", ".join(f"`{n}` {m['tris']}" for n, m in r["meshes"].items()))
    if r["pivots"]: L.append("- Pivots (m): " + ", ".join(f"`{n}` {tuple(p)}" for n, p in r["pivots"].items()))
    L += [f"- Material: `{r['materials'][0]}`. Extensions: `{', '.join(r['extensions'])}`. Textures: " + ", ".join(r["textures"]),
          f"- SHA-256 web: `{r['sha256']}`", f"- SHA-256 raw: `{ok[f'exports/fuse-riot-v2/v2-1/{s}.raw.glb']}` ({r['raw_kb']:,.0f} KB)",
          f"- Titan, all SHA-256 OK: `S:\\ai-office-store\\exports\\fuse-riot-v2\\v2-1\\{s}.web.glb` and `{s}.raw.glb`; `S:\\ai-office-store\\blender\\fuse-riot-v2\\v2-1\\{s}.blend`", ""]
ck = B["checks"]
L += ["## Checks", "",
"- **File check:** `check-glb.py` reads the finished files without Blender. It checks names, pivots, triangles, boxes, scales, textures, extensions, `uri`, the palette mask, and that the chain left the geometry unchanged. 0 failures.",
"- **glTF validator:** 0 errors. It warns that tangents are missing (three.js makes them itself) and that the Tuggs mesh sits under its skeleton. Both are expected.",
f"- **Game loader:** all 8 files load in headless Chrome with the vendored three.js r{B['rev']} and GLTFLoader. {len(B['errs'])} errors or warnings, {len(B['outside'])} outside requests.",
f"- **Tuggs on V1's pose code:** idle, run, stunned and pump work. The joints match V1 to within {ck['jointError'] * 1000:.3f} mm.",
f"- **Repeat build:** {REPRO}",
f"- **Titan:** {len(ok)} of {len(ok)} files pushed one by one, each SHA-256 OK ({sum(k.startswith('blender') for k in ok)} scripts and masters, {sum(k.startswith('exports') for k in ok)} GLBs and previews). This manifest and `SHA256SUMS` were pushed after they were written. `launch.sh`, the start script of this session, was copied there by mistake. It holds no secrets and is not needed.",
"- **Not tested:** import into Unreal, frame rate, and the full game with these assets.", "",
"## Deviations and notes", "",
"1. **Metal needs the environment light from the plan.** With V1's lights alone, steel and brass look dark. Compare `threejs-arena-v1-lights.png` with `threejs-arena-environment-light.png`.",
"2. **Small floor cells:** scale the tile for 1.5 and 1.2 m cells. At 0.8 m the pattern is clearly squeezed.",
"3. **Remote lamp:** hide `pivot_remote` unless the bomb is a remote one. A bomb size then costs 3 draw calls when instanced, or 4 with the lamp.",
"4. **Colours:** the Tier 1 body, the Tier 3 metal and the fuses are a little lighter than in V1, so that their shape stays visible.",
"5. **Tuggs:** new are the feet, belly gauge, wooden grip and larger eyes with brows. Depth is 0.932 m (V1: 0.955 m).",
"6. **Larger bite:** the damaged crate loses more of its corner than in V1 (0.28 m there).",
"7. **Rendered on the CPU:** this Blender package does not see the RTX 5090. That only affects build time.",
"8. **Not made:** Unreal collision shapes, LODs, and a separate trim piece. The trim is part of the wall block.", "",
"## Previews", "", "- `contact-sheet.png`, `diorama-game-camera.png`, `tuggs-turnaround-palettes.png`: Blender, from the `.web.glb` files", "- `threejs-arena-v1-lights.png`, `threejs-arena-environment-light.png`: three.js in Chrome",
"- `threejs-tuggs-v1-v2-poses.png`: V1 left, V2 right in each pair", "",
"## Rebuild", "", "```sh", "bash build-all.sh final 96 && bash postprocess.sh final && python3 check-glb.py final && bash render-all.sh final 64", "```", ""]
open(O + "/V2-1-ASSETS-MANIFEST.md", "w").write("\n".join(L)); print(len(L), "lines", len(files), "files")
