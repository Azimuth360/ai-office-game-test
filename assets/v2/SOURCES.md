# FUSE RIOT V2 asset sources

Date: 2026-12-28. Base commit for this note: `b7bec8e1f7515fe85a7fef3a75e70e555389b118` (tree `71fbe15da5f2019d8823547bf6da716e4c64a3fd`).

## Provenance

All 27 Version 2 browser assets under `assets/v2/*.web.glb` are original procedural models.

- Built with **Blender 5.0.1** on the RTX 5090 workstation, from the scripts now checked in under `tools/blender/`.
- Each generator uses a fixed seed (`SEED = 20261228` in the shared library). A second full build reproduced the `.raw.glb` files byte for byte.
- **No ComfyUI workflow and no third-party model, texture, or mesh** was used for these 27 assets.
- The browser files use WebP textures (`EXT_texture_webp`). The matching `.raw.glb` files keep PNG textures and are the Unreal export set. The matching `.blend` masters sit beside the scripts on Titan.

The earlier proof bomb (`proof-bomb`) is not one of the 27. Its script is included only as the first Blender 5.0.1 trial.

## The 27 assets

| Group | Assets |
|---|---|
| V2-1 (8) | bomb-tier1, bomb-tier2, bomb-tier3, crate, mossgear-floor, mossgear-pillar, mossgear-wall, tuggs |
| V2-2 (7) | pipla, mox, dob, fenn, gildy, overwick, grandwick |
| V2-3 (12) | tidelock-kit, tidelock-backdrop, cinderkettle-kit, cinderkettle-backdrop, nullspire-kit, nullspire-backdrop, wickwell-kit, wickwell-backdrop, clockloft-kit, clockloft-backdrop, kilnmaw, props |

Stored copies, checked read-only on 2026-12-28:

- Unreal/source exports: `S:\ai-office-store\exports\fuse-riot-v2\{v2-1,v2-2,v2-3}\*.raw.glb`
- Blender masters: `S:\ai-office-store\blender\fuse-riot-v2\{v2-1,v2-2,v2-3}\*.blend`
- Scripts: `S:\ai-office-store\blender\fuse-riot-v2\` and the 5090 folder `/data/media-stack/work/fuse-riot-v2/`

The three `SHA256SUMS` files in the export folders list the `.web.glb` files and preview images. They do not list the `.raw.glb` or `.blend` files. Those 54 files were hashed on Titan and compared with the SHA-256 values recorded when they were pushed (the asset manifests and the Titan push logs). All 27 `.raw.glb` and all 27 `.blend` files were present and matched.

Not in this export set, and deferred to the start of V3 unless decided otherwise: Unreal collision shapes (`UCX_`), detail levels (`_LOD`), and an Unreal import test.

## Scripts

`tools/blender/` holds the Blender 5.0.1 generator scripts copied from the 5090. Their SHA-256 values match the copies stored on Titan next to the `.blend` files.

| Folder | Role |
|---|---|
| `tools/blender/v2-1/` | Bombs, crate, Mossgear kit, Tuggs |
| `tools/blender/v2-2/` | Five characters and two bosses |
| `tools/blender/v2-3/` | Arena kits, backdrops, Kilnmaw, props |
| `tools/blender/proof-bomb/` | Early proof bomb, not part of the 27 |

`v2-1/launch.sh` is not included. It was a session start script copied to Titan by mistake and is not needed to rebuild the assets.

## Licence

**PLACEHOLDER — pending Matthew's project-wide licence choice.**

Until that choice is recorded, treat these 27 assets and the scripts under `tools/blender/` as **Advanced Capture LLC proprietary / project licence, not yet chosen**. This sentence is a placeholder. It is not a grant of any open-source licence, and it is not a decision by Matthew.

Three.js, vendored under `vendor/three/`, remains under its own MIT licence. That licence does not cover the V2 assets.
