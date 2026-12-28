// Dob: a wide eight-sided scalloped umbrella canopy for a head over a thin
// crank-handle body. The canopy flips inside out on stun and tilts into turns.
import * as THREE from 'three';
import { PROPORTIONS } from './rig.js';
import { asEye, keyParts, lathe, paletteIndex, TAU } from './kit.js';

export const PALETTES = Object.freeze([
  Object.freeze({ main: '#E8C23A', cream: '#F7EED6', trim: '#D93848' }),
  Object.freeze({ main: '#5AA9E6', cream: '#F7EED6', trim: '#D93848' }),
  Object.freeze({ main: '#131A1F', cream: '#7C8791', trim: '#E5672B' }),
  Object.freeze({ main: '#FFF7E6', cream: '#EAD7B8', trim: '#8E1F24' }),
  Object.freeze({ main: '#8A6216', cream: '#F7D77A', trim: '#1B2A4A' }),
]);

const CANOPY_COLUMNS = 16; // eight corners plus eight lower lobe centres

/** Returns the rim point for canopy column j (even is a corner, odd a lobe). */
function rimPoint(j, W, H) {
  const angle = (j / CANOPY_COLUMNS) * TAU;
  const corner = j % 2 === 0;
  const radius = (corner ? 0.50 : 0.52) * W;
  const y = (corner ? 0.60 : 0.55) * H;
  return { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius };
}

/** A point along the straight slope from the apex to rim column j. */
function slopePoint(j, t, W, H) {
  const rim = rimPoint(j, W, H);
  return { x: rim.x * t, y: H + (rim.y - H) * t, z: rim.z * t };
}

/** Builds an indexed-free geometry from a list of triangles. */
function trianglesGeometry(triangles, name) {
  const positions = new Float32Array(triangles.length * 9);
  let at = 0;
  for (const [a, b, c] of triangles) {
    for (const p of [a, b, c]) {
      positions[at++] = p.x;
      positions[at++] = p.y;
      positions[at++] = p.z;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.name = name;
  return geometry;
}

/**
 * Outer canopy: a shallow cone with two slope rings and a scalloped rim.
 * @param {number} W
 * @param {number} H
 * @returns {THREE.BufferGeometry}
 */
function canopyTopGeometry(W, H) {
  const apex = { x: 0, y: H, z: 0 };
  const triangles = [];
  const ring = (j, t) => slopePoint(j % CANOPY_COLUMNS, t, W, H);
  for (let j = 0; j < CANOPY_COLUMNS; j++) {
    triangles.push([apex, ring(j + 1, 0.35), ring(j, 0.35)]);
  }
  for (const [t0, t1] of [[0.35, 0.70], [0.70, 1.0]]) {
    for (let j = 0; j < CANOPY_COLUMNS; j++) {
      const a0 = ring(j, t0);
      const a1 = ring(j, t1);
      const b0 = ring(j + 1, t0);
      const b1 = ring(j + 1, t1);
      triangles.push([a0, b1, a1]);
      triangles.push([a0, b0, b1]);
    }
  }
  return trianglesGeometry(triangles, 'canopyTop');
}

/**
 * Underside lining of the canopy, closing the rim to a low centre.
 * @param {number} W
 * @param {number} H
 * @returns {THREE.BufferGeometry}
 */
function canopyUnderGeometry(W, H) {
  const centre = { x: 0, y: 0.48 * H, z: 0 };
  const triangles = [];
  for (let j = 0; j < CANOPY_COLUMNS; j++) {
    triangles.push([centre, rimPoint(j, W, H), rimPoint(j + 1, W, H)]);
  }
  return trianglesGeometry(triangles, 'canopyUnder');
}

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/**
 * Builds the parts for one Dob palette.
 * @param {number} palette 0 mustard, 1 sky blue, 2-4 reward colours
 * @returns {import('./rig.js').CharacterSpec}
 */
export function spec(palette = 0) {
  const tone = paletteIndex(palette);
  const { main: mainColor, cream: creamColor, trim: trimColor } = PALETTES[tone];
  const H = PROPORTIONS.dob.height;
  const W = PROPORTIONS.dob.width;
  const parts = [];

  parts.push({ on: 'head', color: mainColor, geometry: canopyTopGeometry(W, H) });
  parts.push({ on: 'head', color: creamColor, geometry: canopyUnderGeometry(W, H) });

  // Eight metal ribs from near the apex down to each scalloped lobe.
  for (let j = 1; j < CANOPY_COLUMNS; j += 2) {
    const start = slopePoint(j, 0.10, W, H);
    const end = slopePoint(j, 1.03, W, H);
    const dir = new THREE.Vector3(end.x - start.x, end.y - start.y, end.z - start.z);
    const length = dir.length();
    const rib = new THREE.CylinderGeometry(0.014 * W, 0.014 * W, length, 5, 1, false);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), dir.clone().normalize(),
    );
    rib.applyQuaternion(quaternion);
    rib.translate((start.x + end.x) / 2, (start.y + end.y) / 2, (start.z + end.z) / 2);
    parts.push({ on: 'head', color: creamColor, metal: true, geometry: rib });
  }

  // Sleepy horizontal eyes tucked under the brim on the +Z side.
  for (const [side, name] of [[1, 'eye_L'], [-1, 'eye_R']]) {
    const eye = new THREE.BoxGeometry(0.11 * W, 0.04 * H, 0.025 * W);
    eye.rotateZ(side * -0.08);
    eye.translate(side * 0.13 * W, 0.50 * H, 0.31 * W);
    asEye(eye, name);
    parts.push({ on: 'head', color: trimColor, geometry: eye });
  }

  // Thin crank-handle body: a flared foot, a narrow shaft and a crimson collar.
  parts.push({
    on: 'torso',
    color: mainColor,
    geometry: lathe([
      [0.00 * W, 0.00 * H],
      [0.14 * W, 0.00 * H],
      [0.17 * W, 0.04 * H],
      [0.10 * W, 0.10 * H],
      [0.09 * W, 0.40 * H],
      [0.12 * W, 0.48 * H],
      [0.00 * W, 0.52 * H],
    ], 16),
  });

  const collar = new THREE.TorusGeometry(0.13 * W, 0.03 * W, 5, 16);
  collar.rotateX(Math.PI / 2);
  collar.translate(0, 0.46 * H, 0);
  parts.push({ on: 'torso', color: trimColor, geometry: collar });

  const crank = new THREE.BoxGeometry(0.16 * W, 0.045 * W, 0.045 * W);
  crank.translate(0.13 * W, 0.30 * H, 0.08 * W);
  parts.push({ on: 'torso', color: trimColor, geometry: crank });

  // Metal base ferrule and two stem bands.
  const baseRing = new THREE.TorusGeometry(0.16 * W, 0.025 * W, 5, 16);
  baseRing.rotateX(Math.PI / 2);
  baseRing.translate(0, 0.035 * H, 0);
  parts.push({ on: 'torso', color: creamColor, metal: true, geometry: baseRing });
  for (const y of [0.20 * H, 0.36 * H]) {
    const band = new THREE.TorusGeometry(0.095 * W, 0.018 * W, 5, 14);
    band.rotateX(Math.PI / 2);
    band.translate(0, y, 0);
    parts.push({ on: 'torso', color: creamColor, metal: true, geometry: band });
  }

  // Thin hanging arms.
  for (const [side, slot, name] of [[1, 'armL', 'L'], [-1, 'armR', 'R']]) {
    const arm = new THREE.CylinderGeometry(0.03 * W, 0.045 * W, 0.24 * H, 8, 1, false);
    arm.translate(side * 0.30 * W, 0.28 * H, 0);
    arm.name = `arm_${name}`;
    parts.push({ on: slot, color: mainColor, geometry: arm });

    const hand = new THREE.SphereGeometry(0.055 * W, 8, 4);
    hand.translate(side * 0.30 * W, 0.15 * H, 0);
    hand.name = `hand_${name}`;
    parts.push({ on: slot, color: trimColor, geometry: hand });
  }

  parts.push(...keyParts({ base: [0, 0.36 * H, -0.10 * W], color: creamColor, scale: 0.85 }));

  return {
    charId: 'dob',
    palette: tone,
    joints: {
      head: [0, 0.52 * H, 0],
      pack: [0, 0.36 * H, -0.10 * W],
      armL: [0.30 * W, 0.40 * H, 0],
      armR: [-0.30 * W, 0.40 * H, 0],
    },
    parts,
  };
}

/**
 * Dob's tell: the canopy flips inside out on stun, lifting clear of the body,
 * and leans into turns. Reduced motion removes the small breathing sway.
 * @param {object} rig
 * @param {import('./rig.js').Pose} pose
 * @param {boolean} [reducedMotion]
 */
export function tell(rig, pose, reducedMotion = false) {
  const { joints, model } = rig;
  const neck = model.joints.pivot_head;
  const signals = pose?.signals ?? {};
  const stun = clamp01(signals.stun);
  const flip = stun > 0 ? -1 : 1;
  const turn = Math.max(-1, Math.min(1, Number.isFinite(signals.turn) ? signals.turn : 0));
  const breath = Number.isFinite(signals.breath) ? signals.breath : 0;
  const height = Number.isFinite(model.size?.y) ? model.size.y : 1;
  const lift = flip === -1 ? 0.58 * height : 0;
  const sway = reducedMotion ? 0 : 0.025 * breath;
  const joint = joints.pivot_head;
  joint.scale.set(1, flip, 1);
  joint.position.set(
    neck[0],
    neck[1] + (Number.isFinite(pose?.head?.lift) ? pose.head.lift : 0) + lift,
    neck[2],
  );
  joint.rotation.set(
    (pose?.head?.pitch ?? 0) + (flip === -1 ? -0.05 : 0),
    pose?.head?.yaw ?? 0,
    (pose?.head?.roll ?? 0) + 0.28 * turn + sway,
  );
}
