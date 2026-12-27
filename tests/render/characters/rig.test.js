// OPUS PACK (R4). Protected: report a bug here, do not edit.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BOMB, ENUMS, PLAYER } from '../../../src/contracts/constants.js';
import { createInitialState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { getArena } from '../../../src/arenas/index.js';
import {
  GLOW, JOINTS, LIMITS, MOTION, PROPORTIONS, SLOTS, STYLES, applyPose, buildModel, checkModel, createRig, mergeParts,
  overcook, pumpBeat, pumpLevel, roundness, solvePose, turnTowards, yawOf,
} from '../../../src/art/characters/rig.js';

const near = (a, b, slack = 1e-6) => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);
const moved = (geometry, x, y, z) => geometry.translate(x, y, z);

/** A plain body: box torso, box head, two arms, a key. Made a little too big, to be scaled down. */
function specFor(charId, { grow = 1.1, head = null, palette = 0 } = {}) {
  const { height: h, width: w } = PROPORTIONS[charId];
  const [H, W] = [h * grow, w * grow];
  const color = '#1FA6A0';
  return {
    charId,
    palette,
    joints: { head: [0, H * 0.7, 0], pack: [0, H * 0.4, -W * 0.3], armL: [W * 0.4, H * 0.6, 0], armR: [-W * 0.4, H * 0.6, 0] },
    parts: [
      { on: 'torso', color, geometry: moved(new THREE.BoxGeometry(W * 0.7, H * 0.7, W * 0.6), 0, H * 0.35 + 3, 0) },
      { on: 'torso', color: '#C89B3C', metal: true, geometry: moved(new THREE.BoxGeometry(W * 0.72, 0.05, W * 0.62), 0, H * 0.4 + 3, 0) },
      { on: 'head', color: '#FF0000', geometry: moved(head ?? new THREE.BoxGeometry(W * 0.5, H * 0.3, W * 0.5), 0, H * 0.85 + 3, 0) },
      { on: 'armL', color, geometry: moved(new THREE.BoxGeometry(W * 0.1, H * 0.3, W * 0.1), W * 0.45, H * 0.45 + 3, 0) },
      { on: 'armR', color, geometry: moved(new THREE.BoxGeometry(W * 0.1, H * 0.3, W * 0.1), -W * 0.45, H * 0.45 + 3, 0) },
      { on: 'pack', color, metal: true, geometry: moved(new THREE.BoxGeometry(0.1, 0.03, 0.03), 0, H * 0.4 + 3, -W * 0.3) },
    ],
  };
}
const materials = () => ({ painted: new THREE.MeshStandardMaterial(), metal: new THREE.MeshStandardMaterial() });

function boxOf(rig) {
  rig.root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const mesh of rig.meshes) {
    const p = mesh.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) box.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld));
  }
  return box;
}

const PLAYER_STATE = createInitialState({
  seed: 1, arena: getArena('mossgear'), slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'hard'), rules: createMatchRules(), boss: null,
}).players[0];
const player = (over = {}) => ({ ...PLAYER_STATE, id: 0, facing: { x: 0, z: 1 }, grounded: true, invulnTicks: 0, ...over });

/** Every number in a pose, with its path. */
function numbersIn(value, path = '') {
  if (typeof value === 'number') return [[path, value]];
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, v]) => numbersIn(v, `${path}.${key}`));
}

test('no two outlines are within 10%, and nobody is taller than the body in the sim', () => {
  const ids = Object.keys(PROPORTIONS);
  assert.deepEqual([...ids].sort(), [...ENUMS.CharId].sort());
  assert.deepEqual(Object.keys(STYLES).sort(), [...ENUMS.CharId].sort());
  const ratios = ids.map((id) => PROPORTIONS[id].height / PROPORTIONS[id].width).sort((a, b) => a - b);
  for (let i = 1; i < ratios.length; i++) assert.ok(ratios[i] / ratios[i - 1] > 1.1, `${ratios[i - 1]} and ${ratios[i]}`);
  for (const id of ids) assert.ok(PROPORTIONS[id].height <= PLAYER.height);
});

test('a model comes out at its size, on the ground, with its parts still in place', () => {
  for (const charId of ENUMS.CharId) {
    const model = buildModel(specFor(charId));
    const rig = createRig(model, materials());
    const box = boxOf(rig);
    near(box.min.y, 0);
    near(box.max.y, PROPORTIONS[charId].height);
    near(box.max.x - box.min.x, PROPORTIONS[charId].width);
    near(box.max.x + box.min.x, 0);
    assert.deepEqual(checkModel(model), []);
    assert.equal(model.triangles, 72);
    assert.equal(model.meshes.length, 6);
  }
});

test('the rig has the joints of the spec, and only torso and head cast shadows', () => {
  assert.deepEqual(JOINTS, {
    fr_char_root: null, pivot_body: 'fr_char_root', pivot_head: 'pivot_body', pivot_pack: 'pivot_body',
    pivot_arm_L: 'pivot_body', pivot_arm_R: 'pivot_body', pivot_carry_anchor: 'fr_char_root', pivot_fx_crown: 'fr_char_root',
  });
  const rig = createRig(buildModel(specFor('tuggs')), materials());
  for (const [name, parent] of Object.entries(JOINTS)) {
    assert.equal(rig.joints[name].name, name);
    assert.equal(rig.joints[name].parent?.name ?? null, parent);
  }
  assert.equal(rig.root, rig.joints.fr_char_root);
  assert.deepEqual(rig.meshes.map((m) => m.name).sort(), [
    'mesh_arm_L', 'mesh_arm_R', 'mesh_head', 'mesh_pack_metal', 'mesh_torso', 'mesh_torso_metal',
  ]);
  for (const mesh of rig.meshes) {
    assert.equal(mesh.castShadow, mesh.name === 'mesh_torso' || mesh.name === 'mesh_head');
    const slot = Object.values(SLOTS).find((s) => mesh.name.startsWith(s.mesh));
    assert.equal(mesh.parent.name, slot.joint);
  }
  assert.notEqual(rig.meshes[0].material, rig.meshes[1].material, 'painted and metal');
});

test('merging keeps every triangle and gives each part its colour, with or without an index', () => {
  const plain = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const merged = mergeParts([
    { geometry: new THREE.BoxGeometry(1, 1, 1), color: '#FF0000' }, { geometry: plain, color: '#00FF00' },
  ], [0, 5, 0]);
  assert.equal(merged.index.count, 72);
  const color = merged.getAttribute('color');
  assert.deepEqual([color.getX(0), color.getY(0)], [1, 0]);
  assert.deepEqual([color.getX(color.count - 1), color.getY(color.count - 1)], [0, 1]);
  for (let i = 0; i < 72; i++) assert.equal(color.getY(merged.index.getX(i)), i < 36 ? 0 : 1, `corner ${i}`);
  merged.computeBoundingBox();
  near(merged.boundingBox.min.y, 4.5);
});

test('it refuses bad models: unknown slot, no head, wrong size, ball heads, too many triangles', () => {
  const spec = specFor('dob');
  assert.throws(() => buildModel({ ...spec, parts: [...spec.parts, { on: 'tail', geometry: new THREE.BoxGeometry(), color: '#FFF' }] }), /tail/);
  assert.throws(() => buildModel({ ...specFor('dob'), parts: specFor('dob').parts.filter((p) => p.on !== 'head') }), /no head/);
  assert.throws(() => buildModel(specFor('dob', { grow: 2 })), /not 0.96 x 1/);
  assert.throws(() => buildModel({ ...specFor('dob'), charId: 'nobody' }), /nobody/);
  const ball = checkModel(buildModel(specFor('tuggs', { head: new THREE.SphereGeometry(0.17, 20, 14) })));
  assert.match(ball.join(), /ball/);
  const dense = checkModel(buildModel(specFor('tuggs', { head: new THREE.BoxGeometry(0.4, 0.3, 0.4, 20, 20, 20) })));
  assert.match(dense.join(), /triangles/);
  assert.ok(roundness([new THREE.SphereGeometry(1, 32, 24)]) > 0.95);
  assert.ok(roundness([new THREE.BoxGeometry(1, 1, 1)]) < 0.65);
  assert.ok(roundness([new THREE.CylinderGeometry(1, 1, 2, 24)]) < LIMITS.roundness);
});

test('every action poses every character with finite numbers, also from broken state', () => {
  const broken = { x: NaN, y: undefined, z: Infinity };
  for (const charId of [...ENUMS.CharId, 'nobody']) {
    for (const action of [...ENUMS.PlayerAction, 'unknown']) {
      for (const reducedMotion of [false, true]) {
        for (const seconds of [0, 0.123, 7200.5, NaN]) {
          for (const over of [
            {}, { actionTicks: 6, vel: { x: 3, y: 5, z: -4 } }, { carryingId: 7, pumpTicks: 190, stunTicks: 40, invulnTicks: 89, overchargeTicks: 200 },
            { vel: broken, facing: broken, actionTicks: NaN, pumpTicks: undefined, stunTicks: NaN }, { vel: null, facing: null },
          ]) {
            const pose = solvePose(player({ charId, action, ...over }), { seconds, reducedMotion });
            for (const [path, n] of numbersIn(pose)) assert.ok(Number.isFinite(n), `${charId} ${action}${path} is ${n}`);
            assert.ok(pose.body.wide > 0.6 && pose.body.wide < 1.6 && pose.body.tall > 0.35 && pose.body.tall < 1.5);
            assert.ok(pose.glow.amount >= 0 && pose.glow.amount <= 1);
          }
        }
      }
    }
  }
});

test('poses depend on the state and the time alone, and never change the state', () => {
  const p = player({ action: 'run', vel: { x: 0, y: 0, z: 4 } });
  const before = JSON.stringify(p);
  const first = solvePose(p, { seconds: 2.5 });
  solvePose(player({ action: 'stunned', stunTicks: 30 }), { seconds: 9 });
  assert.deepEqual(solvePose(p, { seconds: 2.5 }), first);
  assert.equal(JSON.stringify(p), before);
  assert.notDeepEqual(solvePose({ ...p, id: 1 }, { seconds: 2.5 }).body, first.body, 'two players are not in step');
});

test('the curves hit the numbers of the spec', () => {
  const over = (span, of) => Array.from({ length: 400 }, (_, i) => of((i / 400) * span));
  const talls = over(3, (seconds) => solvePose(player({ charId: 'tuggs' }), { seconds }).body.tall);
  near(Math.max(...talls), 1.03, 1e-3);
  near(Math.min(...talls), 0.97, 1e-3);
  const running = player({ charId: 'tuggs', action: 'run', vel: { x: 0, y: 0, z: PLAYER.speed } });
  near(solvePose(running, { seconds: 1 }).body.pitch, MOTION.lean);
  assert.ok(solvePose({ ...running, vel: { x: 0, y: 0, z: -PLAYER.speed } }, { seconds: 1 }).body.pitch < 0);
  const rolls = (charId) => Math.max(...over(2, (seconds) => solvePose({ ...running, charId }, { seconds }).body.roll));
  near(rolls('tuggs'), MOTION.waddle * STYLES.tuggs.waddle, 1e-3);
  assert.equal(rolls('pipla'), 0, 'she glides');

  const pumps = Array.from({ length: 60 }, (_, i) => solvePose(player({ charId: 'dob', action: 'pump', carryingId: 1, pumpTicks: i })).body);
  assert.ok(Math.max(...pumps.map((b) => b.wide)) > 1.1 && Math.min(...pumps.map((b) => b.tall)) < 0.89);
  assert.deepEqual([0, 15, 30].map(pumpBeat), [0, 0, 0]);
  assert.deepEqual([0, 30, 75, 300].map(pumpLevel), [0, 1, 2, 2]);
  assert.deepEqual([0, 75, 135, 195, 400].map(overcook), [0, 0, 0.5, 1, 1]);

  const stunned = over(2, (seconds) => solvePose(player({ action: 'stunned', stunTicks: 30 }), { seconds }));
  near(Math.max(...stunned.map((p) => p.body.roll)), MOTION.stunTilt, 1e-3);
  assert.ok(stunned.every((p) => p.crown.cogs));
  assert.ok(!solvePose(player()).crown.cogs);
  const shake = over(1, (seconds) => Math.abs(solvePose(player({ carryingId: 1, pumpTicks: 194 }), { seconds }).body.x));
  assert.ok(Math.max(...shake) > 0.035 && Math.max(...shake) <= MOTION.jitter);
});

test('carried bombs sit where the sim holds them, with the arms up', () => {
  for (const tier of [1, 2, 3]) {
    const pose = solvePose(player({ carryingId: 4 }), { bomb: { tier, variant: 'standard' } });
    near(pose.carryY, PLAYER.height + BOMB.radius[tier - 1]);
    assert.ok(pose.armL.pitch < -2.5 && pose.armR.pitch < -2.5);
  }
  const rig = createRig(buildModel(specFor('fenn')), materials());
  applyPose(rig, solvePose(player({ charId: 'fenn', carryingId: 4 })));
  rig.root.updateMatrixWorld(true);
  const hand = new THREE.Vector3(0, -0.3, 0).applyMatrix4(rig.joints.pivot_arm_L.matrixWorld);
  const shoulder = new THREE.Vector3().applyMatrix4(rig.joints.pivot_arm_L.matrixWorld);
  assert.ok(hand.y > shoulder.y + 0.2, 'the hand is above the shoulder');
  assert.ok(shoulder.x > 0 && hand.x >= shoulder.x, 'the left arm is at +X and opens outwards');
});

test('tints: a white flash after a hit, orange when overcooked, gold and cyan when overcharged', () => {
  const hit = solvePose(player({ invulnTicks: PLAYER.invulnTicks - 1, carryingId: 1, pumpTicks: 190 })).glow;
  assert.deepEqual(hit, { color: GLOW.hurt, amount: 1 });
  const late = solvePose(player({ carryingId: 1, pumpTicks: 190, overchargeTicks: 100 }), { seconds: 0.1 }).glow;
  assert.equal(late.color, GLOW.overcook);
  const colors = new Set(Array.from({ length: 60 }, (_, i) => solvePose(player({ overchargeTicks: 100 }), { seconds: i / 60 }).glow.color));
  assert.deepEqual([...colors].sort(), [GLOW.overchargeCool, GLOW.overchargeWarm].sort());
  assert.equal(solvePose(player()).glow.amount, 0);
});

test('reduced motion: nothing swings, shakes, spins or flashes, but the states still differ', () => {
  const states = {
    idle: {}, run: { action: 'run', vel: { x: 0, y: 0, z: 4.6 } }, stunned: { action: 'stunned', stunTicks: 40 },
    overcook: { carryingId: 1, pumpTicks: 160 }, hurt: { invulnTicks: 60 }, overcharged: { overchargeTicks: 90 }, cheer: { action: 'cheer' },
  };
  const seen = new Set();
  for (const [name, over] of Object.entries(states)) {
    const at = (seconds) => solvePose(player(over), { seconds, reducedMotion: true });
    assert.deepEqual(at(0.11), at(3.37), name);
    seen.add(JSON.stringify(at(0)));
  }
  assert.equal(seen.size, Object.keys(states).length);
});

test('turning takes the short way, settles, and survives a facing of nothing', () => {
  near(yawOf({ x: 1, z: 0 }), Math.PI / 2);
  assert.equal(yawOf(undefined), 0);
  const step = turnTowards(3, -3, 1 / 60);
  assert.ok(step > 3 && step < 3.2832, 'across the back, not all the way round');
  const back = turnTowards(-3, 3, 1 / 60);
  assert.ok(back < -3 && back > -3.2832);
  let yaw = 0;
  for (let i = 0; i < 30; i++) yaw = turnTowards(yaw, 2, 1 / 60);
  near(yaw, 2, 1e-3);
  assert.equal(turnTowards(NaN, 0, NaN), 0);
});
