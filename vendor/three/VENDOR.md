# Vendored Three.js files

All files here are unmodified copies from the official npm package `three@0.170.0` (r170).

- Tarball: `three-0.170.0.tgz`
- SHA-256: `4a608a355dcaba72e0e5383cdc814303f5b6060b43c238cdf6932dceb699238d`
- npm integrity: `sha512-FQK+LEpYc0fBD+J8g6oSEyyNzjp+Q7Ks1C568WWaoMRLW+TkNNWmenWeGgJjV105Gd+p/2ql1ZcjYvNiPZBhuQ==`
- Licence: MIT, see `LICENSE` in this folder. It covers every file listed here.

| File | Path in the package | SHA-256 |
|---|---|---|
| `three.module.min.js` | `build/` | `08fd7545d13d2c7fb65ab691530a802dafefd638596501854f267d0fb13c39e7` |
| `LICENSE` | package root | `4c40a1ef62450b857c3b2aaf294936304cd552d965fbcd9d32d4c5bcf4ba4454` |
| `examples/jsm/loaders/GLTFLoader.js` | same | `45139faddd5aaf48ed2d62203d976e5cbd703db1a592de40527f9f6cf58abd44` |
| `examples/jsm/utils/BufferGeometryUtils.js` | same | `c25b7930e570e9ec56173cd3b866ec8d2e10016630db3937efb439daf1cedbf6` |
| `examples/jsm/utils/SkeletonUtils.js` | same | `ee412be1aa05f3051c2bda8ea89612c1ba70c5c87de62b56040282120d5eb991` |

The `examples/jsm/` layout is kept so that the relative import inside `GLTFLoader.js` works unchanged. The files
import the bare name `three`: browsers resolve it through the import map in `index.html`, Node through
`tools/three-loader.mjs`. Both point at `three.module.min.js` above, so there is only one copy of Three.js.

Do not edit these files. To update, replace all of them from one official package version and update this table.
