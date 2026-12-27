import test from 'node:test';
import assert from 'node:assert/strict';

import { createDestructionView } from '../../../src/render/views/destruction.js';
import { createHazardsView as createHazards } from '../../../src/render/views/hazards.js';
import { createPickupsView as createPickups } from '../../../src/render/views/pickups.js';
import { createRingView as createRing } from '../../../src/render/views/ring.js';
import { THEMES } from '../../../src/art/themes.js';
import {
  box, cloneState, makeArena, makeBlastEvent, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import {
  collectVisible, lookSignature, solidState, stageOf, viewSnapshot,
} from './utils.js';

const THEME = THEMES.graybox;
const PICKUP_KINDS = ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack', 'hex'];

function hazards() {
  return [
    {
      id: 1, kind: 'conveyor', min: { x: -14, y: 0, z: -12 }, max: { x: -8, y: 0.5, z: -9 },
      dir: { x: 1, y: 0, z: 0 }, power: 1, periodTicks: 0, activeTicks: 0,
    },
    {
      id: 2, kind: 'bouncePad', min: { x: -4, y: 0, z: -12 }, max: { x: -1, y: 0.4, z: -9 },
      dir: { x: 0, y: 1, z: 0 }, power: 1, periodTicks: 100, activeTicks: 40,
    },
    {
      id: 3, kind: 'lava', min: { x: 1, y: 0, z: -12 }, max: { x: 4, y: 0.3, z: -9 },
      dir: { x: 0, y: 1, z: 0 }, power: 1, periodTicks: 100, activeTicks: 40,
    },
    {
      id: 4, kind: 'tide', min: { x: 7, y: 0, z: -12 }, max: { x: 11, y: 1.5, z: -8 },
      dir: { x: 0, y: 1, z: 0 }, power: 1, periodTicks: 100, activeTicks: 40,
    },
    {
      id: 5, kind: 'gust', min: { x: -10, y: 1, z: 6 }, max: { x: -4, y: 2.5, z: 9 },
      dir: { x: 1, y: 0, z: 0 }, power: 1, periodTicks: 100, activeTicks: 40,
    },
  ];
}

function singleHazard(def) {
  const arena = makeArena({ hazards: [def] });
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createHazards(context.ctx);
  view.load(arena, THEME);
  return { arena, config, context, view };
}

function stageView(context, view, arena, state, alpha = 1, dtMs = 0) {
  view.load(arena, THEME);
  view.update({ prev: null, curr: state, alpha, events: [], dtMs });
  return stageOf(context.scene, view.root.name) ?? view.root;
}

test('each hazard kind shows a different set of meshes or materials ignoring colour', () => {
  const expectedParts = {
    conveyor: ['conveyorBelt', 'conveyorChevrons'],
    bouncePad: ['bouncePad', 'bounceSpring'],
    lava: ['lavaSurface'],
    tide: ['tideWater', 'tideHighLine'],
    gust: ['gustStreaks'],
  };
  const signatures = new Map();
  for (const def of hazards()) {
    const { arena, context, view, config } = singleHazard(def);
    const state = makeState(config);
    state.tick = 10;
    const root = stageView(context, view, arena, state);
    const meshes = collectVisible(root);
    const parts = new Set(meshes.map((mesh) => mesh.userData?.part));
    for (const part of expectedParts[def.kind]) {
      assert.ok(parts.has(part), `${def.kind} draws ${part}`);
    }
    const signature = lookSignature(meshes);
    assert.ok(signature.length > 0);
    signatures.set(def.kind, signature);
    view.dispose();
    context.dispose();
  }
  assert.equal(new Set(signatures.values()).size, 5, 'all five hazards differ in shape/material');
});

test('hazards are active only inside their period window and animate accordingly', () => {
  const arena = makeArena({ hazards: hazards() });
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createHazards(context.ctx);
  view.load(arena, THEME);
  const stage = stageOf(context.scene, 'hazards');

  const stateAt = (tick) => {
    const state = makeState(config);
    state.tick = tick;
    return state;
  };
  view.update({ prev: null, curr: stateAt(10), alpha: 0, events: [], dtMs: 0 });
  const pad = stage.getObjectByName('hazard:2:pad');
  const lava = stage.getObjectByName('hazard:3:lava');
  const water = stage.getObjectByName('hazard:4:water');
  const sign = stage.getObjectByName('hazard:5:sign');
  const streaks = stage.getObjectByName('hazards:gustStreaks');
  const activePadY = pad.position.y;
  assert.equal(lava.material.name, 'hazard:lava:active');
  assert.equal(sign.visible, false);
  assert.ok(streaks.visible && streaks.count > 0, 'active gust shows streaks');
  assert.ok(water.scale.y > 0.1);

  view.update({ prev: null, curr: stateAt(30), alpha: 0, events: [], dtMs: 0 });
  const risingWater = water.scale.y;
  view.update({ prev: null, curr: stateAt(50), alpha: 0, events: [], dtMs: 0 });
  assert.ok(pad.position.y < activePadY - 0.05, 'inactive bounce pad is flat');
  assert.equal(lava.material.name, 'hazard:lava:idle');
  assert.equal(sign.visible, true, 'gust shows its sign before it starts');
  assert.ok(!streaks.visible || streaks.count === 0, 'inactive gust has no streaks');
  assert.ok(water.scale.y < risingWater, 'tide falls back while inactive');

  view.update({ prev: null, curr: stateAt(110), alpha: 0, events: [], dtMs: 0 });
  assert.ok(pad.position.y > activePadY - 1e-9, 'hazard repeats after its period');
  assert.equal(lava.material.name, 'hazard:lava:active');
  assert.equal(sign.visible, false);
  assert.ok(streaks.count > 0);
  view.dispose();
  context.dispose();
});

test('nine pickup kinds have nine different shapes and turn slowly unless reduced motion', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createPickups(context.ctx);
  view.load(arena, THEME);
  const signatures = new Map();
  for (let i = 0; i < PICKUP_KINDS.length; i++) {
    const kind = PICKUP_KINDS[i];
    const state = makeState(config);
    state.tick = 100;
    state.pickups = [{ id: 3000 + i, kind, pos: { x: 1, y: 0, z: 2 }, age: 0 }];
    view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
    const stage = stageOf(context.scene, 'pickups');
    const meshes = collectVisible(stage);
    const signature = lookSignature(meshes);
    assert.ok(signature.length > 0, `${kind} has visible meshes`);
    signatures.set(kind, signature);
    if (kind === 'hex') {
      assert.ok(meshes.some((mesh) => mesh.userData?.part === 'pickupRing'), 'hex has warning ring');
    } else {
      assert.ok(!meshes.some((mesh) => mesh.userData?.part === 'pickupRing'));
    }
  }
  assert.equal(new Set(signatures.values()).size, 9, 'all pickup kinds differ ignoring colour');

  const state = makeState(config);
  state.tick = 100;
  state.pickups = [{ id: 4000, kind: 'hex', pos: { x: 1, y: 0, z: 2 }, age: 0 }];
  view.setReducedMotion(false);
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  const batch = stageOf(context.scene, 'pickups').getObjectByName('pickups:hex');
  const matrixA = Array.from(batch.instanceMatrix.array.slice(0, 16));
  const ring = stageOf(context.scene, 'pickups').getObjectByName('pickups:hexWarningRing');
  const opacityA = ring.material.opacity;
  const later = cloneState(state);
  later.tick = 110;
  view.update({ prev: null, curr: later, alpha: 1, events: [], dtMs: 0 });
  const matrixB = Array.from(batch.instanceMatrix.array.slice(0, 16));
  assert.notDeepEqual(matrixA, matrixB, 'pickups turn over time');
  assert.notEqual(ring.material.opacity, opacityA, 'hex warning ring pulses');

  view.setReducedMotion(true);
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  const reducedA = Array.from(batch.instanceMatrix.array.slice(0, 16));
  const reducedOpacityA = ring.material.opacity;
  view.update({ prev: null, curr: later, alpha: 1, events: [], dtMs: 0 });
  assert.deepEqual(Array.from(batch.instanceMatrix.array.slice(0, 16)), reducedA,
    'reduced motion stops pickup spin');
  assert.equal(ring.material.opacity, reducedOpacityA, 'reduced motion stops hex flashing');
  view.dispose();
  context.dispose();
});

function maxLineRadius(geometry) {
  const position = geometry.getAttribute('position');
  let max = 0;
  for (let i = 0; i < position.count; i++) {
    max = Math.max(max, Math.hypot(position.getX(i), position.getZ(i)));
  }
  return max;
}

test('ring shows a see-through wall at radius and the next radius on the floor only while warning', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createRing(context.ctx);
  view.load(arena, THEME);
  const stage = stageOf(context.scene, 'ring');
  const state = makeState(config);
  state.tick = 100;

  state.ring = { phase: 'idle', step: 0, radius: 12, nextRadius: 12, ticksLeft: 0 };
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  assert.equal(collectVisible(stage).length, 0, 'nothing while idle');

  state.ring = { phase: 'warn', step: 1, radius: 10, nextRadius: 7.5, ticksLeft: 30 };
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  const wall = stage.getObjectByName('ring:wall');
  const floor = stage.getObjectByName('ring:floorLine');
  const warn = stage.getObjectByName('ring:warnLine');
  assert.ok(wall.visible && floor.visible && warn.visible);
  assert.equal(wall.material.transparent, true);
  assert.ok(wall.material.opacity < 0.5, 'wall is see-through');
  assert.ok(Math.abs(wall.scale.x - 10) < 1e-9);
  assert.ok(Math.abs(maxLineRadius(floor.geometry) - 10.12) < 1e-6, 'floor line vertices at radius');
  assert.ok(Math.abs(maxLineRadius(warn.geometry) - 7.62) < 1e-6, 'next radius drawn on the floor');

  state.ring = { phase: 'shrink', step: 1, radius: 7.5, nextRadius: 7.5, ticksLeft: 10 };
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  assert.ok(wall.visible && floor.visible);
  assert.equal(warn.visible, false);
  assert.ok(Math.abs(wall.scale.x - 7.5) < 1e-9);

  state.ring = { phase: 'final', step: 2, radius: 3, nextRadius: 3, ticksLeft: 0 };
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  assert.ok(wall.visible);
  assert.equal(warn.visible, false);
  assert.ok(Math.abs(wall.scale.x - 3) < 1e-9);

  // Reduced motion keeps the wall and warning line but freezes pulsing.
  view.setReducedMotion(false);
  state.ring = { phase: 'warn', step: 1, radius: 10, nextRadius: 7.5, ticksLeft: 30 };
  state.tick = 100;
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  const wallOpacityA = wall.material.opacity;
  const ticked = cloneState(state);
  ticked.tick = 105;
  view.update({ prev: null, curr: ticked, alpha: 1, events: [], dtMs: 0 });
  assert.notEqual(wall.material.opacity, wallOpacityA, 'warning wall pulses');
  view.setReducedMotion(true);
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  const reducedWall = wall.material.opacity;
  const reducedWarn = warn.material.opacity;
  view.update({ prev: null, curr: ticked, alpha: 1, events: [], dtMs: 0 });
  assert.equal(wall.material.opacity, reducedWall);
  assert.equal(warn.material.opacity, reducedWarn);
  view.dispose();
  context.dispose();
});

test('reduced motion stops conveyor, bounce, lava, gust, pickup and ring motion/flashing but keeps patterns', () => {
  const arena = makeArena({ hazards: hazards() });
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createHazards(context.ctx);
  view.load(arena, THEME);
  const stage = stageOf(context.scene, 'hazards');
  const state = (tick) => {
    const next = makeState(config);
    next.tick = tick;
    return next;
  };
  const chevrons = stage.getObjectByName('hazards:conveyorChevrons');
  const streaks = stage.getObjectByName('hazards:gustStreaks');
  const pad = stage.getObjectByName('hazard:2:pad');
  const lava = stage.getObjectByName('hazard:3:lava');

  view.update({ prev: null, curr: state(10), alpha: 0, events: [], dtMs: 0 });
  const gridA = Array.from(chevrons.instanceMatrix.array.slice(0, chevrons.count * 16));
  const streaksA = Array.from(streaks.instanceMatrix.array.slice(0, streaks.count * 16));
  const padYA = pad.position.y;
  const lavaA = lava.material.emissiveIntensity;
  view.update({ prev: null, curr: state(20), alpha: 0, events: [], dtMs: 0 });
  assert.notDeepEqual(Array.from(chevrons.instanceMatrix.array.slice(0, chevrons.count * 16)), gridA);
  assert.notDeepEqual(
    Array.from(streaks.instanceMatrix.array.slice(0, streaks.count * 16)), streaksA,
  );
  assert.notEqual(pad.position.y, padYA);
  assert.notEqual(lava.material.emissiveIntensity, lavaA);

  view.setReducedMotion(true);
  view.update({ prev: null, curr: state(10), alpha: 0, events: [], dtMs: 0 });
  const reducedGrid = Array.from(chevrons.instanceMatrix.array.slice(0, chevrons.count * 16));
  const reducedStreaks = Array.from(streaks.instanceMatrix.array.slice(0, streaks.count * 16));
  const reducedPadY = pad.position.y;
  const reducedLava = lava.material.emissiveIntensity;
  assert.ok(chevrons.count > 0, 'conveyor pattern stays');
  assert.ok(streaks.count > 0, 'gust streaks stay');
  view.update({ prev: null, curr: state(20), alpha: 0, events: [], dtMs: 0 });
  assert.deepEqual(Array.from(chevrons.instanceMatrix.array.slice(0, chevrons.count * 16)), reducedGrid);
  assert.deepEqual(Array.from(streaks.instanceMatrix.array.slice(0, streaks.count * 16)), reducedStreaks);
  assert.equal(pad.position.y, reducedPadY);
  assert.equal(lava.material.emissiveIntensity, reducedLava);
  view.dispose();
  context.dispose();
});

function equalityArena() {
  const base = makeArena();
  return makeArena({
    solids: [...base.solids, box(6, 'bridge', [-15, 1, 5], [-10, 1.3, 8], true, { coverClass: 'light' })],
    hazards: hazards(),
  });
}

function equalitySequence(arena, config) {
  const s0 = makeState(config);
  s0.tick = 100;
  s0.pickups = [{ id: 4000, kind: 'fireUp', pos: { x: 5, y: 0, z: 6 }, age: 4 }];
  s0.debris = [{
    id: 5000, kind: 'stoneChunk', pos: { x: 1, y: 2, z: -3 },
    vel: { x: 0, y: 0, z: 0 }, ttl: 100, grounded: false,
  }];

  const s1 = cloneState(s0);
  s1.tick = 101;
  s1.crates[0].hp = 0;
  s1.props[0].status = 'primed';
  s1.props[1].status = 'primed';
  s1.solids = s1.solids.map((solid) => {
    if (solid.id === 6) return solidState(6, 'warning', { toppleDir: null, ticks: 5 });
    if (solid.id === 5) return solidState(5, 'warning', { toppleDir: '+x', ticks: 15 });
    if (solid.id === 4) return solidState(4, 'cracked');
    return solid;
  });
  s1.pickups.push({ id: 4001, kind: 'hex', pos: { x: -4, y: 0, z: 3 }, age: 2 });
  s1.ring = { phase: 'warn', step: 1, radius: 10, nextRadius: 7.5, ticksLeft: 40 };
  s1.debris.push({
    id: 5001, kind: 'bridgePlank', pos: { x: -2, y: 0.5, z: 5 },
    vel: { x: 0, y: 0, z: 0 }, ttl: 70, grounded: true,
  });

  const s2 = cloneState(s1);
  s2.tick = 102;
  s2.crates[0].alive = false;
  s2.props[0].status = 'spent';
  s2.props[2].status = 'primed';
  s2.solids = s2.solids.map((solid) => {
    if (solid.id === 4) return solidState(4, 'gone');
    if (solid.id === 5) return solidState(5, 'toppled', { toppleDir: '+x', ticks: 0 });
    if (solid.id === 6) return solidState(6, 'warning', { toppleDir: null, ticks: 2 });
    return solid;
  });
  s2.ring = { phase: 'shrink', step: 1, radius: 7.5, nextRadius: 7.5, ticksLeft: 12 };
  s2.debris[0].pos = { x: 2, y: 1.5, z: -2 };
  s2.pickups.push({ id: 4002, kind: 'miniPack', pos: { x: 8, y: 0, z: -4 }, age: 0 });

  const s3 = cloneState(s2);
  s3.tick = 103;
  s3.solids = s3.solids.map((solid) => (
    solid.id === 6 ? solidState(6, 'gone') : solid
  ));
  s3.ring = { phase: 'final', step: 2, radius: 3, nextRadius: 3, ticksLeft: 0 };
  s3.debris[1].pos = { x: -1, y: 0.2, z: 6 };
  s3.pickups = s3.pickups.filter((pickup) => pickup.kind !== 'fireUp');
  return [s0, s1, s2, s3];
}

test('a view built from the last state alone equals one that saw every state and event', () => {
  const arena = equalityArena();
  const config = makeConfig(arena);
  const states = equalitySequence(arena, config);
  const views = [
    ['destruction', createDestructionView],
    ['hazards', createHazards],
    ['pickups', createPickups],
    ['ring', createRing],
  ];
  for (const [name, factory] of views) {
    const contextA = makeViewContext();
    contextA.shadows.dispose();
    const viewA = factory(contextA.ctx);
    viewA.load(arena, THEME);
    const events = [makeBlastEvent({ tick: 101 }), makeBlastEvent({ tick: 102 })];
    for (let i = 0; i < states.length; i++) {
      viewA.update({
        prev: i === 0 ? null : states[i - 1],
        curr: states[i],
        alpha: 1,
        events: i > 0 ? events : [],
        dtMs: 16,
      });
    }

    const contextB = makeViewContext();
    contextB.shadows.dispose();
    const viewB = factory(contextB.ctx);
    viewB.load(arena, THEME);
    viewB.update({ prev: null, curr: states[states.length - 1], alpha: 1, events: [], dtMs: 16 });

    const snapshotA = viewSnapshot(viewA, contextA.scene, name);
    const snapshotB = viewSnapshot(viewB, contextB.scene, name);
    assert.deepEqual(snapshotB, snapshotA, `${name} rebuilt from last state matches`);
    assert.ok(snapshotA.length > 0, `${name} snapshot is not empty`);
    viewA.dispose();
    viewB.dispose();
    contextA.dispose();
    contextB.dispose();
  }
});

test('update never creates geometry, material or texture in any of the four views', () => {
  const arena = equalityArena();
  const config = makeConfig(arena);
  const series = equalitySequence(arena, config);
  const views = [
    ['destruction', createDestructionView],
    ['hazards', createHazards],
    ['pickups', createPickups],
    ['ring', createRing],
  ];
  for (const [name, factory] of views) {
    const context = makeViewContext();
    context.shadows.dispose();
    const view = factory(context.ctx);
    view.load(arena, THEME);
    const known = new Set(context.tracker.geometries);
    const baseCounts = context.tracker.counts();
    for (let i = 0; i < series.length; i++) {
      view.update({
        prev: i === 0 ? null : series[i - 1],
        curr: series[i],
        alpha: 0.5,
        events: [makeBlastEvent({ tick: series[i].tick })],
        dtMs: 16,
      });
      assert.deepEqual(context.tracker.counts(), baseCounts, `${name} update allocated resources`);
      const stage = stageOf(context.scene, name);
      const roots = stage ? [view.root, stage] : [view.root];
      for (const root of roots) {
        for (const mesh of collectVisible(root)) {
          assert.ok(known.has(mesh.geometry), `${name} mesh ${mesh.name} uses a load-time geometry`);
        }
      }
    }
    view.dispose();
    context.dispose();
  }
});
