// Draw-call helpers shared by the render-core tests. A visible mesh costs one
// call, or one per geometry group when it has a material array. The shadow pass
// costs one more call per visible caster mesh.
import { getArena } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { createArenaMesh } from '../../../src/render/arena-mesh.js';

export const ARENA_DRAW_CALL_LIMIT = 60;
export const TOTAL_DRAW_CALL_LIMIT = 200;

function meshCallCount(mesh) {
  if (Array.isArray(mesh.material)) {
    const groups = mesh.geometry?.groups;
    if (groups && groups.length) return groups.filter((group) => group.count > 0).length;
    return mesh.material.length;
  }
  return 1;
}

/**
 * Counts normal draw calls in an object subtree, skipping hidden branches.
 * @param {object} root
 * @returns {number}
 */
export function countDrawCalls(root) {
  let calls = 0;
  const visit = (object, parentVisible) => {
    if (!object) return;
    const visible = parentVisible && object.visible !== false;
    if (!visible) return;
    if (object.isMesh) calls += meshCallCount(object);
    for (const child of object.children ?? []) visit(child, visible);
  };
  visit(root, true);
  return calls;
}

/**
 * Counts shadow-map draw calls: one per visible mesh that casts a shadow.
 * @param {object} root
 * @returns {number}
 */
export function countShadowDrawCalls(root) {
  let calls = 0;
  const visit = (object, parentVisible) => {
    if (!object) return;
    const visible = parentVisible && object.visible !== false;
    if (!visible) return;
    if (object.isMesh && object.castShadow === true) calls += 1;
    for (const child of object.children ?? []) visit(child, visible);
  };
  visit(root, true);
  return calls;
}

/** Normal plus shadow-pass calls. @param {object} root @returns {number} */
export function countTotalCalls(root) {
  return countDrawCalls(root) + countShadowDrawCalls(root);
}

/** Measures the Mossgear arena mesh against item 1's limit. */
export function measureMossgearArena() {
  const root = createArenaMesh(getArena('mossgear'), THEMES.mossgear);
  return { root, calls: countDrawCalls(root), limit: ARENA_DRAW_CALL_LIMIT };
}
