// Blast view checks: event radii, ageing order, the 32-record pool, the fixed
// VFX pools and resource-free updates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPAND_MS, blastGrowth } from '../../../src/art/shaders/plasma.js';
import { THEMES } from '../../../src/art/themes.js';
import { createBlastsView } from '../../../src/render/views/blasts.js';
import { createVfx } from '../../../src/art/vfx.js';
import {
  box, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';

const near = (got, want, message, slack = 1e-4) => assert.ok(Math.abs(got - want) <= slack, `${message}: ${got} is not ${want}`);

function flatArena() {
  return makeArena({
    solids: [box(1, 'floor', [-18, -1, -14], [18, 0, 14])],
    ramps: [], crates: [], hazards: [], props: [],
  });
}

function blastEvent(over = {}) {
  return {
    type: 'blast', tick: 100, blastId: 1002, bombId: 1000, propId: null, ownerId: 0,
    pos: { x: 0, y: 0.5, z: 0 }, radius: 3.21, shockwaveRadius: 5.43, tier: 2,
    variant: 'standard', chainId: 1, chainIndex: 1, multiplier: 1,
    ...over,
  };
}

function emptyState(arena) {
  return makeState(makeConfig(arena));
}

function plasmaMesh(root) {
  return root.children.find((node) => node.name === 'plasma');
}
function ringMesh(root) {
  return root.children.find((node) => node.name === 'shockring');
}
function vfxNodes(root) {
  const found = { smoke: null, embers: null, tethers: null, scorches: [] };
  root.traverse((node) => {
    const kind = node.userData?.kind;
    if (kind === 'smoke') found.smoke = node;
    else if (kind === 'embers') found.embers = node;
    else if (kind === 'tethers') found.tethers = node;
    else if (kind === 'scorch' && node.isMesh) found.scorches.push(node);
  });
  return found;
}

function instanceValues(mesh, attribute, component = 'w') {
  const attr = mesh.geometry.attributes[attribute];
  const values = [];
  for (let i = 0; i < mesh.geometry.instanceCount; i++) {
    values.push(typeof component === 'number' ? attr.array[i * attr.itemSize + component] : attr[`get${component.toUpperCase()}`](i));
  }
  return values;
}

test('blast radius and shockwave radius come from the event, after ageing first', () => {
  const arena = flatArena();
  const state = emptyState(arena);
  const context = makeViewContext();
  const view = createBlastsView(context.ctx);
  view.load(arena, THEMES.graybox);

  const first = blastEvent({ pos: { x: 1, y: 0.5, z: 0 }, radius: 3.21, shockwaveRadius: 5.43 });
  view.update({ prev: null, curr: state, alpha: 1, events: [first], dtMs: 0, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  const plasma = plasmaMesh(view.root);
  const rings = ringMesh(view.root);
  const plasmaAttr = plasma.geometry.attributes.aSphere;
  const plasmaFade = plasma.geometry.attributes.aFade;
  let outerAtZero = 0;
  for (let i = 0; i < plasma.geometry.instanceCount; i++) {
    if (plasmaFade.getW(i) === 1) continue; // the larger flat core flash is not the outer shell
    outerAtZero = Math.max(outerAtZero, plasmaAttr.getW(i));
  }
  near(outerAtZero, 3.21 * blastGrowth(0), 'plasma outer shell at age 0');
  const ringAttr = rings.geometry.attributes.aSphere;
  assert.equal(rings.geometry.instanceCount, 1);
  near(ringAttr.getW(0), 3.21 * blastGrowth(0), 'ring radius at age 0');
  near(rings.geometry.attributes.aStroke.getZ(0), 5.43 * blastGrowth(0), 'shockwave cue at age 0');

  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: EXPAND_MS, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  let outerFull = 0;
  for (let i = 0; i < plasma.geometry.instanceCount; i++) {
    if (plasmaFade.getW(i) === 1) continue;
    outerFull = Math.max(outerFull, plasmaAttr.getW(i));
  }
  near(outerFull, 3.21, 'plasma reaches the event radius');
  assert.equal(rings.geometry.instanceCount, 1);
  near(ringAttr.getW(0), 3.21, 'ring reaches the event radius');
  near(rings.geometry.attributes.aStroke.getZ(0), 5.43, 'shockwave reaches the event radius');

  // Existing blasts age by dtMs FIRST; a new blast this frame starts at 0.
  const second = blastEvent({
    blastId: 53, pos: { x: 5, y: 0.5, z: 0 }, radius: 1.4, shockwaveRadius: 2,
    tier: 1, variant: 'mini',
  });
  view.update({
    prev: null, curr: state, alpha: 1, events: [second], dtMs: 50,
    zoom: 0.5, pixelsPerMetreAt: () => 20,
  });
  const outerByX = new Map();
  for (let i = 0; i < plasma.geometry.instanceCount; i++) {
    if (plasmaFade.getW(i) === 1) continue;
    const x = Math.round(plasmaAttr.getX(i) * 100) / 100;
    outerByX.set(x, Math.max(outerByX.get(x) ?? 0, plasmaAttr.getW(i)));
  }
  near(outerByX.get(1), 3.21 * blastGrowth(EXPAND_MS + 50), 'older blast was aged first');
  near(outerByX.get(5), 1.4 * blastGrowth(0), 'new blast starts at age 0');

  // Once over, a blast draws nothing without needing to be removed.
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 5000, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  assert.equal(plasma.geometry.instanceCount, 0);
  assert.equal(rings.geometry.instanceCount, 0);

  view.dispose();
  context.dispose();
});

test('the 32-record blast pool overwrites the oldest and never grows', () => {
  const arena = flatArena();
  const state = emptyState(arena);
  const context = makeViewContext();
  const view = createBlastsView(context.ctx);
  view.setReducedMotion(true); // no flash, so Mini is one plasma shell
  view.load(arena, THEMES.graybox);
  const events = [];
  for (let i = 0; i < 33; i++) {
    events.push(blastEvent({
      blastId: 1000 + i, pos: { x: i + 1, y: 0.5, z: 0 }, radius: BOMB_MINI_RADIUS,
      shockwaveRadius: 1.8, tier: 1, variant: 'mini',
    }));
  }
  view.update({ prev: null, curr: state, alpha: 1, events, dtMs: 0, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  const plasma = plasmaMesh(view.root);
  assert.equal(plasma.geometry.instanceCount, 32, 'fixed pool of 32 blasts');
  const xs = new Set();
  const attr = plasma.geometry.attributes.aSphere;
  for (let i = 0; i < plasma.geometry.instanceCount; i++) xs.add(Math.round(attr.getX(i)));
  assert.equal(xs.has(1), false, 'the oldest blast was overwritten');
  for (let x = 2; x <= 33; x++) assert.ok(xs.has(x), `blast at x=${x} survived`);
  view.dispose();
  context.dispose();
});

const BOMB_MINI_RADIUS = 1.4;

test('200 blast events in one frame create no geometry, material, texture or mesh, and load ends all effects', () => {
  const arena = flatArena();
  const state = emptyState(arena);
  const context = makeViewContext();
  const view = createBlastsView(context.ctx);
  view.load(arena, THEMES.graybox);

  // One warm-up frame, then snapshot every resource and object identity.
  view.update({
    prev: null, curr: state, alpha: 1,
    events: [blastEvent({ blastId: 7, pos: { x: 0, y: 0.5, z: 0 }, radius: 4.75, tier: 3 })],
    dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20,
  });
  const countsBefore = context.tracker.counts();
  const childrenBefore = view.root.children.slice();
  const meshesBefore = [];
  view.root.traverse((node) => { if (node.isMesh || node.isLine) meshesBefore.push(node); });
  const plasma = plasmaMesh(view.root);
  const rings = ringMesh(view.root);
  const plasmaGeo = plasma.geometry;
  const plasmaMat = plasma.material;
  const ringGeo = rings.geometry;
  const ringMat = rings.material;

  const events = [];
  for (let i = 0; i < 200; i++) {
    const size = i % 4;
    const variant = size === 0 ? 'mini' : 'standard';
    const tier = size === 0 ? 1 : size;
    events.push(blastEvent({
      blastId: 2000 + i, pos: { x: (i % 20) - 10, y: 0.5, z: Math.floor(i / 20) - 5 },
      radius: 1.4 + size * 1.1, shockwaveRadius: 2 + size * 1.4,
      tier, variant, chainId: 3, chainIndex: 1 + (i % 5),
    }));
  }
  view.update({
    prev: null, curr: state, alpha: 1, events, dtMs: 16,
    zoom: 0.5, pixelsPerMetreAt: () => 20,
  });

  assert.deepEqual(context.tracker.counts(), countsBefore, 'no new GPU resources');
  assert.equal(view.root.children.length, childrenBefore.length, 'no new root children');
  for (let i = 0; i < childrenBefore.length; i++) assert.equal(view.root.children[i], childrenBefore[i]);
  const meshesAfter = [];
  view.root.traverse((node) => { if (node.isMesh || node.isLine) meshesAfter.push(node); });
  assert.deepEqual(meshesAfter, meshesBefore, 'the same mesh objects are reused');
  assert.equal(plasma.geometry, plasmaGeo);
  assert.equal(plasma.material, plasmaMat);
  assert.equal(rings.geometry, ringGeo);
  assert.equal(rings.material, ringMat);
  assert.ok(plasma.geometry.instanceCount <= plasma.geometry.attributes.aSphere.count);

  view.load(arena, THEMES.graybox);
  assert.equal(plasma.geometry.instanceCount, 0, 'load ends plasma');
  assert.equal(rings.geometry.instanceCount, 0, 'load ends rings');
  const vfx = vfxNodes(view.root);
  assert.equal(vfx.smoke.count, 0);
  assert.equal(vfx.smoke.visible, false);
  assert.equal(vfx.embers.count, 0);
  assert.equal(vfx.embers.visible, false);
  assert.equal(vfx.tethers.visible, false);
  assert.ok(vfx.scorches.every((mesh) => mesh.visible === false));
  assert.deepEqual(context.tracker.counts(), countsBefore, 'load allocates nothing');

  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  assert.equal(plasma.geometry.instanceCount, 0);
  assert.equal(rings.geometry.instanceCount, 0);

  view.dispose();
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('vfx pools smoke, embers, flat scorches below rings and chain tethers that grow on rising chainIndex', () => {
  const arena = flatArena();
  const state = emptyState(arena);
  const context = makeViewContext();
  const view = createBlastsView(context.ctx);
  view.load(arena, THEMES.graybox);
  assert.ok(createVfx); // exported factory is present too

  const ring = ringMesh(view.root);
  const first = blastEvent({
    blastId: 11, pos: { x: -4, y: 0.5, z: 0 }, radius: 2.25, shockwaveRadius: 3.2,
    tier: 1, chainId: 42, chainIndex: 1,
  });
  view.update({ prev: null, curr: state, alpha: 1, events: [first], dtMs: 0, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  const vfx = vfxNodes(view.root);
  assert.ok(vfx.smoke.count > 0, 'smoke puffs spawned');
  assert.ok(vfx.embers.count > 0, 'embers spawned');
  assert.equal(vfx.tethers.visible, false, 'first blast in a chain has no tether');
  const activeScorch = vfx.scorches.find((mesh) => mesh.visible && mesh.userData.active);
  assert.ok(activeScorch, 'a scorch mark is on the floor');
  assert.ok(activeScorch.renderOrder < ring.renderOrder, 'scorch draws below the ring');
  near(activeScorch.position.y, 0.012, 'scorch sits flat on the floor', 0.02);
  assert.equal(activeScorch.material.transparent, true);

  const second = blastEvent({
    blastId: 12, pos: { x: 2, y: 0.5, z: 1 }, radius: 2.25, shockwaveRadius: 3.2,
    tier: 1, chainId: 42, chainIndex: 2,
  });
  view.update({ prev: null, curr: state, alpha: 1, events: [second], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  assert.equal(vfx.tethers.visible, true, 'a tether appears when chainIndex rises');
  assert.equal(vfx.tethers.geometry.drawRange.count, 2, 'one line segment');
  const p = vfx.tethers.geometry.attributes.position.array;
  assert.deepEqual([p[0], p[1], p[2], p[3], p[4], p[5]], [-4, 0.5, 0, 2, 0.5, 1]);

  view.dispose();
  context.dispose();
});
