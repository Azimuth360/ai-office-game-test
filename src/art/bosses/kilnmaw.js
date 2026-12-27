// Kilnmaw, the Furnace Maw: a squat iron kiln on four piston legs with a
// toothed maw on +Z and its glowing grate weak point on -Z. Its stages are
// whole, chimney-less with cracked plates, then a tilted broken shell with
// fire showing. A cool rim light and an outline ring keep it readable in the
// dark foundry; exposing it swings the back doors open and raises a beam.
import * as THREE from 'three';
import { createRim } from '../shaders/fresnel.js';
import { TAU } from '../characters/kit.js';
import {
  colored, coloredMaterial, flatRing, mergeColored, profileLathe, settleOnFloor,
} from './kit.js';

const IRON = '#4E4852';
const IRON_DARK = '#332F38';
const STEEL = '#7D7A86';
const RUST = '#7A4A38';
const FIRE = '#FF6B2B';
const FIRE_YELLOW = '#FFB347';
const FIRE_HOT = '#FFE169';
const MAW = '#21171B';
const TOOTH = '#D9C7A8';
const EYE_OPEN = '#FFC857';
const EYE_CLOSED = '#2A2328';
const GRATE_DIM = '#8A4A2E';
const GRATE_BRIGHT = '#FFE169';
const BEAM = '#DFF6FF';
const BEAM_PALE = '#BFE8FF';
const RING = '#A8F0FF';
const RING_PALE = '#DFF6FF';
const RIM_COOL = '#8FE6FF';

/** Stage top heights in metres for the three damage stages. */
export const KILNMAW_STAGE_HEIGHTS = Object.freeze([3.4, 2.82, 2.55]);

/**
 * Four piston legs with circular feet resting on y = 0.
 * @returns {{ geometry: THREE.BufferGeometry, color: string }[]}
 */
function legParts() {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * TAU + Math.PI / 4;
    const cx = Math.cos(angle) * 0.86;
    const cz = Math.sin(angle) * 0.86;
    const foot = new THREE.CylinderGeometry(0.24, 0.27, 0.12, 6, 1, false);
    foot.translate(cx, 0.06, cz);
    parts.push(colored(foot, IRON_DARK));
    const lower = new THREE.CylinderGeometry(0.16, 0.18, 0.48, 6, 1, false);
    lower.translate(cx, 0.30, cz);
    parts.push(colored(lower, IRON_DARK));
    const shaft = new THREE.CylinderGeometry(0.11, 0.12, 0.72, 6, 1, false);
    shaft.translate(cx, 0.82, cz);
    parts.push(colored(shaft, STEEL));
    const collar = new THREE.TorusGeometry(0.14, 0.035, 3, 6);
    collar.rotateX(Math.PI / 2);
    collar.translate(cx, 0.56, cz);
    parts.push(colored(collar, IRON));
  }
  return parts;
}

/**
 * The iron maw and teeth on the +Z face.
 * @returns {{ geometry: THREE.BufferGeometry, color: string }[]}
 */
function mawParts() {
  const parts = [];
  const cavity = new THREE.SphereGeometry(0.56, 8, 5);
  cavity.scale(1.12, 0.62, 0.50);
  cavity.translate(0, 1.34, 1.00);
  parts.push(colored(cavity, MAW));

  const lip = new THREE.TorusGeometry(0.62, 0.075, 4, 8);
  lip.scale(1.10, 0.66, 1);
  lip.translate(0, 1.34, 1.14);
  parts.push(colored(lip, IRON_DARK));

  for (const side of [-0.42, 0, 0.42]) {
    const topTooth = new THREE.ConeGeometry(0.085, 0.25, 4);
    topTooth.rotateX(Math.PI);
    topTooth.translate(side, 1.58, 1.17);
    parts.push(colored(topTooth, TOOTH));
    const bottomTooth = new THREE.ConeGeometry(0.075, 0.21, 4);
    bottomTooth.translate(side * 0.85, 1.10, 1.17);
    parts.push(colored(bottomTooth, TOOTH));
  }
  return parts;
}

/**
 * Builds the open and closed eye pair above the maw on +Z.
 * @returns {{ open: THREE.BufferGeometry, closed: THREE.BufferGeometry }}
 */
function makeEyes() {
  const openParts = [];
  const closedParts = [];
  for (const side of [-1, 1]) {
    const open = new THREE.SphereGeometry(0.085, 8, 6);
    open.scale(1.25, 0.80, 0.55);
    open.translate(side * 0.29, 1.94, 0.92);
    openParts.push(colored(open, EYE_OPEN));

    const closed = new THREE.BoxGeometry(0.21, 0.045, 0.05);
    closed.translate(side * 0.29, 1.94, 0.935);
    closedParts.push(colored(closed, EYE_CLOSED));
  }
  return {
    open: mergeColored(openParts, 'kilnmaw:eye:open', { part: 'eye', eye: 'open' }),
    closed: mergeColored(closedParts, 'kilnmaw:eye:closed', { part: 'eye', eye: 'closed' }),
  };
}

/**
 * Shared intact drum profile for stages 1 and 2.
 * @param {number} stageIndex 0 or 1
 * @returns {{ geometry: THREE.BufferGeometry, color: string }[]}
 */
function fullDrumParts(stageIndex) {
  const parts = [];
  const profile = [
    [0, 0.54], [0.68, 0.54], [0.94, 0.72], [1.08, 1.10], [1.08, 1.55],
    [0.98, 1.95], [0.78, 2.24], [0.55, 2.35], [0, 2.35],
  ];
  parts.push(colored(profileLathe(profile, 12), IRON));

  for (const [y, radius, tube, color] of [
    [0.88, 1.01, 0.065, IRON_DARK],
    [1.70, 0.96, 0.06, RUST],
    [2.27, 0.62, 0.05, IRON_DARK],
  ]) {
    const band = new THREE.TorusGeometry(radius, tube, 4, 12);
    band.rotateX(Math.PI / 2);
    band.translate(0, y, 0);
    parts.push(colored(band, color));
  }

  if (stageIndex === 0) {
    // Whole: a tall chimney with a flared rim.
    const stack = new THREE.CylinderGeometry(0.25, 0.30, 1.05, 8, 1, false);
    stack.translate(-0.20, 2.875, -0.16);
    parts.push(colored(stack, IRON_DARK));
    const flange = new THREE.CylinderGeometry(0.34, 0.30, 0.14, 8, 1, false);
    flange.translate(-0.20, 3.31, -0.16);
    parts.push(colored(flange, RUST));
    const collar = new THREE.TorusGeometry(0.30, 0.045, 4, 10);
    collar.rotateX(Math.PI / 2);
    collar.translate(-0.20, 2.42, -0.16);
    parts.push(colored(collar, IRON_DARK));
  } else {
    // Missing chimney: jagged broken top plates and cracked side plates.
    for (let i = 0; i < 4; i++) {
      const angle = i * 1.37 + 0.35;
      const shard = new THREE.BoxGeometry(0.34, 0.52 + (i % 2) * 0.13, 0.11);
      shard.rotateZ((i % 2 === 0 ? 1 : -1) * 0.20);
      shard.rotateY(angle);
      shard.translate(Math.cos(angle) * 0.43, 2.48 + (i % 2) * 0.08, Math.sin(angle) * 0.43);
      parts.push(colored(shard, i % 2 === 0 ? IRON_DARK : RUST));
    }
    for (let i = 0; i < 4; i++) {
      const angle = i * 1.57 + 0.75;
      const plate = new THREE.BoxGeometry(0.52, 0.78, 0.10);
      plate.rotateZ((i % 2 === 0 ? 1 : -1) * 0.12);
      plate.rotateY(-angle);
      const radius = 1.02 + (i % 2) * 0.06;
      plate.translate(Math.cos(angle) * radius, 1.02 + (i % 3) * 0.28, Math.sin(angle) * radius);
      parts.push(colored(plate, i % 2 === 0 ? RUST : IRON_DARK));
    }
  }
  return parts;
}

/**
 * Broken, tilted shell parts for stage 3.
 * @returns {{ geometry: THREE.BufferGeometry, color: string }[]}
 */
function brokenShellParts() {
  const parts = [];
  const lower = new THREE.CylinderGeometry(1.00, 1.08, 0.85, 10, 1, true, -0.45, 4.55);
  lower.rotateZ(0.10);
  lower.rotateX(0.04);
  lower.translate(0.08, 1.12, 0);
  parts.push(colored(lower, IRON));

  const upper = new THREE.CylinderGeometry(0.76, 0.95, 0.72, 10, 1, true, -0.35, 4.05);
  upper.rotateZ(0.22);
  upper.rotateX(0.05);
  upper.translate(-0.06, 1.74, 0);
  parts.push(colored(upper, IRON_DARK));

  for (let i = 0; i < 5; i++) {
    const angle = 0.6 + i * 1.15;
    const shard = new THREE.BoxGeometry(0.28, 0.46, 0.09);
    shard.rotateZ(0.25 + i * 0.07);
    shard.rotateY(-angle);
    shard.translate(Math.cos(angle) * 0.82, 1.62 + (i % 3) * 0.22, Math.sin(angle) * 0.82);
    parts.push(colored(shard, i % 2 === 0 ? RUST : IRON_DARK));
  }
  return parts;
}

/**
 * Fire tongues inside and above the broken stage-3 shell.
 * @returns {{ geometry: THREE.BufferGeometry, color: string }[]}
 */
function fireParts() {
  const parts = [];
  const core = new THREE.SphereGeometry(0.46, 8, 5);
  core.scale(1.05, 1.15, 0.90);
  core.translate(0.12, 1.38, 0.10);
  parts.push(colored(core, FIRE));

  const tongues = [
    [0.30, 1.45, 0.14, 1.08, 0.27],
    [-0.22, 1.62, 0.02, 0.86, 0.22],
    [0.06, 1.78, -0.14, 0.72, 0.18],
  ];
  for (let i = 0; i < tongues.length; i++) {
    const [x, y, z, height, radius] = tongues[i];
    const outerProfile = [
      [0, 0], [radius * 0.60, height * 0.12], [radius, height * 0.32],
      [radius * 0.62, height * 0.62], [radius * 0.24, height * 0.86], [0, height],
    ];
    const outer = profileLathe(outerProfile, 7);
    outer.translate(x, y, z);
    parts.push(colored(outer, i === 0 ? FIRE_HOT : FIRE_YELLOW));
    const innerProfile = [
      [0, 0.06], [radius * 0.32, height * 0.24], [radius * 0.48, height * 0.45],
      [radius * 0.24, height * 0.72], [0, height * 0.88],
    ];
    const inner = profileLathe(innerProfile, 6);
    inner.translate(x, y, z);
    parts.push(colored(inner, FIRE_HOT));
  }
  return parts;
}

/**
 * Closed back grate: a small hatch with a dim slit.
 * @returns {THREE.BufferGeometry}
 */
function makeClosedGrateGeometry() {
  const rim = new THREE.BoxGeometry(0.86, 0.34, 0.07);
  rim.translate(0, 1.42, -1.06);
  const slit = new THREE.BoxGeometry(0.62, 0.13, 0.055);
  slit.translate(0, 1.42, -1.105);
  return mergeColored([
    colored(rim, IRON_DARK),
    colored(slit, GRATE_DIM),
  ], 'kilnmaw:closedGrate', { part: 'closedGrate' });
}

/**
 * Open back doors swung wide within the boss radius.
 * @returns {THREE.BufferGeometry}
 */
function makeOpenDoorsGeometry() {
  const parts = [];
  for (const side of [-1, 1]) {
    const panel = new THREE.BoxGeometry(0.52, 0.95, 0.075);
    panel.translate(side * 0.26, 0, 0);
    panel.rotateY(side * 0.85);
    panel.translate(side * 0.42, 1.42, -0.92);
    parts.push(colored(panel, side < 0 ? IRON : RUST));
    const brace = new THREE.BoxGeometry(0.07, 1.0, 0.10);
    brace.rotateY(side * 0.85);
    brace.translate(side * 0.44, 1.42, -0.94);
    parts.push(colored(brace, IRON_DARK));
  }
  return mergeColored(parts, 'kilnmaw:openDoors', { part: 'openDoors' });
}

/**
 * Bright open grate panel revealed behind the swung doors.
 * @returns {THREE.BufferGeometry}
 */
function makeOpenGrateGeometry() {
  const panel = new THREE.BoxGeometry(0.66, 0.95, 0.06);
  panel.translate(0, 1.42, -1.11);
  const core = new THREE.BoxGeometry(0.46, 0.70, 0.04);
  core.translate(0, 1.42, -1.145);
  const parts = [colored(panel, GRATE_BRIGHT), colored(core, FIRE_YELLOW)];
  for (const y of [1.22, 1.42, 1.62]) {
    const bar = new THREE.BoxGeometry(0.50, 0.055, 0.045);
    bar.translate(0, y, -1.17);
    parts.push(colored(bar, GRATE_BRIGHT));
  }
  return mergeColored(parts, 'kilnmaw:openGrate', { part: 'openGrate' });
}

/**
 * Tall pale beam rising above the kiln.
 * @returns {THREE.BufferGeometry}
 */
function makeBeamGeometry() {
  const outer = new THREE.CylinderGeometry(0.16, 0.38, 3.6, 8, 1, true);
  outer.translate(0, 1.8, 0);
  const inner = new THREE.CylinderGeometry(0.08, 0.20, 3.6, 7, 1, true);
  inner.translate(0, 1.8, 0);
  return mergeColored([
    colored(outer, BEAM),
    colored(inner, BEAM_PALE),
  ], 'kilnmaw:beam', { part: 'beam' });
}

/**
 * Bright outline ring that stays flat under the kiln in every phase.
 * @returns {THREE.BufferGeometry}
 */
function makeFloorRingGeometry() {
  return mergeColored([
    colored(flatRing(1.40, 1.55, 36), RING),
    colored(flatRing(1.26, 1.31, 36), RING_PALE),
  ], 'kilnmaw:floorRing', { part: 'floorRing' });
}

/**
 * Builds the Kilnmaw rig once.
 * @returns {object}
 */
export function buildKilnmaw() {
  const bodyMaterial = coloredMaterial({
    name: 'boss:kilnmaw:iron', roughness: 0.52, metalness: 0.30,
    userData: { bossId: 'kilnmaw', part: 'bossMaterial', rimColor: RIM_COOL },
  });
  const glowMaterial = coloredMaterial({
    name: 'boss:kilnmaw:glow', basic: true, side: THREE.DoubleSide,
    userData: { bossId: 'kilnmaw', part: 'bossGlow' },
  });
  const beamMaterial = coloredMaterial({
    name: 'boss:kilnmaw:beam', basic: true, opacity: 0.46, depthWrite: false,
    side: THREE.DoubleSide, userData: { bossId: 'kilnmaw', part: 'bossBeam' },
  });
  const floorMaterial = coloredMaterial({
    name: 'boss:kilnmaw:floorRing', basic: true, depthWrite: false,
    side: THREE.DoubleSide, userData: { bossId: 'kilnmaw', part: 'bossFloor' },
  });
  const rim = createRim();
  rim.apply(bodyMaterial);
  rim.uniforms.uRimColor.value.set(RIM_COOL);

  const root = new THREE.Group();
  root.name = 'boss:kilnmaw';
  root.userData = { type: 'bossModel', bossId: 'kilnmaw' };
  const pivot = new THREE.Group();
  pivot.name = 'boss:kilnmaw:pivot';
  pivot.userData = { type: 'bossPivot', bossId: 'kilnmaw' };
  const floorRoot = new THREE.Group();
  floorRoot.name = 'boss:kilnmaw:floor';
  floorRoot.userData = { type: 'bossFloor', bossId: 'kilnmaw' };
  root.add(pivot, floorRoot);

  const closedGrateGeom = makeClosedGrateGeometry();
  const openDoorsGeom = makeOpenDoorsGeometry();
  const openGrateGeom = makeOpenGrateGeometry();
  const beamGeom = makeBeamGeometry();
  const eyes = makeEyes();
  const stages = [];
  const stageTops = [];

  for (let i = 0; i < 3; i++) {
    const bodyParts = [...legParts(), ...mawParts()];
    let glowGeom = null;
    if (i === 0) bodyParts.push(...fullDrumParts(0));
    else if (i === 1) bodyParts.push(...fullDrumParts(1));
    else {
      bodyParts.push(...brokenShellParts());
      glowGeom = mergeColored(fireParts(), 'kilnmaw:fire:3', { part: 'fire' });
    }
    const bodyGeom = settleOnFloor(mergeColored(
      bodyParts, `kilnmaw:body:${i + 1}`, { part: 'body', stage: i + 1 },
    ));

    const stageRoot = new THREE.Group();
    stageRoot.name = `boss:kilnmaw:stage:${i + 1}`;
    stageRoot.userData = { type: 'bossStage', bossId: 'kilnmaw', stage: i + 1 };

    const bodyMesh = new THREE.Mesh(bodyGeom, bodyMaterial);
    bodyMesh.name = `boss:kilnmaw:body:${i + 1}`;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = false;
    bodyMesh.userData = { type: 'bossPart', bossId: 'kilnmaw', stage: i + 1, part: 'body' };

    const eyeOpen = new THREE.Mesh(eyes.open, bodyMaterial);
    eyeOpen.name = `boss:kilnmaw:eyeOpen:${i + 1}`;
    eyeOpen.castShadow = false;
    eyeOpen.userData = { type: 'bossPart', bossId: 'kilnmaw', stage: i + 1, part: 'eyeOpen' };
    const eyeClosed = new THREE.Mesh(eyes.closed, bodyMaterial);
    eyeClosed.name = `boss:kilnmaw:eyeClosed:${i + 1}`;
    eyeClosed.castShadow = false;
    eyeClosed.visible = false;
    eyeClosed.userData = { type: 'bossPart', bossId: 'kilnmaw', stage: i + 1, part: 'eyeClosed' };

    const closedGrate = new THREE.Mesh(closedGrateGeom, bodyMaterial);
    closedGrate.name = `boss:kilnmaw:closedGrate:${i + 1}`;
    closedGrate.castShadow = false;
    closedGrate.userData = {
      type: 'bossPart', bossId: 'kilnmaw', stage: i + 1, part: 'closedGrate',
    };

    const exposedRoot = new THREE.Group();
    exposedRoot.name = `boss:kilnmaw:exposed:${i + 1}`;
    exposedRoot.visible = false;
    exposedRoot.userData = { type: 'bossExposed', bossId: 'kilnmaw', stage: i + 1 };

    const doors = new THREE.Mesh(openDoorsGeom, bodyMaterial);
    doors.name = `boss:kilnmaw:openDoors:${i + 1}`;
    doors.castShadow = false;
    doors.userData = {
      type: 'bossPart', bossId: 'kilnmaw', stage: i + 1, part: 'openDoors',
    };
    const openGrate = new THREE.Mesh(openGrateGeom, glowMaterial);
    openGrate.name = `boss:kilnmaw:openGrate:${i + 1}`;
    openGrate.castShadow = false;
    openGrate.userData = {
      type: 'bossPart', bossId: 'kilnmaw', stage: i + 1, part: 'openGrate',
    };
    const beam = new THREE.Mesh(beamGeom, beamMaterial);
    beam.name = `boss:kilnmaw:beam:${i + 1}`;
    beam.position.set(0, 2.15, 0);
    beam.castShadow = false;
    beam.receiveShadow = false;
    beam.userData = { type: 'bossPart', bossId: 'kilnmaw', stage: i + 1, part: 'beam' };
    exposedRoot.add(doors, openGrate, beam);

    stageRoot.add(bodyMesh, eyeOpen, eyeClosed, closedGrate, exposedRoot);
    if (glowGeom) {
      const fire = new THREE.Mesh(glowGeom, glowMaterial);
      fire.name = `boss:kilnmaw:fire:${i + 1}`;
      fire.castShadow = false;
      fire.receiveShadow = false;
      fire.userData = {
        type: 'bossPart', bossId: 'kilnmaw', stage: i + 1, part: 'fire',
      };
      stageRoot.add(fire);
    }
    pivot.add(stageRoot);

    stages.push({
      index: i + 1, root: stageRoot, exposedRoot,
      normalCaps: [closedGrate], eyeOpen: [eyeOpen], eyeClosed: [eyeClosed],
    });
    stageTops.push(KILNMAW_STAGE_HEIGHTS[i]);
  }

  const ringGeom = makeFloorRingGeometry();
  const ringMesh = new THREE.Mesh(ringGeom, floorMaterial);
  ringMesh.name = 'boss:kilnmaw:floorRing';
  ringMesh.position.set(0, 0.035, 0);
  ringMesh.castShadow = false;
  ringMesh.receiveShadow = false;
  ringMesh.userData = { type: 'bossPart', bossId: 'kilnmaw', part: 'floorRing' };
  floorRoot.add(ringMesh);

  return {
    id: 'kilnmaw',
    root, pivot, floorRoot, stages,
    materials: [bodyMaterial, glowMaterial, beamMaterial, floorMaterial],
    rim, rimCool: true,
    hoverMeshes: [],
    floorMeshes: [ringMesh],
    exposedFloorMeshes: [],
    stageTops,
    stageHeights: KILNMAW_STAGE_HEIGHTS,
  };
}

export const buildKilnmawModel = buildKilnmaw;
export const createKilnmaw = buildKilnmaw;
export default buildKilnmaw;
