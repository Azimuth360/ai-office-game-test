import test from 'node:test';
import assert from 'node:assert/strict';

import { BOSS } from '../../../src/contracts/constants.js';
import { yawOf } from '../../../src/art/characters/rig.js';
import {
  bossState, captureMatrices, createBossHarness, frameFor, matricesFinite,
  triangleCount, visibleMeshes,
} from './helpers.js';
import { countTotalCalls } from '../helpers/draw-calls.js';

const BOSS_IDS = ['overwick', 'kilnmaw', 'grandwick'];
const PHASES = ['sleep', 'hunt', 'telegraph', 'attack', 'exposed', 'down'];
const ATTACKS = [null, 'slam', 'waxSpit', 'spin'];

function geometrySet(root) {
  const set = new Set();
  root.traverse((node) => {
    if (node.isMesh) set.add(node.geometry.uuid);
  });
  return set;
}

test('view keys, null boss emptiness, appear-change-go-return-switch and reuse', () => {
  const harness = createBossHarness({ reducedMotion: true });
  const { view, context } = harness;
  assert.deepEqual(Object.keys(view).sort(), ['dispose', 'load', 'root', 'setReducedMotion', 'update']);
  assert.ok(view.root?.isObject3D);

  harness.draw(null);
  assert.equal(view.root.children.length, 0);
  const before = context.tracker.counts();

  harness.draw(bossState({ bossId: 'overwick', stage: 1, phase: 'hunt' }));
  assert.ok(view.root.children.length > 0);
  const warm = context.tracker.counts();
  assert.ok(warm.geometries > before.geometries);
  assert.ok(warm.materials > before.materials);
  const overwickGeometries = geometrySet(view.root);
  const overwickRoot = view.root.children.find((child) => child.name === 'boss:overwick');
  assert.ok(overwickRoot);

  harness.draw(bossState({ bossId: 'overwick', stage: 2, phase: 'hunt' }));
  assert.deepEqual(context.tracker.counts(), warm);
  const stageOne = overwickRoot.getObjectByName('boss:overwick:stage:1');
  const stageTwo = overwickRoot.getObjectByName('boss:overwick:stage:2');
  assert.equal(stageOne.visible, false);
  assert.equal(stageTwo.visible, true);

  harness.draw(null);
  assert.equal(view.root.children.length, 0);
  assert.deepEqual(context.tracker.counts(), warm, 'disappearing keeps the rig pool');

  harness.draw(bossState({ bossId: 'overwick', stage: 1, phase: 'hunt' }));
  assert.ok(view.root.children.length > 0);
  assert.deepEqual(context.tracker.counts(), warm);
  assert.deepEqual(geometrySet(view.root), overwickGeometries, 'return reuses geometry');
  assert.ok(view.root.children.includes(overwickRoot), 'return reattaches the same rig');

  harness.draw(bossState({ bossId: 'kilnmaw', stage: 1, phase: 'hunt' }));
  assert.deepEqual(context.tracker.counts(), warm, 'switching bossId creates no new resources');
  assert.ok(view.root.children.find((child) => child.name === 'boss:kilnmaw'));
  assert.ok(!view.root.children.find((child) => child.name === 'boss:overwick'));

  harness.draw(bossState({ bossId: 'not-a-boss', stage: 1, phase: 'hunt' }));
  assert.deepEqual(context.tracker.counts(), warm);
  assert.ok(view.root.children.find((child) => child.name === 'boss:overwick'),
    'unknown bossId looks like overwick');

  harness.draw(bossState({ bossId: 'grandwick', stage: 3, phase: 'hunt' }));
  assert.ok(view.root.children.find((child) => child.name === 'boss:grandwick'));
  assert.deepEqual(context.tracker.counts(), warm);

  view.dispose();
  view.dispose();
  assert.equal(view.root.children.length, 0);
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('300 varied frames create no new geometry or material', () => {
  const harness = createBossHarness({ reducedMotion: false });
  const { view, context } = harness;
  harness.draw(bossState({ bossId: 'overwick', stage: 1, phase: 'hunt' }));
  const warm = context.tracker.counts();
  let boss = bossState({ bossId: 'overwick' });
  for (let frame = 0; frame < 300; frame++) {
    const bossId = BOSS_IDS[Math.floor(frame / 100) % BOSS_IDS.length];
    const phase = PHASES[frame % PHASES.length];
    const attack = ATTACKS[frame % ATTACKS.length];
    const stage = 1 + (frame % 3);
    const ticks = frame % 90;
    boss = bossState({
      bossId, stage, phase, attack, phaseTicks: ticks,
      pos: {
        x: Math.sin(frame * 0.13) * 8,
        y: 0,
        z: Math.cos(frame * 0.11) * 6,
      },
      vel: { x: Math.sin(frame * 0.2) * 2, y: 0, z: Math.cos(frame * 0.17) * 2 },
      facing: { x: Math.sin(frame * 0.09), z: Math.cos(frame * 0.09) },
      targetPos: attack === 'waxSpit' ? { x: 2, y: 0, z: -1 } : null,
    });
    const prev = frame > 0 ? { boss: bossState({ ...boss, bossId }) } : null;
    harness.draw(boss, {
      prev, alpha: (frame % 10) / 10,
      events: frame % 17 === 0 ? [{ type: 'boss_hit', byId: 0, damage: 1, hp: 5, pos: boss.pos }] : [],
      dtMs: 16,
    });
    assert.deepEqual(context.tracker.counts(), warm, `resources changed at frame ${frame}`);
  }
  view.dispose();
  view.dispose();
  view.setReducedMotion(true);
  view.load(harness.arena, null);
  view.update(frameFor(null));
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('position blends only for the same bossId, yaw follows facing, and the boss shadow is projected', () => {
  const harness = createBossHarness({ reducedMotion: true });
  const { view, context } = harness;
  const projected = [];
  const original = context.shadows.project;
  context.shadows.project = (...args) => {
    projected.push(args);
    return original.apply(context.shadows, args);
  };

  const prevBoss = bossState({ bossId: 'overwick', pos: { x: 0, y: 0, z: 0 } });
  const currBoss = bossState({
    bossId: 'overwick', pos: { x: 4, y: 2, z: -2 }, facing: { x: 1, z: 0 },
  });
  view.update(frameFor(currBoss, { prev: { boss: prevBoss }, alpha: 0.5 }));
  const overwick = view.root.children.find((child) => child.name === 'boss:overwick');
  assert.ok(Math.abs(overwick.position.x - 2) < 1e-6);
  assert.ok(Math.abs(overwick.position.y - 1) < 1e-6);
  assert.ok(Math.abs(overwick.position.z + 1) < 1e-6);
  assert.ok(Math.abs(overwick.rotation.y - yawOf(currBoss.facing)) < 1e-6);
  const last = projected.at(-1);
  assert.ok(last, 'boss shadow projected');
  assert.equal(last[0], 'boss');
  assert.ok(Math.abs(last[1].x - 2) < 1e-6);
  assert.ok(Math.abs(last[1].z + 1) < 1e-6);
  assert.equal(last[2], BOSS.radius);

  const beforeCount = projected.length;
  harness.draw(null);
  assert.equal(projected.length, beforeCount, 'no boss means no projected shadow');
  assert.equal(view.root.children.length, 0);

  view.update(frameFor(bossState({
    bossId: 'kilnmaw', pos: { x: 5, y: 0, z: 3 },
  }), { prev: { boss: prevBoss }, alpha: 0.25 }));
  const kilnmaw = view.root.children.find((child) => child.name === 'boss:kilnmaw');
  assert.ok(Math.abs(kilnmaw.position.x - 5) < 1e-6,
    'different bossId does not blend the old position');
  view.dispose();
  context.dispose();
});

test('updates do not mutate prev, curr, events or arena; boss_hit only adds a short flash', () => {
  const harness = createBossHarness({ reducedMotion: false });
  const { view, arena, context } = harness;
  const prev = { boss: bossState({ bossId: 'overwick', stage: 1, pos: { x: 1, y: 0, z: 0 } }) };
  const curr = { boss: bossState({ bossId: 'overwick', stage: 2, pos: { x: 2, y: 0, z: 1 } }) };
  const events = Object.freeze([
    Object.freeze({ type: 'boss_hit', byId: 0, damage: 2, hp: 6, pos: Object.freeze({ x: 2, y: 0, z: 1 }) }),
    Object.freeze({ type: 'boss_changed', phase: 'hunt', attack: null, stage: 2, targetPos: null }),
  ]);
  const arenaBefore = JSON.stringify(arena);
  const prevBefore = structuredClone(prev);
  const currBefore = structuredClone(curr);
  const eventsBefore = structuredClone(events);

  view.update({ prev, curr, alpha: 0.5, events, dtMs: 16, zoom: 0.4 });
  assert.deepEqual(prev, prevBefore);
  assert.deepEqual(curr, currBefore);
  assert.deepEqual(events, eventsBefore);
  assert.equal(JSON.stringify(arena), arenaBefore);

  const bodyMesh = visibleMeshes(view.root)
    .find((mesh) => mesh.userData?.type === 'bossPart' && mesh.userData?.part === 'body');
  assert.ok(bodyMesh);
  assert.ok(bodyMesh.material.emissiveIntensity > 0, 'boss_hit flashes');
  const flashPose = captureMatrices(view.root);

  view.update({ prev, curr, alpha: 0.5, events: [], dtMs: 0, zoom: 0.4 });
  assert.deepEqual(captureMatrices(view.root), flashPose, 'events never change the pose');

  view.setReducedMotion(true);
  view.update({ prev, curr, alpha: 0.5, events, dtMs: 16, zoom: 0.4 });
  assert.equal(bodyMesh.material.emissiveIntensity, 0, 'reduced motion suppresses the flash');

  view.setReducedMotion(false);
  view.update({ prev, curr, alpha: 0.5, events: [], dtMs: 500, zoom: 0.4 });
  assert.equal(bodyMesh.material.emissiveIntensity, 0, 'flash is short-lived');
  view.dispose();
  context.dispose();
});

test('every phase, attack, stage and motion setting stays finite and deterministic with broken numbers', () => {
  const broken = [
    {
      pos: { x: NaN, y: Infinity, z: -Infinity },
      vel: { x: NaN, y: Infinity, z: -Infinity },
      facing: { x: NaN, z: NaN },
      phaseTicks: NaN,
    },
    {
      pos: { x: 'x', y: null, z: undefined },
      vel: { x: 'x', y: null, z: undefined },
      facing: { x: 'x', z: undefined },
      phaseTicks: Infinity,
    },
    {
      pos: { x: -Infinity, y: NaN, z: Infinity },
      vel: { x: -Infinity, y: NaN, z: Infinity },
      facing: { x: Infinity, z: -Infinity },
      phaseTicks: -Infinity,
    },
    {
      pos: { x: 1e308, y: 0, z: -1e308 },
      vel: { x: 1e308, y: 0, z: -1e308 },
      facing: { x: 1e308, z: -1e308 },
      phaseTicks: 1e308,
    },
    {
      pos: null, vel: null, facing: null, phaseTicks: NaN,
    },
  ];
  const harness = createBossHarness({ reducedMotion: false });
  const { view } = harness;
  let index = 0;
  for (const reducedMotion of [false, true]) {
    view.setReducedMotion(reducedMotion);
    for (const bossId of BOSS_IDS) {
      for (const stage of [1, 2, 3]) {
        for (const phase of PHASES) {
          for (const attack of ATTACKS) {
            const bad = broken[index % broken.length];
            const targetPos = attack === 'waxSpit'
              ? (index % 2 === 0
                ? { x: 1, y: 0, z: -2 }
                : { x: NaN, y: Infinity, z: -Infinity })
              : null;
            const boss = bossState({
              bossId, stage, phase, attack, targetPos,
              phaseTicks: bad.phaseTicks,
              pos: bad.pos, vel: bad.vel, facing: bad.facing,
            });
            const frame = frameFor(boss, {
              prev: { boss: bossState({ bossId }) },
              alpha: 0.5,
              events: [],
              dtMs: 16,
            });
            view.update(frame);
            assert.ok(matricesFinite(view.root),
              `finite matrices for ${bossId} s${stage} ${phase} ${attack} still=${reducedMotion}`);
            const first = captureMatrices(view.root);
            view.update(frame);
            const second = captureMatrices(view.root);
            assert.deepEqual(second, first,
              `same frame same pose for ${bossId} s${stage} ${phase} ${attack} still=${reducedMotion}`);
            index += 1;
          }
        }
      }
    }
  }
  view.dispose();
  harness.context.dispose();
});

test('one boss with any telegraph stays under 20 calls, 6,000 triangles and shadows are counted', () => {
  const harness = createBossHarness({ reducedMotion: false });
  const { view, context } = harness;
  let worstCalls = 0;
  for (const bossId of BOSS_IDS) {
    for (let stage = 1; stage <= 3; stage++) {
      for (const phase of PHASES) {
        for (const attack of ATTACKS) {
          harness.draw(bossState({
            bossId, stage, phase, attack, phaseTicks: 10,
            targetPos: attack === 'waxSpit' ? { x: 2, y: 0, z: -1 } : null,
          }));
          const calls = countTotalCalls(view.root);
          worstCalls = Math.max(worstCalls, calls);
          assert.ok(calls <= 20, `${bossId} s${stage} ${phase} ${attack} uses ${calls} calls`);
          const visible = visibleMeshes(view.root);
          const triangles = triangleCount(visible);
          assert.ok(triangles < 6000,
            `${bossId} s${stage} ${phase} ${attack} uses ${triangles} triangles`);
        }
      }
    }
  }
  assert.ok(worstCalls > 0);
  view.dispose();
  context.dispose();
});
