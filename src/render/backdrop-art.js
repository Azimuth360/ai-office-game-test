// Version 2 arena backdrops drawn from the latched .glb backdrop assets.
// The cache owns the asset geometry, materials and textures; this module only
// creates four lightweight wrapper meshes and one pivot group that turns or
// swings. Nothing inside the cache's own scene graph enters the renderer scene.
import * as THREE from 'three';

/** Asset naming and motion for every arena with a Version 2 backdrop. */
const BACKDROP_ART = Object.freeze({
  tidelock: Object.freeze({ name: 'Tidelock', motion: 'turn', rate: 0.25 }),
  cinderkettle: Object.freeze({
    name: 'Cinderkettle', motion: 'swing', amplitude: 0.10, rate: 0.9,
  }),
  nullspire: Object.freeze({ name: 'Nullspire', motion: 'turn', rate: 0.15 }),
  wickwell: Object.freeze({
    name: 'Wickwell', motion: 'swing', amplitude: 0.12, rate: 0.8,
  }),
  clockloft: Object.freeze({
    name: 'Clockloft', motion: 'swing', amplitude: 0.16, rate: 1.1,
  }),
});

const TAU = Math.PI * 2;
const MAX_STEP_MS = 100;

/** Light shaft strip layout for Clockloft. */
const SHAFT_STRIPS = Object.freeze([
  Object.freeze({ centerTop: -9.5, halfTop: 0.7, halfBottom: 1.5 }),
  Object.freeze({ centerTop: -2.5, halfTop: 0.9, halfBottom: 1.9 }),
  Object.freeze({ centerTop: 5.5, halfTop: 0.7, halfBottom: 1.6 }),
]);
const SHAFT_TOP_Y = 9;
const SHAFT_BOTTOM_Y = -0.9;
const SHAFT_Z_OFFSET = 2.2;
const SHAFT_ROWS = 4;
const SHAFT_COLUMNS = 6;
const SHAFT_DRIFT_X = 2.6;

/**
 * Builds the three soft light shaft strips in one indexed geometry. The color
 * attribute is RGBA so the horizontal edges fade to zero alpha.
 * @param {number} boundsMinZ
 * @returns {THREE.BufferGeometry}
 */
function createShaftsGeometry(boundsMinZ) {
  const positions = [];
  const colors = [];
  const indices = [];
  const z = boundsMinZ - SHAFT_Z_OFFSET;
  for (const strip of SHAFT_STRIPS) {
    const base = positions.length / 3;
    for (let row = 0; row <= SHAFT_ROWS; row += 1) {
      const t = row / SHAFT_ROWS;
      const y = SHAFT_TOP_Y + (SHAFT_BOTTOM_Y - SHAFT_TOP_Y) * t;
      const centerX = strip.centerTop + SHAFT_DRIFT_X * t;
      const halfWidth = strip.halfTop + (strip.halfBottom - strip.halfTop) * t;
      for (let column = 0; column <= SHAFT_COLUMNS; column += 1) {
        const a = -1 + 2 * (column / SHAFT_COLUMNS);
        positions.push(centerX + a * halfWidth, y, z);
        const alpha = (1 - a * a) * Math.sin(Math.PI * (0.12 + 0.8 * t));
        colors.push(1, 1, 1, alpha);
      }
    }
    for (let row = 0; row < SHAFT_ROWS; row += 1) {
      for (let column = 0; column < SHAFT_COLUMNS; column += 1) {
        const topLeft = base + row * (SHAFT_COLUMNS + 1) + column;
        const topRight = topLeft + 1;
        const bottomLeft = topLeft + (SHAFT_COLUMNS + 1);
        const bottomRight = bottomLeft + 1;
        indices.push(topLeft, topRight, bottomLeft, topRight, bottomRight, bottomLeft);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  geometry.name = 'backdrop:clockloft:shaftsGeometry';
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Finds the moving pivot and the four named backdrop meshes inside an asset
 * scene. Malformed scenes simply yield missing parts instead of throwing.
 * @param {object} scene
 * @param {string} name arena id with its first letter capitalised
 * @returns {{ pivot: object|null, far: object|null, left: object|null,
 *   right: object|null, move: object|null }}
 */
function findParts(scene, name) {
  const prefix = `SM_${name}_Backdrop_`;
  const parts = { pivot: null, far: null, left: null, right: null, move: null };
  scene.traverse((node) => {
    if (!node) return;
    if (!parts.pivot && node.name === 'pivot_move') parts.pivot = node;
    if (node.isMesh !== true) return;
    if (!parts.far && node.name === `${prefix}Far`) parts.far = node;
    else if (!parts.left && node.name === `${prefix}Left`) parts.left = node;
    else if (!parts.right && node.name === `${prefix}Right`) parts.right = node;
    else if (!parts.move && node.name === `${prefix}Move`) parts.move = node;
  });
  return parts;
}

/**
 * Reads one latched backdrop asset and checks that every part the backdrop
 * needs is present.
 * @param {object|null} assets
 * @param {string} id
 * @param {{ name: string }} spec
 * @returns {{ pivot: object, far: object, left: object, right: object,
 *   move: object }|null}
 */
function readBackdropAsset(assets, id, spec) {
  if (!assets || typeof assets.get !== 'function') return null;
  let asset = null;
  try {
    asset = assets.get(`${id}.backdrop`);
  } catch (_error) {
    return null;
  }
  const scene = asset?.scene ?? null;
  if (!scene || typeof scene.traverse !== 'function') return null;
  let parts = null;
  try {
    parts = findParts(scene, spec.name);
  } catch (_error) {
    return null;
  }
  if (!parts.pivot || !parts.pivot.position) return null;
  for (const mesh of [parts.far, parts.left, parts.right, parts.move]) {
    if (!mesh || !mesh.geometry || !mesh.material) return null;
    if (Array.isArray(mesh.material) && mesh.material.length === 0) return null;
  }
  return parts;
}

/**
 * Creates the Version 2 backdrop for one arena. Returns null when the arena
 * has no V2 backdrop or when its asset, scene, pivot, one of the four meshes,
 * a geometry or a material is missing, so the caller can use V1 instead.
 * @param {{ arena?: object|null, assets?: object|null,
 *   reducedMotion?: boolean }} [options]
 * @returns {{ root: object, update: (dtMs: number) => void,
 *   setReducedMotion: (on: boolean) => void, dispose: () => void }|null}
 */
export function createBackdropArt({
  arena = null, assets = null, reducedMotion = false,
} = {}) {
  const id = arena && typeof arena === 'object' ? arena.id : null;
  if (typeof id !== 'string') return null;
  const spec = BACKDROP_ART[id];
  if (!spec) return null;
  const parts = readBackdropAsset(assets, id, spec);
  if (!parts) return null;

  const root = new THREE.Group();
  root.name = `backdrop:${id}`;
  root.userData = { type: 'backdrop', arenaId: id, art: 'v2' };

  const pivot = new THREE.Group();
  pivot.name = `backdrop:${id}:pivot`;
  pivot.position.set(
    parts.pivot.position.x, parts.pivot.position.y, parts.pivot.position.z,
  );

  /** Builds a fresh wrapper mesh sharing the cache's geometry and material. */
  const makeMesh = (source, part) => {
    const mesh = new THREE.Mesh(source.geometry, source.material);
    mesh.name = `backdrop:${id}:${part}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
  };
  const farMesh = makeMesh(parts.far, 'far');
  const leftMesh = makeMesh(parts.left, 'left');
  const rightMesh = makeMesh(parts.right, 'right');
  const moveMesh = makeMesh(parts.move, 'move');
  pivot.add(moveMesh);
  root.add(farMesh, leftMesh, rightMesh, pivot);

  let shaftsGeometry = null;
  let shaftsMaterial = null;
  if (id === 'clockloft' && Number.isFinite(arena?.boundsMin?.z)) {
    shaftsGeometry = createShaftsGeometry(arena.boundsMin.z);
    shaftsMaterial = new THREE.MeshBasicMaterial({
      color: '#FFF6DE',
      vertexColors: true,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    shaftsMaterial.name = 'backdrop:clockloft:shaftsMaterial';
    const shafts = new THREE.Mesh(shaftsGeometry, shaftsMaterial);
    shafts.name = 'backdrop:clockloft:shafts';
    shafts.renderOrder = 1;
    shafts.castShadow = false;
    shafts.receiveShadow = false;
    root.add(shafts);
  }

  let reduced = reducedMotion === true;
  let disposed = false;
  let seconds = 0;

  /**
   * Angle of the moving part at time t, in seconds.
   * @param {number} t
   * @returns {number}
   */
  function angleAt(t) {
    if (reduced) return 0;
    if (spec.motion === 'turn') {
      const angle = (t * spec.rate) % TAU;
      return angle < 0 ? angle + TAU : angle;
    }
    return spec.amplitude * Math.sin(t * spec.rate);
  }

  /** Advances the backdrop clock by at most 100 ms. @param {number} dtMs */
  function update(dtMs) {
    if (disposed) return;
    let step = 0;
    if (Number.isFinite(dtMs)) step = Math.min(MAX_STEP_MS, Math.max(0, dtMs));
    seconds += step / 1000;
    pivot.rotation.z = angleAt(seconds);
    root.updateMatrixWorld(true);
  }

  /** @param {boolean} on */
  function setReducedMotion(on) {
    reduced = on === true;
    if (reduced && !disposed) pivot.rotation.z = 0;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (root.parent) root.parent.remove(root);
    pivot.clear();
    root.clear();
    pivot.rotation.z = 0;
    if (shaftsGeometry) shaftsGeometry.dispose();
    if (shaftsMaterial) shaftsMaterial.dispose();
  }

  return { root, update, setReducedMotion, dispose };
}

export default createBackdropArt;
