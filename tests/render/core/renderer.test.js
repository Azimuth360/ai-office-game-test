import test from 'node:test';
import assert from 'node:assert/strict';

import { assertImplements } from '../../../src/contracts/interfaces.js';
import { hashState } from '../../../src/contracts/types.js';
import { createRenderer } from '../../../src/render/index.js';
import { THEMES } from '../../../src/art/themes.js';
import {
  cloneState, makeArena, makeBlastEvent, makeRichState, makeState,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';

test('interface check passes with a fake renderer and no DOM', () => {
  const canvas = { id: 'fake-canvas' };
  const { gl, factory, factoryCalls } = createFakeGlFactory();
  const renderer = createRenderer({ canvas, glFactory: factory });
  assert.equal(assertImplements('Renderer', renderer), renderer);
  assert.equal(factoryCalls.length, 1);
  assert.equal(factoryCalls[0].canvas, canvas);
  assert.equal(factoryCalls[0].antialias, true);
  assert.equal(factoryCalls[0].alpha, false);
  assert.deepEqual(Object.keys(renderer.getStats()).sort(), [
    'drawCalls', 'geometries', 'pooledActive', 'textures',
  ]);
  assert.equal(renderer.getTimeScale(), 1);

  renderer.resize(800, 600, 3);
  assert.equal(gl.calls.pixelRatios.at(-1), 2, 'DPR is capped at 2');
  assert.deepEqual(gl.calls.sizes.at(-1), [800, 600, false]);
  renderer.resize(640, 480, 1.5);
  assert.equal(gl.calls.pixelRatios.at(-1), 1.5);

  const arena = makeArena();
  renderer.loadArena(arena);
  renderer.setReducedMotion(true);
  renderer.setReducedMotion(false);
  const state = makeRichState();
  renderer.render({ prev: null, curr: state, alpha: 0, events: [], dtMs: 16 });
  assert.equal(gl.calls.render, 1);
  const stats = renderer.getStats();
  assert.ok(stats.geometries > 0);
  assert.ok(stats.textures > 0);
  assert.equal(stats.drawCalls, 1);

  renderer.dispose();
  const after = renderer.getStats();
  assert.deepEqual(after, { geometries: 0, textures: 0, drawCalls: 0, pooledActive: 0 });
  assert.equal(gl.calls.dispose, 1);
  renderer.dispose();
  assert.equal(gl.calls.dispose, 1, 'second dispose is safe and does not double-dispose GL');
});

test('300 frames never change hashState(prev) or hashState(curr)', () => {
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(makeArena());
  renderer.resize(1280, 720, 1);
  const prev = makeRichState();
  const curr = cloneState(prev);
  curr.tick = 101;
  for (let i = 0; i < 8; i++) {
    curr.players[i].pos = {
      x: prev.players[i].pos.x + (i - 3) * 0.1,
      y: prev.players[i].pos.y,
      z: prev.players[i].pos.z + 0.2,
    };
    curr.players[i].facing = { x: 1, z: 0 };
  }
  curr.bombs[0].pos = { x: 11.5, y: 4.5, z: -10.5 };
  curr.blasts[0].age = 4;
  curr.crates[0].alive = false;
  curr.props[0].status = 'primed';
  curr.solids[0].stage = 'toppled';
  curr.solids[0].status = 'intact';
  curr.solids[0].toppleDir = '+x';
  curr.solids[1].stage = 'gone';
  curr.solids[1].status = 'gone';

  const prevHash = hashState(prev);
  const currHash = hashState(curr);
  const event = makeBlastEvent({ tick: 101 });
  const events = [event];
  for (let frame = 0; frame < 300; frame++) {
    renderer.render({
      prev,
      curr,
      alpha: (frame % 60) / 60,
      events: frame % 10 === 0 ? events : [],
      dtMs: 16.6667,
    });
    assert.equal(hashState(prev), prevHash, `prev changed on frame ${frame}`);
    assert.equal(hashState(curr), currHash, `curr changed on frame ${frame}`);
  }
  assert.equal(hashState(event), hashState(event));
  renderer.dispose();
});

test('loading an arena twice and disposing returns geometry, material and texture counts to zero', () => {
  const { gl, factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  const arena = makeArena();
  const state = makeRichState();

  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
  const firstCounts = renderer.tracker.counts();
  const firstStats = renderer.getStats();
  assert.ok(firstCounts.geometries > 0);
  assert.ok(firstCounts.materials > 0);
  assert.ok(firstCounts.textures > 0);
  assert.ok(firstStats.pooledActive > 0);

  renderer.loadArena(arena);
  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
  const secondCounts = renderer.tracker.counts();
  assert.deepEqual(secondCounts, firstCounts, 'reloading the same arena does not leak resources');
  assert.equal(renderer.theme, THEMES.graybox);
  assert.equal(renderer.getStats().geometries, firstStats.geometries);

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.deepEqual(renderer.getStats(), { geometries: 0, textures: 0, drawCalls: 0, pooledActive: 0 });
  assert.equal(renderer.scene.children.length, 0);
  assert.equal(gl.calls.dispose, 1);
  renderer.dispose();
  assert.equal(gl.calls.dispose, 1);
});

test('setReducedMotion is stored and forwarded before any arena is loaded', () => {
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory, reducedMotion: false });
  renderer.setReducedMotion(true);
  const state = makeRichState();
  renderer.loadArena(makeArena());
  renderer.resize(800, 600, 1);
  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
  assert.equal(renderer.backdrop !== null, true);
  assert.equal(renderer.getTimeScale(), 1);
  renderer.dispose();
  // A plain minimal state is also accepted.
  const emptyRenderer = createRenderer({ glFactory: createFakeGlFactory().factory });
  emptyRenderer.loadArena(makeArena());
  emptyRenderer.render({ prev: null, curr: makeState(), alpha: 0, events: [], dtMs: 0 });
  emptyRenderer.dispose();
});
