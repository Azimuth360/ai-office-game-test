// Gildy: a wide flat gear standing upright and facing +Z, on two stubby legs,
// with a square key-wind head. The head turns one notch for each pump beat.
import * as THREE from 'three';
import { BOMB } from '../../contracts/constants.js';
import { MOTION, PROPORTIONS } from './rig.js';
import { keyParts, paletteIndex, pumpTicksFrom, roundEye, TAU } from './kit.js';

export const PALETTES = Object.freeze([
  Object.freeze({ metal: '#B08D3C', dark: '#6B3F2A' }),
  Object.freeze({ metal: '#A9B4C2', dark: '#39414E' }),
  Object.freeze({ metal: '#5A5663', dark: '#E66B2A' }),
  Object.freeze({ metal: '#D4B0A0', dark: '#7E1F24' }),
  Object.freeze({ metal: '#FFF3B0', dark: '#16243D' }),
]);

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/**
 * Outline of an elliptical toothed gear in the XY plane.
 * @param {number} ax outer x radius
 * @param {number} ay outer y radius
 * @param {number} bx inner x radius
 * @param {number} by inner y radius
 * @param {number} teeth
 * @returns {THREE.Shape}
 */
function gearShape(ax, ay, bx, by, teeth) {
  const period = TAU / teeth;
  const shape = new THREE.Shape();
  let first = true;
  for (let j = 0; j < teeth; j++) {
    for (const [offset, outer] of [
      [-0.34, false], [-0.16, true], [0.16, true], [0.34, false],
    ]) {
      const angle = (j + offset) * period;
      const x = (outer ? ax : bx) * Math.cos(angle);
      const y = (outer ? ay : by) * Math.sin(angle);
      if (first) {
        shape.moveTo(x, y);
        first = false;
      } else {
        shape.lineTo(x, y);
      }
    }
  }
  shape.closePath();
  return shape;
}

/**
 * Builds the parts for one Gildy palette.
 * @param {number} palette 0 brass and walnut, 1 steel and slate, 2-4 reward colours
 * @returns {import('./rig.js').CharacterSpec}
 */
export function spec(palette = 0) {
  const tone = paletteIndex(palette);
  const { metal: metalColor, dark: darkColor } = PALETTES[tone];
  const H = PROPORTIONS.gildy.height;
  const W = PROPORTIONS.gildy.width;
  const parts = [];

  const gearY = 0.54 * H;
  const thickness = 0.12 * W;

  // Wide elliptical gear body, standing upright in the XY plane.
  const gear = new THREE.ExtrudeGeometry(
    gearShape(0.50 * W, 0.27 * H, 0.43 * W, 0.225 * H, 16),
    { depth: thickness, bevelEnabled: false, steps: 1, curveSegments: 1 },
  );
  gear.translate(0, gearY, -thickness / 2);
  gear.name = 'gearBody';
  parts.push({ on: 'torso', color: metalColor, metal: true, geometry: gear });

  // Dark hubs on both faces and six dark spokes on the front.
  for (const zSign of [1, -1]) {
    const hub = new THREE.CylinderGeometry(1, 1, 0.04 * W, 24, 1, false);
    hub.rotateX(Math.PI / 2);
    hub.scale(0.22 * W, 0.14 * H, 1);
    hub.translate(0, gearY, zSign * (thickness / 2 + 0.012 * W));
    hub.name = zSign > 0 ? 'gearHubFront' : 'gearHubBack';
    parts.push({ on: 'torso', color: darkColor, geometry: hub });
  }
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * TAU;
    const spoke = new THREE.BoxGeometry(0.24 * W, 0.055 * W, 0.025 * W);
    spoke.rotateZ(angle);
    spoke.translate(
      Math.cos(angle) * 0.31 * W,
      gearY + Math.sin(angle) * 0.24 * H,
      thickness / 2 + 0.015 * W,
    );
    parts.push({ on: 'torso', color: darkColor, geometry: spoke });
  }

  // Metal bolts around the front face of the gear.
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * TAU + Math.PI / 8;
    const bolt = new THREE.CylinderGeometry(0.035 * W, 0.035 * W, 0.03 * W, 8, 1, false);
    bolt.rotateX(Math.PI / 2);
    bolt.translate(
      Math.cos(angle) * 0.36 * W,
      gearY + Math.sin(angle) * 0.20 * H,
      thickness / 2 + 0.012 * W,
    );
    parts.push({ on: 'torso', color: metalColor, metal: true, geometry: bolt });
  }

  // Two stubby legs with metal feet.
  for (const side of [-1, 1]) {
    const leg = new THREE.BoxGeometry(0.16 * W, 0.24 * H, 0.16 * W);
    leg.translate(side * 0.20 * W, 0.17 * H, 0);
    leg.name = side > 0 ? 'leg_L' : 'leg_R';
    parts.push({ on: 'torso', color: darkColor, geometry: leg });

    const foot = new THREE.BoxGeometry(0.20 * W, 0.07 * H, 0.22 * W);
    foot.translate(side * 0.20 * W, 0.035 * H, 0.02 * W);
    foot.name = side > 0 ? 'foot_L' : 'foot_R';
    parts.push({ on: 'torso', color: metalColor, metal: true, geometry: foot });

    const cuff = new THREE.CylinderGeometry(0.095 * W, 0.10 * W, 0.05 * H, 10, 1, false);
    cuff.translate(side * 0.20 * W, 0.26 * H, 0);
    parts.push({ on: 'torso', color: metalColor, metal: true, geometry: cuff });
  }

  // Square key-wind head on top, with metal bands and two round eyes.
  const headBox = new THREE.BoxGeometry(0.24 * W, 0.20 * H, 0.16 * W);
  headBox.translate(0, 0.90 * H, 0);
  headBox.name = 'squareHead';
  parts.push({ on: 'head', color: darkColor, geometry: headBox });

  for (const y of [0.815 * H, 0.985 * H]) {
    const band = new THREE.BoxGeometry(0.27 * W, 0.03 * H, 0.19 * W);
    band.translate(0, y, 0);
    parts.push({ on: 'head', color: metalColor, metal: true, geometry: band });
  }
  for (const [side, name] of [[1, 'eye_L'], [-1, 'eye_R']]) {
    const eye = roundEye(0.035 * W, 0.03 * W, side * 0.065 * W, 0.90 * H, 0.088 * W, name);
    parts.push({ on: 'head', color: metalColor, metal: true, geometry: eye });
  }

  // Short arms in front of the gear, with mitten hands.
  for (const [side, slot, name] of [[1, 'armL', 'L'], [-1, 'armR', 'R']]) {
    const arm = new THREE.CylinderGeometry(0.045 * W, 0.06 * W, 0.22 * H, 8, 1, false);
    arm.translate(side * 0.44 * W, 0.48 * H, 0.12 * W);
    arm.name = `arm_${name}`;
    parts.push({ on: slot, color: darkColor, geometry: arm });

    const hand = new THREE.SphereGeometry(0.06 * W, 8, 4);
    hand.translate(side * 0.44 * W, 0.35 * H, 0.12 * W);
    hand.name = `hand_${name}`;
    parts.push({ on: slot, color: metalColor, geometry: hand });
  }

  parts.push(...keyParts({ base: [0, gearY, -thickness / 2], color: metalColor, scale: 0.9 }));

  return {
    charId: 'gildy',
    palette: tone,
    joints: {
      head: [0, 0.82 * H, 0],
      pack: [0, gearY, -thickness / 2],
      armL: [0.44 * W, 0.60 * H, 0.12 * W],
      armR: [-0.44 * W, 0.60 * H, 0.12 * W],
    },
    parts,
  };
}

/**
 * Gildy's tell: the square head turns one 30-degree notch for each pump beat.
 * The count comes from the pump level itself, so it never drifts between frames.
 * @param {object} rig
 * @param {import('./rig.js').Pose} pose
 * @param {boolean} [reducedMotion]
 */
export function tell(rig, pose, reducedMotion = false) {
  const { joints, model } = rig;
  const neck = model.joints.pivot_head;
  const signals = pose?.signals ?? {};
  const pump = Math.max(0, Math.min(2, Number.isFinite(signals.pump) ? signals.pump : 0));
  const pumpTicks = pumpTicksFrom(pump);
  const beat = reducedMotion ? 0 : clamp01(signals.beat);
  const every = MOTION.pumpEvery;
  let notch = Math.floor(pumpTicks / every + 1e-6);
  if (beat > 0.25) notch += 1;
  // Keep the notch count inside the number of pump beats before Tier 3.
  const maxNotches = Math.floor(BOMB.pumpTicks[2] / every);
  notch = Math.min(maxNotches, notch);
  const joint = joints.pivot_head;
  joint.scale.set(1, 1, 1);
  joint.position.set(
    neck[0],
    neck[1] + (Number.isFinite(pose?.head?.lift) ? pose.head.lift : 0),
    neck[2],
  );
  joint.rotation.set(
    pose?.head?.pitch ?? 0,
    (pose?.head?.yaw ?? 0) + notch * (Math.PI / 6),
    pose?.head?.roll ?? 0,
  );
}
