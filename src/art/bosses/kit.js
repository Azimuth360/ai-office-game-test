// Shared low-poly helpers for the procedural boss rigs and their props.
import * as THREE from 'three';
import { mergeParts } from '../characters/rig.js';
import { lathe, TAU } from '../characters/kit.js';

/** Safely reads a finite number, falling back when the value is broken. */
export const num = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);

/** Clamps a value to [0, 1], treating non-finite values as 0. */
export const clamp01 = (value) => Math.min(1, Math.max(0, num(value, 0)));

/**
 * Wraps a geometry with its flat vertex colour for mergeParts().
 * @param {THREE.BufferGeometry} geometry
 * @param {string} color
 * @returns {{ geometry: THREE.BufferGeometry, color: string }}
 */
export function colored(geometry, color) {
  return { geometry, color };
}

/**
 * Merges coloured parts into one vertex-coloured geometry and disposes the
 * temporary inputs. The merged geometry is owned by the caller.
 * @param {{ geometry: THREE.BufferGeometry, color: string }[]} parts
 * @param {string} name
 * @param {object} [userData]
 * @returns {THREE.BufferGeometry}
 */
export function mergeColored(parts, name, userData = {}) {
  const merged = mergeParts(parts, [0, 0, 0]);
  for (const { geometry } of parts) geometry.dispose();
  merged.name = name;
  merged.userData = { ...(merged.userData ?? {}), ...userData };
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds a lathe from [radius, y] pairs.
 * @param {[number, number][]} profile
 * @param {number} [segments]
 * @returns {THREE.LatheGeometry}
 */
export function profileLathe(profile, segments = 12) {
  return lathe(profile, segments);
}

/**
 * Translates a geometry vertically so its lowest vertex rests at y = 0.
 * @param {THREE.BufferGeometry} geometry
 * @returns {THREE.BufferGeometry}
 */
export function settleOnFloor(geometry) {
  geometry.computeBoundingBox();
  const minY = geometry.boundingBox?.min?.y;
  if (Number.isFinite(minY) && minY < 0) geometry.translate(0, -minY, 0);
  return geometry;
}

/**
 * A single flat ring on the XZ plane, with the outer edge at `outer`.
 * @param {number} inner
 * @param {number} outer
 * @param {number} [segments]
 * @param {number} [thetaStart]
 * @param {number} [thetaLength]
 * @returns {THREE.RingGeometry}
 */
export function flatRing(inner, outer, segments = 28, thetaStart = 0, thetaLength = TAU) {
  const geometry = new THREE.RingGeometry(inner, outer, segments, 1, thetaStart, thetaLength);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

/**
 * A flat disc on the XZ plane with its rim exactly at `radius`.
 * @param {number} radius
 * @param {number} [segments]
 * @returns {THREE.CircleGeometry}
 */
export function flatDisc(radius, segments = 28) {
  const geometry = new THREE.CircleGeometry(radius, segments);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

/**
 * Returns gear parts in the local XY plane, rotating around the Z axis. Teeth
 * protrude beyond the disc and the caller can apply any pose matrix afterwards.
 * @param {{ radius?: number, teeth?: number, thickness?: number, toothDepth?: number,
 *   color?: string, toothColor?: string, toothRatio?: number }} [options]
 * @returns {{ geometry: THREE.BufferGeometry, color: string }[]}
 */
export function gearParts({
  radius = 0.35, teeth = 8, thickness = 0.12, toothDepth = 0.08,
  color = '#B58934', toothColor = color, toothRatio = 0.46,
} = {}) {
  const parts = [];
  const disc = new THREE.CylinderGeometry(radius, radius, thickness, Math.max(6, teeth), 1, false);
  disc.rotateX(Math.PI / 2);
  parts.push(colored(disc, color));
  const toothWidth = Math.max(0.035, (TAU * radius / teeth) * toothRatio);
  for (let i = 0; i < teeth; i++) {
    const angle = (i / teeth) * TAU;
    const tooth = new THREE.BoxGeometry(toothWidth, toothDepth, thickness * 0.92);
    tooth.translate(0, radius + toothDepth * 0.35, 0);
    tooth.rotateZ(angle);
    parts.push(colored(tooth, toothColor));
  }
  return parts;
}

/**
 * Builds a tall two-colour flame with its base at y = 0.
 * @param {{ height?: number, radius?: number, outer?: string, inner?: string, segments?: number }} [options]
 * @returns {THREE.BufferGeometry}
 */
export function flameGeometry({
  height = 1.45, radius = 0.27, outer = '#FF6A00', inner = '#FFE169', segments = 6,
} = {}) {
  const h = Math.max(0.2, num(height, 1.45));
  const r = Math.max(0.05, num(radius, 0.27));
  const outerProfile = [
    [0, 0], [r * 0.62, h * 0.10], [r, h * 0.32], [r * 0.68, h * 0.60],
    [r * 0.28, h * 0.84], [0, h],
  ];
  const innerProfile = [
    [0, h * 0.06], [r * 0.34, h * 0.20], [r * 0.55, h * 0.40],
    [r * 0.34, h * 0.66], [r * 0.12, h * 0.82], [0, h * 0.88],
  ];
  const parts = [
    colored(profileLathe(outerProfile, segments), outer),
    colored(profileLathe(innerProfile, segments), inner),
  ];
  return mergeColored(parts, 'bossFlame', { part: 'flame' });
}

/**
 * Builds one hanging wax drip as a stretched low-poly blob centred on a circle.
 * @param {{ angle: number, radius: number, yTop: number, length: number, width: number, color: string }} options
 * @returns {THREE.BufferGeometry}
 */
export function dripGeometry({ angle, radius, yTop, length, width, color }) {
  void color;
  const geom = new THREE.SphereGeometry(width, 6, 4);
  const scaleY = Math.max(0.2, length / Math.max(0.001, width * 2));
  geom.scale(1, scaleY, 1);
  geom.translate(Math.cos(angle) * radius, yTop - length / 2 + width * 0.15, Math.sin(angle) * radius);
  return geom;
}

/**
 * Builds a rounded wax blob on the XZ plane at a given radius and height.
 * @param {{ angle?: number, x?: number, y: number, z?: number, radius?: number, sx?: number,
 *   sy?: number, sz?: number, detail?: number, color?: string }} options
 * @returns {{ geometry: THREE.BufferGeometry, color: string }}
 */
export function blobPart({
  angle = 0, x = null, y = 0, z = null, radius = 0.2, sx = 1, sy = 0.7, sz = 1,
  detail = 6, color = '#F2E8D5',
} = {}) {
  const geom = new THREE.SphereGeometry(Math.max(0.01, radius), detail, 4);
  geom.scale(sx, sy, sz);
  const px = x === null ? Math.cos(angle) * (radius * 0) : x;
  const pz = z === null ? Math.sin(angle) * (radius * 0) : z;
  geom.translate(px, y, pz);
  return { geometry: geom, color };
}

/**
 * Applies a horizontal lean to a geometry without changing its base.
 * @param {THREE.BufferGeometry} geometry
 * @param {number} leanX
 * @param {number} leanZ
 * @param {number} height
 * @returns {THREE.BufferGeometry}
 */
export function leanGeometry(geometry, leanX, leanZ, height) {
  const safeH = Math.max(0.001, num(height, 1));
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const t = Math.max(0, position.getY(i) / safeH);
    position.setX(i, position.getX(i) + leanX * t);
    position.setZ(i, position.getZ(i) + leanZ * t);
  }
  position.needsUpdate = true;
  return geometry;
}

/**
 * Creates a vertex-coloured flat material used by boss parts and decals.
 * @param {{ name?: string, basic?: boolean, opacity?: number, depthWrite?: boolean,
 *   side?: number, roughness?: number, metalness?: number, userData?: object }} [options]
 * @returns {THREE.Material}
 */
export function coloredMaterial({
  name = 'bossMaterial', basic = false, opacity = 1, depthWrite = true,
  side = THREE.FrontSide, roughness = 0.55, metalness = 0.15, userData = {},
} = {}) {
  const material = basic
    ? new THREE.MeshBasicMaterial({
      color: 0xffffff, vertexColors: true, transparent: opacity < 1, opacity, depthWrite, side,
    })
    : new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness, metalness,
    });
  material.name = name;
  material.userData = { ...(material.userData ?? {}), ...userData };
  return material;
}
