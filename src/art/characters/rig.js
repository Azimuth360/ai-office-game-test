// OPUS PACK (R4). Protected: report a bug here, do not edit.
// One rig for all six characters: the joints, how parts become meshes, and every curve they move by.
//
// How the pieces fit:
//   const model = buildModel(spec);              // geometry. One per character and palette, shared by every seat
//   const rig = createRig(model, materials);     // joints and meshes. One per seat, with that seat's own materials
//   applyPose(rig, solvePose(player, { seconds })); // every frame
//
// A character file only lists parts: a geometry, a colour, and what it hangs on. Model it standing at the origin with
// its feet at y = 0, looking along +Z, in metres. `buildModel` does the rest:
// - It scales the whole body to the size in PROPORTIONS, so that no two outlines can be mistaken for each other.
// - It merges all parts on a joint into at most two meshes, painted and metal, with the colours in the vertices.
//
// `solvePose` reads the player's state and the time and remembers nothing. A view built in the middle of a round
// therefore looks like one that saw all of it. Signature moves are up to the character files: `pose.signals` tells them
// what is going on.
import * as THREE from 'three';
import { BOMB, BOMB_MINI, PLAYER, TICK_RATE } from '../../contracts/constants.js';

/** The joints, from the root down: name -> parent. Spec 08 section 1.3. A later .glb must use the same names. */
export const JOINTS = Object.freeze({
  fr_char_root: null,
  pivot_body: 'fr_char_root',
  pivot_head: 'pivot_body',
  pivot_pack: 'pivot_body',
  pivot_arm_L: 'pivot_body',
  pivot_arm_R: 'pivot_body',
  pivot_carry_anchor: 'fr_char_root',
  pivot_fx_crown: 'fr_char_root',
});

/**
 * What a part can hang on: slot -> its joint and the name of its painted mesh. `pack` turns around its joint's Z axis
 * all the time, so put only a wind-up key or a cog there. A handle or a battery that stays still belongs on the torso.
 * L is the character's left, at +X, because it looks along +Z.
 */
export const SLOTS = Object.freeze({
  torso: Object.freeze({ joint: 'pivot_body', mesh: 'mesh_torso' }),
  head: Object.freeze({ joint: 'pivot_head', mesh: 'mesh_head' }),
  pack: Object.freeze({ joint: 'pivot_pack', mesh: 'mesh_pack' }),
  armL: Object.freeze({ joint: 'pivot_arm_L', mesh: 'mesh_arm_L' }),
  armR: Object.freeze({ joint: 'pivot_arm_R', mesh: 'mesh_arm_R' }),
});

/**
 * Size of each character in metres, seen from the front. The six height-to-width ratios are at least 14% apart.
 * Nobody is taller than the body the sim uses, so a carried bomb never sinks into a head.
 */
export const PROPORTIONS = Object.freeze({
  gildy: Object.freeze({ height: 0.9, width: 1 }), // 0.90
  dob: Object.freeze({ height: 1, width: 0.96 }), // 1.04
  tuggs: Object.freeze({ height: 1, width: 0.84 }), // 1.19
  mox: Object.freeze({ height: 1.12, width: 0.82 }), // 1.37
  pipla: Object.freeze({ height: 1.22, width: 0.775 }), // 1.57
  fenn: Object.freeze({ height: 1.26, width: 0.7 }), // 1.80
});

export const LIMITS = Object.freeze({
  triangles: 2200, // most triangles in one character
  meshes: 8, // most meshes, which are draw calls
  roundness: 0.8, // heads must stay below. A ball is 1, a cube 0.58
  stretch: 0.25, // how far buildModel may scale a body that was modelled at the wrong size
});

/** How each character differs in the shared moves. 1 is the common amount. */
export const STYLES = Object.freeze({
  tuggs: Object.freeze({ lean: 1, waddle: 1.15, hop: 0.6, breath: 1 }),
  pipla: Object.freeze({ lean: 1.1, waddle: 0, hop: 0, breath: 1 }), // glides
  mox: Object.freeze({ lean: 0.8, waddle: 0.35, hop: 1.7, breath: 0.8 }), // a piston
  dob: Object.freeze({ lean: 0.8, waddle: 0.8, hop: 0.5, breath: 1.2 }),
  fenn: Object.freeze({ lean: 1.25, waddle: 0.6, hop: 1.1, breath: 0.9 }),
  gildy: Object.freeze({ lean: 0.6, waddle: 1.3, hop: 0.35, breath: 0.7 }),
});
const PLAIN_STYLE = Object.freeze({ lean: 1, waddle: 1, hop: 1, breath: 1 });

const DEG = Math.PI / 180;
const TURN = Math.PI * 2;

/** The numbers of spec 08 section 1.2. Angles in radians, lengths in metres. */
export const MOTION = Object.freeze({
  breathHz: 1.8, breath: 0.03,
  lean: 14 * DEG, waddle: 7 * DEG, stepHz: 2.6, hop: 0.05,
  pumpWide: 0.12, pumpFlat: 0.14, pumpEvery: 15, // ticks between two pushes
  jitterHz: 18, jitter: 0.04,
  stunTilt: 20 * DEG, stunHz: 1.6,
  flashTicks: 2, blinkHz: 10,
  carryRaise: -168 * DEG, // arms straight up over the head
  crown: 1.35,
});

/** Tints that `pose.glow` uses. */
export const GLOW = Object.freeze({
  hurt: '#FFFFFF', overcook: '#FF5500', overchargeWarm: '#FFE169', overchargeCool: '#4DF3FF', pump: '#FFB347',
});

// ---- Models ----

/**
 * @typedef {object} Part
 * @property {'torso'|'head'|'pack'|'armL'|'armR'} on
 * @property {THREE.BufferGeometry} geometry   in place, on the standing body. buildModel takes it over and disposes it
 * @property {string} color   hex. Vertex colours of the geometry itself are ignored
 * @property {boolean} [metal]   true for the brass and steel material
 *
 * @typedef {object} CharacterSpec
 * @property {string} charId
 * @property {number} palette
 * @property {Record<'head'|'pack'|'armL'|'armR', [number, number, number]>} joints   where each joint sits, in the same
 *   space as the parts. Shoulders for the arms. Arms must be modelled hanging down
 * @property {Part[]} parts
 *
 * @typedef {object} CharacterModel
 * @property {string} charId
 * @property {number} palette
 * @property {{x: number, y: number, z: number}} size   of the standing body
 * @property {number} triangles
 * @property {Record<string, [number, number, number]>} joints   joint name -> position in its parent
 * @property {{name: string, joint: string, metal: boolean, geometry: THREE.BufferGeometry}[]} meshes
 * @property {() => void} dispose
 */

/** Joins geometries into one, moved by `offset`, each in its own colour. Position, normal and colour are kept. */
export function mergeParts(parts, offset = [0, 0, 0]) {
  let vertices = 0;
  let corners = 0;
  for (const { geometry } of parts) {
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    vertices += geometry.getAttribute('position').count;
    corners += geometry.index ? geometry.index.count : geometry.getAttribute('position').count;
  }
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const color = new Float32Array(vertices * 3);
  const index = new Uint16Array(corners);
  const tint = new THREE.Color();
  let v = 0;
  let c = 0;
  for (const part of parts) {
    const from = part.geometry.getAttribute('position');
    const normals = part.geometry.getAttribute('normal');
    const order = part.geometry.index;
    const first = v;
    tint.set(part.color);
    for (let i = 0; i < from.count; i++, v++) {
      position.set([from.getX(i) + offset[0], from.getY(i) + offset[1], from.getZ(i) + offset[2]], v * 3);
      normal.set([normals.getX(i), normals.getY(i), normals.getZ(i)], v * 3);
      color.set([tint.r, tint.g, tint.b], v * 3);
    }
    const count = order ? order.count : from.count;
    for (let i = 0; i < count; i++) index[c++] = first + (order ? order.getX(i) : i);
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(position, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(color, 3));
  merged.setIndex(new THREE.BufferAttribute(index, 1));
  merged.computeBoundingSphere();
  return merged;
}

function boundsOf(geometries) {
  const box = new THREE.Box3();
  for (const g of geometries) box.union(new THREE.Box3().setFromBufferAttribute(g.getAttribute('position')));
  return box;
}

/**
 * Builds the shared geometry of one character in one palette.
 * @param {CharacterSpec} spec
 * @returns {CharacterModel}
 * @throws when a slot is unknown, a joint is missing, or the body was modelled far from its size
 */
export function buildModel({ charId, palette, joints, parts }) {
  const target = PROPORTIONS[charId];
  if (!target) throw new Error(`rig: no proportions for "${charId}"`);
  for (const { on } of parts) if (!SLOTS[on]) throw new Error(`rig: ${charId} has a part on "${on}"`);
  for (const slot of ['torso', 'head']) {
    if (!parts.some((p) => p.on === slot)) throw new Error(`rig: ${charId} has no ${slot}`);
  }

  // To size: width sideways and in depth, height upwards, feet on the ground.
  const box = boundsOf(parts.map((p) => p.geometry));
  const size = box.getSize(new THREE.Vector3());
  const across = target.width / size.x;
  const up = target.height / size.y;
  for (const k of [across, up]) {
    if (!(Math.abs(k - 1) <= LIMITS.stretch)) {
      const is = `${size.x.toFixed(2)} x ${size.y.toFixed(2)} m`;
      throw new Error(`rig: ${charId} is ${is}, not ${target.width} x ${target.height}`);
    }
  }
  const middle = (box.min.x + box.max.x) / 2;
  const fit = new THREE.Matrix4().makeScale(across, up, across)
    .multiply(new THREE.Matrix4().makeTranslation(-middle, -box.min.y, 0));
  for (const { geometry } of parts) geometry.applyMatrix4(fit);

  const place = { pivot_body: [0, 0, 0] };
  const meshes = [];
  for (const [slot, { joint, mesh }] of Object.entries(SLOTS)) {
    const mine = parts.filter((p) => p.on === slot);
    if (slot !== 'torso') {
      const at = joints[slot];
      if (!at && mine.length > 0) throw new Error(`rig: ${charId} has no joint for ${slot}`);
      place[joint] = new THREE.Vector3(...(at ?? [0, 0, 0])).applyMatrix4(fit).toArray();
    }
    for (const metal of [false, true]) {
      const some = mine.filter((p) => (p.metal === true) === metal);
      if (some.length === 0) continue;
      const geometry = mergeParts(some, place[joint].map((n) => -n));
      meshes.push(Object.freeze({ name: metal ? `${mesh}_metal` : mesh, joint, metal, geometry }));
    }
  }
  for (const { geometry } of parts) geometry.dispose();
  place.pivot_carry_anchor = [0, PLAYER.height, 0];
  place.pivot_fx_crown = [0, Math.max(MOTION.crown, target.height + 0.2), 0];

  return Object.freeze({
    charId, palette, meshes: Object.freeze(meshes), joints: Object.freeze(place),
    size: Object.freeze({ x: target.width, y: target.height, z: size.z * across }),
    triangles: meshes.reduce((sum, m) => sum + m.geometry.index.count / 3, 0),
    dispose() { for (const m of meshes) m.geometry.dispose(); },
  });
}

/**
 * How close a set of geometries comes to a ball: 1 for a ball, 0.58 for a cube. It looks at the outline from many
 * sides, so parts hidden inside do not change it.
 * @param {THREE.BufferGeometry[]} geometries
 * @returns {number}
 */
export function roundness(geometries) {
  const centre = boundsOf(geometries).getCenter(new THREE.Vector3());
  let least = Infinity;
  let most = 0;
  const looks = 120;
  for (let i = 0; i < looks; i++) {
    const y = 1 - (2 * i + 1) / looks;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    const [dx, dz] = [Math.cos(a) * r, Math.sin(a) * r];
    let reach = -Infinity;
    for (const g of geometries) {
      const p = g.getAttribute('position');
      for (let k = 0; k < p.count; k++) {
        const d = (p.getX(k) - centre.x) * dx + (p.getY(k) - centre.y) * y + (p.getZ(k) - centre.z) * dz;
        if (d > reach) reach = d;
      }
    }
    least = Math.min(least, reach);
    most = Math.max(most, reach);
  }
  return least / most;
}

/** Everything wrong with a model, as text. Empty when it may be used. */
export function checkModel(model) {
  const wrong = [];
  const say = (bad, text) => { if (bad) wrong.push(`${model.charId}: ${text}`); };
  say(model.triangles >= LIMITS.triangles, `${model.triangles} triangles, limit ${LIMITS.triangles}`);
  say(model.meshes.length > LIMITS.meshes, `${model.meshes.length} meshes, limit ${LIMITS.meshes}`);
  say(model.size.z > model.size.x * 1.35, `${model.size.z.toFixed(2)} m deep, too much for its width`);
  const head = roundness(model.meshes.filter((m) => m.joint === 'pivot_head').map((m) => m.geometry));
  say(head >= LIMITS.roundness, `the head is a ball (${head.toFixed(2)})`);
  for (const { name, geometry } of model.meshes) {
    for (const key of ['position', 'normal', 'color']) {
      say(!geometry.getAttribute(key).array.every(Number.isFinite), `${name} has a bad ${key}`);
    }
  }
  return wrong;
}

// ---- Rigs ----

/**
 * Joints and meshes for one seat. The geometry belongs to the model and the materials to the caller.
 * @param {CharacterModel} model
 * @param {{painted: THREE.Material, metal: THREE.Material}} materials   both with `vertexColors: true` and white
 * @returns {{model: CharacterModel, root: THREE.Group, joints: Record<string, THREE.Group>, meshes: THREE.Mesh[]}}
 */
export function createRig(model, materials) {
  const joints = {};
  for (const [name, parent] of Object.entries(JOINTS)) {
    const node = new THREE.Group();
    node.name = name;
    node.rotation.order = 'YXZ';
    node.position.fromArray(model.joints[name] ?? [0, 0, 0]);
    joints[name] = node;
    if (parent !== null) joints[parent].add(node);
  }
  const meshes = model.meshes.map(({ name, joint, metal, geometry }) => {
    const mesh = new THREE.Mesh(geometry, metal ? materials.metal : materials.painted);
    mesh.name = name;
    mesh.castShadow = name === 'mesh_torso' || name === 'mesh_head'; // the others would cost calls and show nothing
    joints[joint].add(mesh);
    return mesh;
  });
  return { model, root: joints.fr_char_root, joints, meshes };
}

// ---- Curves. All of them give a finite number for any finite input ----

const num = (v, other = 0) => (Number.isFinite(v) ? v : other);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const wave = (seconds, hz) => Math.sin((seconds * hz % 1) * TURN);

/** Starts fast and settles: 0 to 1. */
export const easeOut = (t) => 1 - (1 - clamp01(t)) ** 3;

/** Up and back down again, once, over 0 to 1. */
export const arch = (t) => Math.sin(clamp01(t) * Math.PI);

/** One push on the pump: down fast, up slowly. 0 at both ends of `MOTION.pumpEvery` ticks. */
export function pumpBeat(pumpTicks) {
  const t = (Math.max(0, pumpTicks) % MOTION.pumpEvery) / MOTION.pumpEvery;
  return t < 0.3 ? easeOut(t / 0.3) : 1 - easeOut((t - 0.3) / 0.7);
}

/** How far the pump is: 0 to 1 for Tier 1, to 2 for Tier 2, and 2 once it is Tier 3. */
export function pumpLevel(pumpTicks) {
  const [, two, three] = BOMB.pumpTicks;
  return pumpTicks <= two ? clamp01(pumpTicks / two) : 1 + clamp01((pumpTicks - two) / (three - two));
}

/** 0 until Tier 3, then up to 1 when the bomb goes off in its carrier's hands. */
export const overcook = (pumpTicks) => clamp01((pumpTicks - BOMB.pumpTicks[2]) / BOMB.overcookTicks);

/**
 * @typedef {object} Pose
 * @property {{x: number, y: number, z: number, wide: number, tall: number, pitch: number, roll: number}} body
 *   metres, scale, and radians. Pitch above 0 leans forward
 * @property {{lift: number, pitch: number, yaw: number, roll: number}} head
 * @property {{spin: number}} pack   radians
 * @property {{pitch: number, roll: number}} armL   pitch 0 hangs down, below 0 swings forward and up
 * @property {{pitch: number, roll: number}} armR
 * @property {number} carryY   height of the carry anchor
 * @property {{cogs: boolean, spin: number}} crown   the three stun cogs
 * @property {{color: string, amount: number}} glow   for the emissive colour of both materials. Amount 0 is off
 * @property {Signals} signals
 *
 * @typedef {object} Signals   for signature moves, all 0 to 1 unless noted
 * @property {number} run   share of full speed
 * @property {number} turn   sideways share of the movement, -1 to 1
 * @property {number} breath   -1 to 1
 * @property {number} pump   level from 0 to 2
 * @property {number} beat   the push on the pump
 * @property {number} overcook
 * @property {number} stun
 * @property {number} hurt   1 right after a hit, falling to 0 while invulnerable
 * @property {number} overcharge
 * @property {number} carry
 */

/**
 * The pose of a player. Pure: the same state and time give the same pose.
 * @param {object} player   PlayerState, interpolated or not. Missing or broken numbers count as 0
 * @param {{seconds?: number, reducedMotion?: boolean, bomb?: object|null}} [options]
 *   `seconds`: (tick + alpha) / TICK_RATE. `bomb`: the BombState it carries, if any
 * @returns {Pose}
 */
export function solvePose(player, { seconds = 0, reducedMotion = false, bomb = null } = {}) {
  const style = STYLES[player.charId] ?? PLAIN_STYLE;
  const still = reducedMotion === true;
  const time = num(seconds) + num(player.id) * 0.37; // so that a row of players does not move in step
  const age = num(player.actionTicks);
  const action = player.action ?? 'idle';
  const vx = num(player.vel?.x);
  const vy = num(player.vel?.y);
  const vz = num(player.vel?.z);
  const fx = num(player.facing?.x);
  const fz = num(player.facing?.z, 1);
  const speed = Math.hypot(vx, vz);
  const ahead = speed > 0.01 ? (vx * fx + vz * fz) / speed : 0;
  const aside = speed > 0.01 ? (vx * fz - vz * fx) / speed : 0;

  const pumpTicks = num(player.pumpTicks);
  const carrying = Number.isInteger(player.carryingId);
  const pumped = carrying && pumpTicks > 0;
  const invuln = num(player.invulnTicks);
  const sinceHit = PLAYER.invulnTicks - invuln;
  const signals = {
    run: action === 'stunned' || action === 'ko' ? 0 : clamp01(speed / PLAYER.speed),
    turn: Math.max(-1, Math.min(1, aside)),
    breath: still ? 0 : wave(time, MOTION.breathHz),
    pump: carrying ? pumpLevel(pumpTicks) : 0,
    beat: action === 'pump' && !still ? pumpBeat(pumpTicks) : 0,
    overcook: pumped ? overcook(pumpTicks) : 0,
    stun: action === 'stunned' ? clamp01(num(player.stunTicks) / 10) : 0,
    hurt: clamp01(invuln / PLAYER.invulnTicks),
    overcharge: clamp01(num(player.overchargeTicks) / 20),
    carry: carrying ? 1 : 0,
  };

  const body = { x: 0, y: 0, z: 0, wide: 1, tall: 1, pitch: 0, roll: 0 };
  const head = { lift: 0, pitch: 0, yaw: 0, roll: 0 };
  const armL = { pitch: 0, roll: 0.12 };
  const armR = { pitch: 0, roll: -0.12 };
  const arms = (pitch, roll = 0.12) => {
    armL.pitch = pitch;
    armR.pitch = pitch;
    armL.roll = roll;
    armR.roll = -roll;
  };
  const squash = (wide, tall) => { body.wide *= wide; body.tall *= tall; };

  // Standing and running. Both are always there and fade into each other with the speed.
  const { run } = signals;
  const grounded = player.grounded !== false;
  const breath = signals.breath * MOTION.breath * style.breath * (1 - run);
  squash(1 - breath * 0.5, 1 + breath);
  body.pitch += MOTION.lean * style.lean * run * ahead;
  body.roll -= MOTION.lean * 0.5 * style.lean * run * aside;
  if (!still && grounded) {
    const step = wave(time, MOTION.stepHz);
    body.roll += MOTION.waddle * style.waddle * run * step;
    body.y += MOTION.hop * style.hop * run * Math.abs(step);
    if (!carrying) {
      armL.pitch = 0.6 * run * step;
      armR.pitch = -0.6 * run * step;
    }
  }
  head.pitch = -body.pitch * 0.5; // the eyes stay on the way ahead

  if (carrying) {
    arms(MOTION.carryRaise * (action === 'grab' ? easeOut(age / 8) : 1), 0.2);
    const spread = 1 + 0.03 * signals.pump;
    squash(spread, 1 / spread);
  }

  switch (action) {
    case 'place':
      squash(1 + 0.1 * arch(age / 12), 1 - 0.14 * arch(age / 12));
      arms(-0.9 * arch(age / 12));
      break;
    case 'grab':
      squash(1 + 0.06 * arch(age / 10), 1 - 0.1 * arch(age / 10));
      break;
    case 'pump':
      squash(1 + MOTION.pumpWide * signals.beat, 1 - MOTION.pumpFlat * signals.beat);
      break;
    case 'throw':
      // Arms from over the head to the front. The body follows through and springs back.
      arms(MOTION.carryRaise * (1 - easeOut(age / 8)) - 0.5 * arch(age / 14), 0.2);
      body.pitch += 0.35 * arch(age / 12);
      squash(1 - 0.08 * arch(age / 12), 1 + 0.12 * arch(age / 12));
      break;
    case 'kick':
      body.pitch -= 0.3 * arch(age / 12);
      arms(0.5 * arch(age / 12), 0.4);
      break;
    case 'launched': {
      const stretch = Math.min(0.16, Math.abs(vy) * 0.018);
      squash(1 - stretch * 0.6, 1 + stretch);
      body.pitch = 0.45 * ahead * clamp01(speed / 6); // away from the blast: thrown backwards, it leans back
      body.roll = -0.35 * aside * clamp01(speed / 6);
      if (!carrying) arms(-1.9 + (still ? 0 : 0.35 * wave(time, 4)), 0.7);
      break;
    }
    case 'stunned': {
      const tilt = MOTION.stunTilt * signals.stun;
      const phase = still ? 0.25 : time * MOTION.stunHz % 1;
      body.roll = tilt * Math.sin(phase * TURN);
      body.pitch = tilt * 0.6 * Math.cos(phase * TURN);
      head.roll = -body.roll * 0.6;
      arms(0.15, 0.35);
      break;
    }
    case 'ko':
      squash(1 + 0.3 * easeOut(age / 10), 1 - 0.6 * easeOut(age / 10));
      arms(-0.3, 1);
      break;
    case 'cheer': {
      const jump = still ? 0 : Math.abs(wave(time, 1.4));
      body.y += 0.16 * jump;
      squash(1 - 0.05 * jump, 1 + 0.07 * jump);
      arms(MOTION.carryRaise, 0.45);
      break;
    }
    default:
  }

  // A Tier 3 that is held too long shakes harder and harder.
  if (signals.overcook > 0 && !still) {
    body.x += MOTION.jitter * signals.overcook * wave(time, MOTION.jitterHz);
    body.z += MOTION.jitter * signals.overcook * wave(time + 0.013, MOTION.jitterHz * 0.8);
  }

  // One tint at a time, the most urgent first.
  let glow = { color: GLOW.pump, amount: 0.12 * signals.pump };
  if (signals.overcharge > 0) {
    const mix = still ? 1 : wave(time, 1.5);
    const amount = 0.35 * signals.overcharge * (0.6 + 0.4 * Math.abs(mix));
    glow = { color: mix >= 0 ? GLOW.overchargeWarm : GLOW.overchargeCool, amount };
  }
  if (signals.overcook > 0) {
    const flash = still ? 1 : 0.5 + 0.5 * wave(time, 3 + 5 * signals.overcook);
    glow = { color: GLOW.overcook, amount: (0.25 + 0.55 * signals.overcook) * flash };
  }
  if (invuln > 0) {
    const fresh = sinceHit < MOTION.flashTicks;
    const on = still || wave(time, MOTION.blinkHz) > 0;
    if (fresh || on) glow = { color: GLOW.hurt, amount: fresh && !still ? 1 : 0.3 };
  }

  const bombSize = bomb === null ? BOMB.radius[Math.min(2, Math.floor(signals.pump))]
    : bomb.variant === 'mini' ? BOMB_MINI.radius : num(BOMB.radius[bomb.tier - 1], BOMB.radius[0]);
  return {
    body, head, armL, armR, signals, glow,
    pack: { spin: still ? 0 : (time * (0.15 + 0.5 * run + 2 * signals.overcharge) % 1) * TURN },
    carryY: PLAYER.height + bombSize, // where the sim holds the bomb
    crown: { cogs: signals.stun > 0, spin: still ? 0 : (time * 0.9 % 1) * TURN },
  };
}

/** The angle around Y that looks along a facing. Never NaN. */
export const yawOf = (facing) => Math.atan2(num(facing?.x), num(facing?.z, 1));

/**
 * Turns towards an angle the short way, quickly but not at once.
 * @param {number} yaw   now, radians
 * @param {number} target
 * @param {number} dt   seconds since the last frame
 * @returns {number}
 */
export function turnTowards(yaw, target, dt) {
  let gap = (num(target) - num(yaw)) % TURN;
  if (gap > Math.PI) gap -= TURN;
  if (gap < -Math.PI) gap += TURN;
  return num(yaw) + gap * (1 - Math.exp(-22 * Math.max(0, num(dt))));
}

/**
 * Puts a rig into a pose. The caller sets the position and yaw of `rig.root`, the glow and the cogs.
 * @param {ReturnType<typeof createRig>} rig
 * @param {Pose} pose
 */
export function applyPose({ joints, model }, { body, head, armL, armR, pack, carryY, crown }) {
  joints.pivot_body.position.set(body.x, body.y, body.z);
  joints.pivot_body.scale.set(body.wide, body.tall, body.wide);
  joints.pivot_body.rotation.set(body.pitch, 0, body.roll);
  const neck = model.joints.pivot_head;
  joints.pivot_head.position.set(neck[0], neck[1] + head.lift, neck[2]);
  joints.pivot_head.rotation.set(head.pitch, head.yaw, head.roll);
  joints.pivot_pack.rotation.set(0, 0, pack.spin);
  joints.pivot_arm_L.rotation.set(armL.pitch, 0, armL.roll);
  joints.pivot_arm_R.rotation.set(armR.pitch, 0, armR.roll);
  joints.pivot_carry_anchor.position.y = carryY;
  joints.pivot_fx_crown.rotation.y = crown.spin;
}

/** Seconds for `solvePose` from a frame. */
export const secondsOf = (tick, alpha = 0) => (num(tick) + num(alpha)) / TICK_RATE;
