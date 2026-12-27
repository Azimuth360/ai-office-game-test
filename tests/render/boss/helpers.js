// Shared fixtures and geometry-inspection helpers for the boss-art tests.
import * as THREE from 'three';
import { createBossView } from '../../../src/render/views/boss.js';
import { makeArena, makeViewContext } from '../helpers/fixtures.js';
import { THEMES } from '../../../src/art/themes.js';

/** Builds a hand-made BossState. */
export function bossState(over = {}) {
  return {
    bossId: 'overwick',
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    facing: { x: 0, z: 1 },
    hp: 12,
    maxHp: 12,
    stage: 1,
    phase: 'hunt',
    phaseTicks: 0,
    attack: null,
    targetPos: null,
    ...over,
  };
}

/** Wraps a boss state in a render frame. */
export function frameFor(boss, over = {}) {
  return {
    prev: null,
    curr: { boss },
    alpha: 1,
    events: [],
    dtMs: 16,
    zoom: 0.5,
    ...over,
  };
}

/** Creates a view context and boss view ready for updates. */
export function createBossHarness({
  reducedMotion = false, arena = makeArena(), load = true,
} = {}) {
  const context = makeViewContext({ reducedMotion });
  const view = createBossView(context.ctx);
  if (load) {
    context.shadows.loadArena(arena);
    view.load(arena, THEMES.graybox);
  }
  const draw = (boss, extra = {}) => {
    view.update(frameFor(boss, extra));
  };
  return { context, view, arena, draw };
}

/** Visible meshes under a root, respecting ancestor visibility. */
export function visibleMeshes(root) {
  const out = [];
  const visit = (object, parentVisible) => {
    if (!object) return;
    const visible = parentVisible && object.visible !== false;
    if (!visible) return;
    if (object.isMesh) out.push(object);
    for (const child of object.children ?? []) visit(child, visible);
  };
  visit(root, true);
  return out;
}

/** World-space vertices of the given meshes. */
export function worldVertices(meshes) {
  const out = [];
  const scratch = new THREE.Vector3();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const position = mesh.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      scratch.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      out.push({ x: scratch.x, y: scratch.y, z: scratch.z, mesh });
    }
  }
  return out;
}

/** World-space vertices of all visible meshes under a root. */
export function visibleWorldVertices(root) {
  root.updateMatrixWorld(true);
  return worldVertices(visibleMeshes(root));
}

/** Triangle count of a list of meshes. */
export function triangleCount(meshes) {
  let total = 0;
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    const count = geometry.index ? geometry.index.count : geometry.getAttribute('position').count;
    total += count / 3;
  }
  return total;
}

/** Width at 12 evenly spaced heights along an axis ('x' or 'z'). */
export function silhouetteWidths(vertices, axis = 'x') {
  if (vertices.length === 0) return new Array(12).fill(0);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const vertex of vertices) {
    minY = Math.min(minY, vertex.y);
    maxY = Math.max(maxY, vertex.y);
  }
  const span = maxY - minY;
  const mins = new Array(12).fill(Infinity);
  const maxs = new Array(12).fill(-Infinity);
  for (const vertex of vertices) {
    const bin = span > 1e-9
      ? Math.min(11, Math.max(0, Math.floor(((vertex.y - minY) / span) * 12)))
      : 0;
    const value = vertex[axis];
    if (value < mins[bin]) mins[bin] = value;
    if (value > maxs[bin]) maxs[bin] = value;
  }
  return mins.map((min, i) => (maxs[i] >= min ? Number((maxs[i] - min).toFixed(5)) : 0));
}

/** Signed-silhouette edges at 12 heights for a view direction. */
export function silhouetteEdges(vertices, axis = 'x', sign = 1) {
  if (vertices.length === 0) return new Array(12).fill(null);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const vertex of vertices) {
    minY = Math.min(minY, vertex.y);
    maxY = Math.max(maxY, vertex.y);
  }
  const span = maxY - minY;
  const mins = new Array(12).fill(Infinity);
  const maxs = new Array(12).fill(-Infinity);
  for (const vertex of vertices) {
    const bin = span > 1e-9
      ? Math.min(11, Math.max(0, Math.floor(((vertex.y - minY) / span) * 12)))
      : 0;
    const value = vertex[axis] * sign;
    if (value < mins[bin]) mins[bin] = value;
    if (value > maxs[bin]) maxs[bin] = value;
  }
  return mins.map((min, i) => (maxs[i] >= min
    ? [Number(min.toFixed(5)), Number(maxs[i].toFixed(5))] : null));
}

/** True when every matrix in an object subtree is finite. */
export function matricesFinite(root) {
  root.updateMatrixWorld(true);
  let ok = true;
  root.traverse((node) => {
    if (!node?.matrixWorld) return;
    if (!node.matrixWorld.elements.every(Number.isFinite)) ok = false;
    if (!node.matrix?.elements?.every(Number.isFinite)) ok = false;
  });
  return ok;
}

/** Captures every local/world matrix under a root for determinism checks. */
export function captureMatrices(root) {
  root.updateMatrixWorld(true);
  const out = [];
  root.traverse((node) => {
    out.push({
      name: node.name,
      visible: node.visible,
      matrix: Array.from(node.matrix.elements),
      world: Array.from(node.matrixWorld.elements),
    });
  });
  return out;
}

/** True when a point is inside the forbidden backdrop volume. */
export function backdropPointBad(point, arena) {
  const xmin = arena.boundsMin.x;
  const xmax = arena.boundsMax.x;
  const zmin = arena.boundsMin.z;
  const zmax = arena.boundsMax.z;
  const inside = point.x >= xmin && point.x <= xmax
    && point.z >= zmin && point.z <= zmax
    && point.y > arena.boundsMin.y;
  return inside || point.z > zmax;
}
