"""Writes SHA256SUMS and V2-2-ASSETS-MANIFEST.md from check.json, the Titan log and the staged files. python3 make-manifest22.py STAGE CHECK_JSON TITAN_LOG [PATCH_FACTS_JSON]"""
import hashlib, json, os, sys
D, C, L = sys.argv[1:4]; c = json.load(open(C)); P = json.load(open(sys.argv[4])) if len(sys.argv) > 4 else None
sha = lambda p: hashlib.sha256(open(p, 'rb').read()).hexdigest()
ids = ['pipla', 'mox', 'dob', 'fenn', 'gildy', 'overwick', 'grandwick']
titan = {}
for l in open(L):
    s, h, path = l.split()[:3]; titan[path] = (s, h)
ok = sum(v[0] == 'OK' for v in titan.values()); bad = len(titan) - ok
for k in ids:
    assert sha(f'{D}/{k}.web.glb') == c[k]['sha256']
    for ext, h in (('web.glb', c[k]['sha256']), ('raw.glb', c[k]['raw_sha256'])): assert titan[f'exports/fuse-riot-v2/v2-2/{k}.{ext}'] == ('OK', h), (k, ext)
    assert titan[f'blender/fuse-riot-v2/v2-2/{k}.blend'][0] == 'OK'
OLD = 7716836; new = sum(c[k]['bytes'] for k in ids); tot = OLD + new
f = lambda n: f'{n:,}'; box = lambda a: ' x '.join(f'{v:.3f}' for v in a)
desc = {
 'pipla': 'Paper lantern: three pleated tiers, flat brim hat, moon charm, tall slit eyes. V1 hides the arms inside the body; here they stand outside it.',
 'mox': 'Horseshoe magnet head with an eye on each prong, copper coils, battery on the back, lightning bolt.',
 'dob': 'Umbrella with sleepy eyes on the front of the canopy, where the game camera sees them. Below: buttoned shaft, inner stem and crank.',
 'fenn': 'Bobbin wound with thread, one loose thread end, eyes on the upper disc.',
 'gildy': 'Oval gear body, square head, piston legs. As flat as in V1.',
 'overwick': 'Melting candle, 3.6 / 2.9 / 2.2 m high with cap. Real wax runs, angry face, teeth, a snuffer bell as cap, a wick under the cap.',
 'grandwick': 'Candle king, 4.2 / 3.4 / 2.35 m high with crown. Gears, belt and clock dial on stages 1 and 2, bells on stage 1 only, crown with red velvet.'}
tones = {'pipla': ('body', 'dark', 'trim'), 'mox': ('paint', 'dark', 'steel'), 'dob': ('main', 'cream', 'trim'), 'fenn': ('body', 'thread', None), 'gildy': ('metal', 'dark', None)}
o = ['# FUSE RIOT V2-2 assets', '', 'Date: 2026-12-28. V1 measurements and compatibility checks: main at `8c9ed95d`. Built with Blender 5.0.1 on the 5090 from scripts with a fixed seed.', '',
 'All files: glTF 2.0, 1 unit = 1 m, Y up, front +Z, metallic-roughness, no `uri`, no quantization, meshopt or Draco. The only extension is `EXT_texture_webp`. `.raw.glb` has PNG textures and is the file for Unreal.', '',
 '## Overview', '', '| File | Triangles | Limit | Bytes | Size (m) | Meshes | glTF validator |', '|---|---|---|---|---|---|---|']
for k in ids:
    a = c[k]; t = f(a['tris']) if len(a['visible']) == 1 else ' / '.join(f(v) for v in a['visible']) + ' per stage'
    o.append(f"| `{k}.web.glb` | {t} | {'6,000' if len(a['visible']) == 1 else '15,000 visible'} | {f(a['bytes'])} | {box([h - l for l, h in zip(a['min'], a['max'])])} | {len(a['meshes'])} | 0 errors |")
o += ['', f'New: {f(new)} bytes. With the 8 existing files `assets/v2` holds 15 files and **{f(tot)} bytes ({tot / 1e6:.1f} MB of the 60 MB cap)**. The largest file is {f(max(c[k]["bytes"] for k in ids))} bytes; `MAX_GLB_BYTES` is 8,388,608.',
 f'Texture memory on the graphics card: 16 MB per character, 64 MB per boss, {round(sum(c[k]["gpu_mb"] for k in ids))} MB for all seven.', '',
 '## Palette masks', '', '`COLOR_0` is a mask, not a colour. Without the palette step the characters look red, green, blue and black.', '',
 '```', 'colour = red * tone1 + green * tone2 + blue * white + (1 - red - green - blue) * tone3', '```', '',
 '| Character | Red = tone 1 | Green = tone 2 | Black = tone 3 | Blue | Vertices red / green / black / blue |', '|---|---|---|---|---|---|']
for k in ids[:5]:
    m = {q: sum(v[q] for v in c[k]['masks'].values()) for q in ('red', 'green', 'black', 'blue')}; t = tones[k]
    o.append(f"| {k} | {t[0]} | {t[1]} | {t[2] or 'not used'} | keeps the texture | {f(m['red'])} / {f(m['green'])} / {f(m['black'])} / {f(m['blue'])} |")
o += ['', '## Each asset', '']
for k in ids:
    a = c[k]; T = k.capitalize(); o += [f'### {k}', '', desc[k], '', f"- Box: min {tuple(a['min'])}, max {tuple(a['max'])}"]
    if k in tones:
        o.append(f"- Nodes: `SKEL_Fizzwick` > `SK_{T}` and 8 joints" + ('. `SM_Dob_Canopy` is a rigid mesh under `pivot_head`: V1 mirrors that joint when Dob is stunned, and three.js would draw a mirrored skinned mesh inside out' if k == 'dob' else ''))
        o.append('- Triangles per mesh: ' + ', '.join(f"`{n}` {f(v['tris'])}" for n, v in a['meshes'].items()))
        o.append('- Joints below their parent (m): ' + ', '.join(f"`{n}` {tuple(round(x, 4) for x in v[1])}" for n, v in a['nodes'].items() if n.startswith(('pivot', 'fr_'))))
        o.append('- Skin: one bone per vertex')
    else:
        o.append(f'- Nodes: `BOSS_{T}` > `pivot_boss` > `pivot_stage_1` to `_3`. Each stage has `SM_{T}_S<n>_Body`, `_EyeOpen`, `_EyeClosed`, `_Cap`, and `pivot_exposed_<n>` with `_HoverCap` (same mesh data as `_Cap`) and the empty flame markers ' + ('`pivot_flame_<n>`' if k == 'overwick' else '`pivot_flame_A_<n>`, `pivot_flame_B_<n>`'))
        o += ['', '| Stage | Body | Open eyes | Closed eyes | Cap | Visible at once | Body pivot (m) | Cap pivot (m) |', '|---|---|---|---|---|---|---|---|']
        for i in (1, 2, 3):
            q = lambda x: a['meshes'][f'SM_{T}_S{i}_{x}']['tris']; pv = lambda x: tuple(round(v, 3) for v in a['nodes'][f'SM_{T}_S{i}_{x}'][1])
            o.append(f"| {i} | {f(q('Body'))} | {f(q('EyeOpen'))} | {f(q('EyeClosed'))} | {f(q('Cap'))} | {f(a['visible'][i - 1])} | {pv('Body')} | {pv('Cap')} |")
        o += ['', '- 3 draw calls + 1 shadow for the visible stage, the same as V1']
    o += [f"- Largest pivot difference from V1: {a['pivot_error_mm']:.6f} mm (limit 0.001 mm)",
          f"- Material: `{a['material']}` (one). Textures: {', '.join(a['textures'])}", f"- SHA-256 web: `{a['sha256']}`", f"- SHA-256 raw: `{a['raw_sha256']}` ({f(a['raw_bytes'])} bytes)",
          f"- glTF validator: 0 errors on web and raw", f"- Titan, all SHA-256 OK: `S:\\ai-office-store\\exports\\fuse-riot-v2\\v2-2\\{k}.web.glb` and `{k}.raw.glb`; `S:\\ai-office-store\\blender\\fuse-riot-v2\\v2-2\\{k}.blend`", '']
o += ['## Checks', '',
 '- **File check:** `check-glb.py` reads the finished files without Blender: names, pivots, triangles, sizes, textures, extensions, masks, one bone per vertex, and that the chain left the geometry unchanged. 0 failures.',
 '- **glTF validator:** 0 errors on all 7 web and 7 raw files. Expected warnings: three.js makes the tangents itself, and the skinned meshes sit under their skeleton, as with Tuggs. For the bosses it also notes the empty flame markers.',
 "- **Node, with the game's three.js and loader:** every joint matches V1 within 0.00011 mm in idle, running, stunned, hurt, pumping, carrying and knocked out, with and without reduced motion. No head is a ball: roundness 0.25 to 0.58, the limit was 0.8. All 15 parts and pivots of each boss match V1.",
 "- **Chrome, with the game's own cache, loader and renderer:** all 15 files load, 0 errors, 0 warnings, 0 outside requests. Dob's canopy is drawn the right way round when mirrored.",
 '- **Prototype of the wiring** in a scratch copy, not on main: full run 1,681 pass, 0 fail, 1 skipped (4 of them scratch tests). After the last boss build the 303 render tests ran again with the final files: 0 fail. Trackers go back to 0/0/0.',
 '- **Repeat build:** all 7 `.raw.glb` files came out byte for byte the same in a second build. See deviation 1 for the bosses.',
 f'- **Titan:** {ok} of {ok + bad} files pushed one by one with SHA-256 OK, {bad} failed. This manifest and `SHA256SUMS` were pushed after they were written.',
 '- **Not tested:** import into Unreal, frame rate on a real graphics card, and a person playing with these files.', '',
 '## Deviations and notes', '',
 '1. **Boss normal maps need one thread.** With many threads Blender gives last-digit noise in the tangents of large meshes. In the first builds up to 5 of 4.2 million pixels differed by 1 of 255. The final bosses were built with one thread, twice, with the same result. Colour and roughness maps were taken from the first build; those repeat exactly on many threads.',
 "2. **Dob costs 2 draw calls + 2 shadows**, not 1 + 1, because of the rigid canopy. That is still less than V1's Dob.",
 "3. **Dob's eyes** moved from under the brim onto the canopy. V1's eyes are hidden from the game camera.",
 '4. **Outlines differ from V1** by up to 6.8 cm for Pipla (arms outside the body), 5.1 cm Dob, 2.9 cm Fenn, 2.2 cm Gildy and 1.3 cm Mox. Hit areas do not depend on the art.',
 "5. **Grandwick's gears** were rearranged: V1's stick out in front like fins. His front depth is 0.80 m instead of 1.01 m.",
 '6. **Bosses have larger faces than in V1**, and a wick under the cap. The wick shows only when the cap floats.',
 '7. **Not in the files, still drawn by V1:** flames, target rings, attack warnings, seat rings, digits, stars, cogs and glow.',
 "8. **Gildy's first palette is hard to see on brown floors**, for example in the Wickwell arena. V1 has the same problem.",
 '9. **Boss parts were baked one by one**, so there is no baked contact shadow between cap and body.',
 '10. **Rendered on the CPU:** this Blender package does not see the RTX 5090. That only affects build time.',
 '11. **Not made:** Kilnmaw in V2, LODs and Unreal collision shapes.', '',
 '## Previews', '', 'All were opened and looked at after rendering.', '',
 '- `characters-front-back.png`, `characters-palettes.png`: Blender, from the `.web.glb` files. Rows in the palette sheet: Pipla, Mox, Dob, Fenn, Gildy',
 '- `overwick-stages.png`, `grandwick-stages.png`: Blender. Stages 1 to 3, exposed, back view and asleep',
 '- `threejs-poses.png`: three.js in Chrome, V1 left and V2 right in each pair. Columns: idle, running, stunned, carrying and pumping, hurt; each column has its own palette',
 '- `threejs-bosses.png`: three.js in Chrome, V1 left and V2 right; the middle one of each three is exposed, without its flames and floating cap',
 "- `threejs-game-overwick-v1.png`, `-v2.png`, `threejs-game-grandwick-v1.png`, `-v2.png`: the game's renderer and camera with the prototype wiring", '',
 '## Rebuild', '', 'Scripts are on the 5090 in `/data/media-stack/work/fuse-riot-v2/v2-2` and on Titan next to the `.blend` files.', '', '```sh', 'bash build-all.sh final && bash postprocess.sh final && bash build-bosses-exact.sh one1 final && bash release.sh', '```', '']
txt = '\n'.join(o); assert not any(w in txt.lower() for w in ('bomber' + 'man', 'bomber ' + 'man'))
open(f'{D}/V2-2-ASSETS-MANIFEST.md', 'w').write(txt)
names = sorted(n for n in os.listdir(D) if n != 'SHA256SUMS'); open(f'{D}/SHA256SUMS', 'w').write(''.join(f'{sha(f"{D}/{n}")}  {n}\n' for n in names)); print('manifest', len(txt), 'files', len(names) + 1, 'titan', ok, bad, 'total', tot)
