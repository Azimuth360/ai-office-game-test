// Bomb art: four distinct silhouettes (Mini and Tiers 1-3), their materials and
// the glow pulse curve. Geometry is built at the real contract radius so a body
// at scale 1 is exactly as big as the simulation says it is.
import * as THREE from 'three';
import { BOMB, BOMB_MINI, TICK_RATE } from '../contracts/constants.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** Index of a bomb size: 0 Mini, 1..3 standard tiers. */
export const bombSizeIndex = (variant, tier) => (variant === 'mini' ? 0 : Math.min(3, Math.max(1, tier | 0)));

/** Full fuse length in ticks for a variant. */
export const fullFuseTicks = (variant) => (variant === 'mini' ? BOMB_MINI.fuseTicks : BOMB.fuseTicks);

/**
 * @typedef {object} BombLook
 * @property {string} key
 * @property {'mini'|'standard'} variant
 * @property {number} tier
 * @property {number} sizeIndex
 * @property {number} radius
 * @property {number} minPx            minimum on-screen body size in pixels. 0 when there is none
 * @property {string} bodyColor
 * @property {string} accentColor
 * @property {string} glowColor
 * @property {string} fuseColor
 * @property {number} rimScale
 * @property {boolean} translucentBody
 */

/** @type {readonly BombLook[]} order matches bombSizeIndex: Mini, Tier 1, Tier 2, Tier 3. */
export const BOMB_LOOKS = Object.freeze([
  Object.freeze({
    key: 'mini', variant: 'mini', tier: 1, sizeIndex: 0, radius: BOMB_MINI.radius, minPx: 14,
    bodyColor: '#2C4266', accentColor: '#CFE8FF', glowColor: '#66F0FF', fuseColor: '#22304A',
    rimScale: 1.4, translucentBody: false,
  }),
  Object.freeze({
    key: 'tier1', variant: 'standard', tier: 1, sizeIndex: 1, radius: BOMB.radius[0], minPx: 18,
    bodyColor: '#1C2338', accentColor: '#C99A4A', glowColor: '#FFE169', fuseColor: '#3B2A22',
    rimScale: 1, translucentBody: false,
  }),
  Object.freeze({
    key: 'tier2', variant: 'standard', tier: 2, sizeIndex: 2, radius: BOMB.radius[1], minPx: 0,
    bodyColor: '#7A2BB8', accentColor: '#BFC5D4', glowColor: '#FF6B2B', fuseColor: '#3B2A22',
    rimScale: 1, translucentBody: false,
  }),
  Object.freeze({
    key: 'tier3', variant: 'standard', tier: 3, sizeIndex: 3, radius: BOMB.radius[2], minPx: 0,
    bodyColor: '#D91E2A', accentColor: '#3A2028', glowColor: '#FF6A00', fuseColor: '#4A2A20',
    rimScale: 1, translucentBody: true,
  }),
]);

/** Returns the shared look record for a variant and tier. Never builds a new object. */
export function bombLook(variant, tier) {
  return BOMB_LOOKS[bombSizeIndex(variant, tier)];
}

/** Physical radius from the contract: Mini or the tier's standard radius. */
export function bombArtRadius(variant, tier) {
  return bombLook(variant, tier).radius;
}

/** 0 for a fresh fuse, 1 at the blast. */
export function fuseHeat(variant, tier, fuseTicks) {
  const full = fullFuseTicks(variant);
  const left = Number.isFinite(fuseTicks) ? fuseTicks : full;
  return clamp01(1 - left / full);
}

// Shared per-size glow coefficients: `base` pulses per second at heat 0 and
// `k` is the heat-squared rate gain.
const GLOW_TUNING = Object.freeze([
  Object.freeze({ base: 1.5, k: 4.5 }),
  Object.freeze({ base: 1.42, k: 5.25 }),
  Object.freeze({ base: 1.34, k: 6 }),
  Object.freeze({ base: 1.26, k: 6.75 }),
]);

/**
 * Glow curve coefficients for a bomb size, shared by glowRate and bombGlow.
 * @returns {{ base: number, k: number }}
 */
export function glowTuning(variant, tier) {
  return GLOW_TUNING[bombSizeIndex(variant, tier)];
}

/** Glow pulses per second. It rises with heat, so the last part of the fuse flickers fastest. */
export function glowRate(variant, tier, heat) {
  const { base, k } = glowTuning(variant, tier);
  const h = clamp01(heat);
  return base + h * h * k;
}

/** 0..1 glow value at a point on the fuse. */
export function bombGlow(variant, tier, fuseTicks, timeMs) {
  const heat = fuseHeat(variant, tier, fuseTicks);
  const { base, k } = glowTuning(variant, tier);
  const fullSeconds = fullFuseTicks(variant) / TICK_RATE;
  const t = Number.isFinite(timeMs) ? timeMs : 0;
  // Integrate base + k * heat^2 over time: the constant-rate part plus the
  // fuse-only rise. Neither term suffers from phase jumps when the fuse changes.
  const turns = base * (t / 1000) + (k * fullSeconds * heat * heat * heat) / 3;
  return 0.5 + 0.5 * Math.sin(turns * Math.PI * 2);
}

/** Small deterministic merge of translated/rotated non-indexed geometries. */
function mergeGeometries(entries) {
  let vertexCount = 0;
  const prepared = [];
  for (const { geometry, matrix } of entries) {
    const source = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) source.applyMatrix4(matrix);
    const position = source.getAttribute('position');
    const normal = source.getAttribute('normal');
    vertexCount += position.count;
    prepared.push({ source, position, normal });
  }
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  let offset = 0;
  for (const { source, position, normal } of prepared) {
    for (let i = 0; i < position.count; i++) {
      positions[(offset + i) * 3] = position.getX(i);
      positions[(offset + i) * 3 + 1] = position.getY(i);
      positions[(offset + i) * 3 + 2] = position.getZ(i);
      if (normal) {
        normals[(offset + i) * 3] = normal.getX(i);
        normals[(offset + i) * 3 + 1] = normal.getY(i);
        normals[(offset + i) * 3 + 2] = normal.getZ(i);
      }
    }
    offset += position.count;
    source.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function translated(geometry, x, y, z) {
  geometry.translate(x, y, z);
  return geometry;
}

function completed(geometry) {
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function makeFuse(R) {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, R * 0.94, 0),
    new THREE.Vector3(R * 0.1, R * 1.24, 0),
    new THREE.Vector3(R * 0.4, R * 1.42, 0),
    new THREE.Vector3(R * 0.6, R * 1.26, 0),
  ]);
  return completed(new THREE.TubeGeometry(curve, 12, R * 0.052, 6, false));
}

/**
 * Builds every geometry and material for one bomb size. The caller owns the
 * returned resources and registers them with its tracker.
 * @param {'mini'|'standard'} variant
 * @param {number} tier
 * @param {{ apply?: Function }|null} [rim]
 * @returns {{ look: BombLook, parts: object[] }}
 */
export function createBombKit(variant, tier, rim = null) {
  const look = bombLook(variant, tier);
  const R = look.radius;
  const parts = [];
  const add = (name, geometry, material, extra = {}) => {
    geometry.name = `bombGeo:${look.key}:${name}`;
    material.name = `bombMat:${look.key}:${name}`;
    completed(geometry);
    parts.push({ name, geometry, material, ...extra });
  };

  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: look.bodyColor,
    roughness: look.key === 'mini' ? 0.42 : 0.34,
    metalness: look.key === 'tier3' ? 0.28 : 0.2,
    transparent: look.translucentBody === true,
    opacity: look.translucentBody === true ? 0.84 : 1,
    depthWrite: true,
  });
  if (rim && typeof rim.apply === 'function') rim.apply(bodyMaterial, { scale: look.rimScale });

  const accentMaterial = new THREE.MeshStandardMaterial({
    color: look.accentColor, roughness: 0.28, metalness: 0.78,
  });
  const fuseMaterial = new THREE.MeshStandardMaterial({
    color: look.fuseColor, roughness: 0.9, metalness: 0.05,
  });
  const glowMaterial = new THREE.MeshStandardMaterial({
    color: look.glowColor, emissive: look.glowColor, emissiveIntensity: 1.65,
    roughness: 0.35, metalness: 0.1,
  });
  const hotMaterial = new THREE.MeshBasicMaterial({ color: look.glowColor });
  const lightMaterial = new THREE.MeshBasicMaterial({ color: '#C8FFF0' });
  const coreMaterial = new THREE.MeshBasicMaterial({ color: '#FFD27A' });

  if (look.key === 'mini') {
    // A small capped pellet: a flattened bead with a pale metal cap.
    const body = new THREE.SphereGeometry(R, 16, 12);
    body.scale(1, 0.86, 1);
    add('body', body, bodyMaterial, { body: true, pulse: false });

    const cap = translated(new THREE.CylinderGeometry(R * 0.62, R * 0.8, R * 0.34, 16), 0, R * 0.76, 0);
    add('cap', cap, accentMaterial, { pulse: false });

    const glow = translated(new THREE.SphereGeometry(R * 0.2, 10, 8), 0, R * 0.99, 0);
    add('glow', glow, hotMaterial, { glow: true, pulse: true });

    const light = translated(new THREE.SphereGeometry(R * 0.16, 8, 6), R * 0.62, R * 0.5, R * 0.36);
    add('light', light, lightMaterial, { remoteOnly: true, pulse: false });
  } else {
    const body = new THREE.SphereGeometry(R, 28, 20);
    add('body', body, bodyMaterial, { body: true, pulse: false });

    const collar = translated(
      new THREE.CylinderGeometry(R * 0.34, R * 0.46, R * 0.2, 18), 0, R * 0.93, 0,
    );
    add('collar', collar, accentMaterial, { pulse: false });

    const fuse = makeFuse(R);
    add('fuse', fuse, fuseMaterial, { pulse: false });

    const spark = translated(new THREE.SphereGeometry(R * 0.115, 10, 8), R * 0.6, R * 1.29, 0);
    add('spark', spark, hotMaterial, { glow: true, pulse: true });

    if (look.key === 'tier2') {
      const band = new THREE.TorusGeometry(R * 0.985, R * 0.065, 8, 36);
      band.rotateX(Math.PI / 2);
      band.translate(0, -R * 0.12, 0);
      add('band', band, accentMaterial, { pulse: false });

      const seam = new THREE.TorusGeometry(R * 0.965, R * 0.032, 6, 36);
      seam.rotateX(Math.PI / 2);
      seam.translate(0, R * 0.16, 0);
      add('seam', seam, glowMaterial, { glow: true, pulse: true });
    }

    if (look.key === 'tier3') {
      // Two molten bands around the crimson shell.
      const bandEntries = [];
      for (const y of [R * 0.43, -R * 0.43]) {
        const ring = new THREE.TorusGeometry(Math.sqrt(R * R - y * y) * 0.965, R * 0.045, 7, 36);
        const matrix = new THREE.Matrix4()
          .makeRotationX(Math.PI / 2)
          .setPosition(0, y, 0);
        bandEntries.push({ geometry: ring, matrix });
      }
      add('bands', mergeGeometries(bandEntries), glowMaterial, { glow: true, pulse: true });

      // Chunky studs around the equator.
      const studEntries = [];
      const studCount = 10;
      for (let i = 0; i < studCount; i++) {
        const angle = (i / studCount) * Math.PI * 2;
        const stud = new THREE.SphereGeometry(R * 0.085, 8, 6);
        const matrix = new THREE.Matrix4().setPosition(
          Math.cos(angle) * R * 0.96, 0, Math.sin(angle) * R * 0.96,
        );
        studEntries.push({ geometry: stud, matrix });
      }
      add('studs', mergeGeometries(studEntries), accentMaterial, { pulse: false });

      // A glowing inner core seen through the translucent shell.
      const core = new THREE.SphereGeometry(R * 0.56, 20, 14);
      add('core', core, coreMaterial, { glow: true, pulse: true, renderOrder: 0 });
      // Body is drawn after the core so the shell tints it.
      parts.find((part) => part.name === 'body').renderOrder = 1;
    }

    const light = translated(
      new THREE.SphereGeometry(R * 0.105, 8, 6), R * 0.55, R * 0.72, R * 0.36,
    );
    add('light', light, lightMaterial, { remoteOnly: true, pulse: false });
  }

  return { look, parts };
}
