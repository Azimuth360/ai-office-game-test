import test from 'node:test';
import assert from 'node:assert/strict';

import { getArena } from '../../../src/arenas/index.js';
import { groundHeightAt } from '../../../src/contracts/types.js';
import { TELEGRAPH_RADII } from '../../../src/art/bosses/telegraphs.js';
import { THEMES } from '../../../src/art/themes.js';
import { createBossView } from '../../../src/render/views/boss.js';
import { bossState, visibleMeshes, worldVertices } from '../boss/helpers.js';
import {
  cloneState, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';

const ATTACKS = ['slam', 'waxSpit', 'spin'];

function surfaceHeight(arena, state, x, z, bossY) {
  let best = null;
  const ground = groundHeightAt(arena, state, x, z, bossY + 0.75);
  if (ground !== null && Math.abs(ground - bossY) <= 0.75 + 1e-9) best = ground;
  for (const hazard of arena.hazards ?? []) {
    if (!hazard || hazard.kind !== 'conveyor') continue;
    if (x < hazard.min.x || x > hazard.max.x || z < hazard.min.z || z > hazard.max.z) continue;
    const top = hazard.max.y;
    if (Math.abs(top - bossY) <= 0.75 + 1e-9 && (best === null || top > best)) best = top;
  }
  return best === null ? bossY : best;
}

function beltTopAt(arena, x, z) {
  for (const hazard of arena.hazards ?? []) {
    if (!hazard || hazard.kind !== 'conveyor') continue;
    if (x >= hazard.min.x && x <= hazard.max.x && z >= hazard.min.z && z <= hazard.max.z) {
      return hazard.max.y;
    }
  }
  return null;
}

function findCrossingPlace(arena, state, attack, requireBelt = false) {
  const radius = TELEGRAPH_RADII[attack];
  const floors = arena.solids.filter((solid) => (
    solid.kind === 'floor' && !solid.destructible
  ));
  for (const floor of floors) {
    const y = floor.max.y;
    const minX = Math.ceil(Math.min(floor.min.x, arena.boundsMax.x - 0.5));
    const maxX = Math.floor(Math.max(floor.max.x, arena.boundsMin.x + 0.5));
    const minZ = Math.ceil(Math.min(floor.min.z, arena.boundsMax.z - 0.5));
    const maxZ = Math.floor(Math.max(floor.max.z, arena.boundsMin.z + 0.5));
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        if (x < floor.min.x || x > floor.max.x || z < floor.min.z || z > floor.max.z) continue;
        const centre = surfaceHeight(arena, state, x, z, y);
        if (Math.abs(centre - y) > 1e-9) continue;
        let changed = 0;
        let belt = false;
        for (let i = 0; i < 64; i++) {
          const angle = (i / 64) * Math.PI * 2;
          const sx = x + Math.cos(angle) * radius;
          const sz = z + Math.sin(angle) * radius;
          const surface = surfaceHeight(arena, state, sx, sz, y);
          if (Math.abs(surface - y) > 0.02) changed += 1;
          if (requireBelt) {
            const top = beltTopAt(arena, sx, sz);
            if (top !== null && Math.abs(top - y) > 0.02 && Math.abs(surface - top) < 1e-9) {
              belt = true;
            }
          }
        }
        if (changed >= 4 && (!requireBelt || belt)) return { x, y, z };
      }
    }
  }
  return null;
}

function createView(arena) {
  const context = makeViewContext();
  context.shadows.loadArena(arena);
  const view = createBossView(context.ctx);
  view.load(arena, THEMES.graybox);
  return { context, view };
}

function telegraphVertices(view) {
  const out = [];
  for (const mesh of visibleMeshes(view.root)) {
    if (mesh.userData?.type !== 'bossTelegraph') continue;
    for (const vertex of worldVertices([mesh])) out.push(vertex);
  }
  return out;
}

function bossAt(place, attack, over = {}) {
  return bossState({
    bossId: 'overwick',
    pos: { x: place.x, y: place.y, z: place.z },
    phase: 'telegraph',
    attack,
    phaseTicks: 5,
    targetPos: attack === 'waxSpit' ? { x: place.x, y: place.y, z: place.z } : null,
    ...over,
  });
}

test('every attack outline follows the visible ground all the way round on three real arenas', () => {
  for (const id of ['cinderkettle', 'clockloft', 'wickwell']) {
    const arena = getArena(id);
    const config = makeConfig(arena);
    const state = makeState(config);
    for (const attack of ATTACKS) {
      const place = findCrossingPlace(arena, state, attack, id === 'clockloft');
      assert.ok(place, `${id} ${attack} has a belt or step crossing the circle`);
      const curr = cloneState(state);
      curr.tick = 50;
      curr.boss = bossAt(place, attack);
      const { context, view } = createView(arena);
      view.update({ prev: null, curr, alpha: 1, events: [], dtMs: 16, zoom: 0.5 });

      const radius = TELEGRAPH_RADII[attack];
      const centre = { x: place.x, z: place.z };
      const outer = telegraphVertices(view).filter((vertex) => (
        Math.abs(Math.hypot(vertex.x - centre.x, vertex.z - centre.z) - radius) < 1e-4
      ));
      assert.ok(outer.length >= 64, `${id} ${attack} has at least 64 outline points`);
      const angles = outer.map((vertex) => Math.atan2(
        vertex.z - centre.z, vertex.x - centre.x,
      ));
      const sorted = [...angles].sort((a, b) => a - b);
      let maxGap = sorted[0] + Math.PI * 2 - sorted.at(-1);
      for (let i = 1; i < sorted.length; i++) maxGap = Math.max(maxGap, sorted[i] - sorted[i - 1]);
      assert.ok(maxGap * radius <= 0.2 + 1e-4,
        `${id} ${attack} outline gap ${(maxGap * radius).toFixed(3)} m > 0.2 m`);

      let raised = 0;
      for (const vertex of outer) {
        const expected = surfaceHeight(arena, curr, vertex.x, vertex.z, place.y) + 0.03;
        assert.ok(Math.abs(vertex.y - expected) < 1e-4,
          `${id} ${attack} outline point y ${vertex.y} != visible surface ${expected}`);
        if (vertex.y > place.y + 0.03 + 0.02) raised += 1;
      }
      assert.ok(raised > 0, `${id} ${attack} outline followed the raised belt or step`);

      let riser = 0;
      for (let i = 0; i < outer.length; i++) {
        for (let j = 0; j < outer.length; j++) {
          if (i === j) continue;
          const a = Math.atan2(outer[i].z - centre.z, outer[i].x - centre.x);
          const b = Math.atan2(outer[j].z - centre.z, outer[j].x - centre.x);
          let gap = Math.abs(a - b);
          if (gap > Math.PI) gap = Math.PI * 2 - gap;
          if (gap < 1e-3 && Math.abs(outer[i].y - outer[j].y) > 0.02) riser += 1;
        }
      }
      if (id === 'clockloft') {
        assert.ok(riser > 0, `${id} ${attack} has a vertical riser where the belt height changes`);
      }
      view.dispose();
      context.dispose();
    }
  }
});

test('ground following is computed at attack start and when the place changes, not every frame', () => {
  const arena = getArena('clockloft');
  const config = makeConfig(arena);
  const state = makeState(config);
  const bridge = arena.solids.find((solid) => solid.destructible && solid.kind === 'bridge');
  assert.ok(bridge, 'clockloft has a destructible bridge');
  const place = { x: 11, y: 2.7, z: 0 };
  const curr = cloneState(state);
  curr.tick = 60;
  curr.boss = bossAt(place, 'slam');
  const { context, view } = createView(arena);
  view.update({ prev: null, curr, alpha: 1, events: [], dtMs: 16, zoom: 0.5 });
  const outline = visibleMeshes(view.root)
    .find((mesh) => mesh.userData?.part === 'slamOutline');
  assert.ok(outline);
  const first = Array.from(outline.geometry.getAttribute('position').array);

  const changed = cloneState(curr);
  changed.tick = 61;
  changed.solids = changed.solids.map((solid) => (
    solid.id === bridge.id ? { ...solid, stage: 'gone', status: 'gone' } : solid
  ));
  view.update({ prev: curr, curr: changed, alpha: 1, events: [], dtMs: 16, zoom: 0.5 });
  assert.deepEqual(
    Array.from(outline.geometry.getAttribute('position').array), first,
    'a same-place frame does not recompute the outline',
  );

  const moved = cloneState(changed);
  moved.tick = 62;
  moved.boss = bossAt({ x: 0, y: 0, z: 0 }, 'slam');
  view.update({ prev: changed, curr: moved, alpha: 1, events: [], dtMs: 16, zoom: 0.5 });
  assert.notDeepEqual(
    Array.from(outline.geometry.getAttribute('position').array), first,
    'a place change recomputes the outline',
  );
  view.dispose();
  context.dispose();
});
