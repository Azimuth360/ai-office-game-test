// Floor telegraph decals for the three boss attacks. Each shape has a fixed
// outline at its exact BossDef radius from the first tick: a red-gold ring
// with an inner growing ring for slam, an amber puddle with bubbles for
// waxSpit, and a four-armed flat swirl with an outer ring for spin. The outline
// of each marking is rebuilt once per attack or place change so it follows the
// visible ground, including belts and steps, while the inner fill stays flat.
// Decals sit 0.03 m above their surface, write no depth and never cast shadows.
import * as THREE from 'three';
import { groundHeightAt } from '../../contracts/types.js';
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

const OUTLINE_SEGMENTS = 128;
const OUTLINE_RISER_SLOTS = 3;
const OUTLINE_QUAD_STRIDE = 6;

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

/**
 * Copies an indexed or non-indexed colored geometry into non-indexed arrays.
 * @param {number[]} positions
 * @param {number[]} normals
 * @param {number[]} colors
 * @param {THREE.BufferGeometry} geometry
 */
function appendStaticGeometry(positions, normals, colors, geometry) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const color = geometry.getAttribute('color');
  const index = geometry.index;
  const count = index ? index.count : position.count;
  for (let i = 0; i < count; i++) {
    const vertex = index ? index.getX(i) : i;
    positions.push(position.getX(vertex), position.getY(vertex), position.getZ(vertex));
    if (normal) normals.push(normal.getX(vertex), normal.getY(vertex), normal.getZ(vertex));
    else normals.push(0, 1, 0);
    if (color) colors.push(color.getX(vertex), color.getY(vertex), color.getZ(vertex));
    else colors.push(1, 1, 1);
  }
}

/**
 * Builds a decal geometry with static flat parts and a fixed-topology outline
 * band whose positions can be rewritten in place when an attack begins.
 * @param {{ staticParts?: THREE.BufferGeometry[], outerRadius: number, innerRadius: number,
 *   colorInner: string, colorOuter?: string, alternateColors?: string[], alternateSectors?: number,
 *   name: string, userData?: object }} options
 * @returns {{ geometry: THREE.BufferGeometry, update: Function }}
 */
function createGroundOutlineGeometry({
  staticParts = [], outerRadius, innerRadius, colorInner, colorOuter = colorInner,
  alternateColors = null, alternateSectors = 0, name, userData = {},
}) {
  const positions = [];
  const normals = [];
  const colors = [];
  for (const part of staticParts) appendStaticGeometry(positions, normals, colors, part);
  const staticVertexCount = positions.length / 3;
  const bandVertexCount = OUTLINE_SEGMENTS * OUTLINE_RISER_SLOTS * OUTLINE_QUAD_STRIDE;
  const totalVertices = staticVertexCount + bandVertexCount;
  const array = new Float32Array(totalVertices * 3);
  const normalArray = new Float32Array(totalVertices * 3);
  const colorArray = new Float32Array(totalVertices * 3);
  for (let i = 0; i < staticVertexCount * 3; i++) {
    array[i] = positions[i];
    normalArray[i] = normals[i];
    colorArray[i] = colors[i];
  }
  for (let i = staticVertexCount; i < totalVertices; i++) normalArray[i * 3 + 1] = 1;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(array, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normalArray, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colorArray, 3));
  geometry.name = name;
  geometry.userData = { ...(geometry.userData ?? {}), ...userData };
  geometry.computeBoundingSphere();

  const innerColor = new THREE.Color(colorInner);
  const outerColor = new THREE.Color(colorOuter);
  const alternating = Array.isArray(alternateColors) && alternateColors.length > 0
    ? alternateColors.map((entry) => new THREE.Color(entry)) : null;
  const sectors = Math.max(1, alternateSectors || alternating?.length || 1);
  const bandStartVertex = staticVertexCount;

  function writeVertex(vertex, x, y, z, color) {
    const offset = vertex * 3;
    array[offset] = x;
    array[offset + 1] = y;
    array[offset + 2] = z;
    colorArray[offset] = color.r;
    colorArray[offset + 1] = color.g;
    colorArray[offset + 2] = color.b;
  }

  function writeQuad(vertexBase, p1, p2, p3, p4, c1, c2, c3, c4) {
    writeVertex(vertexBase, p1.x, p1.y, p1.z, c1);
    writeVertex(vertexBase + 1, p2.x, p2.y, p2.z, c2);
    writeVertex(vertexBase + 2, p3.x, p3.y, p3.z, c3);
    writeVertex(vertexBase + 3, p1.x, p1.y, p1.z, c1);
    writeVertex(vertexBase + 4, p3.x, p3.y, p3.z, c3);
    writeVertex(vertexBase + 5, p4.x, p4.y, p4.z, c4);
  }

  function fillDuplicate(vertexBase, point, color) {
    for (let i = 0; i < OUTLINE_QUAD_STRIDE; i++) {
      writeVertex(vertexBase + i, point.x, point.y, point.z, color);
    }
  }

  /**
   * Rewrites the outline band heights for one centre and surface sampler.
   * @param {number} centerX
   * @param {number} centerZ
   * @param {(worldX: number, worldZ: number) => number} sampleLocalY
   */
  function update(centerX, centerZ, sampleLocalY) {
    const pointAt = (angle, radius) => {
      const x = Math.fround(Math.cos(angle) * radius);
      const z = Math.fround(Math.sin(angle) * radius);
      return { x, z, y: sampleLocalY(centerX + x, centerZ + z) };
    };
    for (let segment = 0; segment < OUTLINE_SEGMENTS; segment++) {
      const a0 = (segment / OUTLINE_SEGMENTS) * TAU;
      const a1 = ((segment + 1) / OUTLINE_SEGMENTS) * TAU;
      const o0 = pointAt(a0, outerRadius);
      const o1 = pointAt(a1, outerRadius);
      const i0 = pointAt(a0, innerRadius);
      const i1 = pointAt(a1, innerRadius);
      const midColor = alternating
        ? alternating[Math.floor(((a0 + a1) * 0.5 / TAU) * sectors) % alternating.length]
        : outerColor;
      const cInner = alternating ? midColor : innerColor;
      const cOuter = alternating ? midColor : outerColor;
      const base = bandStartVertex + segment * OUTLINE_RISER_SLOTS * OUTLINE_QUAD_STRIDE;
      const diff = o1.y - o0.y;
      let jump = false;
      if (Math.abs(diff) > 1e-5) {
        const om = pointAt((a0 + a1) * 0.5, outerRadius);
        const expected = (o0.y + o1.y) * 0.5;
        if (Math.abs(om.y - expected) > Math.max(1e-5, Math.abs(diff) * 0.25)) jump = true;
      }
      if (!jump) {
        writeQuad(base, o0, i0, i1, o1, cOuter, cInner, cInner, cOuter);
        fillDuplicate(base + OUTLINE_QUAD_STRIDE, o0, cOuter);
        fillDuplicate(base + OUTLINE_QUAD_STRIDE * 2, o0, cOuter);
        continue;
      }
      let lo = a0;
      let hi = a1;
      const leftY = o0.y;
      const rightY = o1.y;
      for (let step = 0; step < 24; step++) {
        const mid = (lo + hi) * 0.5;
        const pm = pointAt(mid, outerRadius);
        if (Math.abs(pm.y - leftY) <= Math.abs(pm.y - rightY)) lo = mid;
        else hi = mid;
      }
      const bLow = lo;
      const bHigh = hi;
      const lowOuter = pointAt(bLow, outerRadius);
      const lowInner = pointAt(bLow, innerRadius);
      const highOuter = pointAt(bHigh, outerRadius);
      const highInner = pointAt(bHigh, innerRadius);
      writeQuad(base, o0, i0, lowInner, lowOuter, cOuter, cInner, cInner, cOuter);
      writeQuad(
        base + OUTLINE_QUAD_STRIDE,
        highOuter, highInner, i1, o1, cOuter, cInner, cInner, cOuter,
      );
      writeQuad(
        base + OUTLINE_QUAD_STRIDE * 2,
        lowOuter, highOuter, highInner, lowInner,
        cOuter, cOuter, cInner, cInner,
      );
    }
    geometry.getAttribute('position').needsUpdate = true;
    geometry.getAttribute('color').needsUpdate = true;
    geometry.computeBoundingSphere();
  }

  return { geometry, update };
}

/** Builds the fixed red-gold slam ring at exactly radius 3.5. */
function makeSlamOutline() {
  return createGroundOutlineGeometry({
    outerRadius: TELEGRAPH_RADII.slam,
    innerRadius: TELEGRAPH_RADII.slam - 0.13,
    colorInner: '#EF5A3A',
    colorOuter: '#FFD45E',
    alternateColors: ['#EF5A3A', '#FFD45E'],
    alternateSectors: 12,
    name: 'telegraph:slam:outline',
    userData: { part: 'slamOutline' },
  });
}

/** Builds the unit-radius growing slam ring. */
function makeSlamGrowGeometry() {
  const parts = [
    colored(flatRing(0.76, 1.00, 36), '#FFD45E'),
    colored(flatRing(0.55, 0.64, 28), '#EF5A3A'),
  ];
  return mergeColored(parts, 'telegraph:slam:grow', { part: 'slamGrow' });
}

/** Builds the amber waxSpit puddle: flat fill plus a ground-following rim. */
function makePuddle() {
  const radius = TELEGRAPH_RADII.waxSpit;
  const fill = mergeColored(
    [colored(flatDisc(radius * 0.88, 36), '#E5A95C')],
    'telegraph:waxSpit:fill',
    { part: 'puddleFill' },
  );
  return createGroundOutlineGeometry({
    staticParts: [fill],
    outerRadius: radius,
    innerRadius: radius * 0.88,
    colorInner: '#FFB347',
    colorOuter: '#FFE169',
    name: 'telegraph:waxSpit:puddle',
    userData: { part: 'puddle' },
  });
}

/** Builds one shared bubble ring. */
function makeBubbleGeometry() {
  const parts = [
    colored(flatRing(0.58, 0.86, 10), '#FFE169'),
    colored(flatRing(0.26, 0.44, 8), '#FFB347'),
  ];
  return mergeColored(parts, 'telegraph:waxSpit:bubble', { part: 'bubble' });
}

/** Builds the four flat swirl arms inside the outer spin ring. */
function makeSwirlArmsGeometry() {
  const radius = TELEGRAPH_RADII.spin - 0.09;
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
  return mergeColored(parts, 'telegraph:spin:swirl', { part: 'swirl' });
}

/** Builds the spin outer ring at exactly radius 3.0, following the ground. */
function makeSwirlRing() {
  const radius = TELEGRAPH_RADII.spin;
  return createGroundOutlineGeometry({
    outerRadius: radius,
    innerRadius: radius - 0.08,
    colorInner: '#FFD45E',
    colorOuter: '#FFD45E',
    name: 'telegraph:spin:outline',
    userData: { part: 'swirlOutline' },
  });
}

/**
 * Builds a surface sampler relative to the boss floor. Missing solids state
 * keeps the decal flat at the boss's floor so art-only frames still work.
 * @param {object|null} arena
 * @param {object|null} state
 * @param {number} bossY
 * @returns {(x: number, z: number) => number}
 */
function makeSurfaceSampler(arena, state, bossY) {
  if (!arena || !state || !Array.isArray(state.solids)) return () => 0;
  const safeState = {
    solids: state.solids,
    crates: Array.isArray(state.crates) ? state.crates : [],
  };
  const belts = [];
  for (const hazard of arena.hazards ?? []) {
    if (hazard && hazard.kind === 'conveyor') belts.push(hazard);
  }
  const fromY = bossY + 0.75;
  return (x, z) => {
    let best = null;
    const ground = groundHeightAt(arena, safeState, x, z, fromY);
    if (ground !== null && Math.abs(ground - bossY) <= 0.75 + 1e-9) best = ground;
    for (const belt of belts) {
      if (!belt || !belt.min || !belt.max) continue;
      if (x < belt.min.x || x > belt.max.x || z < belt.min.z || z > belt.max.z) continue;
      const top = belt.max.y;
      if (Math.abs(top - bossY) <= 0.75 + 1e-9 && (best === null || top > best)) best = top;
    }
    return best === null ? 0 : best - bossY;
  };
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
  const slamOutlineBuilder = makeSlamOutline();
  const slamOutline = makeMesh(
    slamOutlineBuilder.geometry, 'telegraph:slam:outline',
    { attack: 'slam', part: 'slamOutline' },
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
  const puddleBuilder = makePuddle();
  const puddle = makeMesh(
    puddleBuilder.geometry, 'telegraph:waxSpit:puddle',
    { attack: 'waxSpit', part: 'puddle' },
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
    makeSwirlArmsGeometry(), 'telegraph:spin:swirl', { attack: 'spin', part: 'swirl' },
  );
  swirl.renderOrder = 2;
  const spinRingBuilder = makeSwirlRing();
  const spinRing = makeMesh(
    spinRingBuilder.geometry, 'telegraph:spin:outline',
    { attack: 'spin', part: 'swirlOutline' },
  );
  spinRing.renderOrder = 3;
  swirl.add(spinRing);
  spinGroup.add(swirl);

  root.add(slamGroup, waxGroup, spinGroup);

  /**
   * Recomputes one attack's ground-following outline once for a place.
   * @param {'slam'|'waxSpit'|'spin'} attack
   * @param {{ arena: object|null, state: object|null, centerX: number, centerZ: number,
   *   bossY: number }} options
   */
  function setGround(attack, { arena, state, centerX, centerZ, bossY }) {
    const cx = Number.isFinite(centerX) ? centerX : 0;
    const cz = Number.isFinite(centerZ) ? centerZ : 0;
    const by = Number.isFinite(bossY) ? bossY : 0;
    const sample = makeSurfaceSampler(arena, state, by);
    if (attack === 'slam') slamOutlineBuilder.update(cx, cz, sample);
    else if (attack === 'waxSpit') puddleBuilder.update(cx, cz, sample);
    else if (attack === 'spin') spinRingBuilder.update(cx, cz, sample);
  }

  return {
    root,
    material,
    materials: [material],
    setGround,
    attacks: {
      slam: { group: slamGroup, outline: slamOutline, grow: slamGrow },
      waxSpit: { group: waxGroup, puddle, bubbles },
      spin: { group: spinGroup, mesh: swirl, ring: spinRing },
    },
  };
}

export const buildTelegraphSet = createTelegraphSet;
export const buildTelegraphs = createTelegraphSet;
export const createTelegraphs = createTelegraphSet;
export default createTelegraphSet;
