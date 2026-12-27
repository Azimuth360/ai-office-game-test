// Destructible cover shapes, crack/chip patterns, warning chevrons and the
// toppling-pillar pose. Everything here is load-time geometry or pure maths.
import * as THREE from 'three';
import { COVER } from '../contracts/constants.js';

/** Shared look constants for damage stages. */
export const COVER_LOOK = Object.freeze({
  askewDegrees: 3,
  shakeHz: 8,
  shakeAmplitude: 0.05,
  bridgeSag: 0.06,
  outlinePulseHz: 4,
  heavyBandHeights: [-0.25, 0.25],
  notch: 0.28,
});

/**
 * Merges transformed geometries into one non-indexed BufferGeometry with
 * position, normal and uv attributes. Used only while building styles in load().
 * @param {Array<{ geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4 }>} parts
 * @returns {THREE.BufferGeometry}
 */
export function mergeGeometries(parts) {
  const positions = [];
  const normals = [];
  const uvs = [];
  for (const { geometry, matrix } of parts) {
    const copy = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) copy.applyMatrix4(matrix);
    const position = copy.getAttribute('position');
    const normal = copy.getAttribute('normal');
    const uv = copy.getAttribute('uv');
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      if (normal) normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      else normals.push(0, 1, 0);
      if (uv) uvs.push(uv.getX(i), uv.getY(i));
      else uvs.push(0, 0);
    }
    copy.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/**
 * Builds a matrix that places a unit box along the segment a-b with the given
 * vertical and depth cross-section.
 * @param {number[]} a
 * @param {number[]} b
 * @param {number} height
 * @param {number} depth
 * @returns {THREE.Matrix4}
 */
export function segmentMatrix(a, b, height, depth) {
  const from = new THREE.Vector3(a[0], a[1], a[2]);
  const to = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = to.clone().sub(from);
  const length = Math.max(1e-6, dir.length());
  dir.divideScalar(length);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
  const mid = from.add(to).multiplyScalar(0.5);
  return new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(length, height, depth));
}

/** @returns {THREE.BufferGeometry} */
function buildBars(bars) {
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const parts = bars.map(({ a, b, height, depth }) => ({
    geometry: unit,
    matrix: segmentMatrix(a, b, height, depth),
  }));
  const merged = mergeGeometries(parts);
  unit.dispose();
  merged.name = 'coverBars';
  return merged;
}

/**
 * Wireframe-like cube frame used for warning outlines and tide markers.
 * @returns {THREE.BufferGeometry}
 */
export function createFrameGeometry() {
  const t = 0.055;
  const edge = 1 + t;
  const bars = [];
  for (const y of [-0.5, 0.5]) {
    for (const z of [-0.5, 0.5]) {
      bars.push({ a: [-edge / 2, y, z], b: [edge / 2, y, z], height: t, depth: t });
    }
  }
  for (const x of [-0.5, 0.5]) {
    for (const z of [-0.5, 0.5]) {
      bars.push({ a: [x, -edge / 2, z], b: [x, edge / 2, z], height: t, depth: t });
    }
  }
  for (const x of [-0.5, 0.5]) {
    for (const y of [-0.5, 0.5]) {
      bars.push({ a: [x, y, -edge / 2], b: [x, y, edge / 2], height: t, depth: t });
    }
  }
  const geometry = buildBars(bars);
  geometry.name = 'coverFrame';
  return geometry;
}

/**
 * Dark jagged crack strips wrapped around the outside of a unit box.
 * @returns {THREE.BufferGeometry}
 */
export function createCrackGeometry() {
  const ts = 0.022;
  const wd = 0.05;
  const bars = [
    { a: [-0.28, 0.511, -0.34], b: [-0.02, 0.511, -0.04], height: ts, depth: wd },
    { a: [-0.02, 0.511, -0.04], b: [0.1, 0.511, 0.12], height: ts, depth: wd },
    { a: [0.1, 0.511, 0.12], b: [-0.14, 0.511, 0.36], height: ts, depth: wd },
    { a: [-0.32, 0.08, 0.511], b: [-0.06, 0.34, 0.511], height: wd, depth: ts },
    { a: [-0.06, 0.34, 0.511], b: [0.16, 0.06, 0.511], height: wd, depth: ts },
    { a: [0.16, 0.06, 0.511], b: [0.3, -0.22, 0.511], height: wd, depth: ts },
    { a: [-0.24, 0.06, -0.511], b: [0.08, 0.3, -0.511], height: wd, depth: ts },
    { a: [0.08, 0.3, -0.511], b: [0.28, -0.04, -0.511], height: wd, depth: ts },
    { a: [0.511, 0.06, -0.26], b: [0.511, 0.32, 0.04], height: wd, depth: ts },
    { a: [0.511, 0.32, 0.04], b: [0.511, -0.02, 0.3], height: wd, depth: ts },
    { a: [-0.511, 0.08, 0.24], b: [-0.511, 0.34, -0.08], height: wd, depth: ts },
    { a: [-0.511, 0.34, -0.08], b: [-0.511, 0.02, -0.3], height: wd, depth: ts },
  ];
  const geometry = buildBars(bars);
  geometry.name = 'coverCrack';
  return geometry;
}

/**
 * A unit box with one top corner cut away, used by damaged crates.
 * @param {number} [notch]
 * @returns {THREE.BufferGeometry}
 */
export function createNotchGeometry(notch = COVER_LOOK.notch) {
  const n = Math.max(0.08, Math.min(0.45, notch));
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const parts = [
    { geometry: unit, matrix: new THREE.Matrix4().compose(
      new THREE.Vector3(0, -n / 2, 0), new THREE.Quaternion(), new THREE.Vector3(1, 1 - n, 1),
    ) },
    { geometry: unit, matrix: new THREE.Matrix4().compose(
      new THREE.Vector3(-n / 2, 0.5 - n / 2, 0), new THREE.Quaternion(), new THREE.Vector3(1 - n, n, 1),
    ) },
    { geometry: unit, matrix: new THREE.Matrix4().compose(
      new THREE.Vector3(0.5 - n / 2, 0.5 - n / 2, -n / 2), new THREE.Quaternion(),
      new THREE.Vector3(n, n, 1 - n),
    ) },
  ];
  const merged = mergeGeometries(parts);
  unit.dispose();
  merged.name = 'coverNotched';
  return merged;
}

/**
 * A single V chevron lying flat in the XZ plane and pointing toward +z.
 * @returns {THREE.BufferGeometry}
 */
export function createChevronGeometry() {
  const geometry = buildBars([
    { a: [-0.2, 0, -0.14], b: [0, 0, 0.16], height: 0.045, depth: 0.085 },
    { a: [0.2, 0, -0.14], b: [0, 0, 0.16], height: 0.045, depth: 0.085 },
  ]);
  geometry.name = 'coverChevron';
  return geometry;
}

/**
 * Unit square floor outline with chevrons pointing toward +x.
 * @returns {THREE.BufferGeometry}
 */
export function createToppleOutlineGeometry() {
  const bars = [
    { a: [-0.5, 0, -0.5], b: [0.5, 0, -0.5], height: 0.02, depth: 0.05 },
    { a: [-0.5, 0, 0.5], b: [0.5, 0, 0.5], height: 0.02, depth: 0.05 },
    { a: [-0.5, 0, -0.5], b: [-0.5, 0, 0.5], height: 0.02, depth: 0.05 },
    { a: [0.5, 0, -0.5], b: [0.5, 0, 0.5], height: 0.02, depth: 0.05 },
  ];
  for (const cx of [-0.24, 0.02, 0.28]) {
    bars.push({ a: [cx + 0.1, 0.012, 0], b: [cx - 0.1, 0.012, 0.14], height: 0.02, depth: 0.055 });
    bars.push({ a: [cx + 0.1, 0.012, 0], b: [cx - 0.1, 0.012, -0.14], height: 0.02, depth: 0.055 });
  }
  const geometry = buildBars(bars);
  geometry.name = 'coverToppleOutline';
  return geometry;
}

/**
 * Unit rectangular band ring in the XZ plane, used as metal straps on heavy cover.
 * @returns {THREE.BufferGeometry}
 */
export function createBandRingGeometry() {
  const t = 0.075;
  const h = 0.11;
  const geometry = buildBars([
    { a: [-0.5 - t / 2, 0, -0.5], b: [0.5 + t / 2, 0, -0.5], height: h, depth: t },
    { a: [-0.5 - t / 2, 0, 0.5], b: [0.5 + t / 2, 0, 0.5], height: h, depth: t },
    { a: [-0.5, 0, -0.5 - t / 2], b: [-0.5, 0, 0.5 + t / 2], height: h, depth: t },
    { a: [0.5, 0, -0.5 - t / 2], b: [0.5, 0, 0.5 + t / 2], height: h, depth: t },
  ]);
  geometry.name = 'coverBandRing';
  return geometry;
}

/**
 * Computes the toppling-pillar mesh pose. With out omitted a fresh plain object
 * is returned. The pose rotates around the bottom edge on the side it falls to
 * and blends length and thickness so t = 1 lands exactly in solidBoxAt.
 * @param {object} def SolidDef
 * @param {{ ticks?: number, toppleDir?: string|null }} state
 * @param {number} alpha
 * @param {object} [out]
 * @returns {{ x: number, y: number, z: number, rotationX: number, rotationY: number,
 *   rotationZ: number, scaleX: number, scaleY: number, scaleZ: number,
 *   t: number, u: number, angle: number, length: number, thickness: number }}
 */
export function topplePose(def, state, alpha, out = {}) {
  const rawT = 1 - ((Number.isFinite(state?.ticks) ? state.ticks : 0) - (Number.isFinite(alpha) ? alpha : 0))
    / COVER.toppleTicks;
  const t = Math.min(1, Math.max(0, rawT));
  const u = t * t;
  const direction = state?.toppleDir ?? '+x';
  const axis = direction[1] === 'z' ? 'z' : 'x';
  const sign = direction[0] === '-' ? -1 : 1;
  const height = def.max.y - def.min.y;
  const finalLength = Math.min(height, COVER.toppledMaxLength);
  const originalThickness = def.max[axis] - def.min[axis];
  const length = height + (finalLength - height) * u;
  const thickness = originalThickness + (COVER.toppledHeight - originalThickness) * u;
  const angle = (Math.PI / 2) * u;
  const perpendicular = axis === 'x'
    ? def.max.z - def.min.z
    : def.max.x - def.min.x;

  let x = (def.min.x + def.max.x) / 2;
  let y = (def.min.y + def.max.y) / 2;
  let z = (def.min.z + def.max.z) / 2;
  let rotationX = 0;
  let rotationZ = 0;

  if (axis === 'x') {
    const pivotX = sign > 0 ? def.max.x : def.min.x;
    const pivotY = def.min.y;
    const localX = -sign * (thickness / 2);
    const localY = length / 2;
    rotationZ = -sign * angle;
    const cos = Math.cos(rotationZ);
    const sin = Math.sin(rotationZ);
    x = pivotX + localX * cos - localY * sin;
    y = pivotY + localX * sin + localY * cos;
    z = (def.min.z + def.max.z) / 2;
  } else {
    const pivotZ = sign > 0 ? def.max.z : def.min.z;
    const pivotY = def.min.y;
    const localY = length / 2;
    const localZ = -sign * (thickness / 2);
    rotationX = sign * angle;
    const cos = Math.cos(rotationX);
    const sin = Math.sin(rotationX);
    y = pivotY + localY * cos - localZ * sin;
    z = pivotZ + localY * sin + localZ * cos;
    x = (def.min.x + def.max.x) / 2;
  }

  out.x = x;
  out.y = y;
  out.z = z;
  out.rotationX = rotationX;
  out.rotationY = 0;
  out.rotationZ = rotationZ;
  out.scaleX = axis === 'x' ? thickness : perpendicular;
  out.scaleY = length;
  out.scaleZ = axis === 'x' ? perpendicular : thickness;
  out.t = t;
  out.u = u;
  out.angle = angle;
  out.length = length;
  out.thickness = thickness;
  return out;
}
