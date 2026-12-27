// Overwick, the Candle Colossus: a melted ivory wax column with amber drips
// and a brass snuffer cap. Its three stages melt down and widen at the skirt;
// exposing it lifts the cap beside the head, lights a tall flame and puts a
// target ring on the floor.
import * as THREE from 'three';
import { createRim } from '../shaders/fresnel.js';
import {
  clamp01, colored, coloredMaterial, dripGeometry, flameGeometry, flatRing,
  mergeColored, num, profileLathe,
} from './kit.js';
import { TAU } from '../characters/kit.js';

const WAX = '#F2E8D5';
const DRIP = '#E5A95C';
const BRASS = '#B58934';
const BRASS_DARK = '#8A6428';
const EYE = '#3B2414';
const MOUTH = '#6B4423';
const FLAME_OUTER = '#FF6A00';
const FLAME_INNER = '#FFE169';
const TARGET = '#FFD45E';

/** Exact stage heights in metres, tallest first. */
export const OVERWICK_STAGE_HEIGHTS = Object.freeze([3.6, 2.9, 2.2]);

const BASE_RADII = Object.freeze([0.95, 1.22, 1.48]);
const COLUMN_RADII = Object.freeze([0.58, 0.64, 0.74]);
const CAP_HEIGHTS = Object.freeze([0.56, 0.48, 0.38]);

/**
 * Snuffer cap geometry with its local base at y = 0.
 * @param {number} capHeight
 * @param {number} capRadius
 * @param {string} stageName
 * @returns {THREE.BufferGeometry}
 */
function makeCapGeometry(capHeight, capRadius, stageName) {
  const profile = [
    [0, 0],
    [capRadius * 1.12, 0],
    [capRadius * 1.14, capHeight * 0.12],
    [capRadius * 0.96, capHeight * 0.40],
    [capRadius * 0.72, capHeight * 0.80],
    [capRadius * 0.38, capHeight],
    [0, capHeight],
  ];
  const band = new THREE.TorusGeometry(capRadius * 1.13, 0.035, 4, 12);
  band.rotateX(Math.PI / 2);
  band.translate(0, capHeight * 0.14, 0);
  return mergeColored([
    colored(profileLathe(profile, 8), BRASS),
    colored(band, BRASS_DARK),
  ], `overwick:cap:${stageName}`, { part: 'cap' });
}

/**
 * Builds the static wax body for one stage.
 * @param {number} stageIndex 0, 1 or 2
 * @param {number} height
 * @param {number} bodyTop
 * @returns {THREE.BufferGeometry}
 */
function makeBodyGeometry(stageIndex, height, bodyTop) {
  const baseR = BASE_RADII[stageIndex];
  const colR = COLUMN_RADII[stageIndex];
  const profile = [
    [0, 0],
    [baseR, 0],
    [baseR * 1.02, height * 0.10],
    [baseR * 0.94, height * 0.22],
    [colR * 1.18, height * 0.36],
    [colR * 1.02, height * 0.55],
    [colR, height * 0.78],
    [colR * 0.90, bodyTop],
    [0, bodyTop],
  ];
  const parts = [colored(profileLathe(profile, 12), WAX)];

  // Wider lumpy melted blobs around the base skirt, growing with the stage.
  const blobCount = 3 + stageIndex;
  for (let j = 0; j < blobCount; j++) {
    const angle = (j / blobCount) * TAU + 0.35 + stageIndex * 0.31;
    const radius = baseR * 0.88;
    const blobR = 0.13 + stageIndex * 0.025;
    const geom = new THREE.SphereGeometry(blobR, 6, 4);
    geom.scale(1.25, 0.62, 1.05);
    geom.translate(Math.cos(angle) * radius, blobR * 0.63, Math.sin(angle) * radius);
    parts.push(colored(geom, WAX));
  }

  // Amber drips down the column and across the skirt.
  for (let j = 0; j < 6; j++) {
    const angle = (j / 6) * TAU + stageIndex * 0.37 + 0.2;
    const yTop = bodyTop * (0.48 + 0.07 * ((j + stageIndex) % 3));
    const length = 0.28 + 0.10 * ((j + stageIndex) % 3);
    const width = 0.072 + 0.012 * ((j + stageIndex) % 2);
    parts.push(colored(dripGeometry({
      angle, radius: colR * 0.94, yTop, length, width, color: DRIP,
    }), DRIP));
  }
  for (let j = 0; j < 5; j++) {
    const angle = (j / 5) * TAU + 0.55 + stageIndex * 0.41;
    const yTop = height * (0.26 + 0.05 * ((j + stageIndex) % 2));
    const length = 0.22 + 0.10 * ((j + stageIndex) % 2);
    const width = 0.085 + 0.015 * stageIndex;
    parts.push(colored(dripGeometry({
      angle, radius: baseR * 0.84, yTop, length, width, color: DRIP,
    }), DRIP));
  }

  // A small carved mouth on the front face.
  const faceZ = colR * 0.94 + 0.015;
  const mouthY = bodyTop * 0.50;
  const mouthScale = 0.8 + stageIndex * 0.1;
  const mouth = new THREE.BoxGeometry(0.22 * mouthScale, 0.05 * mouthScale, 0.05);
  mouth.translate(0, mouthY, faceZ);
  parts.push(colored(mouth, MOUTH));

  return mergeColored(parts, `overwick:body:${stageIndex + 1}`, {
    part: 'body', stage: stageIndex + 1,
  });
}

/**
 * Builds the open and closed eye pairs for a stage on the +Z face.
 * @param {number} stageIndex
 * @param {number} bodyTop
 * @returns {{ open: THREE.BufferGeometry, closed: THREE.BufferGeometry }}
 */
function makeEyes(stageIndex, bodyTop) {
  const colR = COLUMN_RADII[stageIndex];
  const eyeY = bodyTop * 0.68;
  const faceZ = colR * 0.94 + 0.025;
  const spread = colR * 0.34;
  const eyeR = 0.070 + stageIndex * 0.018;
  const openParts = [];
  const closedParts = [];
  for (const side of [-1, 1]) {
    const open = new THREE.SphereGeometry(eyeR, 8, 6);
    open.scale(1.35, 0.72, 0.55);
    open.translate(side * spread, eyeY, faceZ);
    openParts.push(colored(open, EYE));

    const closed = new THREE.BoxGeometry(eyeR * 2.7, eyeR * 0.42, 0.05);
    closed.translate(side * spread, eyeY, faceZ + 0.012);
    closedParts.push(colored(closed, EYE));
  }
  return {
    open: mergeColored(openParts, `overwick:eye:open:${stageIndex + 1}`, { part: 'eye', eye: 'open' }),
    closed: mergeColored(closedParts, `overwick:eye:closed:${stageIndex + 1}`, { part: 'eye', eye: 'closed' }),
  };
}

/**
 * Builds the Overwick rig once. All stage and exposed meshes live under the
 * returned root; the view only toggles visibility and transforms the pivot.
 * @returns {object}
 */
export function buildOverwick() {
  const bodyMaterial = coloredMaterial({
    name: 'boss:overwick:wax', roughness: 0.56, metalness: 0.05,
    userData: { bossId: 'overwick', part: 'bossMaterial' },
  });
  const flameMaterial = coloredMaterial({
    name: 'boss:overwick:flame', basic: true, side: THREE.DoubleSide,
    userData: { bossId: 'overwick', part: 'bossFlame' },
  });
  const floorMaterial = coloredMaterial({
    name: 'boss:overwick:targetRing', basic: true, opacity: 0.94, depthWrite: false,
    side: THREE.DoubleSide, userData: { bossId: 'overwick', part: 'bossFloor' },
  });
  const rim = createRim();
  rim.apply(bodyMaterial);

  const root = new THREE.Group();
  root.name = 'boss:overwick';
  root.userData = { type: 'bossModel', bossId: 'overwick' };
  const pivot = new THREE.Group();
  pivot.name = 'boss:overwick:pivot';
  pivot.userData = { type: 'bossPivot', bossId: 'overwick' };
  const floorRoot = new THREE.Group();
  floorRoot.name = 'boss:overwick:floor';
  floorRoot.userData = { type: 'bossFloor', bossId: 'overwick' };
  root.add(pivot, floorRoot);

  const flameGeom = flameGeometry({
    height: 1.45, radius: 0.27, outer: FLAME_OUTER, inner: FLAME_INNER,
  });
  const stages = [];
  const hoverMeshes = [];
  const stageTops = [];

  for (let i = 0; i < 3; i++) {
    const height = OVERWICK_STAGE_HEIGHTS[i];
    const capH = CAP_HEIGHTS[i];
    const bodyTop = height - capH;
    stageTops.push(bodyTop);
    const capGeom = makeCapGeometry(capH, COLUMN_RADII[i] * 0.95, String(i + 1));
    const bodyGeom = makeBodyGeometry(i, height, bodyTop);
    const eyes = makeEyes(i, bodyTop);

    const stageRoot = new THREE.Group();
    stageRoot.name = `boss:overwick:stage:${i + 1}`;
    stageRoot.userData = { type: 'bossStage', bossId: 'overwick', stage: i + 1 };

    const bodyMesh = new THREE.Mesh(bodyGeom, bodyMaterial);
    bodyMesh.name = `boss:overwick:body:${i + 1}`;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = false;
    bodyMesh.userData = { type: 'bossPart', bossId: 'overwick', stage: i + 1, part: 'body' };

    const eyeOpen = new THREE.Mesh(eyes.open, bodyMaterial);
    eyeOpen.name = `boss:overwick:eyeOpen:${i + 1}`;
    eyeOpen.castShadow = false;
    eyeOpen.userData = { type: 'bossPart', bossId: 'overwick', stage: i + 1, part: 'eyeOpen' };
    const eyeClosed = new THREE.Mesh(eyes.closed, bodyMaterial);
    eyeClosed.name = `boss:overwick:eyeClosed:${i + 1}`;
    eyeClosed.castShadow = false;
    eyeClosed.visible = false;
    eyeClosed.userData = { type: 'bossPart', bossId: 'overwick', stage: i + 1, part: 'eyeClosed' };

    const normalCap = new THREE.Mesh(capGeom, bodyMaterial);
    normalCap.name = `boss:overwick:cap:${i + 1}`;
    normalCap.position.set(0, bodyTop, 0);
    normalCap.castShadow = false;
    normalCap.userData = { type: 'bossPart', bossId: 'overwick', stage: i + 1, part: 'normalCap' };

    const exposedRoot = new THREE.Group();
    exposedRoot.name = `boss:overwick:exposed:${i + 1}`;
    exposedRoot.visible = false;
    exposedRoot.userData = { type: 'bossExposed', bossId: 'overwick', stage: i + 1 };

    const hoverBase = [1.08, bodyTop - capH * 0.25, 0.38];
    const hoverCap = new THREE.Mesh(capGeom, bodyMaterial);
    hoverCap.name = `boss:overwick:hoverCap:${i + 1}`;
    hoverCap.position.set(hoverBase[0], hoverBase[1], hoverBase[2]);
    hoverCap.castShadow = false;
    hoverCap.userData = {
      type: 'bossPart', bossId: 'overwick', stage: i + 1, part: 'hoverCap',
      hoverBase, hoverAmp: 0.055, hoverSpeed: 0.11, hoverPhase: i * 0.8,
    };
    hoverMeshes.push(hoverCap);

    const flame = new THREE.Mesh(flameGeom, flameMaterial);
    flame.name = `boss:overwick:flame:${i + 1}`;
    flame.position.set(0, bodyTop - 0.015, 0);
    flame.castShadow = false;
    flame.receiveShadow = false;
    flame.userData = { type: 'bossPart', bossId: 'overwick', stage: i + 1, part: 'flame' };

    exposedRoot.add(hoverCap, flame);
    stageRoot.add(bodyMesh, eyeOpen, eyeClosed, normalCap, exposedRoot);
    pivot.add(stageRoot);
    stages.push({
      index: i + 1, root: stageRoot, exposedRoot,
      normalCaps: [normalCap], eyeOpen: [eyeOpen], eyeClosed: [eyeClosed],
    });
  }

  const targetParts = [
    colored(flatRing(1.34, 1.50, 32), TARGET),
    colored(flatRing(0.98, 1.06, 24), '#FFB347'),
  ];
  for (let j = 0; j < 4; j++) {
    const angle = (j / 4) * TAU + Math.PI / 4;
    const tick = new THREE.BoxGeometry(0.08, 0.012, 0.24);
    tick.translate(0, 0, 0.12);
    tick.rotateY(angle);
    tick.translate(Math.cos(angle) * 0, 0.012, Math.sin(angle) * 0);
    // Put the four ticks just inside the ring at the diagonals.
    tick.translate(Math.cos(angle) * 1.12, 0.012, Math.sin(angle) * 1.12);
    targetParts.push(colored(tick, '#FFE169'));
  }
  const targetGeom = mergeColored(targetParts, 'overwick:targetRing', { part: 'targetRing' });
  const targetRing = new THREE.Mesh(targetGeom, floorMaterial);
  targetRing.name = 'boss:overwick:targetRing';
  targetRing.position.set(0, 0.04, 0);
  targetRing.userData = {
    type: 'bossPart', bossId: 'overwick', part: 'targetRing', exposedOnly: true,
  };
  targetRing.castShadow = false;
  targetRing.receiveShadow = false;
  targetRing.visible = false;
  floorRoot.add(targetRing);

  return {
    id: 'overwick',
    root, pivot, floorRoot, stages,
    materials: [bodyMaterial, flameMaterial, floorMaterial],
    rim, rimCool: false,
    hoverMeshes,
    floorMeshes: [targetRing],
    exposedFloorMeshes: [targetRing],
    stageTops,
    stageHeights: OVERWICK_STAGE_HEIGHTS,
  };
}

export const buildOverwickModel = buildOverwick;
export const createOverwick = buildOverwick;
export default buildOverwick;
