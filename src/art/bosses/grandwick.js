// Grandwick, the Unsnuffed: Overwick rebuilt as a tall clockwork candle with
// brass gears around its waist and small bells beneath a crown-shaped cap.
// Stage 2 drops the bells, stage 3 drops the gears and half the wax. Exposed
// lifts the crown beside the head and lights two tall flames over the wick.
import * as THREE from 'three';
import { createRim } from '../shaders/fresnel.js';
import { TAU } from '../characters/kit.js';
import {
  colored, coloredMaterial, dripGeometry, flameGeometry, flatRing, gearParts,
  mergeColored, profileLathe,
} from './kit.js';

const WAX = '#F2E8D5';
const DRIP = '#E5A95C';
const BRASS = '#B58934';
const BRASS_DARK = '#8A6428';
const BRASS_LIGHT = '#E3B341';
const EYE_OPEN = '#FFCB6B';
const EYE_CLOSED = '#5A3B22';
const MOUTH = '#6B4423';
const FLAME_OUTER = '#FF6A00';
const FLAME_INNER = '#FFE169';
const TARGET = '#FFD45E';

/** Stage heights in metres: taller than Overwick in every stage. */
export const GRANDWICK_STAGE_HEIGHTS = Object.freeze([4.2, 3.4, 2.35]);

const BASE_RADII = Object.freeze([0.78, 0.74, 0.80]);
const COLUMN_RADII = Object.freeze([0.60, 0.58, 0.66]);
const CAP_HEIGHTS = Object.freeze([0.55, 0.50, 0.42]);

/**
 * Crown-shaped cap with its local base at y = 0. Stage 1 adds small bells
 * hanging just below the rim; stage 2 and 3 have none.
 * @param {number} capHeight
 * @param {number} capRadius
 * @param {boolean} withBells
 * @param {string} stageName
 * @returns {THREE.BufferGeometry}
 */
function makeCrownGeometry(capHeight, capRadius, withBells, stageName) {
  const parts = [];
  const band = new THREE.CylinderGeometry(capRadius * 0.95, capRadius * 1.06, capHeight * 0.42, 8);
  band.translate(0, capHeight * 0.21, 0);
  parts.push(colored(band, BRASS));

  const rim = new THREE.TorusGeometry(capRadius * 1.03, 0.035, 4, 12);
  rim.rotateX(Math.PI / 2);
  rim.translate(0, capHeight * 0.40, 0);
  parts.push(colored(rim, BRASS_DARK));

  const spikeHeight = capHeight * 0.60;
  const spikeRadius = capRadius * 0.74;
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * TAU;
    const spike = new THREE.ConeGeometry(capRadius * 0.19, spikeHeight, 4);
    spike.translate(Math.cos(angle) * spikeRadius, capHeight * 0.40 + spikeHeight * 0.5,
      Math.sin(angle) * spikeRadius);
    parts.push(colored(spike, i % 2 === 0 ? BRASS : BRASS_LIGHT));
  }
  const centerSpike = new THREE.ConeGeometry(capRadius * 0.20, spikeHeight, 4);
  centerSpike.translate(0, capHeight * 0.40 + spikeHeight * 0.5, 0);
  parts.push(colored(centerSpike, BRASS_LIGHT));

  if (withBells) {
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * TAU + 0.25;
      const bell = new THREE.SphereGeometry(0.082, 5, 3);
      bell.scale(1.0, 1.22, 1.0);
      bell.translate(
        Math.cos(angle) * capRadius * 1.02,
        -capHeight * 0.16,
        Math.sin(angle) * capRadius * 1.02,
      );
      parts.push(colored(bell, BRASS_LIGHT));
    }
  }
  return mergeColored(parts, `grandwick:crown:${stageName}`, { part: 'crown' });
}

/**
 * Straight clockwork candle body plus gears and drips for one stage.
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
    [baseR * 1.02, height * 0.07],
    [colR * 1.12, height * 0.18],
    [colR, height * 0.46],
    [colR * 0.97, height * 0.76],
    [colR * 0.90, bodyTop],
    [0, bodyTop],
  ];
  const parts = [colored(profileLathe(profile, 12), WAX)];

  // Narrow amber wax drips down the straight candle.
  for (let j = 0; j < 5; j++) {
    const angle = (j / 5) * TAU + stageIndex * 0.43 + 0.15;
    const yTop = bodyTop * (0.42 + 0.09 * ((j + stageIndex) % 3));
    const length = 0.24 + 0.10 * ((j + stageIndex) % 2);
    const width = 0.065 + 0.012 * stageIndex;
    parts.push(colored(dripGeometry({
      angle, radius: colR * 0.95, yTop, length, width, color: DRIP,
    }), DRIP));
  }
  for (let j = 0; j < 3; j++) {
    const angle = (j / 3) * TAU + 0.8 + stageIndex * 0.5;
    const yTop = height * 0.22;
    const length = 0.18 + 0.06 * stageIndex;
    parts.push(colored(dripGeometry({
      angle, radius: baseR * 0.88, yTop, length, width: 0.08, color: DRIP,
    }), DRIP));
  }

  // Brass gears round the waist on stages 1 and 2; stage 3 has none.
  if (stageIndex < 2) {
    const waistY = bodyTop * 0.48;
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * TAU + 0.25;
      const gearRadius = (i % 2 === 0 ? 0.35 : 0.30) + stageIndex * 0.01;
      const centerRadius = colR * 1.12;
      const gear = gearParts({
        radius: gearRadius, teeth: 6, thickness: 0.11, toothDepth: 0.085,
        color: BRASS, toothColor: i % 2 === 0 ? BRASS_DARK : BRASS_LIGHT,
      });
      for (const part of gear) {
        part.geometry.rotateY(-angle);
        part.geometry.translate(
          Math.cos(angle) * centerRadius, waistY, Math.sin(angle) * centerRadius,
        );
        parts.push(part);
      }
    }
  }

  // Mouth slot on the +Z face.
  const faceZ = colR * 0.93 + 0.015;
  const mouthY = bodyTop * 0.48;
  const mouth = new THREE.BoxGeometry(0.18, 0.045, 0.045);
  mouth.translate(0, mouthY, faceZ);
  parts.push(colored(mouth, MOUTH));

  return mergeColored(parts, `grandwick:body:${stageIndex + 1}`, {
    part: 'body', stage: stageIndex + 1,
  });
}

/**
 * Open and closed eyes on the +Z face for one stage.
 * @param {number} stageIndex
 * @param {number} bodyTop
 * @returns {{ open: THREE.BufferGeometry, closed: THREE.BufferGeometry }}
 */
function makeEyes(stageIndex, bodyTop) {
  const colR = COLUMN_RADII[stageIndex];
  const eyeY = bodyTop * 0.68;
  const faceZ = colR * 0.93 + 0.025;
  const spread = colR * 0.34;
  const eyeR = 0.068 + stageIndex * 0.010;
  const openParts = [];
  const closedParts = [];
  for (const side of [-1, 1]) {
    const open = new THREE.SphereGeometry(eyeR, 8, 6);
    open.scale(1.25, 0.78, 0.55);
    open.translate(side * spread, eyeY, faceZ);
    openParts.push(colored(open, EYE_OPEN));

    const closed = new THREE.BoxGeometry(eyeR * 2.6, eyeR * 0.42, 0.05);
    closed.translate(side * spread, eyeY, faceZ + 0.012);
    closedParts.push(colored(closed, EYE_CLOSED));
  }
  return {
    open: mergeColored(openParts, `grandwick:eye:open:${stageIndex + 1}`, {
      part: 'eye', eye: 'open',
    }),
    closed: mergeColored(closedParts, `grandwick:eye:closed:${stageIndex + 1}`, {
      part: 'eye', eye: 'closed',
    }),
  };
}

/**
 * Builds the Grandwick rig once.
 * @returns {object}
 */
export function buildGrandwick() {
  const bodyMaterial = coloredMaterial({
    name: 'boss:grandwick:wax', roughness: 0.52, metalness: 0.10,
    userData: { bossId: 'grandwick', part: 'bossMaterial' },
  });
  const flameMaterial = coloredMaterial({
    name: 'boss:grandwick:flame', basic: true, side: THREE.DoubleSide,
    userData: { bossId: 'grandwick', part: 'bossFlame' },
  });
  const floorMaterial = coloredMaterial({
    name: 'boss:grandwick:targetRing', basic: true, opacity: 0.94, depthWrite: false,
    side: THREE.DoubleSide, userData: { bossId: 'grandwick', part: 'bossFloor' },
  });
  const rim = createRim();
  rim.apply(bodyMaterial);

  const root = new THREE.Group();
  root.name = 'boss:grandwick';
  root.userData = { type: 'bossModel', bossId: 'grandwick' };
  const pivot = new THREE.Group();
  pivot.name = 'boss:grandwick:pivot';
  pivot.userData = { type: 'bossPivot', bossId: 'grandwick' };
  const floorRoot = new THREE.Group();
  floorRoot.name = 'boss:grandwick:floor';
  floorRoot.userData = { type: 'bossFloor', bossId: 'grandwick' };
  root.add(pivot, floorRoot);

  const flameGeom = flameGeometry({
    height: 1.50, radius: 0.25, outer: FLAME_OUTER, inner: FLAME_INNER,
  });
  const stages = [];
  const hoverMeshes = [];
  const stageTops = [];

  for (let i = 0; i < 3; i++) {
    const height = GRANDWICK_STAGE_HEIGHTS[i];
    const capH = CAP_HEIGHTS[i];
    const bodyTop = height - capH;
    stageTops.push(bodyTop);
    const capRadius = COLUMN_RADII[i] * 0.95;
    const capGeom = makeCrownGeometry(capH, capRadius, i === 0, String(i + 1));
    const bodyGeom = makeBodyGeometry(i, height, bodyTop);
    const eyes = makeEyes(i, bodyTop);

    const stageRoot = new THREE.Group();
    stageRoot.name = `boss:grandwick:stage:${i + 1}`;
    stageRoot.userData = { type: 'bossStage', bossId: 'grandwick', stage: i + 1 };

    const bodyMesh = new THREE.Mesh(bodyGeom, bodyMaterial);
    bodyMesh.name = `boss:grandwick:body:${i + 1}`;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = false;
    bodyMesh.userData = { type: 'bossPart', bossId: 'grandwick', stage: i + 1, part: 'body' };

    const eyeOpen = new THREE.Mesh(eyes.open, bodyMaterial);
    eyeOpen.name = `boss:grandwick:eyeOpen:${i + 1}`;
    eyeOpen.castShadow = false;
    eyeOpen.userData = { type: 'bossPart', bossId: 'grandwick', stage: i + 1, part: 'eyeOpen' };
    const eyeClosed = new THREE.Mesh(eyes.closed, bodyMaterial);
    eyeClosed.name = `boss:grandwick:eyeClosed:${i + 1}`;
    eyeClosed.castShadow = false;
    eyeClosed.visible = false;
    eyeClosed.userData = {
      type: 'bossPart', bossId: 'grandwick', stage: i + 1, part: 'eyeClosed',
    };

    const normalCap = new THREE.Mesh(capGeom, bodyMaterial);
    normalCap.name = `boss:grandwick:crown:${i + 1}`;
    normalCap.position.set(0, bodyTop, 0);
    normalCap.castShadow = false;
    normalCap.userData = {
      type: 'bossPart', bossId: 'grandwick', stage: i + 1, part: 'normalCap',
    };

    const exposedRoot = new THREE.Group();
    exposedRoot.name = `boss:grandwick:exposed:${i + 1}`;
    exposedRoot.visible = false;
    exposedRoot.userData = { type: 'bossExposed', bossId: 'grandwick', stage: i + 1 };

    const hoverBase = [1.18, bodyTop - capH * 0.16, 0.40];
    const hoverCap = new THREE.Mesh(capGeom, bodyMaterial);
    hoverCap.name = `boss:grandwick:hoverCap:${i + 1}`;
    hoverCap.position.set(hoverBase[0], hoverBase[1], hoverBase[2]);
    hoverCap.castShadow = false;
    hoverCap.userData = {
      type: 'bossPart', bossId: 'grandwick', stage: i + 1, part: 'hoverCap',
      hoverBase, hoverAmp: 0.06, hoverSpeed: 0.10, hoverPhase: i * 0.7,
    };
    hoverMeshes.push(hoverCap);

    const flameA = new THREE.Mesh(flameGeom, flameMaterial);
    flameA.name = `boss:grandwick:flameA:${i + 1}`;
    flameA.position.set(-0.17, bodyTop - 0.015, 0.02);
    flameA.castShadow = false;
    flameA.receiveShadow = false;
    flameA.userData = {
      type: 'bossPart', bossId: 'grandwick', stage: i + 1, part: 'flameA',
    };
    const flameB = new THREE.Mesh(flameGeom, flameMaterial);
    flameB.name = `boss:grandwick:flameB:${i + 1}`;
    flameB.position.set(0.17, bodyTop - 0.015, -0.02);
    flameB.scale.set(0.82, 0.88, 0.82);
    flameB.castShadow = false;
    flameB.receiveShadow = false;
    flameB.userData = {
      type: 'bossPart', bossId: 'grandwick', stage: i + 1, part: 'flameB',
    };

    exposedRoot.add(hoverCap, flameA, flameB);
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
  const targetGeom = mergeColored(targetParts, 'grandwick:targetRing', {
    part: 'targetRing',
  });
  const targetRing = new THREE.Mesh(targetGeom, floorMaterial);
  targetRing.name = 'boss:grandwick:targetRing';
  targetRing.position.set(0, 0.04, 0);
  targetRing.userData = {
    type: 'bossPart', bossId: 'grandwick', part: 'targetRing', exposedOnly: true,
  };
  targetRing.castShadow = false;
  targetRing.receiveShadow = false;
  targetRing.visible = false;
  floorRoot.add(targetRing);

  return {
    id: 'grandwick',
    root, pivot, floorRoot, stages,
    materials: [bodyMaterial, flameMaterial, floorMaterial],
    rim, rimCool: false,
    hoverMeshes,
    floorMeshes: [targetRing],
    exposedFloorMeshes: [targetRing],
    stageTops,
    stageHeights: GRANDWICK_STAGE_HEIGHTS,
  };
}

export const buildGrandwickModel = buildGrandwick;
export const createGrandwick = buildGrandwick;
export default buildGrandwick;
