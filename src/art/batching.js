// Static arena batching: folds the permanent ground meshes built by
// createArenaMesh into a handful of vertex-coloured meshes grouped by the
// material properties and shadow flags that cannot be merged away.
import * as THREE from 'three';

/** Roots already processed by batchArena, so a second call is a no-op. */
const BATCHED_ROOTS = new WeakSet();

/**
 * True when a material can be reproduced by a vertex-coloured standard material.
 * Everything with its own shading or blending model stays as a separate mesh.
 * @param {object} material
 * @returns {boolean}
 */
function isPlainStandardMaterial(material) {
  if (!material || material.isMeshStandardMaterial !== true) return false;
  if (material.isMeshPhysicalMaterial === true) return false;
  if (material.transparent === true) return false;
  if (material.opacity !== undefined && material.opacity !== 1) return false;
  if (material.alphaTest !== undefined && material.alphaTest !== 0) return false;
  if (material.side !== THREE.FrontSide) return false;
  if (material.wireframe === true) return false;
  if (material.vertexColors === true) return false;
  if (material.visible === false) return false;
  if (material.flatShading === true) return false;
  if (material.blending !== undefined && material.blending !== THREE.NormalBlending) return false;
  if (material.depthWrite === false) return false;
  if (material.premultipliedAlpha === true) return false;
  if (material.emissive) {
    const { r = 0, g = 0, b = 0 } = material.emissive;
    if (r !== 0 || g !== 0 || b !== 0) return false;
  }
  for (const key of Object.keys(material)) {
    const value = material[key];
    if (value && value.isTexture === true) return false;
  }
  return true;
}

/**
 * True when every material on a mesh is a plain standard material.
 * @param {object|object[]} material
 * @returns {boolean}
 */
function materialsArePlain(material) {
  if (Array.isArray(material)) {
    if (material.length === 0) return false;
    return material.every((entry) => isPlainStandardMaterial(entry));
  }
  return isPlainStandardMaterial(material);
}

/**
 * True when a mesh can be merged without losing instancing, skinning, morphs,
 * hidden state or child objects.
 * @param {object} mesh
 * @returns {boolean}
 */
function canMergeMesh(mesh) {
  if (!mesh || mesh.isMesh !== true) return false;
  if (mesh.isInstancedMesh === true || mesh.isSkinnedMesh === true
    || mesh.isBatchedMesh === true) return false;
  if (mesh.visible === false) return false;
  if (mesh.children && mesh.children.length > 0) return false;
  const geometry = mesh.geometry;
  if (!geometry || geometry.isInstancedBufferGeometry === true) return false;
  const position = geometry.attributes?.position;
  const normal = geometry.attributes?.normal;
  if (!position || !normal || position.itemSize !== 3 || normal.itemSize !== 3) return false;
  if (geometry.morphAttributes && Object.keys(geometry.morphAttributes).length > 0) return false;
  return materialsArePlain(mesh.material);
}

/**
 * Returns the draw ranges a mesh contributes and their materials. A material
 * list uses each geometry group; a single material uses the whole geometry.
 * @param {object} mesh
 * @returns {{start:number, count:number, material:object}[]}
 */
function rangesForMesh(mesh) {
  const geometry = mesh.geometry;
  const material = mesh.material;
  const indexed = geometry.index !== null && geometry.index !== undefined;
  const total = indexed ? geometry.index.count : geometry.attributes.position.count;
  const fullRange = (mat) => [{ start: 0, count: total, material: mat }];
  if (!Array.isArray(material)) return fullRange(material);
  const groups = geometry.groups;
  if (!groups || groups.length === 0) return fullRange(material[0]);
  const ranges = [];
  for (const group of groups) {
    if (!group || !(group.count > 0)) continue;
    const mat = material[group.materialIndex];
    if (!mat) continue;
    ranges.push({
      start: Math.max(0, Math.floor(group.start ?? 0)),
      count: Math.floor(group.count),
      material: mat,
    });
  }
  return ranges;
}

/**
 * Creates the batch accumulator for one key.
 * @param {number} roughness
 * @param {number} metalness
 * @param {boolean} castShadow
 * @param {boolean} receiveShadow
 * @returns {object}
 */
function createBatch(roughness, metalness, castShadow, receiveShadow) {
  return {
    roughness,
    metalness,
    castShadow,
    receiveShadow,
    positions: [],
    normals: [],
    colors: [],
    indices: [],
    vertexCount: 0,
  };
}

/**
 * Copies one draw range of a geometry into a batch, transformed into root space.
 * Only the vertices the range actually uses are copied.
 * @param {object} batch
 * @param {object} geometry
 * @param {{start:number, count:number, material:object}} range
 * @param {THREE.Matrix4} matrix  child-to-root transform
 * @param {THREE.Matrix3} normalMatrix
 * @param {boolean} flipWinding  the transform has a negative determinant
 */
function appendRange(batch, geometry, range, matrix, normalMatrix, flipWinding) {
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const index = geometry.index;
  const total = index ? index.count : position.count;
  const start = Math.min(Math.max(0, range.start), total);
  const end = Math.min(start + Math.max(0, range.count), total);
  const color = range.material.color;
  const cr = color?.r ?? 1;
  const cg = color?.g ?? 1;
  const cb = color?.b ?? 1;
  const firstIndex = batch.indices.length;

  /** @param {number} sourceIndex */
  const pushVertex = (sourceIndex) => {
    const point = new THREE.Vector3(
      position.getX(sourceIndex), position.getY(sourceIndex), position.getZ(sourceIndex),
    ).applyMatrix4(matrix);
    batch.positions.push(point.x, point.y, point.z);
    const vector = new THREE.Vector3(
      normal.getX(sourceIndex), normal.getY(sourceIndex), normal.getZ(sourceIndex),
    ).applyMatrix3(normalMatrix).normalize();
    batch.normals.push(vector.x, vector.y, vector.z);
    batch.colors.push(cr, cg, cb);
    batch.vertexCount += 1;
  };

  if (index) {
    const remap = new Map();
    for (let i = start; i < end; i++) {
      const sourceIndex = index.getX(i);
      let mapped = remap.get(sourceIndex);
      if (mapped === undefined) {
        mapped = batch.vertexCount;
        remap.set(sourceIndex, mapped);
        pushVertex(sourceIndex);
      }
      batch.indices.push(mapped);
    }
  } else {
    for (let i = start; i < end; i++) {
      const mapped = batch.vertexCount;
      pushVertex(i);
      batch.indices.push(mapped);
    }
  }

  if (flipWinding) {
    for (let i = firstIndex; i + 2 < batch.indices.length; i += 3) {
      const swap = batch.indices[i + 1];
      batch.indices[i + 1] = batch.indices[i + 2];
      batch.indices[i + 2] = swap;
    }
  }
}

/**
 * Builds the indexed geometry for one batch.
 * @param {object} batch
 * @returns {THREE.BufferGeometry}
 */
function buildBatchGeometry(batch) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(batch.positions), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(batch.normals), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(batch.colors), 3));
  const IndexArray = batch.vertexCount > 65535 ? Uint32Array : Uint16Array;
  geometry.setIndex(new THREE.BufferAttribute(new IndexArray(batch.indices), 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Merges the permanent arena meshes under a createArenaMesh group in place.
 * Meshes with a different roughness, metalness or shadow flag become separate
 * batches; the original meshes are kept under a hidden source group so lookup
 * tests can still find them. Meshes that cannot be represented exactly stay
 * visible and untouched.
 * @param {THREE.Group} root  arena mesh group from createArenaMesh
 * @param {object|null} [tracker]  resource tracker for the new resources
 * @returns {THREE.Group} the same root
 */
export function batchArena(root, tracker = null) {
  if (!root || BATCHED_ROOTS.has(root)) return root;
  const children = [...(root.children ?? [])];
  if (!children.some((child) => child && child.isMesh === true)) return root;

  root.updateMatrixWorld(true);
  const rootInverse = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const batches = new Map();
  const hiddenSources = [];

  for (const child of children) {
    if (!canMergeMesh(child)) continue;
    const ranges = rangesForMesh(child);
    if (ranges.length === 0) continue;
    const matrix = new THREE.Matrix4().multiplyMatrices(rootInverse, child.matrixWorld);
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const flipWinding = matrix.determinant() < 0;
    for (const range of ranges) {
      const material = range.material;
      const roughness = Number.isFinite(material.roughness) ? material.roughness : 1;
      const metalness = Number.isFinite(material.metalness) ? material.metalness : 0;
      const castShadow = child.castShadow === true;
      const receiveShadow = child.receiveShadow === true;
      const key = `${roughness}|${metalness}|${castShadow ? 1 : 0}|${receiveShadow ? 1 : 0}`;
      let batch = batches.get(key);
      if (!batch) {
        batch = createBatch(roughness, metalness, castShadow, receiveShadow);
        batches.set(key, batch);
      }
      appendRange(batch, child.geometry, range, matrix, normalMatrix, flipWinding);
    }
    hiddenSources.push(child);
  }

  if (batches.size === 0) return root;

  if (!root.userData) root.userData = {};
  if (!Array.isArray(root.userData.ownedGeometries)) root.userData.ownedGeometries = [];
  if (!Array.isArray(root.userData.ownedMaterials)) root.userData.ownedMaterials = [];

  let number = 0;
  for (const batch of batches.values()) {
    number += 1;
    const geometry = buildBatchGeometry(batch);
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: batch.roughness,
      metalness: batch.metalness,
    });
    tracker?.addGeometry?.(geometry);
    tracker?.addMaterial?.(material);
    root.userData.ownedGeometries.push(geometry);
    root.userData.ownedMaterials.push(material);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `arenaBatch:${number}`;
    mesh.userData = { type: 'arenaBatch', layer: 'arena', part: 'arenaBatch' };
    mesh.castShadow = batch.castShadow;
    mesh.receiveShadow = batch.receiveShadow;
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = true;
    root.add(mesh);
  }

  const sourceGroup = new THREE.Group();
  sourceGroup.name = 'arena:source';
  sourceGroup.visible = false;
  sourceGroup.userData = { type: 'arenaSource', layer: 'arena' };
  for (const source of hiddenSources) {
    root.remove(source);
    sourceGroup.add(source);
  }
  root.add(sourceGroup);
  BATCHED_ROOTS.add(root);
  return root;
}

export default { batchArena };
