// Lifecycle checks: reduced motion keeps every ring but drops flashes, floors
// rebuild when solid stages change, and loading twice then disposing frees all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOMB, BOMB_MINI, BLAST } from '../../../src/contracts/constants.js';
import { plasmaLook } from '../../../src/art/shaders/plasma.js';
import { THEMES } from '../../../src/art/themes.js';
import { createBombsView } from '../../../src/render/views/bombs.js';
import { createBlastsView } from '../../../src/render/views/blasts.js';
import {
  box, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';

function flatArena() {
  return makeArena({
    solids: [box(1, 'floor', [-18, -1, -14], [18, 0, 14])],
    ramps: [], crates: [], hazards: [], props: [],
  });
}

function bombOf(id, variant, tier, x, z, extra = {}) {
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const blastRadius = variant === 'mini' ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1];
  return {
    id, ownerId: 0, tier, variant, phase: 'resting', pos: { x, y: radius, z },
    vel: { x: 0, y: 0, z: 0 }, fuseTicks: 30, blastRadius, remote: false,
    carrierId: null, hops: 0, ...extra,
  };
}

function blastEvent(over = {}) {
  return {
    type: 'blast', tick: 100, blastId: 1002, bombId: 1000, propId: null, ownerId: 0,
    pos: { x: 0, y: 0.5, z: 0 }, radius: 4.75, shockwaveRadius: 7, tier: 3,
    variant: 'standard', chainId: 1, chainIndex: 1, multiplier: 1,
    ...over,
  };
}

function stateWith(arena, bombs = []) {
  const state = makeState(makeConfig(arena));
  state.bombs = bombs;
  return state;
}

test('reduced motion disables flashes and shake/hitstop while every ring stays on', () => {
  const arena = flatArena();
  const state = stateWith(arena, [
    bombOf(1, 'mini', 1, -4, 0),
    bombOf(2, 'standard', 3, 4, 0, { fuseTicks: 0 }),
  ]);
  const context = makeViewContext({ reducedMotion: true });
  const bombs = createBombsView(context.ctx);
  bombs.setReducedMotion(true);
  bombs.load(arena, THEMES.graybox);
  bombs.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  const bombRing = bombs.root.children.find((node) => node.name === 'shockring');
  assert.ok(bombRing.geometry.instanceCount > 0, 'danger rings stay on in reduced motion');
  const bombFill = bombRing.geometry.attributes.aFill;
  const bombStroke = bombRing.geometry.attributes.aStroke;
  const bombColors = bombRing.geometry.attributes.aColor;
  const bombSphere = bombRing.geometry.attributes.aSphere;
  let tier3Seen = false;
  for (let i = 0; i < bombRing.geometry.instanceCount; i++) {
    assert.equal(bombFill.getW(i), 0, 'Tier 3 turn is held at 0');
    assert.ok(bombColors.getW(i) > 0, 'ring is visible');
    if (bombSphere.getW(i) === Math.fround(BOMB.blastRadius[2])) {
      tier3Seen = true;
      assert.ok(bombStroke.getY(i) > 0);
      assert.equal(bombColors.getW(i), 1, 'full heat alpha');
    }
    assert.ok(bombSphere.getW(i) === Math.fround(BOMB_MINI.blastRadius)
      || Math.abs(bombSphere.getW(i) - BOMB_MINI.blastRadius) < 1e-5
      || Math.abs(bombSphere.getW(i) - BOMB.blastRadius[2]) < 1e-5, 'danger radius from state');
  }
  assert.ok(tier3Seen, 'Tier 3 ring is present');

  const blasts = createBlastsView(context.ctx);
  blasts.setReducedMotion(true);
  blasts.load(arena, THEMES.graybox);
  blasts.update({
    prev: null, curr: state, alpha: 1, events: [blastEvent()], dtMs: 0,
    zoom: 0.5, pixelsPerMetreAt: () => 20,
  });
  const plasma = blasts.root.children.find((node) => node.name === 'plasma');
  const shock = blasts.root.children.find((node) => node.name === 'shockring');
  const look = plasmaLook('standard', 3, 1);
  assert.equal(plasma.geometry.instanceCount, look.shells.length, 'no extra flash instance');
  const fade = plasma.geometry.attributes.aFade;
  for (let i = 0; i < plasma.geometry.instanceCount; i++) {
    assert.notEqual(fade.getW(i), 1, 'no flat flash shell');
  }
  assert.ok(shock.geometry.instanceCount > 0, 'shock ring stays on in reduced motion');
  assert.ok(shock.geometry.attributes.aSphere.getW(0) > 0);

  bombs.dispose();
  blasts.dispose();
  context.dispose();
});

test('floors are rebuilt when a solid stage changes', () => {
  const arena = makeArena({
    solids: [box(1, 'crumble', [0, 0, 0], [4, 1, 4], true)],
    ramps: [], crates: [], hazards: [], props: [],
  });
  const state = stateWith(arena, [bombOf(1, 'mini', 1, 2, 2, { pos: { x: 2, y: 1.21, z: 2 }, blastRadius: 1.4 })]);
  const context = makeViewContext();
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  const ring = view.root.children.find((node) => node.name === 'shockring');
  assert.equal(ring.geometry.instanceCount, 1, 'ring sits on the crumble deck');

  state.solids[0].stage = 'gone';
  state.solids[0].status = 'gone';
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  assert.equal(ring.geometry.instanceCount, 0, 'gone floor removed from the ring patches');

  state.solids[0].stage = 'intact';
  state.solids[0].status = 'intact';
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  assert.equal(ring.geometry.instanceCount, 1, 'restored floor is rebuilt');

  view.dispose();
  context.dispose();
});

test('load twice then dispose returns all tracker counts to zero and frees batch resources', () => {
  const arena = flatArena();
  const state = stateWith(arena, [bombOf(1, 'standard', 3, 0, 0)]);
  const factories = [
    ['bombs', createBombsView, 'shockring'],
    ['blasts', createBlastsView, 'plasma'],
  ];
  for (const [name, factory, batchName] of factories) {
    const context = makeViewContext();
    const view = factory(context.ctx);
    context.shadows.loadArena(arena);
    view.load(arena, THEMES.graybox);
    view.update({
      prev: null, curr: state, alpha: 1,
      events: [blastEvent()], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20,
    });
    const firstCounts = context.tracker.counts();
    const ring = view.root.children.find((node) => node.name === 'shockring');
    const batch = view.root.children.find((node) => node.name === batchName);
    assert.ok(batch, `${name} batch exists`);
    const freed = [];
    for (const mesh of [ring, batch]) {
      if (!mesh) continue;
      mesh.geometry.addEventListener('dispose', () => freed.push('geometry'));
      mesh.material.addEventListener('dispose', () => freed.push('material'));
    }

    view.load(arena, THEMES.graybox);
    view.update({
      prev: null, curr: state, alpha: 1,
      events: [blastEvent()], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20,
    });
    assert.deepEqual(context.tracker.counts(), firstCounts, `${name}: loading twice does not leak`);

    view.dispose();
    view.dispose();
    assert.equal(view.root.children.length, 0, `${name}: root cleared`);
    assert.ok(freed.includes('geometry') && freed.includes('material'), `${name}: batches disposed`);
    assert.equal(context.shadows.activeCount(), 0, `${name}: view disposed cleanly`);
    context.dispose();
    assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 },
      `${name}: view and context released every resource`);
  }
});
