// Floor telegraph decals for the three boss attacks. Each shape has a fixed
// outline at its exact BossDef radius from the first tick: a red-gold ring
// with an inner growing ring for slam, an amber puddle with bubbles for
// waxSpit, and a four-armed flat swirl for spin. The decal plane sits 0.03 m
// above the floor, writes no depth and never casts a shadow.
import * as THREE from 'three';
import { TAU } from '../characters/kit.js';
import {
  colored, coloredMaterial, flatDisc, flatRing, mergeColored,
} from './kit.js';

/** Frozen attack radii, matching ATTACK_SHAPE in src/campaigns/bosses.js. */
export const TELEGRAPH_RADII = Object.freeze({ slam: 3.5, waxSpit: 2.5, spin: 3 });
export const TELEGRAPH_RADIUS = TELEGRAPH_RADII;
export const TELEGRAPH_RADII_BY_ATTACK = TELEGRAPH_RADII;
export const TELEGRAPH_TABLE = TELEGRAPH_RADII;
export const ATTACK_RADII = TELEGRAPH_RADII;

/** Height of every decal above its floor. */
export const TELEGRAPH_DECAL_Y = 0.03;

/**
 * Returns the frozen radius for an attack, or null for an unknown attack.
 * @param {string} attack
 * @returns {number|null}
 */
export function telegraphRadius(attack) {
  return Object.prototype.hasOwnProperty.call(TELEGRAPH_RADII, attack)
    ? TELEGRAPH_RADII[attack] : null;
}

/**
 * Builds a flat ribbon arm for the spin swirl. Every vertex is clamped to
 * `radius`, and the final tip lies exactly on it.
 * @param {{ theta: number, radius: number, spiral: number, start: number, width: number,
 *   steps: number }} options
 * @returns {THREE.BufferGeometry}
 */
function swirlArmGeometry({ theta, radius, spiral, start, width, steps }) {
  const positions = [];
  const normals = [];
  const addVertex = (x, z) => {
    const length = Math.hypot(x, z);
    const k = length > radius && length > 0 ? radius / length : 1;
    positions.push(x * k, 0, z * k);
    normals.push(0, 1, 0);
  };
  const edge = (t, side) => {
    const r = start + (radius - start) * Math.pow(t, 0.92);
    const angle = theta + spiral * t;
    const w = width * (1 - t);
    const rr = Math.max(0, r);
    const cx = Math.cos(angle) * rr;
    const cz = Math.sin(angle) * rr;
    const px = -Math.sin(angle) * w * side;
    const pz = Math.cos(angle) * w * side;
    return [cx + px, cz + pz];
  };
  for (let k = 0; k < steps; k++) {
    const t0 = k / steps;
    const t1 = (k + 1) / steps;
    const [lx0, lz0] = edge(t0, 1);
    const [rx0, rz0] = edge(t0, -1);
    const [lx1, lz1] = edge(t1, 1);
    const [rx1, rz1] = edge(t1, -1);
    addVertex(lx0, lz0); addVertex(rx0, rz0); addVertex(rx1, rz1);
    addVertex(lx0, lz0); addVertex(rx1, rz1); addVertex(lx1, lz1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Builds the fixed red-gold slam ring at exactly radius 3.5. */
function makeSlamOutlineGeometry() {
  const radius = TELEGRAPH_RADII.slam;
  const inner = radius - 0.13;
  const parts = [];
  const sectors = 12;
  for (let i = 0; i < sectors; i++) {
    const start = (i / sectors) * TAU;
    const span = (1 / sectors) * TAU;
    const ring = flatRing(inner, radius, 3, start, span);
    parts.push(colored(ring, i % 2 === 0 ? '#EF5A3A' : '#FFD45E'));
  }
  return mergeColored(parts, 'telegraph:slam:outline', { part: 'slamOutline' });
}

/** Builds the unit-radius growing slam ring. */
function makeSlamGrowGeometry() {
  const parts = [
    colored(flatRing(0.76, 1.00, 36), '#FFD45E'),
    colored(flatRing(0.55, 0.64, 28), '#EF5A3A'),
  ];
  return mergeColored(parts, 'telegraph:slam:grow', { part: 'slamGrow' });
}

/** Builds the amber waxSpit puddle disc at exactly radius 2.5. */
function makePuddleGeometry() {
  const radius = TELEGRAPH_RADII.waxSpit;
  const parts = [
    colored(flatDisc(radius * 0.90, 36), '#E5A95C'),
    colored(flatRing(radius * 0.88, radius * 0.97, 36), '#FFB347'),
    colored(flatRing(radius * 0.97, radius, 36), '#FFE169'),
  ];
  return mergeColored(parts, 'telegraph:waxSpit:puddle', { part: 'puddle' });
}

/** Builds one shared bubble ring. */
function makeBubbleGeometry() {
  const parts = [
    colored(flatRing(0.58, 0.86, 10), '#FFE169'),
    colored(flatRing(0.26, 0.44, 8), '#FFB347'),
  ];
  return mergeColored(parts, 'telegraph:waxSpit:bubble', { part: 'bubble' });
}

/** Builds the spin swirl and its thin closed outline, both at exactly radius 3.0. */
function makeSwirlGeometry() {
  const radius = TELEGRAPH_RADII.spin;
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const arm = swirlArmGeometry({
      theta: (i / 4) * TAU,
      radius,
      spiral: 0.95,
      start: 0.30,
      width: 0.24,
      steps: 20,
    });
    parts.push(colored(arm, i % 2 === 0 ? '#FFD45E' : '#FFB347'));
  }
  // The arms touch the edge at only four points, so a ring marks the whole reach.
  parts.push(colored(flatRing(radius - 0.08, radius, 36), '#FFD45E'));
  return mergeColored(parts, 'telegraph:spin:swirl', { part: 'swirl' });
}

/**
 * Builds all three telegraph decal rigs once. Every mesh stays hidden until
 * the boss view activates it for a telegraph or attack.
 * @returns {object}
 */
export function createTelegraphSet() {
  const material = coloredMaterial({
    name: 'boss:telegraphMaterial', basic: true, opacity: 0.90,
    depthWrite: false, side: THREE.DoubleSide,
    userData: { type: 'bossTelegraphMaterial' },
  });

  const root = new THREE.Group();
  root.name = 'boss:telegraphs';
  root.userData = { type: 'bossTelegraphRoot' };

  const makeMesh = (geometry, name, userData) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData = { type: 'bossTelegraph', ...userData };
    return mesh;
  };

  const slamGroup = new THREE.Group();
  slamGroup.name = 'telegraph:slam';
  slamGroup.userData = { type: 'bossTelegraphGroup', attack: 'slam' };
  slamGroup.visible = false;
  const slamOutline = makeMesh(
    makeSlamOutlineGeometry(), 'telegraph:slam:outline', { attack: 'slam', part: 'slamOutline' },
  );
  const slamGrow = makeMesh(
    makeSlamGrowGeometry(), 'telegraph:slam:grow', { attack: 'slam', part: 'slamGrow' },
  );
  slamOutline.renderOrder = 2;
  slamGrow.renderOrder = 3;
  slamGroup.add(slamOutline, slamGrow);

  const waxGroup = new THREE.Group();
  waxGroup.name = 'telegraph:waxSpit';
  waxGroup.userData = { type: 'bossTelegraphGroup', attack: 'waxSpit' };
  waxGroup.visible = false;
  const puddle = makeMesh(
    makePuddleGeometry(), 'telegraph:waxSpit:puddle', { attack: 'waxSpit', part: 'puddle' },
  );
  puddle.renderOrder = 2;
  waxGroup.add(puddle);
  const bubbleGeom = makeBubbleGeometry();
  const bubbleBases = [
    { x: -0.95, z: 0.45, scale: 0.42 },
    { x: 0.85, z: -0.55, scale: 0.36 },
    { x: 0.15, z: 1.05, scale: 0.30 },
  ];
  const bubbles = [];
  for (let i = 0; i < bubbleBases.length; i++) {
    const bubble = makeMesh(
      bubbleGeom, `telegraph:waxSpit:bubble:${i}`,
      { attack: 'waxSpit', part: 'bubble' },
    );
    const base = { ...bubbleBases[i] };
    bubble.userData.bubbleBase = base;
    bubble.position.set(base.x, 0, base.z);
    bubble.scale.set(base.scale, 1, base.scale);
    bubble.renderOrder = 3 + i;
    bubbles.push(bubble);
    waxGroup.add(bubble);
  }

  const spinGroup = new THREE.Group();
  spinGroup.name = 'telegraph:spin';
  spinGroup.userData = { type: 'bossTelegraphGroup', attack: 'spin' };
  spinGroup.visible = false;
  const swirl = makeMesh(
    makeSwirlGeometry(), 'telegraph:spin:swirl', { attack: 'spin', part: 'swirl' },
  );
  swirl.renderOrder = 2;
  spinGroup.add(swirl);

  root.add(slamGroup, waxGroup, spinGroup);
  return {
    root,
    material,
    materials: [material],
    attacks: {
      slam: { group: slamGroup, outline: slamOutline, grow: slamGrow },
      waxSpit: { group: waxGroup, puddle, bubbles },
      spin: { group: spinGroup, mesh: swirl },
    },
  };
}

export const buildTelegraphSet = createTelegraphSet;
export const buildTelegraphs = createTelegraphSet;
export const createTelegraphs = createTelegraphSet;
export default createTelegraphSet;
