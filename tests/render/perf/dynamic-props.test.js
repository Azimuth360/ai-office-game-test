import test from 'node:test';
import assert from 'node:assert/strict';

import { PROPS } from '../../../src/contracts/constants.js';
import { getArena } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import {
  cloneState, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { collectVisible } from '../destruction/utils.js';
import {
  bossDef, bossSim, neutralFrames, wakeBoss,
} from '../../sim/boss/helpers.js';

const THEME = THEMES.graybox;

function visiblePropMeshes(root) {
  return collectVisible(root).filter((mesh) => mesh.userData?.type === 'prop');
}

test('a prop that appears during play gets the same loaded mesh, shadow, userData and flash', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEME);

  const base = makeState(config);
  base.tick = 100;
  base.props = base.props.map((prop) => ({
    ...prop,
    status: prop.kind === 'crystal' ? 'armed' : 'primed',
    ticks: 5,
  }));
  const curr = cloneState(base);
  curr.props.push(
    { id: 201, kind: 'barrel', pos: { x: 5, y: 0, z: 3 }, status: 'primed', ticks: 5 },
    { id: 202, kind: 'crystal', pos: { x: -4, y: 0, z: 6 }, status: 'armed', ticks: 0 },
    { id: 203, kind: 'mine', pos: { x: 1, y: 0, z: -2 }, status: 'primed', ticks: 5 },
  );
  view.update({ prev: base, curr, alpha: 0.5, events: [], dtMs: 16 });

  assert.equal(visiblePropMeshes(view.root).length, curr.props.length);
  for (const kind of Object.keys(PROPS)) {
    const loaded = curr.props.find((prop) => prop.kind === kind);
    const appeared = curr.props.find((prop) => prop.kind === kind && prop.id > 200);
    assert.ok(loaded && appeared, `${kind} has loaded and appeared props`);
    const loadedMesh = view.root.getObjectByName(`prop:${loaded.id}`);
    const mesh = view.root.getObjectByName(`prop:${appeared.id}`);
    assert.ok(mesh, `${kind} appeared mesh exists`);
    assert.equal(mesh.visible, true);
    assert.equal(mesh.geometry, loadedMesh.geometry, `${kind} same geometry`);
    assert.equal(mesh.material, loadedMesh.material, `${kind} same material`);
    assert.equal(mesh.castShadow, true, `${kind} casts a shadow`);
    assert.equal(mesh.receiveShadow, false, `${kind} does not receive a shadow`);
    assert.deepEqual(Object.keys(mesh.userData).sort(), Object.keys(loadedMesh.userData).sort());
    for (const [key, value] of Object.entries(mesh.userData)) {
      if (key === 'id' || key === 'propId') assert.equal(value, appeared.id);
      else assert.equal(value, loadedMesh.userData[key], `${kind} userData.${key}`);
    }
    assert.ok(Math.abs(mesh.position.x - appeared.pos.x) < 1e-9, 'no jump from x=0');
    assert.ok(Math.abs(mesh.position.z - appeared.pos.z) < 1e-9, 'no jump from z=0');
    assert.ok(Math.abs(mesh.position.y - (appeared.pos.y + PROPS[kind].height / 2)) < 1e-9);
  }

  const loadedMine = curr.props.find((prop) => prop.kind === 'mine' && prop.id < 200);
  const appearedMine = curr.props.find((prop) => prop.kind === 'mine' && prop.id > 200);
  const ring = view.root.getObjectByName(`propTriggerRing:${appearedMine.id}`);
  const loadedRing = view.root.getObjectByName(`propTriggerRing:${loadedMine.id}`);
  assert.ok(ring && ring.visible, 'appeared mine gets its visible primed ring');
  assert.equal(ring.geometry, loadedRing.geometry);
  assert.equal(ring.material, loadedRing.material);
  assert.equal(ring.geometry.name, 'propMineTriggerRing');
  assert.equal(ring.userData.triggerRadius, PROPS.mine.triggerRadius);
  assert.equal(ring.userData.propId, appearedMine.id);
  assert.equal(view.root.getObjectByName('propTriggerRing:201'), undefined,
    'appeared barrel has no mine ring');

  const barrel = view.root.getObjectByName('prop:201');
  const loadedBarrel = view.root.getObjectByName(`prop:${curr.props.find((p) => p.kind === 'barrel' && p.id < 200).id}`);
  const glow = barrel.material.emissiveIntensity;
  const next = cloneState(curr);
  next.tick = 104;
  view.update({ prev: curr, curr: next, alpha: 1, events: [], dtMs: 16 });
  assert.notEqual(barrel.material.emissiveIntensity, glow, 'primed flash animates on appeared props');
  assert.equal(barrel.material.emissiveIntensity, loadedBarrel.material.emissiveIntensity,
    'appeared and loaded primed props flash together');
  view.setReducedMotion(true);
  view.update({ prev: curr, curr: next, alpha: 1, events: [], dtMs: 16 });
  assert.equal(barrel.material.emissiveIntensity, barrel.material.userData.baseEmissive * 0.9);
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('leaving the state hides a prop, a new round can reuse its id, place and kind, and spent hides', () => {
  const arena = makeArena({ props: [] });
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEME);

  const first = makeState(config);
  first.tick = 10;
  first.props = [{ id: 900, kind: 'barrel', pos: { x: 2, y: 0, z: 2 }, status: 'armed', ticks: 0 }];
  view.update({ prev: null, curr: first, alpha: 1, events: [], dtMs: 16 });
  const mesh = view.root.getObjectByName('prop:900');
  assert.ok(mesh && mesh.visible);
  assert.equal(mesh.geometry.name, 'propBarrelGeometry');

  const gone = cloneState(first);
  gone.tick = 11;
  gone.props = [];
  view.update({ prev: first, curr: gone, alpha: 1, events: [], dtMs: 16 });
  assert.equal(visiblePropMeshes(view.root).length, 0, 'left the state hides the mesh');
  assert.equal(view.root.getObjectByName('prop:900').visible, false);

  const reused = cloneState(first);
  reused.tick = 12;
  reused.props = [{ id: 900, kind: 'mine', pos: { x: -3, y: 0, z: 4 }, status: 'armed', ticks: 0 }];
  view.update({ prev: gone, curr: reused, alpha: 1, events: [], dtMs: 16 });
  const mine = view.root.getObjectByName('prop:900');
  assert.ok(mine && mine.visible);
  assert.equal(mine.geometry.name, 'propMineGeometry');
  assert.equal(mine.userData.kind, 'mine');
  assert.ok(Math.abs(mine.position.x + 3) < 1e-9 && Math.abs(mine.position.z - 4) < 1e-9);
  assert.ok(view.root.getObjectByName('propTriggerRing:900'));

  const round = cloneState(first);
  round.tick = 5;
  round.props = [{ id: 900, kind: 'crystal', pos: { x: 6, y: 0, z: -1 }, status: 'armed', ticks: 0 }];
  view.update({ prev: reused, curr: round, alpha: 1, events: [], dtMs: 16 });
  const crystal = view.root.getObjectByName('prop:900');
  assert.ok(crystal && crystal.visible);
  assert.equal(crystal.geometry.name, 'propCrystalGeometry');
  assert.equal(crystal.userData.kind, 'crystal');
  assert.ok(Math.abs(crystal.position.x - 6) < 1e-9 && Math.abs(crystal.position.z + 1) < 1e-9);
  assert.equal(view.root.getObjectByName('propTriggerRing:900'), undefined);

  const spent = cloneState(round);
  spent.tick = 6;
  spent.props = [{ id: 900, kind: 'crystal', pos: { x: 6, y: 0, z: -1 }, status: 'spent', ticks: 0 }];
  view.update({ prev: round, curr: spent, alpha: 1, events: [], dtMs: 16 });
  assert.equal(visiblePropMeshes(view.root).length, 0, 'spent hides the mesh');
  assert.equal(view.root.getObjectByName('prop:900').visible, false);

  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('the real Kilnmaw third stage adds barrels on Cinderkettle and 300 frames match state.props', () => {
  const arena = getArena('cinderkettle');
  const sim = bossSim({ boss: bossDef('kilnmaw'), arena, players: 2 });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.stage = 3;
  boss.hp = bossDef('kilnmaw').stageHp[2];

  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEMES.cinderkettle);

  let prev = sim.snapshot();
  let sawAdded = false;
  for (let frame = 0; frame < 300; frame++) {
    const events = sim.step(neutralFrames());
    const curr = sim.snapshot();
    const added = curr.props.filter((prop) => prop.id >= 1000);
    if (added.length > 0) sawAdded = true;
    view.update({ prev, curr, alpha: 0.5, events, dtMs: 16 });
    const active = curr.props.filter((prop) => prop.status !== 'spent');
    const visible = visiblePropMeshes(view.root);
    assert.equal(visible.length, active.length, `frame ${frame}: one visible prop mesh per active prop`);
    for (const prop of active) {
      const mesh = view.root.getObjectByName(`prop:${prop.id}`);
      assert.ok(mesh && mesh.visible, `frame ${frame}: prop ${prop.id} is drawn`);
      if (added.some((entry) => entry.id === prop.id)) {
        assert.ok(Math.abs(mesh.position.x - prop.pos.x) < 1e-6, 'appeared barrel not at origin');
        assert.ok(Math.abs(mesh.position.z - prop.pos.z) < 1e-6, 'appeared barrel not at origin');
      }
    }
    prev = curr;
  }
  assert.equal(sawAdded, true, 'Kilnmaw stage 3 spawned barrels during play');
  assert.ok(state.props.length > arena.props.length, 'state props grew past the loaded arena props');
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('all 32 visible props use a batched pool without being rebuilt', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEME);
  const base = makeState(config);
  base.tick = 20;
  const kinds = ['barrel', 'crystal', 'mine'];
  for (let i = 0; i < 29; i++) {
    base.props.push({
      id: 5000 + i,
      kind: kinds[i % kinds.length],
      pos: { x: -10 + (i % 10) * 2, y: 0, z: -8 + Math.floor(i / 10) * 3 },
      status: i % 2 === 0 ? 'armed' : 'primed',
      ticks: i % 2 === 0 ? 0 : 5,
    });
  }
  const warm = context.tracker.counts();
  const sceneBefore = (() => {
    let count = 0;
    view.root.traverse((node) => { if (node.isMesh) count += 1; });
    return count;
  })();
  view.update({ prev: null, curr: base, alpha: 1, events: [], dtMs: 16 });
  const next = cloneState(base);
  next.tick = 24;
  next.props[3].status = 'spent';
  view.update({ prev: base, curr: next, alpha: 1, events: [], dtMs: 16 });
  assert.deepEqual(context.tracker.counts(), warm, 'no geometry or material built during play');
  let sceneAfter = 0;
  view.root.traverse((node) => { if (node.isMesh) sceneAfter += 1; });
  assert.equal(sceneAfter, sceneBefore, 'no mesh built during play');
  assert.equal(visiblePropMeshes(view.root).length, 3,
    'large pools render through batches instead of one mesh per prop');
  const batched = [];
  view.root.traverse((node) => {
    if (node.isMesh && node.userData?.type === 'propBatch' && node.visible) batched.push(node);
  });
  assert.ok(batched.length > 0, 'visible prop batches are active');
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});
