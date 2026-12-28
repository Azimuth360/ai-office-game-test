// Model and tell checks for all six characters.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BOMB, ENUMS, PLAYER } from '../../../src/contracts/constants.js';
import { createInitialState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { getArena } from '../../../src/arenas/index.js';
import {
  LIMITS, PROPORTIONS, applyPose, buildModel, checkModel, createRig, roundness, solvePose, yawOf,
} from '../../../src/art/characters/rig.js';
import { CHARACTERS } from '../../../src/art/characters/index.js';

const STATE = createInitialState({
  seed: 1,
  arena: getArena('mossgear'),
  slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'hard'),
  rules: createMatchRules(),
  boss: null,
});
const BASE = STATE.players[0];
const player = (over = {}) => ({
  ...BASE, id: 0, facing: { x: 0, z: 1 }, grounded: true, invulnTicks: 0, ...over,
});
const materials = () => ({
  painted: new THREE.MeshStandardMaterial(),
  metal: new THREE.MeshStandardMaterial(),
});

/** Reads all joint transforms as plain numbers. */
function snapshot(rig) {
  const out = [];
  for (const name of ['pivot_head', 'pivot_body', 'pivot_pack', 'pivot_arm_L', 'pivot_arm_R']) {
    const joint = rig.joints[name];
    const rotation = joint.rotation;
    out.push(
      joint.position.x, joint.position.y, joint.position.z,
      rotation.x, rotation.y, rotation.z,
      joint.scale.x, joint.scale.y, joint.scale.z,
    );
  }
  return out;
}

/** Checks that every matrix in the rig is finite. */
function matricesFinite(rig) {
  rig.root.updateMatrixWorld(true);
  let finite = true;
  rig.root.traverse((node) => {
    for (const value of node.matrixWorld.elements) {
      if (!Number.isFinite(value)) finite = false;
    }
  });
  return finite;
}

const sameShape = (a, b) => {
  if (a.meshes.length !== b.meshes.length) return false;
  for (let i = 0; i < a.meshes.length; i++) {
    if (a.meshes[i].name !== b.meshes[i].name) return false;
    const pa = a.meshes[i].geometry.getAttribute('position').array;
    const pb = b.meshes[i].geometry.getAttribute('position').array;
    if (pa.length !== pb.length) return false;
    for (let j = 0; j < pa.length; j++) if (pa[j] !== pb[j]) return false;
  }
  return true;
};

const colorsDiffer = (a, b) => {
  if (a.meshes.length !== b.meshes.length) return false;
  for (let i = 0; i < a.meshes.length; i++) {
    const ca = a.meshes[i].geometry.getAttribute('color').array;
    const cb = b.meshes[i].geometry.getAttribute('color').array;
    if (ca.length !== cb.length) return true;
    for (let j = 0; j < ca.length; j++) if (ca[j] !== cb[j]) return true;
  }
  return false;
};

test('all thirty models are clean, at their proportions, and palettes keep the shape', () => {
  for (const charId of ENUMS.CharId) {
    const zero = buildModel(CHARACTERS[charId].spec(0));
    for (let palette = 0; palette <= 4; palette++) {
      const model = palette === 0 ? zero : buildModel(CHARACTERS[charId].spec(palette));
      assert.deepEqual(checkModel(model), [], `${charId} palette ${palette}`);
      assert.ok(model.triangles < LIMITS.triangles && model.triangles > 500,
        `${charId} triangles palette ${palette}`);
      assert.ok(model.meshes.length <= LIMITS.meshes, `${charId} meshes palette ${palette}`);
      assert.ok(model.size.x === PROPORTIONS[charId].width, `${charId} width palette ${palette}`);
      assert.ok(model.size.y === PROPORTIONS[charId].height, `${charId} height palette ${palette}`);
      assert.ok(model.size.z > 0 && model.size.z <= model.size.x * 1.35,
        `${charId} depth palette ${palette}`);
      assert.equal(zero.triangles, model.triangles, `${charId} palette triangle count ${palette}`);
      assert.ok(sameShape(zero, model), `${charId} palettes share their shape ${palette}`);
      if (palette > 0) {
        assert.ok(colorsDiffer(zero, model), `${charId} palettes differ in colour ${palette}`);
      }
    }
    assert.ok(roundness(zero.meshes.filter((m) => m.joint === 'pivot_head').map((m) => m.geometry))
      < LIMITS.roundness, `${charId} head is not a ball`);
  }
});

test('every character has two eyes on the head at +Z and a non-ball silhouette ratio', () => {
  const ratios = [];
  for (const charId of ENUMS.CharId) {
    const spec = CHARACTERS[charId].spec(0);
    const eyes = spec.parts.filter((part) => part.on === 'head' && part.geometry.name.startsWith('eye'));
    assert.equal(eyes.length, 2, `${charId} has two eyes`);
    for (const eye of eyes) {
      eye.geometry.computeBoundingBox();
      const box = eye.geometry.boundingBox;
      assert.ok(box.min.z > 0, `${charId} eye is on +Z`);
    }
    const model = buildModel(CHARACTERS[charId].spec(0));
    ratios.push(model.size.y / model.size.x);
  }
  ratios.sort((a, b) => a - b);
  for (let i = 1; i < ratios.length; i++) {
    assert.ok(ratios[i] / ratios[i - 1] > 1.1, `${ratios[i - 1]} and ${ratios[i]} are too close`);
  }
});

test('poses and tells stay finite for every action, motion mode and broken movement state', () => {
  const broken = { x: NaN, y: undefined, z: Infinity };
  for (const charId of ENUMS.CharId) {
    const rig = createRig(buildModel(CHARACTERS[charId].spec(0)), materials());
    for (const action of ENUMS.PlayerAction) {
      for (const reducedMotion of [false, true]) {
        for (const over of [
          {},
          { vel: broken, facing: broken },
          { actionTicks: 6, vel: { x: 3, y: 5, z: -4 } },
          {
            carryingId: 7, pumpTicks: 75, stunTicks: 40, invulnTicks: 89, overchargeTicks: 200,
          },
        ]) {
          for (const seconds of [0, 0.123, 7200.5, NaN]) {
            const state = player({ charId, action, ...over });
            const pose = solvePose(state, { seconds, reducedMotion });
            applyPose(rig, pose);
            rig.root.rotation.y = yawOf(state.facing);
            CHARACTERS[charId].tell(rig, pose, reducedMotion);
            assert.ok(matricesFinite(rig), `${charId} ${action} ${seconds}`);
          }
        }
      }
    }
  }
});

test('tell is grounded in the pose: calling it twice equals calling it once', () => {
  const states = {
    tuggs: { action: 'stunned', stunTicks: 40 },
    pipla: { carryingId: 1, pumpTicks: 75, action: 'pump' },
    mox: { action: 'run', vel: { x: 0, y: 0, z: PLAYER.speed }, carryingId: 1, pumpTicks: 18 },
    dob: { action: 'stunned', stunTicks: 40 },
    fenn: { action: 'run', vel: { x: 0, y: 0, z: PLAYER.speed } },
    gildy: { carryingId: 1, pumpTicks: 30, action: 'pump' },
  };
  for (const charId of ENUMS.CharId) {
    const rig = createRig(buildModel(CHARACTERS[charId].spec(0)), materials());
    const pose = solvePose(player({ charId, ...states[charId] }), { seconds: 0.4 });
    const frozen = JSON.stringify(pose);
    applyPose(rig, pose);
    CHARACTERS[charId].tell(rig, pose, false);
    const once = snapshot(rig);
    CHARACTERS[charId].tell(rig, pose, false);
    const twice = snapshot(rig);
    for (let i = 0; i < once.length; i++) {
      assert.ok(Math.abs(once[i] - twice[i]) < 1e-12, `${charId} value ${i} drifted`);
    }
    assert.equal(JSON.stringify(pose), frozen, `${charId} tell must not mutate the pose`);
  }
});

test('each character tell changes its own rig in the state that drives it', () => {
  const states = {
    tuggs: { action: 'stunned', stunTicks: 40 },
    pipla: { carryingId: 1, pumpTicks: 75, action: 'pump' },
    mox: { action: 'run', vel: { x: 0, y: 0, z: PLAYER.speed }, carryingId: 1, pumpTicks: 18 },
    dob: { action: 'stunned', stunTicks: 40 },
    fenn: { action: 'run', vel: { x: 0, y: 0, z: PLAYER.speed } },
    gildy: { carryingId: 1, pumpTicks: 30, action: 'pump' },
  };
  for (const charId of ENUMS.CharId) {
    const rig = createRig(buildModel(CHARACTERS[charId].spec(0)), materials());
    const pose = solvePose(player({ charId, ...states[charId] }), { seconds: 0.4 });
    applyPose(rig, pose);
    const before = snapshot(rig);
    CHARACTERS[charId].tell(rig, pose, false);
    const after = snapshot(rig);
    assert.ok(before.some((value, i) => Math.abs(value - after[i]) > 1e-9), `${charId} tell changed nothing`);
  }
});

test('the signature tells hit their landmarks', () => {
  const make = (charId) => {
    const rig = createRig(buildModel(CHARACTERS[charId].spec(0)), materials());
    return rig;
  };

  // Tuggs: a stunned lid pops up 0.12 m and tilts; idle breath rattles it.
  const tuggs = make('tuggs');
  const tuggsPose = solvePose(player({ charId: 'tuggs', action: 'stunned', stunTicks: 40 }), { seconds: 0.3 });
  applyPose(tuggs, tuggsPose);
  CHARACTERS.tuggs.tell(tuggs, tuggsPose, false);
  assert.ok(Math.abs(tuggs.joints.pivot_head.position.y
    - (tuggs.model.joints.pivot_head[1] + 0.12)) < 1e-9);
  assert.ok(Math.abs(tuggs.joints.pivot_head.rotation.z - tuggsPose.head.roll) > 0.01);

  // Pipla: the top tier swells with pump and is flat at pump zero.
  const pipla = make('pipla');
  const piplaLow = solvePose(player({ charId: 'pipla' }), { seconds: 0.3 });
  applyPose(pipla, piplaLow);
  CHARACTERS.pipla.tell(pipla, piplaLow, false);
  assert.equal(pipla.joints.pivot_head.scale.x, 1);
  const piplaHigh = solvePose(player({ charId: 'pipla', carryingId: 1, pumpTicks: 75 }), { seconds: 0.3 });
  applyPose(pipla, piplaHigh);
  CHARACTERS.pipla.tell(pipla, piplaHigh, false);
  assert.ok(pipla.joints.pivot_head.scale.x > 1.1);
  assert.ok(pipla.joints.pivot_head.scale.z > 1.1);

  // Mox: beat ticks the head and running dips it.
  const mox = make('mox');
  const moxIdle = solvePose(player({ charId: 'mox' }), { seconds: 0.3 });
  applyPose(mox, moxIdle);
  CHARACTERS.mox.tell(mox, moxIdle, false);
  const idleY = mox.joints.pivot_head.position.y;
  const moxRun = solvePose(player({ charId: 'mox', action: 'run', vel: { x: 0, y: 0, z: PLAYER.speed } }), { seconds: 0.3 });
  applyPose(mox, moxRun);
  CHARACTERS.mox.tell(mox, moxRun, false);
  assert.ok(mox.joints.pivot_head.position.y < idleY);
  const moxBeat = solvePose(player({ charId: 'mox', carryingId: 1, action: 'pump', pumpTicks: 3 }), { seconds: 0.3 });
  applyPose(mox, moxBeat);
  CHARACTERS.mox.tell(mox, moxBeat, false);
  assert.ok(Math.abs(mox.joints.pivot_head.rotation.z - moxBeat.head.roll) > 0.01);

  // Dob: stunned flips the canopy and lifts it clear of the body.
  const dob = make('dob');
  const dobPose = solvePose(player({ charId: 'dob', action: 'stunned', stunTicks: 40 }), { seconds: 0.3 });
  applyPose(dob, dobPose);
  CHARACTERS.dob.tell(dob, dobPose, false);
  assert.equal(dob.joints.pivot_head.scale.y, -1);
  dob.root.updateMatrixWorld(true);
  const headBox = new THREE.Box3();
  const bodyBox = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const mesh of dob.meshes) {
    const box = mesh.parent.name === 'pivot_head' ? headBox : bodyBox;
    const positions = mesh.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      box.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld));
    }
  }
  assert.ok(headBox.min.y > bodyBox.max.y, 'flipped canopy sits above the body');
  const dobTurn = solvePose(player({ charId: 'dob', action: 'run', vel: { x: 3, y: 0, z: 1 } }), { seconds: 0.2 });
  applyPose(dob, dobTurn);
  dob.joints.pivot_head.scale.set(1, 1, 1);
  CHARACTERS.dob.tell(dob, dobTurn, false);
  assert.ok(Math.abs(dob.joints.pivot_head.rotation.z - dobTurn.head.roll) > 0.02);

  // Fenn: the upper disc twists with run.
  const fenn = make('fenn');
  const fennIdle = solvePose(player({ charId: 'fenn' }), { seconds: 0.2 });
  applyPose(fenn, fennIdle);
  CHARACTERS.fenn.tell(fenn, fennIdle, false);
  const fennRun = solvePose(player({
    charId: 'fenn', action: 'run', vel: { x: 0, y: 0, z: PLAYER.speed },
  }), { seconds: 0.2 });
  applyPose(fenn, fennRun);
  CHARACTERS.fenn.tell(fenn, fennRun, false);
  assert.ok(fenn.joints.pivot_head.rotation.y - fennRun.head.yaw > 1);

  // Gildy: five pump beats make five equal notches.
  const gildy = make('gildy');
  const turns = [];
  for (const pumpTicks of [0, 15, 30, 45, 60, 75]) {
    const gildyPose = solvePose(player({
      charId: 'gildy', carryingId: 1, action: 'pump', pumpTicks,
    }), { seconds: 0.3 });
    applyPose(gildy, gildyPose);
    CHARACTERS.gildy.tell(gildy, gildyPose, false);
    turns.push(gildy.joints.pivot_head.rotation.y - gildyPose.head.yaw);
  }
  assert.equal(turns[0], 0);
  for (let i = 1; i < turns.length; i++) {
    assert.ok(Math.abs((turns[i] - turns[i - 1]) - Math.PI / 6) < 1e-9, `notch ${i}`);
  }
  assert.ok(Math.abs(turns[5] - 5 * Math.PI / 6) < 1e-9);
});

test('gildy beat count uses beat, and reduced motion keeps tells still', () => {
  const rig = createRig(buildModel(CHARACTERS.gildy.spec(0)), materials());
  const pose = solvePose(player({ charId: 'gildy' }), { seconds: 0.3 });
  const beatPose = { ...pose, signals: { ...pose.signals, beat: 1, pump: 0 } };
  applyPose(rig, beatPose);
  CHARACTERS.gildy.tell(rig, beatPose, false);
  assert.ok(Math.abs(rig.joints.pivot_head.rotation.y - beatPose.head.yaw - Math.PI / 6) < 1e-9);

  const stillPose = { ...beatPose, head: { ...beatPose.head } };
  applyPose(rig, stillPose);
  CHARACTERS.gildy.tell(rig, stillPose, true);
  assert.equal(rig.joints.pivot_head.rotation.y, stillPose.head.yaw);

  const tuggs = createRig(buildModel(CHARACTERS.tuggs.spec(0)), materials());
  const a = solvePose(player({ charId: 'tuggs' }), { seconds: 0.2, reducedMotion: true });
  const b = solvePose(player({ charId: 'tuggs' }), { seconds: 3.4, reducedMotion: true });
  applyPose(tuggs, a);
  CHARACTERS.tuggs.tell(tuggs, a, true);
  const first = snapshot(tuggs);
  applyPose(tuggs, b);
  CHARACTERS.tuggs.tell(tuggs, b, true);
  assert.deepEqual(snapshot(tuggs), first, 'reduced motion does not rattle the idle lid');
});

test('a pump tier three bomb and every action stay within finite animation limits', () => {
  // A small sanity check that the rig's timing helper and our tell inputs agree.
  const rig = createRig(buildModel(CHARACTERS.dob.spec(1)), materials());
  const state = player({ charId: 'dob', carryingId: 4, pumpTicks: BOMB.pumpTicks[2] });
  const pose = solvePose(state, { seconds: 1.5, bomb: { id: 4, tier: 3, variant: 'standard' } });
  applyPose(rig, pose);
  CHARACTERS.dob.tell(rig, pose, false);
  assert.ok(matricesFinite(rig));
  assert.ok(pose.glow.amount >= 0 && pose.glow.amount <= 1);
});
