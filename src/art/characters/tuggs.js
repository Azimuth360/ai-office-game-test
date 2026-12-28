// Tuggs: a squat lathed kettle. The lid is the head, the spout is the nose,
// and a big metal handle arcs over the back. One colour pair per palette.
import * as THREE from 'three';
import { PROPORTIONS } from './rig.js';
import { keyParts, lathe, paletteIndex, roundEye } from './kit.js';

export const PALETTES = Object.freeze([
  Object.freeze({ body: '#1FA6A0', trim: '#C89B3C' }),
  Object.freeze({ body: '#3B6FD1', trim: '#D9D9E0' }),
  Object.freeze({ body: '#2E4050', trim: '#E36A2E' }),
  Object.freeze({ body: '#FAE9AC', trim: '#8C1F24' }),
  Object.freeze({ body: '#DC9E26', trim: '#18243F' }),
]);

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/**
 * Builds the parts for one Tuggs palette.
 * @param {number} palette 0 teal and brass, 1 blue and pewter, 2-4 reward colours
 * @returns {import('./rig.js').CharacterSpec}
 */
export function spec(palette = 0) {
  const tone = paletteIndex(palette);
  const { body: bodyColor, trim: trimColor } = PALETTES[tone];
  const H = PROPORTIONS.tuggs.height;
  const W = PROPORTIONS.tuggs.width;
  const parts = [];

  // Squat kettle belly, lathed from a flat base up to the lid seat.
  parts.push({
    on: 'torso',
    color: bodyColor,
    geometry: lathe([
      [0.00 * W, 0.00 * H],
      [0.30 * W, 0.00 * H],
      [0.36 * W, 0.03 * H],
      [0.38 * W, 0.16 * H],
      [0.38 * W, 0.36 * H],
      [0.36 * W, 0.52 * H],
      [0.31 * W, 0.63 * H],
      [0.28 * W, 0.68 * H],
      [0.00 * W, 0.68 * H],
    ], 20),
  });

  // Spout nose, a tapered tube leaning up and forward along +Z.
  const spout = new THREE.CylinderGeometry(0.045 * W, 0.105 * W, 0.34 * W, 10, 1, false);
  spout.rotateX(Math.PI / 2 - 0.2);
  spout.translate(0, 0.50 * H, 0.42 * W);
  parts.push({ on: 'torso', color: bodyColor, geometry: spout });

  // Foot ring and two belly bands in the metal finish.
  const foot = new THREE.CylinderGeometry(0.34 * W, 0.35 * W, 0.055 * H, 18, 1, false);
  foot.translate(0, 0.0275 * H, 0);
  parts.push({ on: 'torso', color: trimColor, metal: true, geometry: foot });

  for (const y of [0.18 * H, 0.44 * H]) {
    const band = new THREE.TorusGeometry(0.383 * W, 0.022 * W, 5, 18);
    band.rotateX(Math.PI / 2);
    band.translate(0, y, 0);
    parts.push({ on: 'torso', color: trimColor, metal: true, geometry: band });
  }

  // Big handle arc on the back, with two short brackets into the body.
  const handle = new THREE.TorusGeometry(0.32 * W, 0.045 * W, 6, 16, Math.PI);
  handle.translate(0, 0.44 * H, -0.35 * W);
  parts.push({ on: 'torso', color: trimColor, metal: true, geometry: handle });
  for (const side of [-1, 1]) {
    const bracket = new THREE.BoxGeometry(0.12 * W, 0.05 * H, 0.10 * W);
    bracket.translate(side * 0.31 * W, 0.44 * H, -0.30 * W);
    parts.push({ on: 'torso', color: trimColor, metal: true, geometry: bracket });
  }

  // The lid is the head: a low lathed cap with a metal rim and two round eyes.
  const lid = lathe([
    [0.00 * W, 0.62 * H],
    [0.31 * W, 0.63 * H],
    [0.35 * W, 0.66 * H],
    [0.33 * W, 0.74 * H],
    [0.26 * W, 0.84 * H],
    [0.16 * W, 0.93 * H],
    [0.08 * W, 0.98 * H],
    [0.00 * W, 1.00 * H],
  ], 20);
  parts.push({ on: 'head', color: bodyColor, geometry: lid });

  const rim = new THREE.TorusGeometry(0.34 * W, 0.028 * W, 5, 18);
  rim.rotateX(Math.PI / 2);
  rim.translate(0, 0.645 * H, 0);
  parts.push({ on: 'head', color: trimColor, metal: true, geometry: rim });

  for (const side of [-1, 1]) {
    const eye = roundEye(0.032 * W, 0.03 * W, side * 0.085 * W, 0.82 * H, 0.262 * W,
      side > 0 ? 'eye_L' : 'eye_R');
    parts.push({ on: 'head', color: trimColor, metal: true, geometry: eye });
  }

  // Stubby arms hanging from the shoulders.
  for (const [side, slot, name] of [[1, 'armL', 'L'], [-1, 'armR', 'R']]) {
    const arm = new THREE.CylinderGeometry(0.045 * W, 0.06 * W, 0.22 * H, 10, 1, false);
    arm.translate(side * 0.435 * W, 0.34 * H, 0);
    arm.name = `arm_${name}`;
    parts.push({ on: slot, color: bodyColor, geometry: arm });

    const hand = new THREE.SphereGeometry(0.065 * W, 8, 5);
    hand.translate(side * 0.435 * W, 0.21 * H, 0);
    hand.name = `hand_${name}`;
    parts.push({ on: slot, color: trimColor, geometry: hand });
  }

  // Wind-up key on the back.
  parts.push(...keyParts({ base: [0, 0.55 * H, -0.32 * W], color: trimColor, scale: 0.95 }));

  return {
    charId: 'tuggs',
    palette: tone,
    joints: {
      head: [0, 0.64 * H, 0],
      pack: [0, 0.55 * H, -0.32 * W],
      armL: [0.435 * W, 0.45 * H, 0],
      armR: [-0.435 * W, 0.45 * H, 0],
    },
    parts,
  };
}

/**
 * Tuggs' tell: the lid rattles while idle, and pops up 0.12 m and tilts when
 * stunned or freshly hurt. Reduced motion keeps the lift and tilt still.
 * @param {object} rig
 * @param {import('./rig.js').Pose} pose
 * @param {boolean} [reducedMotion]
 */
export function tell(rig, pose, reducedMotion = false) {
  const { joints, model } = rig;
  const neck = model.joints.pivot_head;
  const signals = pose?.signals ?? {};
  const stun = clamp01(signals.stun);
  const hurt = clamp01(signals.hurt);
  const breath = Number.isFinite(signals.breath) ? signals.breath : 0;
  const run = clamp01(signals.run);
  const stunnedOrHurt = stun > 0 || hurt > 0.5;
  const tilt = stunnedOrHurt ? Math.max(stun, hurt) : 0;
  const idle = 0.35 + 0.65 * Math.max(0, 1 - run);
  const rattle = reducedMotion || stunnedOrHurt ? 0 : 0.012 * breath * idle;
  const rattleRoll = reducedMotion || stunnedOrHurt ? 0 : 0.045 * breath * idle;
  const wobble = reducedMotion ? 0 : 0.06 * breath * tilt;
  const pop = stunnedOrHurt ? 0.12 : 0;

  const joint = joints.pivot_head;
  joint.scale.set(1, 1, 1);
  joint.position.set(
    neck[0],
    neck[1] + (Number.isFinite(pose?.head?.lift) ? pose.head.lift : 0) + pop + rattle,
    neck[2],
  );
  joint.rotation.set(
    (pose?.head?.pitch ?? 0) - 0.10 * tilt + wobble * 0.5,
    (pose?.head?.yaw ?? 0) + wobble * 0.4,
    (pose?.head?.roll ?? 0) + 0.22 * tilt + rattleRoll + wobble,
  );
}
