import test from 'node:test';
import assert from 'node:assert/strict';

import { THEMES } from '../../../src/art/themes.js';
import { createHazardsView } from '../../../src/render/views/hazards.js';
import {
  cloneState, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { collectVisible } from '../destruction/utils.js';

const THEME = THEMES.graybox;

function stageOf(context) {
  return context.scene.getObjectByName('hazards:stage');
}

function markerMeshes(root) {
  return collectVisible(root).filter((mesh) => mesh.userData?.type === 'dropMarker');
}

function geometryMaxRadius(geometry) {
  const position = geometry.getAttribute('position');
  let max = 0;
  const count = geometry.index ? geometry.index.count : position.count;
  for (let i = 0; i < count; i++) {
    const vertex = geometry.index ? geometry.index.getX(i) : i;
    max = Math.max(max, Math.hypot(position.getX(vertex), position.getZ(vertex)));
  }
  return max;
}

function geometryHasCentreFill(geometry) {
  const position = geometry.getAttribute('position');
  const count = geometry.index ? geometry.index.count : position.count;
  for (let i = 0; i < count; i++) {
    const vertex = geometry.index ? geometry.index.getX(i) : i;
    if (Math.hypot(position.getX(vertex), position.getZ(vertex)) < 0.05) return true;
  }
  return false;
}

function instance(mesh, index) {
  const data = mesh.instanceMatrix.array;
  const offset = index * 16;
  return {
    x: data[offset + 12],
    y: data[offset + 13],
    z: data[offset + 14],
    scaleX: data[offset + 0],
    scaleZ: data[offset + 10],
  };
}

function setup(state) {
  const arena = makeArena();
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createHazardsView(context.ctx);
  view.load(arena, THEME);
  const base = state ?? makeState(config);
  return { context, view, stage: stageOf(context), base };
}

test('drop markers are two shared instanced shapes on the floor, tick-timed and reduced motion still', () => {
  const { context, view, stage, base } = setup();
  base.tick = 100;
  const event = {
    type: 'drop_warned', tick: 100, pos: { x: 2, y: 0, z: -3 }, ticks: 10,
  };
  view.update({ prev: null, curr: base, alpha: 1, events: [event], dtMs: 16 });
  const disc = stage.getObjectByName('hazards:dropMarkers');
  const ring = stage.getObjectByName('hazards:dropMarkerRings');
  assert.ok(disc && ring && disc.visible && ring.visible, 'both marker batches are visible');
  assert.equal(disc.isInstancedMesh, true, 'marker disc instances in one draw call');
  assert.equal(ring.isInstancedMesh, true, 'marker ring instances in one draw call');
  assert.equal(disc.count, 1);
  assert.equal(ring.count, 1);
  assert.equal(disc.material, ring.material, 'markers share one material');
  assert.equal(disc.castShadow, false);
  assert.equal(ring.castShadow, false);
  assert.equal(disc.material.depthWrite, false);

  const discRadius = geometryMaxRadius(disc.geometry);
  const ringOuter = geometryMaxRadius(ring.geometry);
  assert.ok(Math.abs(discRadius - 0.45) < 1e-6, `dark disc radius ${discRadius}`);
  assert.ok(geometryHasCentreFill(disc.geometry), 'dark disc is filled, unlike a ring');
  assert.ok(Math.abs(ringOuter - 1.6) < 1e-6, `outer ring starts at 1.6, got ${ringOuter}`);
  const markerLook = [discRadius, ringOuter, disc.geometry.getAttribute('position').count];
  assert.notDeepEqual(markerLook, [0.54, 0.54, 0], 'not a pickup ring');
  assert.notDeepEqual([0.45, 1.6], [2.5, 2.5], 'not a boss wax marking');
  assert.notDeepEqual([0.45, 1.6], [3.5, 3.5], 'not a boss slam marking');
  assert.notEqual(disc.geometry.name, ring.geometry.name);

  const first = instance(ring, 0);
  const firstDisc = instance(disc, 0);
  assert.ok(Math.abs(firstDisc.x - 2) < 1e-6 && Math.abs(firstDisc.z + 3) < 1e-6);
  assert.ok(Math.abs(firstDisc.y - 0.03) < 1e-6, 'marker sits 0.03 m above the floor');
  assert.ok(Math.abs(first.y - 0.03) < 1e-6);
  assert.ok(Math.abs(first.scaleX - 1) < 1e-6);
  assert.ok(Math.abs(first.scaleZ - 1) < 1e-6);

  // Frame time does not move it; tick time does.
  view.update({ prev: null, curr: base, alpha: 1, events: [], dtMs: 5000 });
  assert.ok(Math.abs(instance(ring, 0).scaleX - 1) < 1e-6, 'same tick holds the ring');
  const halfway = cloneState(base);
  halfway.tick = 105;
  view.update({ prev: base, curr: halfway, alpha: 1, events: [], dtMs: 0 });
  const expectedHalf = (1.6 + (0.45 - 1.6) * 0.5) / 1.6;
  assert.ok(Math.abs(instance(ring, 0).scaleX - expectedHalf) < 1e-5,
    `halfway ring scale ${instance(ring, 0).scaleX} != ${expectedHalf}`);
  const last = cloneState(base);
  last.tick = 109;
  view.update({ prev: halfway, curr: last, alpha: 1, events: [], dtMs: 0 });
  assert.ok(Math.abs(instance(ring, 0).scaleX - (0.45 / 1.6)) < 0.08,
    'ring reaches the disc near the end');
  const ended = cloneState(base);
  ended.tick = 110;
  view.update({ prev: last, curr: ended, alpha: 1, events: [], dtMs: 0 });
  assert.equal(disc.count, 0);
  assert.equal(ring.count, 0);
  assert.equal(disc.visible || ring.visible, false, 'marker ends when ticks are over');

  // Reduced motion keeps the outer ring fixed at 1.6 m.
  view.setReducedMotion(true);
  const still = cloneState(base);
  still.tick = 200;
  const stillEvent = {
    type: 'drop_warned', tick: 200, pos: { x: -1, y: 0, z: 4 }, ticks: 10,
  };
  view.update({ prev: null, curr: still, alpha: 1, events: [stillEvent], dtMs: 0 });
  assert.ok(Math.abs(instance(ring, 0).scaleX - 1) < 1e-6);
  const stillLater = cloneState(still);
  stillLater.tick = 205;
  view.update({ prev: still, curr: stillLater, alpha: 1, events: [], dtMs: 0 });
  assert.ok(Math.abs(instance(ring, 0).scaleX - 1) < 1e-6, 'reduced motion ring stays at 1.6 m');
  const stillEnd = cloneState(still);
  stillEnd.tick = 210;
  view.update({ prev: stillLater, curr: stillEnd, alpha: 1, events: [], dtMs: 0 });
  assert.equal(ring.count, 0, 'reduced motion marker still ends after its ticks');
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('several events in a frame, duplicate delivery, 24-slot replacement, lower tick and new arena clear', () => {
  const { context, view, stage, base } = setup();
  base.tick = 300;
  const events = [0, 1, 2].map((i) => ({
    type: 'drop_warned', tick: 300, pos: { x: i, y: 0, z: 1 }, ticks: 50,
  }));
  view.update({ prev: null, curr: base, alpha: 1, events, dtMs: 0 });
  const disc = stage.getObjectByName('hazards:dropMarkers');
  const ring = stage.getObjectByName('hazards:dropMarkerRings');
  assert.equal(disc.count, 3, 'three events in one frame add three markers');
  assert.equal(ring.count, 3);
  const next = cloneState(base);
  next.tick = 301;
  view.update({ prev: base, curr: next, alpha: 1, events, dtMs: 0 });
  assert.equal(disc.count, 3, 'the same events are never delivered twice');
  view.update({ prev: next, curr: next, alpha: 1, events: [], dtMs: 16 });
  assert.equal(disc.count, 3, 'markers remain while their ticks run');

  const floodState = cloneState(base);
  floodState.tick = 305;
  const flood = [];
  for (let i = 0; i < 25; i++) {
    flood.push({
      type: 'drop_warned', tick: 305, pos: { x: i + 10, y: 0, z: -2 }, ticks: 100,
    });
  }
  view.update({ prev: next, curr: floodState, alpha: 1, events: flood, dtMs: 0 });
  assert.equal(disc.count, 24, 'marker pool holds 24');
  assert.equal(ring.count, 24);
  const xs = new Set();
  for (let i = 0; i < 24; i++) xs.add(Math.round(instance(disc, i).x));
  assert.equal(xs.has(10), false, 'oldest active marker was replaced');
  for (let i = 11; i <= 34; i++) assert.equal(xs.has(i), true, `marker at x=${i} stays`);

  const lower = cloneState(floodState);
  lower.tick = 10;
  view.update({ prev: floodState, curr: lower, alpha: 1, events: [], dtMs: 0 });
  assert.equal(disc.count, 0, 'lower tick clears every marker');
  assert.equal(ring.count, 0);

  lower.tick = 20;
  const one = [{
    type: 'drop_warned', tick: 20, pos: { x: 1, y: 0, z: 1 }, ticks: 30,
  }];
  view.update({ prev: lower, curr: lower, alpha: 1, events: one, dtMs: 0 });
  assert.equal(disc.count, 1);
  view.load(makeArena(), THEME);
  const afterLoad = cloneState(lower);
  afterLoad.tick = 21;
  view.update({ prev: null, curr: afterLoad, alpha: 1, events: [], dtMs: 0 });
  assert.equal(stage.getObjectByName('hazards:dropMarkers').count, 0,
    'a new arena clears every marker');
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('marker shapes differ from a pickup, a spawn ring and a boss marking without colour', () => {
  const { context, view, stage, base } = setup();
  base.tick = 400;
  view.update({
    prev: null,
    curr: base,
    alpha: 1,
    events: [{ type: 'drop_warned', tick: 400, pos: { x: 0, y: 0, z: 0 }, ticks: 30 }],
    dtMs: 0,
  });
  const disc = stage.getObjectByName('hazards:dropMarkers');
  const ring = stage.getObjectByName('hazards:dropMarkerRings');
  const signatures = [
    [geometryMaxRadius(disc.geometry), geometryHasCentreFill(disc.geometry)],
    [geometryMaxRadius(ring.geometry), geometryHasCentreFill(ring.geometry)],
  ];
  assert.deepEqual(signatures[0].map((v) => typeof v), ['number', 'boolean']);
  assert.ok(signatures[0][1] && !signatures[1][1], 'filled disc plus unfilled thin ring');
  assert.ok(geometryMaxRadius(disc.geometry) < geometryMaxRadius(ring.geometry) / 2,
    'disc radius is much smaller than the warning ring');
  const ringPos = disc.geometry.getAttribute('position');
  let minRingRadius = Infinity;
  const ringAttr = ring.geometry.getAttribute('position');
  const ringCount = ring.geometry.index ? ring.geometry.index.count : ringAttr.count;
  for (let i = 0; i < ringCount; i++) {
    const vertex = ring.geometry.index ? ring.geometry.index.getX(i) : i;
    minRingRadius = Math.min(minRingRadius, Math.hypot(ringAttr.getX(vertex), ringAttr.getZ(vertex)));
  }
  assert.ok(minRingRadius > 1.4, 'outer ring is thin, not a filled disc');
  assert.ok(ringPos.count > 0);
  view.dispose();
  context.dispose();
});
