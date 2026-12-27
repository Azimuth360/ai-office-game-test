import test from 'node:test';
import assert from 'node:assert/strict';

import { BOSS } from '../../../src/contracts/constants.js';
import { buildBoss } from '../../../src/art/bosses/index.js';
import { OVERWICK_STAGE_HEIGHTS } from '../../../src/art/bosses/overwick.js';
import {
  bossState, createBossHarness, silhouetteEdges, silhouetteWidths,
  triangleCount, visibleMeshes, visibleWorldVertices, worldVertices,
} from './helpers.js';

const BOSS_IDS = ['overwick', 'kilnmaw', 'grandwick'];
const EXCEPTION_PARTS = new Set(['hoverCap', 'flame', 'flameA', 'flameB', 'beam']);

/** Draws a reduced-motion hunt state at the origin and returns its vertices. */
function huntVertices(harness, bossId, stage) {
  harness.draw(bossState({
    bossId, stage, phase: 'hunt', phaseTicks: 0, vel: { x: 0, y: 0, z: 0 },
  }));
  return visibleWorldVertices(harness.view.root);
}

test('nine hunt models have distinct stage and boss outlines', () => {
  const harness = createBossHarness({ reducedMotion: true });
  const signatures = new Map();
  for (const bossId of BOSS_IDS) {
    for (let stage = 1; stage <= 3; stage++) {
      const vertices = huntVertices(harness, bossId, stage);
      const front = silhouetteWidths(vertices, 'x');
      const side = silhouetteWidths(vertices, 'z');
      signatures.set(`${bossId}:${stage}`, { front, side });
      assert.ok(front.some((width) => width > 0), `${bossId} stage ${stage} front outline`);
      assert.ok(side.some((width) => width > 0), `${bossId} stage ${stage} side outline`);
    }
  }

  for (const bossId of BOSS_IDS) {
    for (let a = 1; a <= 3; a++) {
      for (let b = a + 1; b <= 3; b++) {
        const left = signatures.get(`${bossId}:${a}`);
        const right = signatures.get(`${bossId}:${b}`);
        assert.ok(
          JSON.stringify(left.front) !== JSON.stringify(right.front)
            || JSON.stringify(left.side) !== JSON.stringify(right.side),
          `${bossId} stages ${a} and ${b} must have different outlines`,
        );
      }
    }
  }
  for (let stage = 1; stage <= 3; stage++) {
    for (let i = 0; i < BOSS_IDS.length; i++) {
      for (let j = i + 1; j < BOSS_IDS.length; j++) {
        const left = signatures.get(`${BOSS_IDS[i]}:${stage}`);
        const right = signatures.get(`${BOSS_IDS[j]}:${stage}`);
        assert.ok(
          JSON.stringify(left.front) !== JSON.stringify(right.front)
            || JSON.stringify(left.side) !== JSON.stringify(right.side),
          `${BOSS_IDS[i]} and ${BOSS_IDS[j]} stage ${stage} must differ`,
        );
      }
    }
  }
  const all = [...signatures.values()].map(({ front, side }) => JSON.stringify({ front, side }));
  assert.equal(new Set(all).size, 9, 'all nine boss/stage outlines are distinct');
  harness.view.dispose();
  harness.context.dispose();
});

test('hunt models stay above the floor and inside the boss radius; Overwick heights match', () => {
  const harness = createBossHarness({ reducedMotion: true });
  for (const bossId of BOSS_IDS) {
    for (let stage = 1; stage <= 3; stage++) {
      const vertices = huntVertices(harness, bossId, stage);
      let maxY = -Infinity;
      let minY = Infinity;
      let maxRadius = 0;
      for (const vertex of vertices) {
        assert.ok(Number.isFinite(vertex.x + vertex.y + vertex.z), `${bossId} finite vertex`);
        maxY = Math.max(maxY, vertex.y);
        minY = Math.min(minY, vertex.y);
        maxRadius = Math.max(maxRadius, Math.hypot(vertex.x, vertex.z));
      }
      assert.ok(minY >= 0, `${bossId} stage ${stage} under floor: ${minY}`);
      assert.ok(maxRadius <= BOSS.radius + 1e-6, `${bossId} stage ${stage} radius ${maxRadius}`);
      if (bossId === 'overwick') {
        assert.ok(Math.abs(maxY - OVERWICK_STAGE_HEIGHTS[stage - 1]) < 1e-6,
          `overwick stage ${stage} height ${maxY}`);
      }
    }
  }
  harness.view.dispose();
  harness.context.dispose();
});

test('exposed silhouettes differ from hunt from front, back and both sides', () => {
  const harness = createBossHarness({ reducedMotion: true });
  const directions = [
    ['front', 'x', 1], ['back', 'x', -1], ['left', 'z', 1], ['right', 'z', -1],
  ];
  for (const bossId of BOSS_IDS) {
    for (let stage = 1; stage <= 3; stage++) {
      const hunt = huntVertices(harness, bossId, stage);
      harness.draw(bossState({ bossId, stage, phase: 'exposed', phaseTicks: 0 }));
      const exposed = visibleWorldVertices(harness.view.root);
      for (const [label, axis, sign] of directions) {
        const before = silhouetteEdges(hunt, axis, sign);
        const after = silhouetteEdges(exposed, axis, sign);
        assert.notDeepEqual(after, before,
          `${bossId} stage ${stage} exposed must differ from ${label}`);
      }
      // All vertices stay above the floor; only the cap, flame and beam may
      // pass the 1.6 m body radius.
      for (const vertex of exposed) {
        assert.ok(Number.isFinite(vertex.x + vertex.y + vertex.z));
        assert.ok(vertex.y >= -1e-9, `${bossId} exposed vertex under floor: ${vertex.y}`);
      }
      for (const mesh of visibleMeshes(harness.view.root)) {
        if (mesh.userData?.type !== 'bossPart') continue;
        const part = mesh.userData?.part;
        if (EXCEPTION_PARTS.has(part)) continue;
        for (const vertex of worldVertices([mesh])) {
          assert.ok(Math.hypot(vertex.x, vertex.z) <= BOSS.radius + 1e-6,
            `${bossId} exposed ${part} passes radius`);
        }
      }
    }
  }
  harness.view.dispose();
  harness.context.dispose();
});

test('each boss has a +Z face with open and closed eye shapes', () => {
  const harness = createBossHarness({ reducedMotion: true });
  for (const bossId of BOSS_IDS) {
    harness.draw(bossState({ bossId, stage: 1, phase: 'hunt' }));
    const open = visibleMeshes(harness.view.root).filter((mesh) => mesh.userData?.part === 'eyeOpen');
    assert.ok(open.length >= 1, `${bossId} has open eyes`);
    const openVertices = worldVertices(open);
    const meanZ = openVertices.reduce((sum, vertex) => sum + vertex.z, 0) / openVertices.length;
    assert.ok(meanZ > 0.2, `${bossId} eyes sit on +Z`);

    harness.draw(bossState({ bossId, stage: 1, phase: 'sleep' }));
    const closed = visibleMeshes(harness.view.root).filter((mesh) => mesh.userData?.part === 'eyeClosed');
    assert.ok(closed.length >= 1, `${bossId} has closed eyes in sleep`);
    const closedOpen = visibleMeshes(harness.view.root)
      .filter((mesh) => mesh.userData?.part === 'eyeOpen');
    assert.equal(closedOpen.length, 0, `${bossId} open eyes hide in sleep`);
  }
  harness.view.dispose();
  harness.context.dispose();
});

test('boss models stay under 6,000 triangles', () => {
  for (const bossId of BOSS_IDS) {
    const model = buildBoss(bossId);
    const meshes = [];
    model.root.traverse((node) => { if (node.isMesh) meshes.push(node); });
    const total = triangleCount(meshes);
    assert.ok(total < 6000, `${bossId} uses ${total} triangles`);
  }
});
