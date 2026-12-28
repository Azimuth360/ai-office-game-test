// Fenn: a tall thin bobbin with two wide discs joined by a narrow waist
// wound with thread. The upper disc twists with speed.
import * as THREE from 'three';
import { PROPORTIONS } from './rig.js';
import { keyParts, lathe, paletteIndex, roundEye, TAU } from './kit.js';

export const PALETTES = Object.freeze([
  Object.freeze({ body: '#E0568A', thread: '#F4EFE6' }),
  Object.freeze({ body: '#7ACB5A', thread: '#F4EFE6' }),
  Object.freeze({ body: '#34453D', thread: '#ED7C32' }),
  Object.freeze({ body: '#C4A46C', thread: '#8E1F24' }),
  Object.freeze({ body: '#FFE070', thread: '#18243F' }),
]);

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/**
 * Builds the parts for one Fenn palette.
 * @param {number} palette 0 rose, 1 lime, 2-4 reward colours
 * @returns {import('./rig.js').CharacterSpec}
 */
export function spec(palette = 0) {
  const tone = paletteIndex(palette);
  const { body: bodyColor, thread: threadColor } = PALETTES[tone];
  const H = PROPORTIONS.fenn.height;
  const W = PROPORTIONS.fenn.width;
  const parts = [];

  // Lower bobbin disc.
  parts.push({
    on: 'torso',
    color: bodyColor,
    geometry: lathe([
      [0.00 * W, 0.00 * H],
      [0.42 * W, 0.00 * H],
      [0.50 * W, 0.02 * H],
      [0.50 * W, 0.08 * H],
      [0.42 * W, 0.10 * H],
      [0.00 * W, 0.10 * H],
    ], 24),
  });

  // Narrow waist core.
  const waist = new THREE.CylinderGeometry(0.19 * W, 0.19 * W, 0.78 * H, 14, 2, false);
  waist.translate(0, 0.48 * H, 0);
  parts.push({ on: 'torso', color: bodyColor, geometry: waist });

  // Thread wound in a helix around the waist.
  const helix = [];
  const turns = 4;
  const samples = 32;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const angle = t * turns * TAU;
    helix.push(new THREE.Vector3(
      Math.cos(angle) * 0.225 * W,
      0.14 * H + t * 0.66 * H,
      Math.sin(angle) * 0.225 * W,
    ));
  }
  const curve = new THREE.CatmullRomCurve3(helix);
  const thread = new THREE.TubeGeometry(curve, 40, 0.018 * W, 5, false);
  thread.name = 'thread';
  parts.push({ on: 'torso', color: threadColor, geometry: thread });

  // Metal rims on both discs and a collar at the top of the lower disc.
  const lowerRim = new THREE.TorusGeometry(0.475 * W, 0.025 * W, 5, 18);
  lowerRim.rotateX(Math.PI / 2);
  lowerRim.translate(0, 0.05 * H, 0);
  parts.push({ on: 'torso', color: threadColor, metal: true, geometry: lowerRim });

  const collar = new THREE.TorusGeometry(0.20 * W, 0.02 * W, 5, 16);
  collar.rotateX(Math.PI / 2);
  collar.translate(0, 0.10 * H, 0);
  parts.push({ on: 'torso', color: threadColor, metal: true, geometry: collar });

  // Upper bobbin disc is the head.
  parts.push({
    on: 'head',
    color: bodyColor,
    geometry: lathe([
      [0.00 * W, 0.87 * H],
      [0.42 * W, 0.87 * H],
      [0.50 * W, 0.89 * H],
      [0.50 * W, 0.97 * H],
      [0.42 * W, 1.00 * H],
      [0.00 * W, 1.00 * H],
    ], 24),
  });

  const upperRim = new THREE.TorusGeometry(0.475 * W, 0.025 * W, 5, 18);
  upperRim.rotateX(Math.PI / 2);
  upperRim.translate(0, 0.91 * H, 0);
  parts.push({ on: 'head', color: threadColor, metal: true, geometry: upperRim });

  // Two round eyes on the +Z face of the upper disc.
  for (const [side, name] of [[1, 'eye_L'], [-1, 'eye_R']]) {
    const eye = roundEye(0.032 * W, 0.035 * W, side * 0.13 * W, 0.935 * H, 0.478 * W, name);
    parts.push({ on: 'head', color: threadColor, geometry: eye });
  }

  // Thin thread-like arms.
  for (const [side, slot, name] of [[1, 'armL', 'L'], [-1, 'armR', 'R']]) {
    const arm = new THREE.CylinderGeometry(0.03 * W, 0.045 * W, 0.24 * H, 8, 1, false);
    arm.translate(side * 0.40 * W, 0.66 * H, 0);
    arm.name = `arm_${name}`;
    parts.push({ on: slot, color: bodyColor, geometry: arm });

    const hand = new THREE.SphereGeometry(0.055 * W, 8, 4);
    hand.translate(side * 0.40 * W, 0.53 * H, 0);
    hand.name = `hand_${name}`;
    parts.push({ on: slot, color: threadColor, geometry: hand });
  }

  parts.push(...keyParts({ base: [0, 0.55 * H, -0.19 * W], color: threadColor, scale: 0.85 }));

  return {
    charId: 'fenn',
    palette: tone,
    joints: {
      head: [0, 0.87 * H, 0],
      pack: [0, 0.55 * H, -0.19 * W],
      armL: [0.40 * W, 0.78 * H, 0],
      armR: [-0.40 * W, 0.78 * H, 0],
    },
    parts,
  };
}

/**
 * Fenn's tell: the upper disc twists with signals.run. Reduced motion keeps a
 * still twist for the state and drops the idle breathing wiggle.
 * @param {object} rig
 * @param {import('./rig.js').Pose} pose
 * @param {boolean} [reducedMotion]
 */
export function tell(rig, pose, reducedMotion = false) {
  const { joints, model } = rig;
  const neck = model.joints.pivot_head;
  const signals = pose?.signals ?? {};
  const run = clamp01(signals.run);
  const breath = Number.isFinite(signals.breath) ? signals.breath : 0;
  const idleWiggle = reducedMotion ? 0 : 0.05 * breath;
  const twist = 1.15 * run + idleWiggle;
  const joint = joints.pivot_head;
  joint.scale.set(1, 1, 1);
  joint.position.set(
    neck[0],
    neck[1] + (Number.isFinite(pose?.head?.lift) ? pose.head.lift : 0),
    neck[2],
  );
  joint.rotation.set(
    pose?.head?.pitch ?? 0,
    (pose?.head?.yaw ?? 0) + twist,
    pose?.head?.roll ?? 0,
  );
}
