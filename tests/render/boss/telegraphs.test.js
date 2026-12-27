import test from 'node:test';
import assert from 'node:assert/strict';

import { BOSS } from '../../../src/contracts/constants.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import {
  TELEGRAPH_RADII, createTelegraphSet, telegraphRadius,
} from '../../../src/art/bosses/telegraphs.js';
import {
  bossState, createBossHarness, visibleMeshes, visibleWorldVertices,
  worldVertices,
} from './helpers.js';

const BOSS_IDS = ['overwick', 'kilnmaw', 'grandwick'];
const ATTACKS = ['slam', 'waxSpit', 'spin'];

function telegraphMeshes(root) {
  return visibleMeshes(root).filter((mesh) => mesh.userData?.type === 'bossTelegraph');
}

function decalCenter(attack, boss) {
  if (attack === 'waxSpit') return { x: boss.targetPos.x, z: boss.targetPos.z };
  return { x: boss.pos.x, z: boss.pos.z };
}

function maxRadial(attack, boss, harness) {
  const vertices = visibleWorldVertices(harness.view.root)
    .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph');
  const center = decalCenter(attack, boss);
  let max = 0;
  for (const vertex of vertices) {
    max = Math.max(max, Math.hypot(vertex.x - center.x, vertex.z - center.z));
  }
  return max;
}

test('the frozen telegraph table matches every BossDef attack radius', () => {
  assert.equal(Object.isFrozen(TELEGRAPH_RADII), true);
  assert.deepEqual(Object.keys(TELEGRAPH_RADII).sort(), [...ATTACKS].sort());
  for (const def of Object.values(bosses)) {
    for (const attack of def.attacks) {
      assert.equal(TELEGRAPH_RADII[attack.kind], attack.radius, `${def.id}.${attack.kind}`);
      assert.equal(telegraphRadius(attack.kind), attack.radius);
    }
  }
  assert.equal(telegraphRadius('none'), null);
});

test('telegraph radii match BossDef at the first and last telegraph tick and during attack', () => {
  const harness = createBossHarness({ reducedMotion: false });
  const target = { x: 2, y: 0, z: -1 };
  for (const bossId of BOSS_IDS) {
    for (const attack of ATTACKS) {
      const ticks = BOSS.telegraphTicks[attack];
      for (const phaseTicks of [0, ticks - 1, ticks]) {
        const boss = bossState({
          bossId, phase: 'telegraph', attack, phaseTicks,
          targetPos: attack === 'waxSpit' ? target : null,
        });
        harness.draw(boss);
        const radius = maxRadial(attack, boss, harness);
        const expected = TELEGRAPH_RADII[attack];
        assert.ok(Math.abs(radius - expected) < 1e-4,
          `${bossId} ${attack} tick ${phaseTicks}: ${radius} != ${expected}`);
      }
      const boss = bossState({
        bossId, phase: 'attack', attack, phaseTicks: 5,
        targetPos: attack === 'waxSpit' ? target : null,
      });
      harness.draw(boss);
      const radius = maxRadial(attack, boss, harness);
      assert.ok(Math.abs(radius - TELEGRAPH_RADII[attack]) < 1e-4,
        `${bossId} ${attack} attack keeps full radius`);
    }
  }
  harness.view.dispose();
  harness.context.dispose();
});

test('every telegraph shows a closed outline at the full radius from its first tick', () => {
  const harness = createBossHarness({ reducedMotion: false });
  for (const bossId of BOSS_IDS) {
    for (const attack of ATTACKS) {
      const boss = bossState({
        bossId, phase: 'telegraph', attack, phaseTicks: 0,
        targetPos: attack === 'waxSpit' ? { x: 2, y: 0, z: -1 } : null,
      });
      harness.draw(boss);
      const center = decalCenter(attack, boss);
      const angles = visibleWorldVertices(harness.view.root)
        .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph')
        .map((vertex) => ({ x: vertex.x - center.x, z: vertex.z - center.z }))
        .filter(({ x, z }) => Math.abs(Math.hypot(x, z) - TELEGRAPH_RADII[attack]) < 1e-3)
        .map(({ x, z }) => Math.atan2(z, x))
        .sort((a, b) => a - b);
      assert.ok(angles.length > 0, `${bossId} ${attack} reaches its radius`);
      let gap = angles[0] + Math.PI * 2 - angles.at(-1);
      for (let i = 1; i < angles.length; i++) gap = Math.max(gap, angles[i] - angles[i - 1]);
      assert.ok(gap <= Math.PI / 18 + 1e-3, `${bossId} ${attack} outline gap ${gap}`);
    }
  }
  harness.view.dispose();
  harness.context.dispose();
});

test('waxSpit with no target draws nothing, and decals sit 0.03 m above the floor without depth writes or shadows', () => {
  const harness = createBossHarness({ reducedMotion: false });
  harness.draw(bossState({
    bossId: 'overwick', phase: 'telegraph', attack: 'waxSpit', phaseTicks: 10, targetPos: null,
  }));
  assert.equal(telegraphMeshes(harness.view.root).length, 0);
  harness.draw(bossState({
    bossId: 'overwick', phase: 'attack', attack: 'waxSpit', phaseTicks: 3, targetPos: null,
  }));
  assert.equal(telegraphMeshes(harness.view.root).length, 0);

  const target = { x: 2.5, y: 1.2, z: -3.5 };
  const boss = bossState({
    bossId: 'overwick', pos: { x: 0, y: 1.2, z: 0 },
    phase: 'telegraph', attack: 'waxSpit', phaseTicks: 10, targetPos: target,
  });
  harness.draw(boss);
  const meshes = telegraphMeshes(harness.view.root);
  assert.ok(meshes.length > 0);
  for (const mesh of meshes) {
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.receiveShadow, false);
    assert.equal(mesh.material.depthWrite, false);
    for (const vertex of worldVertices([mesh])) {
      assert.ok(Math.abs(vertex.y - (target.y + 0.03)) < 1e-6, `decal y ${vertex.y}`);
    }
  }
  harness.draw(bossState({
    bossId: 'kilnmaw', pos: { x: 1, y: 0.7, z: -1 },
    phase: 'telegraph', attack: 'slam', phaseTicks: 10, targetPos: null,
  }));
  for (const mesh of telegraphMeshes(harness.view.root)) {
    for (const vertex of worldVertices([mesh])) {
      assert.ok(Math.abs(vertex.y - (0.7 + 0.03)) < 1e-6, `slam decal y ${vertex.y}`);
    }
  }
  harness.view.dispose();
  harness.context.dispose();
});

test('the three telegraph shapes are geometrically different', () => {
  const harness = createBossHarness({ reducedMotion: true });
  const signatures = {};
  for (const attack of ATTACKS) {
    const target = { x: 1, y: 0, z: -2 };
    harness.draw(bossState({
      bossId: 'overwick', phase: 'telegraph', attack, phaseTicks: 0,
      targetPos: attack === 'waxSpit' ? target : null,
    }));
    const vertices = visibleWorldVertices(harness.view.root)
      .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph');
    const center = attack === 'waxSpit' ? target : { x: 0, z: 0 };
    const radius = TELEGRAPH_RADII[attack];
    signatures[attack] = vertices
      .map((vertex) => [
        Math.round(((vertex.x - center.x) / radius) * 100),
        Math.round(((vertex.z - center.z) / radius) * 100),
      ])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }
  assert.notDeepEqual(signatures.slam, signatures.waxSpit);
  assert.notDeepEqual(signatures.slam, signatures.spin);
  assert.notDeepEqual(signatures.waxSpit, signatures.spin);
  harness.view.dispose();
  harness.context.dispose();
});

test('reduced motion removes bubbling and swirl rotation but keeps slam growth', () => {
  const target = { x: 2, y: 0, z: -1 };
  const still = createBossHarness({ reducedMotion: true });
  const moving = createBossHarness({ reducedMotion: false });

  const spinBoss0 = bossState({
    bossId: 'overwick', phase: 'telegraph', attack: 'spin', phaseTicks: 0,
  });
  const spinBoss1 = bossState({
    bossId: 'overwick', phase: 'telegraph', attack: 'spin', phaseTicks: 20,
  });
  still.draw(spinBoss0);
  const stillA = visibleWorldVertices(still.view.root)
    .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph')
    .map((vertex) => [vertex.x, vertex.z]);
  still.draw(spinBoss1);
  const stillB = visibleWorldVertices(still.view.root)
    .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph')
    .map((vertex) => [vertex.x, vertex.z]);
  assert.deepEqual(stillB, stillA, 'reduced motion spin does not swirl');
  moving.draw(spinBoss0);
  const movingA = visibleWorldVertices(moving.view.root)
    .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph')
    .map((vertex) => [vertex.x, vertex.z]);
  moving.draw(spinBoss1);
  const movingB = visibleWorldVertices(moving.view.root)
    .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph')
    .map((vertex) => [vertex.x, vertex.z]);
  assert.notDeepEqual(movingB, movingA, 'normal spin swirls');

  const waxBoss0 = bossState({
    bossId: 'overwick', phase: 'telegraph', attack: 'waxSpit', phaseTicks: 0, targetPos: target,
  });
  const waxBoss1 = bossState({
    bossId: 'overwick', phase: 'telegraph', attack: 'waxSpit', phaseTicks: 20, targetPos: target,
  });
  still.draw(waxBoss0);
  const waxStillA = visibleWorldVertices(still.view.root)
    .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph')
    .map((vertex) => [vertex.x, vertex.z]);
  still.draw(waxBoss1);
  const waxStillB = visibleWorldVertices(still.view.root)
    .filter((vertex) => vertex.mesh.userData?.type === 'bossTelegraph')
    .map((vertex) => [vertex.x, vertex.z]);
  assert.deepEqual(waxStillB, waxStillA, 'reduced motion puddle does not bubble');

  const slamBoss0 = bossState({
    bossId: 'overwick', phase: 'telegraph', attack: 'slam', phaseTicks: 0,
  });
  const slamBoss1 = bossState({
    bossId: 'overwick', phase: 'telegraph', attack: 'slam', phaseTicks: 30,
  });
  still.draw(slamBoss0);
  const growA = visibleMeshes(still.view.root)
    .find((mesh) => mesh.userData?.part === 'slamGrow').scale.x;
  still.draw(slamBoss1);
  const growB = visibleMeshes(still.view.root)
    .find((mesh) => mesh.userData?.part === 'slamGrow').scale.x;
  assert.ok(growB > growA, 'slam growth still animates under reduced motion');
  assert.ok(Math.abs(maxRadial('slam', slamBoss1, still) - TELEGRAPH_RADII.slam) < 1e-4);

  still.view.dispose();
  still.context.dispose();
  moving.view.dispose();
  moving.context.dispose();
});
