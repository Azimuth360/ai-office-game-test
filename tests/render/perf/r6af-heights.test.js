// OPUS PACK (R6AF). Markings at the right height, and a spin that ends where it began.
import test from 'node:test';
import assert from 'node:assert/strict';

import { getArena } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { createBossView } from '../../../src/render/views/boss.js';
import { createHazardsView } from '../../../src/render/views/hazards.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import { bossState, visibleMeshes, worldVertices } from '../boss/helpers.js';
import { cloneState, makeConfig, makeState, makeViewContext } from '../helpers/fixtures.js';

const arena = getArena('clockloft'); // belts from z 1 to 2 at height 0, a deck at height 1.5 from z -8 to -4

function withView(create, run) {
  const context = makeViewContext();
  context.shadows.loadArena(arena);
  const view = create(context.ctx);
  view.load(arena, THEMES.graybox);
  const state = makeState(makeConfig(arena));
  state.tick = 100;
  run(view, state, context);
  view.dispose();
  context.dispose();
}

test('wax is marked on the floor of its target, not on the floor of the boss', () => {
  withView(createBossView, (view, state) => {
    for (const [bossY, targetPos] of [[0, { x: 0, y: 1.5, z: -5.5 }], [1.5, { x: 8, y: 0, z: 0 }]]) {
      state.boss = bossState({
        bossId: 'grandwick', pos: { x: 0, y: bossY, z: 0 },
        phase: 'telegraph', attack: 'waxSpit', phaseTicks: 10, targetPos,
      });
      view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5 });
      const puddle = visibleMeshes(view.root).filter((mesh) => mesh.userData?.part === 'puddle');
      assert.equal(puddle.length, 1);
      const lowest = Math.min(...worldVertices(puddle).map((vertex) => vertex.y));
      const middle = worldVertices(puddle).filter((v) => Math.hypot(v.x - targetPos.x, v.z - targetPos.z) < 0.1);
      assert.ok(middle.length > 0);
      for (const vertex of middle) assert.ok(Math.abs(vertex.y - targetPos.y - 0.03) < 1e-6, `fill at ${vertex.y}`);
      assert.ok(lowest > targetPos.y - 0.75);
    }
  });
});

test('the marker of a falling bomb lies on top of a belt that would cover it', () => {
  withView(createHazardsView, (view, state, context) => {
    const drop = (x, y, z) => ({ type: 'drop_warned', tick: 100, pos: { x, y, z }, ticks: 60 });
    const events = [
      drop(0, 0, 1.5), // on the belt
      drop(0, 0, 0), // between two belts: the outer ring reaches them
      drop(0, 0, 5), // clear of every belt
      drop(0, 1.5, 7), // on an upper belt
      drop(0, 3, 1.5), // far above a belt
    ];
    view.update({ prev: null, curr: state, alpha: 1, events, dtMs: 16 });
    const stage = context.scene.getObjectByName('hazards:stage');
    for (const name of ['hazards:dropMarkers', 'hazards:dropMarkerRings']) {
      const { array } = stage.getObjectByName(name).instanceMatrix;
      const heights = events.map((_, i) => Math.round(array[i * 16 + 13] * 1000) / 1000);
      assert.deepEqual(heights, [0.13, 0.13, 0.03, 1.63, 3.03], name);
    }
  });
});

test('an event of the last round, delivered in the first frame of the next one, leaves no marker', () => {
  withView(createHazardsView, (view, state, context) => {
    const old = cloneState(state);
    old.tick = 3000;
    view.update({ prev: null, curr: old, alpha: 1, events: [], dtMs: 16 });
    state.tick = 1;
    const event = { type: 'drop_warned', tick: 3001, pos: { x: 0, y: 0, z: 5 }, ticks: 60 };
    view.update({ prev: old, curr: state, alpha: 1, events: [event], dtMs: 16 });
    assert.equal(context.scene.getObjectByName('hazards:dropMarkers').count, 0);
  });
});

test('the spin of every boss is one whole turn: no jump when the hunt goes on', () => {
  for (const [bossId, def] of Object.entries(bosses)) {
    const spin = def.attacks.find((attack) => attack.kind === 'spin');
    if (!spin) continue;
    withView(createBossView, (view, state) => {
      const turn = (phase, attack, phaseTicks) => {
        state.boss = bossState({ bossId, phase, attack, phaseTicks, facing: { x: 0, z: 1 } });
        view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5 });
        return view.root.getObjectByName(`boss:${bossId}:pivot`).rotation.y;
      };
      const jump = turn('attack', 'spin', spin.activeTicks) - turn('hunt', null, 0);
      const step = Math.abs(Math.atan2(Math.sin(jump), Math.cos(jump)));
      assert.ok(step < Math.PI / 10, `${bossId} jumps by ${step} rad`);
      assert.ok(turn('attack', 'spin', 40) > turn('attack', 'spin', 20) + 1, `${bossId} turns during the whole attack`);
    });
  }
});
