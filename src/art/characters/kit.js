// Small geometry helpers shared by the six character builders.
import * as THREE from 'three';
import { BOMB } from '../../contracts/constants.js';

export const TAU = Math.PI * 2;

/**
 * Inverts pumpLevel() for a pump signal from 0 to 2, giving approximate pump
 * ticks. Tells use it to count beats from the pose alone.
 * @param {number} pump
 * @returns {number}
 */
export function pumpTicksFrom(pump) {
  const value = Number.isFinite(pump) ? Math.min(2, Math.max(0, pump)) : 0;
  const one = BOMB.pumpTicks[1];
  const two = BOMB.pumpTicks[2];
  return value <= 1 ? value * one : one + (value - 1) * (two - one);
}

/**
 * Folds any palette number into a character palette index. 0 and 1 are the
 * starting colours, 2, 3 and 4 are the reward colours; every other value
 * folds to 0 or 1 by whole-number parity (non-integers become 0).
 * @param {*} palette
 * @returns {number} palette index 0 to 4
 */
export function paletteIndex(palette) {
  if (!Number.isInteger(palette)) return 0;
  if (palette >= 0 && palette <= 4) return palette;
  return ((palette % 2) + 2) % 2;
}

/**
 * Places a geometry: optional scale, then rotations, then translation.
 * @param {THREE.BufferGeometry} geometry
 * @param {{ x?: number, y?: number, z?: number, rx?: number, ry?: number, rz?: number,
 *   sx?: number, sy?: number, sz?: number }} [options]
 * @returns {THREE.BufferGeometry}
 */
export function placed(geometry, {
  x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1,
} = {}) {
  if (sx !== 1 || sy !== 1 || sz !== 1) geometry.scale(sx, sy, sz);
  if (rx) geometry.rotateX(rx);
  if (ry) geometry.rotateY(ry);
  if (rz) geometry.rotateZ(rz);
  if (x || y || z) geometry.translate(x, y, z);
  return geometry;
}

/**
 * A lathe from [radius, y] pairs around the Y axis.
 * @param {[number, number][]} profile
 * @param {number} [segments]
 * @returns {THREE.LatheGeometry}
 */
export function lathe(profile, segments = 20) {
  return new THREE.LatheGeometry(
    profile.map(([radius, y]) => new THREE.Vector2(radius, y)),
    segments,
  );
}

/**
 * Names a geometry as an eye so tests and tools can recognise the pair.
 * @template {THREE.BufferGeometry} T
 * @param {T} geometry
 * @param {string} name
 * @returns {T}
 */
export function asEye(geometry, name) {
  geometry.name = name;
  geometry.userData = { ...(geometry.userData ?? {}), part: 'eye' };
  return geometry;
}

/**
 * A small round eye facing +Z.
 * @param {number} radius
 * @param {number} depth
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {string} name
 * @returns {THREE.BufferGeometry}
 */
export function roundEye(radius, depth, x, y, z, name) {
  const geometry = new THREE.CylinderGeometry(radius, radius, depth, 8, 1, false);
  geometry.rotateX(Math.PI / 2);
  geometry.translate(x, y, z);
  return asEye(geometry, name);
}

/**
 * Parts of a wind-up key on the pack slot. The base sits on the body surface
 * and the key extends along -Z, so the pack joint spins it around its shaft.
 * @param {{ base: [number, number, number], color: string, scale?: number,
 *   on?: 'pack', metal?: boolean }} options
 * @returns {{ on: string, geometry: THREE.BufferGeometry, color: string, metal: boolean }[]}
 */
export function keyParts({ base, color, scale = 1, on = 'pack', metal = true }) {
  const [x, y, z] = base;
  const s = scale;
  const parts = [];
  const add = (geometry) => {
    parts.push({ on, geometry, color, metal });
    return geometry;
  };

  const shaft = new THREE.BoxGeometry(0.055 * s, 0.055 * s, 0.15 * s);
  shaft.translate(x, y, z - 0.075 * s);
  add(shaft);

  const bow = new THREE.TorusGeometry(0.075 * s, 0.02 * s, 5, 12);
  bow.translate(x, y, z - 0.17 * s);
  add(bow);

  const bar = new THREE.BoxGeometry(0.10 * s, 0.04 * s, 0.03 * s);
  bar.translate(x, y, z - 0.145 * s);
  add(bar);

  return parts;
}
