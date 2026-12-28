// Mox: an upright horseshoe magnet for a head on a short piston body. The
// prongs carry steel tips and one eye each, and a battery sits on the back.
import * as THREE from 'three';
import { PROPORTIONS } from './rig.js';
import { keyParts, paletteIndex, pumpTicksFrom, roundEye } from './kit.js';

export const PALETTES = Object.freeze([
  Object.freeze({ paint: '#F2762E', dark: '#39414E', steel: '#C0C6D0' }),
  Object.freeze({ paint: '#4FB04A', dark: '#39414E', steel: '#C0C6D0' }),
  Object.freeze({ paint: '#4A3D33', dark: '#26201C', steel: '#EE6E2C' }),
  Object.freeze({ paint: '#EFCDA8', dark: '#6B1A1E', steel: '#9C2428' }),
  Object.freeze({ paint: '#B48218', dark: '#141F35', steel: '#24375A' }),
]);

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/**
 * Builds the parts for one Mox palette.
 * @param {number} palette 0 tangerine, 1 green, 2-4 reward colours
 * @returns {import('./rig.js').CharacterSpec}
 */
export function spec(palette = 0) {
  const tone = paletteIndex(palette);
  const { paint: paintColor, dark: darkColor, steel: steelColor } = PALETTES[tone];
  const H = PROPORTIONS.mox.height;
  const W = PROPORTIONS.mox.width;
  const parts = [];

  // Piston base and barrel.
  const base = new THREE.CylinderGeometry(0.42 * W, 0.45 * W, 0.16 * H, 18, 1, false);
  base.translate(0, 0.08 * H, 0);
  parts.push({ on: 'torso', color: darkColor, metal: true, geometry: base });

  const barrel = new THREE.CylinderGeometry(0.34 * W, 0.36 * W, 0.32 * H, 16, 1, false);
  barrel.translate(0, 0.32 * H, 0);
  parts.push({ on: 'torso', color: paintColor, geometry: barrel });

  const flange = new THREE.CylinderGeometry(0.38 * W, 0.34 * W, 0.06 * H, 16, 1, false);
  flange.translate(0, 0.50 * H, 0);
  parts.push({ on: 'torso', color: paintColor, geometry: flange });

  const collar = new THREE.TorusGeometry(0.37 * W, 0.03 * W, 5, 18);
  collar.rotateX(Math.PI / 2);
  collar.translate(0, 0.47 * H, 0);
  parts.push({ on: 'torso', color: darkColor, metal: true, geometry: collar });

  const footBand = new THREE.TorusGeometry(0.405 * W, 0.028 * W, 5, 18);
  footBand.rotateX(Math.PI / 2);
  footBand.translate(0, 0.15 * H, 0);
  parts.push({ on: 'torso', color: steelColor, metal: true, geometry: footBand });

  // Short steel piston rod rising into the magnet head.
  const rod = new THREE.CylinderGeometry(0.17 * W, 0.17 * W, 0.26 * H, 12, 1, false);
  rod.translate(0, 0.60 * H, 0);
  parts.push({ on: 'torso', color: steelColor, metal: true, geometry: rod });

  // Battery on the back, with two steel terminals.
  const battery = new THREE.BoxGeometry(0.22 * W, 0.28 * H, 0.14 * W);
  battery.translate(0, 0.34 * H, -0.44 * W);
  parts.push({ on: 'torso', color: darkColor, metal: true, geometry: battery });
  for (const side of [-1, 1]) {
    const terminal = new THREE.CylinderGeometry(0.035 * W, 0.035 * W, 0.05 * H, 8, 1, false);
    terminal.translate(side * 0.06 * W, 0.505 * H, -0.44 * W);
    parts.push({ on: 'torso', color: steelColor, metal: true, geometry: terminal });
  }

  // U-shaped magnet head: a half torus opening upwards, plus two prongs.
  const bend = new THREE.TorusGeometry(0.25 * W, 0.075 * W, 8, 16, Math.PI);
  bend.rotateZ(Math.PI);
  bend.translate(0, 0.78 * H, 0);
  parts.push({ on: 'head', color: paintColor, geometry: bend });
  for (const side of [-1, 1]) {
    const prong = new THREE.CylinderGeometry(0.075 * W, 0.075 * W, 0.18 * H, 12, 1, false);
    prong.translate(side * 0.25 * W, 0.87 * H, 0);
    parts.push({ on: 'head', color: paintColor, geometry: prong });

    const tip = new THREE.BoxGeometry(0.17 * W, 0.06 * H, 0.15 * W);
    tip.translate(side * 0.25 * W, 0.97 * H, 0);
    parts.push({ on: 'head', color: steelColor, metal: true, geometry: tip });

    const eye = roundEye(0.038 * W, 0.035 * W, side * 0.25 * W, 0.87 * H, 0.078 * W,
      side > 0 ? 'eye_L' : 'eye_R');
    parts.push({ on: 'head', color: steelColor, metal: true, geometry: eye });
  }

  // Short piston arms with mitten hands.
  for (const [side, slot, name] of [[1, 'armL', 'L'], [-1, 'armR', 'R']]) {
    const arm = new THREE.CylinderGeometry(0.05 * W, 0.065 * W, 0.22 * H, 10, 1, false);
    arm.translate(side * 0.44 * W, 0.32 * H, 0);
    arm.name = `arm_${name}`;
    parts.push({ on: slot, color: paintColor, geometry: arm });

    const hand = new THREE.SphereGeometry(0.075 * W, 8, 4);
    hand.translate(side * 0.44 * W, 0.19 * H, 0);
    hand.name = `hand_${name}`;
    parts.push({ on: slot, color: darkColor, geometry: hand });
  }

  parts.push(...keyParts({ base: [0, 0.58 * H, -0.22 * W], color: steelColor, scale: 0.9 }));

  return {
    charId: 'mox',
    palette: tone,
    joints: {
      head: [0, 0.58 * H, 0],
      pack: [0, 0.58 * H, -0.22 * W],
      armL: [0.44 * W, 0.44 * H, 0],
      armR: [-0.44 * W, 0.44 * H, 0],
    },
    parts,
  };
}

/**
 * Mox's tell: the horseshoe head ticks side to side with beat, and dips on
 * each running step. Reduced motion keeps the dip steady and drops the tick.
 * @param {object} rig
 * @param {import('./rig.js').Pose} pose
 * @param {boolean} [reducedMotion]
 */
export function tell(rig, pose, reducedMotion = false) {
  const { joints, model } = rig;
  const neck = model.joints.pivot_head;
  const signals = pose?.signals ?? {};
  const beat = reducedMotion ? 0 : clamp01(signals.beat);
  const run = clamp01(signals.run);
  const breath = Number.isFinite(signals.breath) ? signals.breath : 0;
  const pump = Number.isFinite(signals.pump) ? Math.max(0, Math.min(2, signals.pump)) : 0;
  const pumpTicks = pumpTicksFrom(pump);
  const side = Math.floor(pumpTicks / 15) % 2 === 0 ? 1 : -1;
  const step = reducedMotion ? 0.65 : 0.65 + 0.35 * breath;
  const dip = 0.05 * run * step;
  const joint = joints.pivot_head;
  joint.position.set(
    neck[0],
    neck[1] + (Number.isFinite(pose?.head?.lift) ? pose.head.lift : 0) - dip,
    neck[2],
  );
  joint.rotation.set(
    (pose?.head?.pitch ?? 0) - 0.04 * run * step,
    (pose?.head?.yaw ?? 0) + 0.10 * beat * side,
    (pose?.head?.roll ?? 0) + 0.26 * beat * side,
  );
  joint.scale.set(1, 1, 1);
}
