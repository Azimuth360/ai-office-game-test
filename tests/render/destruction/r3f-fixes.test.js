import test from 'node:test';
import assert from 'node:assert/strict';

import { getArena } from '../../../src/arenas/index.js';
import { createTideLineGeometry } from '../../../src/art/props.js';
import { THEMES } from '../../../src/art/themes.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import { createHazardsView } from '../../../src/render/views/hazards.js';
import { groundAt, createRingView } from '../../../src/render/views/ring.js';
import {
  box, cloneState, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { findMeshes, solidState, stageOf } from './utils.js';

const THEME = THEMES.graybox;
const LINE_QUADS = 128;

function quadMiddle(quad, radius) {
  const angle = (quad / LINE_QUADS) * Math.PI * 2;
  return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
}

function quadVertex(geometry, quad, vertex) {
  const position = geometry.getAttribute('position');
  const index = quad * 6 + vertex;
  return {
    x: position.getX(index),
    y: position.getY(index),
    z: position.getZ(index),
  };
}

function quadIsEmpty(geometry, quad) {
  const first = quadVertex(geometry, quad, 0);
  for (let v = 1; v < 6; v++) {
    const p = quadVertex(geometry, quad, v);
    if (Math.abs(p.x - first.x) > 1e-9 || Math.abs(p.y - first.y) > 1e-9
      || Math.abs(p.z - first.z) > 1e-9) return false;
  }
  return true;
}

test('groundAt picks the highest floor, bridge, crumble or ramp and ignores gone decks', () => {
  const arena = makeArena({
    solids: [
      box(1, 'floor', [-5, 0, -5], [5, 0.5, 5], false),
      box(2, 'bridge', [-2, 2, -1], [2, 2.4, 1], true),
      box(3, 'crumble', [3, 3, -1], [4, 4, 1], true),
      box(4, 'wall', [-5, 5, -5], [5, 9, 5], false),
    ],
    ramps: [{ id: 1, min: { x: -5, y: 0, z: 2 }, max: { x: 5, y: 2, z: 4 }, rise: '+z' }],
  });
  assert.equal(groundAt(arena, [], 0, 0), 2.4, 'bridge above floor wins');
  assert.equal(groundAt(arena, [], 0, 3), 1, 'ramp above floor wins');
  assert.equal(groundAt(arena, [{ id: 2, stage: 'gone' }], 0, 0), 0.5, 'gone bridge is ignored');
  assert.equal(groundAt(arena, [], 3.5, 0), 4, 'crumble counts');
  assert.equal(groundAt(arena, [], 10, 10), null, 'no ground over a hole');
});

test('ring lines are 128 flat ground-hugging world-size quads on every arena and radius', () => {
  const radii = [6, 9, 12];
  for (const id of ['mossgear', 'tidelock', 'cinderkettle', 'nullspire']) {
    const arena = getArena(id);
    const config = makeConfig(arena);
    const context = makeViewContext();
    context.shadows.dispose();
    const view = createRingView(context.ctx);
    view.load(arena, THEME);
    const stage = stageOf(context.scene, 'ring');
    for (const radius of radii) {
      const state = makeState(config);
      state.tick = 100 + radius;
      state.ring = { phase: 'warn', step: 1, radius, nextRadius: radius, ticksLeft: 10 };
      view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
      const floor = stage.getObjectByName('ring:floorLine');
      const warn = stage.getObjectByName('ring:warnLine');
      for (const [label, mesh, dashed] of [['floor', floor, false], ['warn', warn, true]]) {
        assert.ok(mesh.visible, `${id} r${radius} ${label} visible`);
        assert.deepEqual(
          [mesh.position.x, mesh.position.y, mesh.position.z], [0, 0, 0],
          `${id} r${radius} ${label} stays at the origin`,
        );
        assert.deepEqual([mesh.scale.x, mesh.scale.y, mesh.scale.z], [1, 1, 1]);
        assert.equal(mesh.frustumCulled, false, `${id} r${radius} ${label} is never frustum-culled`);
        const position = mesh.geometry.getAttribute('position');
        assert.equal(position.count, LINE_QUADS * 6, `${id} r${radius} ${label} has 128 quads`);
        let nonEmpty = 0;
        for (let quad = 0; quad < LINE_QUADS; quad++) {
          const mid = quadMiddle(quad, radius);
          const ground = groundAt(arena, state.solids, mid.x, mid.z);
          const empty = quadIsEmpty(mesh.geometry, quad);
          if (empty) {
            if (!dashed) assert.equal(ground, null, `${id} r${radius} floor over ground is not empty`);
            continue;
          }
          nonEmpty += 1;
          assert.notEqual(ground, null, `${id} r${radius} ${label} quad ${quad} has ground`);
          for (let v = 0; v < 6; v++) {
            const p = quadVertex(mesh.geometry, quad, v);
            assert.ok(Math.abs(p.y - (ground + 0.03)) < 1e-6, `${label} quad ${quad} sits 0.03 above ground`);
            const radial = Math.hypot(p.x, p.z);
            assert.ok(radial >= radius - 0.12 - 1e-6 && radial <= radius + 0.12 + 1e-6,
              `${label} quad ${quad} stays in the 0.24 m band`);
          }
        }
        assert.ok(nonEmpty >= LINE_QUADS / 3, `${id} r${radius} ${label} has at least a third non-empty quads`);
      }
    }
    view.dispose();
    context.dispose();
  }
});

test('a gone deck moves its ring quads down or empties them and only dirty lines rewrite buffers', () => {
  const arena = makeArena({
    solids: [
      box(1, 'floor', [-10, -1, -10], [10, 0, 10], false),
      box(2, 'bridge', [-8, 2, -1.5], [8, 3, 1.5], true),
      box(3, 'crumble', [-1.5, 3, 2], [1.5, 4, 8], true),
    ],
  });
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createRingView(context.ctx);
  view.load(arena, THEME);
  const stage = stageOf(context.scene, 'ring');
  const intact = makeState(config);
  intact.tick = 20;
  intact.ring = { phase: 'warn', step: 1, radius: 6, nextRadius: 6, ticksLeft: 10 };
  view.update({ prev: null, curr: intact, alpha: 1, events: [], dtMs: 0 });
  const floor = stage.getObjectByName('ring:floorLine');
  const warn = stage.getObjectByName('ring:warnLine');
  const floorPosition = floor.geometry.getAttribute('position');
  const warnPosition = warn.geometry.getAttribute('position');
  const floorArray = floorPosition.array;
  const floorVersion = floorPosition.version;
  const warnVersion = warnPosition.version;

  // Redrawing the same radius and gone list leaves the arrays and versions alone.
  view.update({ prev: null, curr: intact, alpha: 1, events: [], dtMs: 0 });
  assert.equal(floorPosition.array, floorArray, 'same position array is reused');
  assert.equal(floorPosition.version, floorVersion, 'unchanged floor line is not rewritten');
  assert.equal(warnPosition.version, warnVersion, 'unchanged warn line is not rewritten');

  // Radius change rewrites the same array and bumps needsUpdate.
  const wider = cloneState(intact);
  wider.tick = 21;
  wider.ring = { phase: 'warn', step: 1, radius: 7, nextRadius: 7, ticksLeft: 10 };
  view.update({ prev: null, curr: wider, alpha: 1, events: [], dtMs: 0 });
  assert.equal(floorPosition.array, floorArray, 'radius change writes the same array');
  assert.notEqual(floorPosition.version, floorVersion, 'radius change marks floor needsUpdate');
  assert.notEqual(warnPosition.version, warnVersion, 'radius change marks warn needsUpdate');

  // A gone deck changes the deck quads only.
  const beforeFloor = Array.from(floorPosition.array);
  const gone = cloneState(wider);
  gone.tick = 22;
  gone.solids = gone.solids.map((solid) => (
    solid.id === 3 ? solidState(3, 'gone') : solid
  ));
  view.update({ prev: null, curr: gone, alpha: 1, events: [], dtMs: 0 });
  assert.equal(floorPosition.array, floorArray, 'gone deck still writes the same array');
  let moved = 0;
  for (let quad = 0; quad < LINE_QUADS; quad++) {
    const mid = quadMiddle(quad, 7);
    const oldGround = groundAt(arena, wider.solids, mid.x, mid.z);
    const newGround = groundAt(arena, gone.solids, mid.x, mid.z);
    const oldY = beforeFloor[(quad * 6) * 3 + 1];
    const newFirst = quadVertex(floor.geometry, quad, 0);
    if (oldGround !== newGround) {
      moved += 1;
      if (newGround === null) {
        assert.ok(quadIsEmpty(floor.geometry, quad), 'quad with no ground becomes zero-sized');
      } else {
        assert.ok(newFirst.y < oldY, 'gone deck lowers the quad');
        assert.ok(Math.abs(newFirst.y - (newGround + 0.03)) < 1e-6);
      }
    }
  }
  // Compare against the pre-gone buffer to make sure the deck actually intersected.
  const beforeFirstY = (quad) => beforeFloor[(quad * 6) * 3 + 1];
  const changed = Array.from({ length: LINE_QUADS }, (_, quad) => quad)
    .filter((quad) => quadIsEmpty(floor.geometry, quad)
      || Math.abs(quadVertex(floor.geometry, quad, 0).y - beforeFirstY(quad)) > 1e-6);
  assert.ok(moved > 0 || changed.length > 0, 'gone crumble changed at least one quad');
  assert.ok(changed.length > 0, 'gone crumble moved its quads');
  view.dispose();
  context.dispose();
});

test('ring wall uses the warm colour at 0.30 and pulses between 0.24 and 0.38 while warning', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createRingView(context.ctx);
  view.load(arena, THEME);
  const stage = stageOf(context.scene, 'ring');
  const wall = stage.getObjectByName('ring:wall');
  const state = makeState(config);

  state.tick = 10;
  state.ring = { phase: 'shrink', step: 1, radius: 7.5, nextRadius: 7.5, ticksLeft: 10 };
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  assert.equal(wall.material.color.getHex(), 0xff7a3c);
  assert.ok(Math.abs(wall.material.opacity - 0.30) < 1e-9, 'steady wall is 0.30');
  assert.ok(wall.material.opacity <= 0.4);

  state.ring = { phase: 'warn', step: 1, radius: 10, nextRadius: 7.5, ticksLeft: 30 };
  let min = Infinity;
  let max = -Infinity;
  for (let tick = 0; tick <= 20; tick++) {
    const ticked = cloneState(state);
    ticked.tick = tick;
    view.update({ prev: null, curr: ticked, alpha: 1, events: [], dtMs: 0 });
    const opacity = wall.material.opacity;
    min = Math.min(min, opacity);
    max = Math.max(max, opacity);
    assert.ok(opacity >= 0.24 - 1e-9 && opacity <= 0.4 + 1e-9, 'wall opacity stays in the safe range');
  }
  assert.ok(min >= 0.24 - 1e-9 && min < 0.25, 'warning pulse reaches its low value');
  assert.ok(max <= 0.38 + 1e-9 && max > 0.37, 'warning pulse reaches its high value');
  assert.ok(max <= 0.4);

  view.setReducedMotion(true);
  for (const tick of [0, 5, 10]) {
    const ticked = cloneState(state);
    ticked.tick = tick;
    view.update({ prev: null, curr: ticked, alpha: 1, events: [], dtMs: 0 });
    assert.ok(Math.abs(wall.material.opacity - 0.30) < 1e-9, 'reduced motion holds warning at 0.30');
  }
  view.dispose();
  context.dispose();
});

function tideDef(id, minX, minZ, maxX, maxZ, maxY = 1.5) {
  return {
    id,
    kind: 'tide',
    min: { x: minX, y: 0, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    dir: { x: 0, y: 0, z: 1 },
    power: 2,
    periodTicks: 100,
    activeTicks: 40,
  };
}

test('createTideLineGeometry builds four 0.08 m bars no higher than 0.05 m for any pool', () => {
  for (const [width, depth] of [[4, 4], [12, 5]]) {
    const geometry = createTideLineGeometry(width, depth);
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    assert.equal(geometry.getAttribute('position').count, 4 * 36, 'four box bars');
    assert.ok(bounds.max.y - bounds.min.y <= 0.05 + 1e-9, 'flat outline is no higher than 0.05 m');
    assert.ok(bounds.max.y <= 0.05 + 1e-9, 'nothing rises above 0.05 m');
    assert.ok(Math.abs((bounds.max.x - bounds.min.x) - (width + 0.08)) < 1e-6,
      'vertical side bars are 0.08 m wide');
    assert.ok(Math.abs((bounds.max.z - bounds.min.z) - (depth + 0.08)) < 1e-6,
      'horizontal side bars are 0.08 m wide');
  }
});

test('tide high lines are scale-1 flat pool outlines that share geometry by pool size', () => {
  const hazards = [
    tideDef(10, -6, -4, -2, 0),
    tideDef(11, 2, 3, 6, 7, 2),
    tideDef(12, -10, 5, 2, 10, 1.2),
  ];
  const arena = makeArena({ hazards });
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createHazardsView(context.ctx);
  view.load(arena, THEME);
  const state = makeState(config);
  state.tick = 10;
  view.update({ prev: null, curr: state, alpha: 0, events: [], dtMs: 0 });
  const stage = stageOf(context.scene, 'hazards');
  const lines = hazards.map((def) => {
    const mesh = stage.getObjectByName(`hazard:${def.id}:highLine`);
    assert.ok(mesh, `tide ${def.id} high line exists`);
    assert.deepEqual([mesh.scale.x, mesh.scale.y, mesh.scale.z], [1, 1, 1], 'line keeps scale 1');
    assert.equal(mesh.position.x, (def.min.x + def.max.x) / 2);
    assert.equal(mesh.position.z, (def.min.z + def.max.z) / 2);
    assert.ok(Math.abs(mesh.position.y - (def.max.y + 0.02)) < 1e-9,
      'line sits at def.max.y + 0.02');
    assert.equal(mesh.material.name, 'hazard:tide:line');
    assert.equal(mesh.userData.type, 'hazardPart');
    assert.equal(mesh.userData.layer, 'hazards');
    assert.equal(mesh.userData.part, 'tideHighLine');
    assert.equal(mesh.userData.kind, 'tide');
    assert.equal(mesh.userData.id, def.id);
    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    assert.ok(bounds.max.y - bounds.min.y <= 0.05 + 1e-9, 'tide line is flat');
    assert.ok(mesh.position.y + bounds.max.y <= def.max.y + 0.05 + 1e-9,
      'nothing in the tide line is higher than 0.05 m above the pool top');
    assert.notEqual(mesh.geometry.name, 'coverFrame');
    return mesh;
  });
  assert.equal(lines[0].geometry, lines[1].geometry, 'same-size pools share one geometry');
  assert.notEqual(lines[0].geometry, lines[2].geometry, 'different-size pools use different geometry');
  const small = lines[0].geometry.boundingBox;
  const large = lines[2].geometry.boundingBox;
  assert.ok(Math.abs((small.max.x - small.min.x) - (4 + 0.08)) < 1e-6);
  assert.ok(Math.abs((large.max.x - large.min.x) - (12 + 0.08)) < 1e-6);
  assert.ok(Math.abs((large.max.z - large.min.z) - (5 + 0.08)) < 1e-6);
  view.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  context.dispose();
});

function countEffect(view, effect) {
  return findMeshes(view.root, (mesh) => mesh.userData?.type === 'cosmetic'
    && mesh.userData?.effect === effect).length;
}

function destructionView(arena) {
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEME);
  return { context, view };
}

test('ten repeated draws of the same broken crate, gone solid or toppled solid spawn once', () => {
  const arena = makeArena({ props: [] });
  const config = makeConfig(arena);
  const crateId = arena.crates[0].id;
  const solidDef = arena.solids.find((def) => def.destructible);

  // Crate shards.
  {
    const { context, view } = destructionView(arena);
    const alive = makeState(config);
    alive.tick = 60;
    const broken = cloneState(alive);
    broken.tick = 61;
    broken.crates = broken.crates.map((crate) => (
      crate.id === crateId ? { ...crate, alive: false, hp: 0 } : crate
    ));
    view.update({ prev: cloneState(alive), curr: cloneState(broken), alpha: 0.1, events: [], dtMs: 0 });
    const oneCall = countEffect(view, 'crateShard');
    assert.equal(oneCall, 6, 'one broken crate starts 6 shards');
    view.load(arena, THEME);
    const prev = cloneState(alive);
    const curr = cloneState(broken);
    for (let draw = 0; draw < 10; draw++) {
      view.update({ prev, curr, alpha: (draw + 1) / 10, events: [], dtMs: 0 });
    }
    assert.equal(countEffect(view, 'crateShard'), oneCall, 'ten draws start as many shards as one call');
    assert.equal(prev.crates[0].alive, true);
    assert.equal(curr.crates[0].alive, false);
    view.dispose();
    context.dispose();
  }

  // Solid shards.
  {
    const { context, view } = destructionView(arena);
    const intact = makeState(config);
    intact.tick = 100;
    const gone = cloneState(intact);
    gone.tick = 101;
    gone.solids = gone.solids.map((solid) => (
      solid.id === solidDef.id ? solidState(solid.id, 'gone') : solid
    ));
    view.update({ prev: cloneState(intact), curr: cloneState(gone), alpha: 1, events: [], dtMs: 0 });
    const oneCall = countEffect(view, 'solidShard');
    assert.ok(oneCall > 0, 'gone solid starts shards');
    view.load(arena, THEME);
    const prev = cloneState(intact);
    const curr = cloneState(gone);
    for (let draw = 0; draw < 10; draw++) {
      view.update({ prev, curr, alpha: (draw + 1) / 10, events: [], dtMs: 0 });
    }
    assert.equal(countEffect(view, 'solidShard'), oneCall,
      'ten draws start as many solid shards as one call');
    view.dispose();
    context.dispose();
  }

  // Dust.
  {
    const { context, view } = destructionView(arena);
    const warning = makeState(config);
    warning.tick = 200;
    warning.solids = warning.solids.map((solid) => (
      solid.id === solidDef.id
        ? solidState(solid.id, 'warning', { toppleDir: '+x', ticks: 0 })
        : solid
    ));
    const toppled = cloneState(warning);
    toppled.tick = 201;
    toppled.solids = toppled.solids.map((solid) => (
      solid.id === solidDef.id
        ? solidState(solid.id, 'toppled', { toppleDir: '+x', ticks: 0 })
        : solid
    ));
    view.update({ prev: cloneState(warning), curr: cloneState(toppled), alpha: 1, events: [], dtMs: 0 });
    const oneCall = countEffect(view, 'dust');
    assert.equal(oneCall, 6, 'toppling starts 6 dust puffs');
    view.load(arena, THEME);
    const prev = cloneState(warning);
    const curr = cloneState(toppled);
    for (let draw = 0; draw < 10; draw++) {
      view.update({ prev, curr, alpha: (draw + 1) / 10, events: [], dtMs: 0 });
    }
    assert.equal(countEffect(view, 'dust'), oneCall, 'ten draws start as many dust puffs as one call');
    view.dispose();
    context.dispose();
  }
});

test('a later round, a lower tick or a new load lets a crate break start shards again', () => {
  const arena = makeArena({ props: [] });
  const config = makeConfig(arena);
  const crateId = arena.crates[0].id;
  const { context, view } = destructionView(arena);
  const alive = makeState(config);
  alive.tick = 60;
  const broken = cloneState(alive);
  broken.tick = 61;
  broken.crates = broken.crates.map((crate) => (
    crate.id === crateId ? { ...crate, alive: false, hp: 0 } : crate
  ));
  const breakPair = (beforeTick, afterTick) => {
    const prev = cloneState(alive);
    prev.tick = beforeTick;
    const curr = cloneState(broken);
    curr.tick = afterTick;
    return { prev, curr };
  };

  let pair = breakPair(60, 61);
  view.update({ prev: pair.prev, curr: pair.curr, alpha: 1, events: [], dtMs: 0 });
  assert.equal(countEffect(view, 'crateShard'), 6);
  view.update({ prev: pair.prev, curr: pair.curr, alpha: 1, events: [], dtMs: 800 });
  assert.equal(countEffect(view, 'crateShard'), 0, 'shards finish');

  pair = breakPair(249, 250);
  view.update({ prev: pair.prev, curr: pair.curr, alpha: 1, events: [], dtMs: 0 });
  assert.equal(countEffect(view, 'crateShard'), 6, 'a later round starts shards again');
  view.update({ prev: pair.prev, curr: pair.curr, alpha: 1, events: [], dtMs: 800 });

  view.load(arena, THEME);
  pair = breakPair(249, 250);
  view.update({ prev: pair.prev, curr: pair.curr, alpha: 1, events: [], dtMs: 0 });
  assert.equal(countEffect(view, 'crateShard'), 6, 'a new load starts shards again');
  view.update({ prev: pair.prev, curr: pair.curr, alpha: 1, events: [], dtMs: 800 });

  pair = breakPair(4, 5);
  view.update({ prev: pair.prev, curr: pair.curr, alpha: 1, events: [], dtMs: 0 });
  assert.equal(countEffect(view, 'crateShard'), 6, 'a lower tick clears the memory');
  view.dispose();
  context.dispose();
});
