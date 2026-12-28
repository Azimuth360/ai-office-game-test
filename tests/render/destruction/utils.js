// Test helpers for R3 destruction visuals: colour-blind look signatures and
// deterministic snapshots, without touching any protected test helper.
import * as THREE from 'three';

/** Collects visible meshes under an object, respecting inherited visibility. */
export function collectVisible(root) {
  const out = [];
  const visit = (node, parentVisible) => {
    if (!node) return;
    const visible = parentVisible
      && (node.visible !== false || node.userData?.batchSources === true);
    if (!visible) return;
    if (node.isMesh && node.userData?.type !== 'destructionBatch') out.push(node);
    for (const child of node.children ?? []) visit(child, visible);
  };
  visit(root, true);
  return out;
}

/** Finds meshes by userData.type at any depth, visible or hidden. */
export function sourceMeshes(root, type) {
  const out = [];
  const visit = (node) => {
    if (!node) return;
    if (node.isMesh && node.userData?.type === type) out.push(node);
    for (const child of node.children ?? []) visit(child);
  };
  visit(root);
  return out;
}

/** Colour-independent material signature. */
export function materialLook(material) {
  if (Array.isArray(material)) return material.map(materialLook).join('+');
  if (!material) return 'none';
  return [
    material.name ?? material.type ?? 'material',
    material.type ?? '',
    material.transparent === true ? 'transparent' : 'opaque',
    String(material.side ?? 0),
    Math.round((Number.isFinite(material.metalness) ? material.metalness : 0) * 100),
    Math.round((Number.isFinite(material.roughness) ? material.roughness : 0) * 100),
    (material.emissiveIntensity ?? 0) > 0 ? 'emissive' : 'flat',
  ].join('|');
}

/** Colour-independent geometry signature. */
export function geometryLook(geometry) {
  return [
    geometry?.name ?? 'geometry',
    geometry?.attributes?.position?.count ?? 0,
    Math.round((geometry?.boundingBox
      ? geometry.boundingBox.max.x - geometry.boundingBox.min.x
      : 0) * 1000),
  ].join('|');
}

/**
 * A sorted list of visible mesh/material/geometry descriptors. Colours are not
 * included, so equal signatures mean equal looks ignoring colour.
 */
export function lookSignature(meshes) {
  return meshes.map((mesh) => {
    const count = mesh.isInstancedMesh ? mesh.count : 1;
    return [
      mesh.userData?.part ?? mesh.userData?.type ?? 'mesh',
      mesh.userData?.stage ?? '',
      mesh.userData?.kind ?? mesh.userData?.pickupKind ?? '',
      geometryLook(mesh.geometry),
      materialLook(mesh.material),
      count,
    ].join('~');
  }).sort();
}

function round(value) {
  return Math.round(value * 1e5) / 1e5;
}

function plainUserData(userData) {
  const out = {};
  for (const [key, value] of Object.entries(userData ?? {})) {
    if (key === 'box') {
      out.box = value ? {
        min: { x: round(value.min.x), y: round(value.min.y), z: round(value.min.z) },
        max: { x: round(value.max.x), y: round(value.max.y), z: round(value.max.z) },
      } : null;
    } else if (value === null || typeof value !== 'object') {
      out[key] = value;
    }
  }
  return out;
}

function materialSnapshot(material) {
  if (Array.isArray(material)) return material.map(materialSnapshot);
  if (!material) return null;
  return {
    name: material.name ?? null,
    type: material.type ?? null,
    transparent: material.transparent === true,
    opacity: round(Number.isFinite(material.opacity) ? material.opacity : 1),
    emissiveIntensity: round(Number.isFinite(material.emissiveIntensity) ? material.emissiveIntensity : 0),
    color: typeof material.color?.getHexString === 'function' ? material.color.getHexString() : null,
  };
}

/** Snapshot of one mesh for last-state equality checks. */
export function meshSnapshot(mesh) {
  const record = {
    name: mesh.name,
    geometry: geometryLook(mesh.geometry),
    material: materialSnapshot(mesh.material),
    position: [round(mesh.position.x), round(mesh.position.y), round(mesh.position.z)],
    rotation: [round(mesh.rotation.x), round(mesh.rotation.y), round(mesh.rotation.z)],
    scale: [round(mesh.scale.x), round(mesh.scale.y), round(mesh.scale.z)],
    userData: plainUserData(mesh.userData),
  };
  if (mesh.isInstancedMesh) {
    const data = mesh.instanceMatrix.array;
    const first = [];
    const used = mesh.count * 16;
    for (let i = 0; i < used; i++) first.push(round(data[i]));
    record.count = mesh.count;
    record.instances = first;
  }
  return record;
}

/** Stage groups of the three views whose root children must stay empty. */
export function stageOf(scene, viewName) {
  return scene.getObjectByName(`${viewName}:stage`) ?? null;
}

/**
 * Visible-mesh snapshot of a view, combining its root and any stage group.
 * Cosmetic shards/dust are excluded; everything else must match state alone.
 */
export function viewSnapshot(view, scene, viewName) {
  const roots = [view.root];
  const stage = stageOf(scene, viewName);
  if (stage) roots.push(stage);
  const meshes = [];
  const seen = new Set();
  for (const root of roots) {
    for (const mesh of collectVisible(root)) {
      if (seen.has(mesh)) continue;
      seen.add(mesh);
      if (mesh.userData?.type === 'cosmetic') continue;
      meshes.push(mesh);
    }
  }
  return meshes
    .map(meshSnapshot)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Finds visible meshes in the destruction root by a userData predicate. */
export function findMeshes(root, predicate) {
  return collectVisible(root).filter(predicate);
}

/** Small helper to build a valid SolidState with matching status. */
export function solidState(id, stage, over = {}) {
  const status = stage === 'gone' ? 'gone' : stage === 'warning' ? 'warning' : 'intact';
  return { id, status, stage, hp: 1, ticks: 0, toppleDir: null, ...over };
}

/** Returns a plain solid box from an arena def. */
export function boxFromDef(def) {
  return {
    min: { ...def.min },
    max: { ...def.max },
  };
}

/** World-space AABB of a mesh's unit-box transform. */
export function transformedBox(pose) {
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(pose.x, pose.y, pose.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.rotationX, pose.rotationY, pose.rotationZ)),
    new THREE.Vector3(pose.scaleX, pose.scaleY, pose.scaleZ),
  );
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const point = new THREE.Vector3();
  for (const x of [-0.5, 0.5]) {
    for (const y of [-0.5, 0.5]) {
      for (const z of [-0.5, 0.5]) {
        point.set(x, y, z).applyMatrix4(matrix);
        min.x = Math.min(min.x, point.x);
        min.y = Math.min(min.y, point.y);
        min.z = Math.min(min.z, point.z);
        max.x = Math.max(max.x, point.x);
        max.y = Math.max(max.y, point.y);
        max.z = Math.max(max.z, point.z);
      }
    }
  }
  return { min, max };
}
