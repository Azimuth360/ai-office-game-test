// Pipla: a tall cone of three stacked paper-lantern tiers. She has no legs,
// glowing slit eyes under a flat brass ring, and the top tier swells on a pump.
import * as THREE from 'three';
import { PROPORTIONS } from './rig.js';
import { asEye, keyParts, lathe, paletteIndex } from './kit.js';

export const PALETTES = Object.freeze([
  Object.freeze({ body: '#8A5BE0', dark: '#3E2468', trim: '#FFD85E' }),
  Object.freeze({ body: '#D65BA8', dark: '#5A2348', trim: '#BFF7D0' }),
  Object.freeze({ body: '#40334F', dark: '#272030', trim: '#F0782E' }),
  Object.freeze({ body: '#E6C47A', dark: '#6E1C20', trim: '#A8282B' }),
  Object.freeze({ body: '#F6C63E', dark: '#1A2742', trim: '#22375C' }),
]);

/**
 * Builds the parts for one Pipla palette.
 * @param {number} palette 0 violet and plum with gold, 1 pink and plum with mint, 2-4 reward colours
 * @returns {import('./rig.js').CharacterSpec}
 */
export function spec(palette = 0) {
  const tone = paletteIndex(palette);
  const { body: bodyColor, dark: darkColor, trim: trimColor } = PALETTES[tone];
  const H = PROPORTIONS.pipla.height;
  const W = PROPORTIONS.pipla.width;
  const parts = [];

  // Lower lantern tier, widest at its belly and ending on the floor.
  parts.push({
    on: 'torso',
    color: bodyColor,
    geometry: lathe([
      [0.00 * W, 0.00 * H],
      [0.28 * W, 0.00 * H],
      [0.40 * W, 0.05 * H],
      [0.50 * W, 0.18 * H],
      [0.45 * W, 0.32 * H],
      [0.34 * W, 0.42 * H],
      [0.00 * W, 0.42 * H],
    ], 24),
  });

  // Middle lantern tier.
  parts.push({
    on: 'torso',
    color: darkColor,
    geometry: lathe([
      [0.00 * W, 0.38 * H],
      [0.34 * W, 0.38 * H],
      [0.43 * W, 0.46 * H],
      [0.40 * W, 0.58 * H],
      [0.28 * W, 0.72 * H],
      [0.00 * W, 0.72 * H],
    ], 24),
  });

  // Painted seam hoops and a metal base ring.
  for (const [y, radius, color, metal] of [
    [0.41 * H, 0.36 * W, bodyColor, false],
    [0.70 * H, 0.265 * W, darkColor, false],
    [0.035 * H, 0.39 * W, trimColor, true],
  ]) {
    const hoop = new THREE.TorusGeometry(radius, 0.024 * W, 5, 18);
    hoop.rotateX(Math.PI / 2);
    hoop.translate(0, y, 0);
    parts.push({ on: 'torso', color, metal, geometry: hoop });
  }

  // Top tier is the head: it swells around its base when the pump rises.
  parts.push({
    on: 'head',
    color: bodyColor,
    geometry: lathe([
      [0.00 * W, 0.68 * H],
      [0.28 * W, 0.68 * H],
      [0.35 * W, 0.76 * H],
      [0.31 * W, 0.87 * H],
      [0.20 * W, 0.96 * H],
      [0.09 * W, 1.00 * H],
      [0.00 * W, 1.00 * H],
    ], 24),
  });

  // Flat brass ring near the top of the cone.
  const ring = new THREE.TorusGeometry(0.30 * W, 0.028 * W, 6, 24);
  ring.rotateX(Math.PI / 2);
  ring.scale(1, 0.5, 1);
  ring.translate(0, 0.90 * H, 0);
  parts.push({ on: 'head', color: trimColor, metal: true, geometry: ring });

  // Two glowing slit eyes on the +Z face of the top tier.
  for (const [side, name] of [[1, 'eye_L'], [-1, 'eye_R']]) {
    const eye = new THREE.BoxGeometry(0.042 * W, 0.135 * H, 0.025 * W);
    eye.rotateZ(side * -0.10);
    eye.translate(side * 0.10 * W, 0.86 * H, 0.282 * W);
    asEye(eye, name);
    parts.push({ on: 'head', color: trimColor, geometry: eye });
  }

  // Thin hanging sleeve arms.
  for (const [side, slot, name] of [[1, 'armL', 'L'], [-1, 'armR', 'R']]) {
    const arm = new THREE.CylinderGeometry(0.035 * W, 0.045 * W, 0.24 * H, 8, 1, false);
    arm.translate(side * 0.33 * W, 0.44 * H, 0);
    arm.name = `arm_${name}`;
    parts.push({ on: slot, color: darkColor, geometry: arm });

    const tassel = new THREE.ConeGeometry(0.065 * W, 0.10 * H, 8, 1, false);
    tassel.translate(side * 0.33 * W, 0.29 * H, 0);
    tassel.name = `tassel_${name}`;
    parts.push({ on: slot, color: bodyColor, geometry: tassel });
  }

  parts.push(...keyParts({ base: [0, 0.52 * H, -0.40 * W], color: trimColor, scale: 0.85 }));

  return {
    charId: 'pipla',
    palette: tone,
    joints: {
      head: [0, 0.68 * H, 0],
      pack: [0, 0.52 * H, -0.40 * W],
      armL: [0.33 * W, 0.58 * H, 0],
      armR: [-0.33 * W, 0.58 * H, 0],
    },
    parts,
  };
}

/**
 * Pipla's tell: she glides with a soft hover, and her top tier swells with
 * signals.pump. Reduced motion removes the hover sway, not the swell.
 * @param {object} rig
 * @param {import('./rig.js').Pose} pose
 * @param {boolean} [reducedMotion]
 */
export function tell(rig, pose, reducedMotion = false) {
  const { joints, model } = rig;
  const neck = model.joints.pivot_head;
  const signals = pose?.signals ?? {};
  const pump = Math.max(0, Math.min(2, Number.isFinite(signals.pump) ? signals.pump : 0));
  const breath = Number.isFinite(signals.breath) ? signals.breath : 0;
  const turn = Math.max(-1, Math.min(1, Number.isFinite(signals.turn) ? signals.turn : 0));
  const sway = reducedMotion ? 0 : breath;
  const swell = 1 + 0.11 * pump;
  const tall = 1 + 0.05 * pump;
  const joint = joints.pivot_head;
  joint.scale.set(swell, tall, swell);
  joint.position.set(
    neck[0],
    neck[1] + (Number.isFinite(pose?.head?.lift) ? pose.head.lift : 0) + 0.015 * sway,
    neck[2],
  );
  joint.rotation.set(
    pose?.head?.pitch ?? 0,
    (pose?.head?.yaw ?? 0) + 0.10 * turn + 0.05 * sway,
    (pose?.head?.roll ?? 0) + 0.04 * sway,
  );
}
