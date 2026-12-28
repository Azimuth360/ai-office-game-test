// Per-arena V2 light looks. Every look keeps the key light's fixed direction
// and colour; only its intensity, the hemisphere fill, the environment
// intensity and the environment's yaw differ per arena.
import * as THREE from 'three';
import { THEMES } from '../art/themes.js';

/**
 * @typedef {object} LightLook
 * @property {number} key          key light intensity
 * @property {number} hemisphere   hemisphere fill intensity
 * @property {number} environment  environment map intensity
 * @property {number} turn         environment rotation around y, radians
 */

/** Fixed V2 light look for the base theme used by arenas without a tuning. */
export const BASE_LIGHT = Object.freeze({
  key: 2.2, hemisphere: 0.4, environment: 0.3, turn: 0,
});

/** V2 light looks keyed by the ArenaId of each theme. */
export const ARENA_LIGHT = Object.freeze({
  mossgear: Object.freeze({ key: 2.2, hemisphere: 0.4, environment: 0.3, turn: 0 }),
  tidelock: Object.freeze({ key: 2.0, hemisphere: 0.45, environment: 0.34, turn: 0.4 }),
  cinderkettle: Object.freeze({ key: 2.6, hemisphere: 0.8, environment: 0.26, turn: -0.6 }),
  nullspire: Object.freeze({ key: 2.4, hemisphere: 0.8, environment: 0.3, turn: 1.2 }),
  wickwell: Object.freeze({ key: 2.6, hemisphere: 0.35, environment: 0.24, turn: -0.9 }),
  clockloft: Object.freeze({ key: 2.5, hemisphere: 0.35, environment: 0.25, turn: 0.8 }),
});

/**
 * Returns the V2 light look for the arena whose theme is the given object.
 * Unknown or missing themes use the base look, including graybox.
 * @param {object|null} [theme]
 * @returns {LightLook}
 */
export function lightFor(theme) {
  if (!theme || typeof theme !== 'object') return BASE_LIGHT;
  for (const [id, entry] of Object.entries(THEMES)) {
    if (entry === theme) return ARENA_LIGHT[id] ?? BASE_LIGHT;
  }
  return BASE_LIGHT;
}

/**
 * Linear luminance of a CSS hex colour, in the renderer's working colour space.
 * @param {string} hex
 * @returns {number}
 */
function linearLuminance(hex) {
  const color = new THREE.Color(hex);
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

/**
 * Estimated light on a level floor under one look, for checking that every
 * arena stays close to its V1 brightness. Warnings are unlit, so the floor must
 * not drift far from today's level.
 * @param {object} theme
 * @param {LightLook} look
 * @returns {number}
 */
export function floorLight(theme, look) {
  if (!theme || !look) return 0;
  const key = linearLuminance(theme.keyLight);
  const sky = linearLuminance(theme.sky);
  const directional = look.key * 16 / Math.hypot(12, 16, 9) * key;
  const fill = look.hemisphere * sky;
  const ambient = look.environment * 1.2 * Math.PI;
  return directional + fill + ambient;
}
