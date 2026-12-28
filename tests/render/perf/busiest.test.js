// R6B: busiest-frame limits from real matches on each arena, a boss stage,
// determinism, and the call-group breakdown.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { listArenas } from '../../../src/arenas/index.js';
import {
  CALL_GROUPS, FRAME_LIMITS, busiestBossFrames, busiestFrames, inspectScene,
  trianglesForMesh,
} from './busiest-lib.js';

const SEED = 1;
const TICKS = 900;
const BOSS_CASE = 'demo-4';

// Measured over-limit values today: each frozen number is the worst total call
// count (normal plus shadow pass) of the 900-tick seed-1 match. A test asserts
// that this number does not get worse.
const KNOWN_OVER_LIMIT = Object.freeze({
  mossgear: Object.freeze({ calls: 276 }),
  tidelock: Object.freeze({ calls: 263 }),
  cinderkettle: Object.freeze({ calls: 282 }),
  nullspire: Object.freeze({ calls: 290 }),
  wickwell: Object.freeze({ calls: 345 }),
  clockloft: Object.freeze({ calls: 275 }),
  [BOSS_CASE]: Object.freeze({ calls: 253 }),
});

const measured = new Map();

function measure(caseId) {
  if (!measured.has(caseId)) {
    measured.set(
      caseId,
      caseId === BOSS_CASE
        ? busiestBossFrames(SEED, { maxTicks: TICKS })
        : busiestFrames(caseId, SEED, { maxTicks: TICKS }),
    );
  }
  return measured.get(caseId);
}

function checkCase(caseId, result) {
  const worstCalls = result.worstCalls;
  const worstTriangles = result.worstTriangles;
  assert.ok(worstCalls, `${caseId}: a worst-calls frame exists`);
  assert.ok(worstTriangles, `${caseId}: a worst-triangles frame exists`);
  assert.equal(result.ticks, TICKS, `${caseId}: measured every tick`);
  assert.equal(result.frames.length, TICKS, `${caseId}: frame records match ticks`);

  const known = KNOWN_OVER_LIMIT[caseId];
  if (known && typeof known.calls === 'number') {
    assert.ok(
      worstCalls.totalCalls <= known.calls,
      `${caseId}: ${worstCalls.totalCalls} calls got worse than the frozen ${known.calls}`,
    );
  } else {
    assert.ok(
      worstCalls.totalCalls <= FRAME_LIMITS.calls,
      `${caseId}: ${worstCalls.totalCalls} calls over ${FRAME_LIMITS.calls}`,
    );
  }
  if (known && typeof known.triangles === 'number') {
    assert.ok(
      worstTriangles.triangles <= known.triangles,
      `${caseId}: ${worstTriangles.triangles} triangles got worse than ${known.triangles}`,
    );
  } else {
    assert.ok(
      worstTriangles.triangles <= FRAME_LIMITS.triangles,
      `${caseId}: ${worstTriangles.triangles} triangles over ${FRAME_LIMITS.triangles}`,
    );
  }
  assert.equal(
    worstCalls.groups.other <= worstCalls.totalCalls * 0.05,
    true,
    `${caseId}: unassigned calls ${worstCalls.groups.other} exceed 5% of ${worstCalls.totalCalls}`,
  );
}

test('the frozen table only holds cases that are actually over the call limit', () => {
  assert.equal(Object.keys(KNOWN_OVER_LIMIT).length, 7);
  for (const [caseId, known] of Object.entries(KNOWN_OVER_LIMIT)) {
    assert.ok(
      known.calls > FRAME_LIMITS.calls,
      `${caseId}: frozen value ${known.calls} is not over the ${FRAME_LIMITS.calls} limit`,
    );
  }
});

for (const arenaId of listArenas()) {
  test(`${arenaId} seed ${SEED} 900 ticks stays within its call and triangle envelope`, () => {
    const result = measure(arenaId);
    assert.equal(result.arenaId, arenaId);
    assert.equal(result.seed, SEED);
    assert.equal(result.seatCount, 8, `${arenaId}: eight bot seats fit its spawns`);
    checkCase(arenaId, result);
  });
}

test('demo-4 with Kilnmaw in his third stage is the seventh case', () => {
  const result = measure(BOSS_CASE);
  assert.equal(result.arenaId, 'cinderkettle');
  assert.equal(result.stageId, 'demo-4');
  assert.equal(result.bossId, 'kilnmaw');
  assert.ok(result.frames.every((frame) => frame.bossStage === 3),
    'the sim keeps Kilnmaw in his third stage in every frame');
  const mostProps = Math.max(...result.frames.map((frame) => frame.props));
  assert.ok(mostProps > result.startProps,
    `Kilnmaw's third stage adds barrels to the ${result.startProps} of the arena`);
  checkCase(BOSS_CASE, result);
});

test('the same seed gives the same worst frame twice', () => {
  const first = measure('clockloft');
  const second = busiestFrames('clockloft', SEED, { maxTicks: TICKS });
  assert.equal(first.finalHash, second.finalHash);
  assert.deepEqual(first.worstCalls, second.worstCalls);
  assert.deepEqual(first.worstTriangles, second.worstTriangles);
  assert.deepEqual(first.frames, second.frames);
});

test('every call-group part adds up to the total frame calls', () => {
  const cases = [...listArenas(), BOSS_CASE];
  for (const caseId of cases) {
    const result = measure(caseId);
    for (const frame of result.frames) {
      assert.equal(frame.drawCalls + frame.shadowCalls, frame.totalCalls,
        `${caseId} tick ${frame.tick}: draw and shadow calls add to total`);
      assert.deepEqual(Object.keys(frame.groups).sort(), [...CALL_GROUPS].sort(),
        `${caseId} tick ${frame.tick}: every group key is present`);
      let sum = 0;
      for (const group of CALL_GROUPS) sum += frame.groups[group];
      assert.equal(sum, frame.totalCalls,
        `${caseId} tick ${frame.tick}: groups sum to ${frame.totalCalls}`);
      assert.ok(frame.groups.other <= frame.totalCalls * 0.05,
        `${caseId} tick ${frame.tick}: other is at most 5%`);
      assert.ok(frame.triangles <= result.worstTriangles.triangles,
        `${caseId} tick ${frame.tick}: worstTriangles is the maximum`);
      assert.ok(frame.totalCalls <= result.worstCalls.totalCalls,
        `${caseId} tick ${frame.tick}: worstCalls is the maximum`);
    }
  }
});

test('triangle counting respects instancing, drawRange and hidden branches', () => {
  const box = new THREE.BoxGeometry(1, 1, 1); // 12 triangles
  const instanced = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial(), 5);
  instanced.count = 3;
  assert.equal(trianglesForMesh(instanced), 36, 'InstancedMesh triangles times count');

  const ranged = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  ranged.geometry.drawRange = { start: 0, count: 6 };
  assert.equal(trianglesForMesh(ranged), 2, 'drawRange limits the triangles');

  const bufferGeometry = new THREE.InstancedBufferGeometry();
  bufferGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
  ]), 3));
  bufferGeometry.instanceCount = 4;
  const instancedBuffer = new THREE.Mesh(bufferGeometry, new THREE.MeshBasicMaterial());
  assert.equal(trianglesForMesh(instancedBuffer), 4,
    'InstancedBufferGeometry multiplies its instances');

  const scene = new THREE.Scene();
  const hidden = new THREE.Group();
  hidden.visible = false;
  hidden.add(new THREE.Mesh(box, new THREE.MeshBasicMaterial()));
  const shown = new THREE.Mesh(box, new THREE.MeshBasicMaterial());
  scene.add(hidden, shown);
  const stats = inspectScene(scene);
  assert.equal(stats.triangles, 12, 'hidden branches count nothing');
});
