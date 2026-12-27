import test from 'node:test';
import assert from 'node:assert/strict';

import { getArena } from '../../../src/arenas/index.js';
import { createRenderer } from '../../../src/render/index.js';
import { bossState } from '../boss/helpers.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import {
  countDrawCalls, countShadowDrawCalls, countTotalCalls,
} from '../helpers/draw-calls.js';
import {
  cloneState, makeConfig, makeState,
} from '../helpers/fixtures.js';

function withEverything(state, arena, events) {
  const kinds = ['barrel', 'crystal', 'mine'];
  for (let i = 0; i < 24; i++) {
    state.props.push({
      id: 3000 + i,
      kind: kinds[i % kinds.length],
      pos: { x: -11 + (i % 8) * 3, y: 0, z: -11 + Math.floor(i / 8) * 4 },
      status: i % 2 === 0 ? 'armed' : 'primed',
      ticks: i % 2 === 0 ? 0 : 5,
    });
  }
  state.boss = bossState({
    bossId: 'overwick',
    pos: { x: 0, y: 0, z: 0 },
    phase: 'telegraph',
    attack: 'slam',
    phaseTicks: 10,
    targetPos: null,
  });
  for (let i = 0; i < 24; i++) {
    events.push({
      type: 'drop_warned', tick: state.tick, pos: { x: -8 + i, y: 0, z: 2 }, ticks: 60,
    });
  }
  return state;
}

function measured(arena, state, events) {
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  renderer.render({ prev: null, curr: state, alpha: 1, events, dtMs: 16 });
  const result = {
    normal: countDrawCalls(renderer.scene),
    shadow: countShadowDrawCalls(renderer.scene),
    total: countTotalCalls(renderer.scene),
    renderer,
  };
  return result;
}

function meshCount(root) {
  let count = 0;
  root.traverse((node) => { if (node.isMesh) count += 1; });
  return count;
}

test('32 props, 24 markers, a boss marking and Wickwell add at most 6 draw calls', () => {
  const arena = getArena('wickwell');
  const config = makeConfig(arena);
  const baseState = makeState(config);
  baseState.tick = 100;
  baseState.boss = bossState({
    bossId: 'overwick', pos: { x: 0, y: 0, z: 0 },
    phase: 'telegraph', attack: 'slam', phaseTicks: 10, targetPos: null,
  });
  const base = measured(arena, baseState, []);
  const events = [];
  const fullState = withEverything(cloneState(baseState), arena, events);
  const full = measured(arena, fullState, events);

  const hazardsStage = full.renderer.scene.getObjectByName('hazards:stage');
  assert.ok(hazardsStage, 'hazards stage exists');
  const markerBatch = hazardsStage.getObjectByName('hazards:dropMarkers');
  assert.ok(markerBatch && markerBatch.visible && markerBatch.count === 24,
    '24 markers are visible at once');
  const propBatches = [];
  full.renderer.views.find((view) => view.root.userData.view === 'destruction').root
    .traverse((node) => {
      if (node.isMesh && node.userData?.type === 'propBatch' && node.visible) {
        propBatches.push(node);
      }
    });
  assert.ok(propBatches.length > 0, 'all 32 props are visible through the pool');
  assert.ok(full.normal - base.normal <= 6,
    `normal draw calls grew by ${full.normal - base.normal}`);
  assert.ok(full.total - base.total <= 6,
    `total draw calls grew by ${full.total - base.total}`);
  assert.ok(full.shadow - base.shadow <= 6,
    `shadow draw calls grew by ${full.shadow - base.shadow}`);
  base.renderer.dispose();
  full.renderer.dispose();
  assert.deepEqual(base.renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.deepEqual(full.renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('600 updates create no geometry, material or mesh and dispose leaves nothing', () => {
  const arena = getArena('wickwell');
  const config = makeConfig(arena);
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);

  let prev = makeState(config);
  prev.tick = 100;
  prev.boss = bossState({
    bossId: 'overwick', pos: { x: 0, y: 0, z: 0 },
    phase: 'telegraph', attack: 'spin', phaseTicks: 0, targetPos: null,
  });
  const kinds = ['barrel', 'crystal', 'mine'];
  for (let i = 0; i < 24; i++) {
    prev.props.push({
      id: 4000 + i, kind: kinds[i % 3],
      pos: { x: -12 + (i % 8) * 3, y: 0, z: -10 + Math.floor(i / 8) * 4 },
      status: 'armed', ticks: 0,
    });
  }
  renderer.render({
    prev: null,
    curr: prev,
    alpha: 1,
    events: [
      { type: 'drop_warned', tick: 100, pos: { x: 1, y: 0, z: 1 }, ticks: 40 },
      { type: 'drop_warned', tick: 100, pos: { x: -3, y: 0, z: 2 }, ticks: 40 },
    ],
    dtMs: 16,
  });
  const warmCounts = renderer.tracker.counts();
  const warmMeshes = meshCount(renderer.scene);
  assert.ok(warmCounts.geometries > 0 && warmCounts.materials > 0 && warmCounts.textures > 0);
  const destructionRoot = renderer.views.find(
    (view) => view.root.userData.view === 'destruction',
  ).root;
  let activePropBatches = 0;
  destructionRoot.traverse((node) => {
    if (node.isMesh && node.userData?.type === 'propBatch' && node.visible) {
      activePropBatches += 1;
    }
  });
  assert.ok(activePropBatches > 0, 'warm frame draws the spawned props');
  const warmMarkers = renderer.scene.getObjectByName('hazards:stage')
    ?.getObjectByName('hazards:dropMarkers');
  assert.ok(warmMarkers && warmMarkers.visible && warmMarkers.count === 2,
    'warm frame draws the drop markers');

  for (let frame = 0; frame < 600; frame++) {
    const curr = cloneState(prev);
    curr.tick = prev.tick + 1;
    const phaseTicks = frame % 70;
    const inAttack = phaseTicks >= 50;
    curr.boss = bossState({
      bossId: 'overwick',
      pos: {
        x: (frame % 120 < 60) ? 0 : 4,
        y: 0,
        z: (frame % 120 < 60) ? 0 : -3,
      },
      phase: inAttack ? 'attack' : 'telegraph',
      attack: 'spin',
      phaseTicks: inAttack ? phaseTicks - 50 : phaseTicks,
      targetPos: null,
    });
    const prop = curr.props[3 + (frame % 24)];
    prop.status = frame % 5 === 0 ? 'primed' : 'armed';
    if (frame % 25 === 0) {
      prop.kind = kinds[(frame / 25 + 1) % 3 | 0];
      prop.pos = { x: -10 + (frame % 7), y: 0, z: -8 + (frame % 5) };
    }
    const events = frame % 37 === 0 ? [{
      type: 'drop_warned',
      tick: curr.tick,
      pos: { x: (frame % 9) - 4, y: 0, z: 3 },
      ticks: 30,
    }] : [];
    renderer.render({
      prev, curr, alpha: (frame % 10) / 10, events, dtMs: 16,
    });
    assert.deepEqual(renderer.tracker.counts(), warmCounts, `resources changed at frame ${frame}`);
    assert.equal(meshCount(renderer.scene), warmMeshes, `mesh count changed at frame ${frame}`);
    prev = curr;
  }
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});
