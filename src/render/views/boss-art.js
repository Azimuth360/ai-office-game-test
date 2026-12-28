// Version 2 boss art: reads Overwick, Grandwick and Kilnmaw's .glb meshes from
// the latched asset cache and swaps their geometry and one per-boss material
// clone onto V1's existing boss nodes. V1 keeps every node, pose, stage, flame,
// target ring, warning and telegraph.

/** Display names used by the boss .glb node naming scheme. */
const BOSS_NAMES = Object.freeze({
  overwick: 'Overwick',
  grandwick: 'Grandwick',
  kilnmaw: 'Kilnmaw',
});

/** V1 part keys mapped to .glb suffixes for Overwick. */
const OVERWICK_PARTS = Object.freeze({
  body: 'Body',
  eyeOpen: 'EyeOpen',
  eyeClosed: 'EyeClosed',
  normalCap: 'Cap',
  hoverCap: 'HoverCap',
});

/** V1 part keys mapped to .glb suffixes for Grandwick. */
const GRANDWICK_PARTS = Object.freeze({
  body: 'Body',
  eyeOpen: 'EyeOpen',
  eyeClosed: 'EyeClosed',
  normalCap: 'Cap',
  hoverCap: 'HoverCap',
});

/** V1 part keys mapped to .glb suffixes for Kilnmaw. */
const KILNMAW_PARTS = Object.freeze({
  body: 'Body',
  eyeOpen: 'EyeOpen',
  eyeClosed: 'EyeClosed',
  closedGrate: 'ClosedGrate',
  openDoors: 'OpenDoors',
});

/** Frozen part table per boss: V1 part key to .glb mesh suffix. */
const BOSS_PARTS = Object.freeze({
  overwick: OVERWICK_PARTS,
  grandwick: GRANDWICK_PARTS,
  kilnmaw: KILNMAW_PARTS,
});

const STAGES = Object.freeze([1, 2, 3]);

/** Models already dressed by this module, so a second call never clones again. */
const dressedModels = new WeakSet();

/**
 * Finds the mesh with the exact name inside a scene.
 * @param {object|null} scene
 * @param {string} name
 * @returns {object|null}
 */
function findMesh(scene, name) {
  if (!scene || typeof scene.traverse !== 'function') return null;
  let found = null;
  scene.traverse((node) => {
    if (found) return;
    if (node && node.isMesh === true && node.name === name) found = node;
  });
  return found;
}

/**
 * Reads the 15 boss part meshes from a latched asset cache. Keys are
 * `${stage}:${part}` with stage 1 to 3 and the part keys of the boss's own
 * frozen part table. Returns null when the asset, scene, any part, its
 * geometry or its material is missing, or when any material is an array.
 * @param {object|null} assets
 * @param {string} bossId
 * @returns {Map<string, object>|null}
 */
export function readBoss(assets, bossId) {
  const name = typeof bossId === 'string' ? BOSS_NAMES[bossId] : undefined;
  const table = typeof bossId === 'string' ? BOSS_PARTS[bossId] : undefined;
  if (!name || !table || !assets || typeof assets.get !== 'function') return null;
  let asset;
  try {
    asset = assets.get(bossId);
  } catch (_error) {
    return null;
  }
  const scene = asset?.scene ?? null;
  if (!scene || typeof scene.traverse !== 'function') return null;
  const parts = new Map();
  for (const stage of STAGES) {
    for (const part of Object.keys(table)) {
      const meshName = `SM_${name}_S${stage}_${table[part]}`;
      const mesh = findMesh(scene, meshName);
      if (!mesh || !mesh.geometry) return null;
      const material = mesh.material;
      if (!material || Array.isArray(material)) return null;
      const key = `${stage}:${part}`;
      parts.set(key, mesh);
      parts[key] = mesh;
    }
  }
  return parts;
}

/**
 * Dresses one built V1 boss model from the latched V2 asset when every part is
 * available. Finds V1's 15 body, eye and cap or grate and door meshes below
 * model.pivot first using the boss's own part table, then clones the shared
 * asset material once, applies the model rim and hands the clone to own, and
 * finally swaps geometry and material on those meshes. Returns false and
 * changes nothing when anything is missing or unusable.
 * @param {object} model
 * @param {object|null} assets
 * @param {(material: object) => void} own
 * @returns {boolean}
 */
export function dressBoss(model, assets, own) {
  if (!model || !model.pivot || typeof model.pivot.traverse !== 'function') return false;
  if (!model.rim || typeof model.rim.apply !== 'function') return false;
  if (typeof own !== 'function') return false;
  if (dressedModels.has(model)) return true;

  const root = model.root ?? null;
  const rawId = root?.userData?.bossId
    ?? (typeof root?.name === 'string' && root.name.startsWith('boss:')
      ? root.name.slice('boss:'.length)
      : model.bossId);
  const bossId = typeof rawId === 'string' ? rawId : '';
  const table = BOSS_PARTS[bossId];
  if (!BOSS_NAMES[bossId] || !table) return false;

  const source = readBoss(assets, bossId);
  if (!source) return false;

  const partKeys = Object.keys(table);
  const found = new Map();
  let complete = true;
  model.pivot.traverse((node) => {
    if (!complete || !node || node.isMesh !== true) return;
    const stage = node.userData?.stage;
    const part = node.userData?.part;
    if (!Number.isInteger(stage) || stage < 1 || stage > 3) return;
    if (typeof part !== 'string' || !Object.prototype.hasOwnProperty.call(table, part)) {
      return;
    }
    const key = `${stage}:${part}`;
    if (found.has(key)) {
      complete = false;
      return;
    }
    const v2 = source.get(key);
    if (!v2 || !v2.geometry || !v2.material || Array.isArray(v2.material)) {
      complete = false;
      return;
    }
    found.set(key, { mesh: node, v2 });
  });
  if (!complete || found.size !== STAGES.length * partKeys.length) return false;

  const pairs = [];
  for (const stage of STAGES) {
    for (const part of partKeys) {
      const entry = found.get(`${stage}:${part}`);
      if (!entry) return false;
      pairs.push(entry);
    }
  }

  const sourceMaterial = source.get('1:body')?.material;
  if (!sourceMaterial || typeof sourceMaterial.clone !== 'function') return false;
  let clone;
  try {
    clone = sourceMaterial.clone();
  } catch (_error) {
    return false;
  }
  if (!clone) return false;
  clone.name = `boss:${bossId}:v2`;
  try {
    model.rim.apply(clone);
  } catch (_error) {
    if (typeof clone.dispose === 'function') clone.dispose();
    return false;
  }
  try {
    own(clone);
  } catch (_error) {
    return false;
  }

  for (const { mesh, v2 } of pairs) {
    mesh.geometry = v2.geometry;
    mesh.material = clone;
  }
  if (Array.isArray(model.materials)) {
    if (!model.materials.includes(clone)) model.materials.push(clone);
  } else {
    model.materials = [clone];
  }
  dressedModels.add(model);
  return true;
}
