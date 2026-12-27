import test from 'node:test';
import assert from 'node:assert/strict';

import { COVER, ENUMS } from '../../../src/contracts/constants.js';
import { solidBoxAt } from '../../../src/contracts/types.js';
import { topplePose, COVER_LOOK } from '../../../src/art/cover.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import { THEMES } from '../../../src/art/themes.js';
import {
  cloneState, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { boxFromDef, transformedBox, solidState } from './utils.js';

const SQUARE = {
  id: 41, kind: 'pillar',
  min: { x: -1, y: 0.4, z: -1 }, max: { x: 1, y: 3.7, z: 1 },
};
const WIDE = {
  id: 42, kind: 'pillar',
  min: { x: -2.5, y: 0.4, z: -0.7 }, max: { x: 2.5, y: 3.7, z: 0.7 },
};

function assertBoxClose(actual, expected, label, epsilon = 1e-8) {
  for (const corner of ['min', 'max']) {
    for (const axis of ['x', 'y', 'z']) {
      assert.ok(
        Math.abs(actual[corner][axis] - expected[corner][axis]) <= epsilon,
        `${label} ${corner}.${axis}: ${actual[corner][axis]} vs ${expected[corner][axis]}`,
      );
    }
  }
}

test('topple pose at t = 1 equals solidBoxAt in all 4 directions for square and wide pillars', () => {
  for (const [label, def] of [['square', SQUARE], ['wide', WIDE]]) {
    for (const toppleDir of ENUMS.Cardinal) {
      const pose = topplePose(def, { stage: 'warning', toppleDir, ticks: 0 }, 0);
      assert.equal(pose.t, 1, `${label} ${toppleDir} t`);
      assert.ok(Math.abs(pose.angle - Math.PI / 2) < 1e-12, `${label} ${toppleDir} angle`);
      const target = solidBoxAt(def, { stage: 'toppled', toppleDir });
      assert.ok(target, `${label} ${toppleDir} target box`);
      assert.equal(pose.length, Math.min(def.max.y - def.min.y, COVER.toppledMaxLength));
      assert.ok(Math.abs(pose.thickness - COVER.toppledHeight) < 1e-12);
      const aabb = transformedBox(pose);
      assertBoxClose(aabb, target, `${label} ${toppleDir}`);
      for (const axis of ['x', 'y', 'z']) {
        const expected = target.max[axis] - target.min[axis];
        const got = Math.abs(aabb.max[axis] - aabb.min[axis]);
        assert.ok(Math.abs(got - expected) < 1e-8, `${label} ${toppleDir} extent ${axis}`);
      }
    }
  }
});

test('topple pose at t = 0 is the standing pillar, and intermediate u grows with t squared', () => {
  for (const def of [SQUARE, WIDE]) {
    for (const toppleDir of ENUMS.Cardinal) {
      const upright = topplePose(def, { stage: 'warning', toppleDir, ticks: COVER.toppleTicks }, 0);
      assert.equal(upright.t, 0);
      assertBoxClose(transformedBox(upright), boxFromDef(def), `upright ${toppleDir}`);

      const half = topplePose(def, { stage: 'warning', toppleDir, ticks: COVER.toppleTicks / 2 }, 0);
      assert.ok(Math.abs(half.t - 0.5) < 1e-12);
      assert.ok(Math.abs(half.u - 0.25) < 1e-12);
      assert.ok(Math.abs(half.angle - (Math.PI / 2) * 0.25) < 1e-12);
    }
  }
});

test('the destruction view draws a warning pillar using the topple pose and floor outline', () => {
  const base = makeArena();
  const arena = makeArena({
    solids: [...base.solids, { ...SQUARE, destructible: true, coverClass: 'heavy', maxHp: 2, toppleable: true }],
  });
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEMES.graybox);
  const current = makeState(config);
  current.tick = 50;
  current.solids = current.solids.map((s) => (s.id === SQUARE.id
    ? solidState(SQUARE.id, 'warning', { toppleDir: '+z', ticks: 0, hp: 1 })
    : s));
  view.update({ prev: cloneState(current), curr: current, alpha: 0, events: [], dtMs: 0 });

  const mesh = view.root.getObjectByName(`destructible:${SQUARE.id}`);
  assert.ok(mesh && mesh.visible);
  assert.equal(mesh.userData.toppled, false);
  const target = solidBoxAt(SQUARE, { stage: 'toppled', toppleDir: '+z' });
  const pose = {
    x: mesh.position.x, y: mesh.position.y, z: mesh.position.z,
    rotationX: mesh.rotation.x, rotationY: mesh.rotation.y, rotationZ: mesh.rotation.z,
    scaleX: mesh.scale.x, scaleY: mesh.scale.y, scaleZ: mesh.scale.z,
  };
  assertBoxClose(transformedBox(pose), target, 'view pose');

  const outline = view.root.children.find((node) => node.userData?.batch === 'toppleOutlines');
  assert.ok(outline && outline.visible && outline.count === 1, 'falling pillar shows floor outline');
  assert.equal(COVER_LOOK.shakeAmplitude, 0.05);
  // A falling pillar never shakes, whether reduced motion is on or off.
  const normal = mesh.position.clone();
  view.setReducedMotion(true);
  view.update({ prev: cloneState(current), curr: current, alpha: 0, events: [], dtMs: 0 });
  assert.ok(mesh.position.distanceTo(normal) < 1e-12, 'falling pillar position ignores shake');
  view.dispose();
  context.dispose();
});
