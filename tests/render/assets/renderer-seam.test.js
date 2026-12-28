import test from 'node:test';
import assert from 'node:assert/strict';

import { createRenderer } from '../../../src/render/index.js';
import { assetsOf, createAssetCache } from '../../../src/render/assets/index.js';
import {
  cloneState, makeArena, makeBlastEvent, makeRichState,
} from '../helpers/fixtures.js';
import { countDrawCalls, countShadowDrawCalls } from '../helpers/draw-calls.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { makeEntry, makeManifest } from './helpers.js';

/** Yields to the event loop so cache workers can finish. */
function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

/** A deferred promise used to hold one asset load open. */
function makeDeferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

test('120 match frames draw the same without assets and with an empty cache', async () => {
  const cache = createAssetCache({
    manifest: makeManifest([]),
    loadBytes: () => { throw new Error('an empty manifest must not load'); },
    parse: () => { throw new Error('an empty manifest must not parse'); },
    warn: () => {},
  });
  assert.equal((await cache.preload()).state, 'ready');

  const plain = createRenderer({ glFactory: createFakeGlFactory().factory });
  const cached = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: cache,
  });
  assert.equal(plain.assets, null);
  assert.equal(cached.assets, cache);
  assert.equal(assetsOf(plain.scene), null);
  assert.equal(assetsOf(cached.scene), cache);

  const arena = makeArena();
  const state = makeRichState();
  const curr = cloneState(state);
  curr.tick = 101;
  const event = makeBlastEvent({ tick: 101 });
  plain.loadArena(arena);
  cached.loadArena(arena);
  plain.resize(1280, 720, 1);
  cached.resize(1280, 720, 1);

  for (let frame = 0; frame < 120; frame += 1) {
    const rendered = {
      prev: state,
      curr,
      alpha: (frame % 60) / 60,
      events: frame % 10 === 0 ? [event] : [],
      dtMs: 16.6667,
    };
    plain.render(rendered);
    cached.render(rendered);
  }

  assert.equal(cached.gl.calls.render, 120);
  assert.equal(countDrawCalls(plain.scene), countDrawCalls(cached.scene));
  assert.equal(countShadowDrawCalls(plain.scene), countShadowDrawCalls(cached.scene));
  assert.deepEqual(plain.tracker.counts(), cached.tracker.counts());
  assert.deepEqual(plain.getStats(), cached.getStats());
  assert.deepEqual(Object.keys(cached.getStats()).sort(), [
    'drawCalls', 'geometries', 'pooledActive', 'textures',
  ]);

  plain.dispose();
  cached.dispose();
  assert.equal(countDrawCalls(cached.scene), 0);
  assert.equal(countShadowDrawCalls(cached.scene), 0);
  assert.deepEqual(cached.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.deepEqual(cached.getStats(), {
    geometries: 0, textures: 0, drawCalls: 0, pooledActive: 0,
  });
});

test('latch runs only at loadArena and cache assets dispose after the views', async () => {
  let assetDisposals = 0;
  const makeAssetScene = () => ({
    traverse(fn) {
      fn({
        geometry: { dispose() { assetDisposals += 1; } },
        material: null,
        children: [],
      });
    },
  });
  const pendingB = makeDeferred();
  const cache = createAssetCache({
    manifest: makeManifest([
      makeEntry({ id: 'a', bytes: 1 }),
      makeEntry({ id: 'b', bytes: 2 }),
    ]),
    loadBytes: (entry) => (entry.id === 'b'
      ? pendingB.promise
      : Promise.resolve(new ArrayBuffer(entry.bytes))),
    parse: () => ({ scene: makeAssetScene(), animations: [] }),
    warn: () => {},
    concurrency: 2,
  });
  let latchCalls = 0;
  const originalLatch = cache.latch;
  cache.latch = () => {
    latchCalls += 1;
    originalLatch();
  };
  const preload = cache.preload();
  await tick();
  assert.equal(cache.get('a'), null);
  assert.equal(latchCalls, 0);

  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory, assets: cache });
  assert.equal(renderer.assets, cache);
  assert.equal(assetsOf(renderer.scene), cache);
  assert.equal(latchCalls, 0, 'creating the renderer does not latch');

  const arena = makeArena();
  renderer.loadArena(arena);
  assert.equal(latchCalls, 1, 'the first loadArena latches');
  assert.ok(cache.get('a'));
  assert.equal(cache.get('b'), null);

  const plain = createRenderer({ glFactory: createFakeGlFactory().factory });
  plain.loadArena(arena);
  assert.deepEqual(
    renderer.tracker.counts(), plain.tracker.counts(),
    'cache resources are never added to the renderer tracker',
  );

  pendingB.resolve(new ArrayBuffer(2));
  await preload;
  assert.equal(cache.get('b'), null, 'an asset finishing after latch is not visible yet');
  assert.equal(cache.status().loaded, 2);
  assert.equal(cache.status().latched, 1);

  const state = makeRichState();
  for (let frame = 0; frame < 20; frame += 1) {
    renderer.render({
      prev: state, curr: state, alpha: 0, events: [], dtMs: 16,
    });
  }
  assert.equal(latchCalls, 1, 'render never latches');
  assert.equal(cache.get('b'), null, 'art does not change during a match');

  const oldBackdrop = renderer.backdrop;
  let latchAtBackdropDispose = null;
  const originalBackdropDispose = oldBackdrop.dispose;
  oldBackdrop.dispose = () => {
    latchAtBackdropDispose = latchCalls;
    return originalBackdropDispose();
  };
  let latchAtViewLoad = null;
  const originalViewLoad = renderer.views[0].load;
  renderer.views[0].load = (nextArena, theme) => {
    latchAtViewLoad = latchCalls;
    return originalViewLoad(nextArena, theme);
  };

  renderer.loadArena(arena);
  assert.equal(latchCalls, 2);
  assert.equal(latchAtBackdropDispose, 2, 'latch runs before the old backdrop is disposed');
  assert.equal(latchAtViewLoad, 2, 'latch runs before views load');
  assert.ok(cache.get('b'), 'the next arena load shows the newly finished asset');

  renderer.loadArena(null);
  assert.equal(latchCalls, 3, 'loadArena(null) latches too');

  let disposalsAtLastView = null;
  const lastView = renderer.views[renderer.views.length - 1];
  const originalDispose = lastView.dispose;
  lastView.dispose = () => {
    disposalsAtLastView = assetDisposals;
    return originalDispose();
  };
  renderer.dispose();
  assert.equal(disposalsAtLastView, 0, 'views dispose before the asset cache');
  assert.equal(assetDisposals, 2, 'both cached assets were released after the views');
  assert.equal(cache.get('a'), null);
  assert.equal(cache.get('b'), null);
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.deepEqual(renderer.getStats(), {
    geometries: 0, textures: 0, drawCalls: 0, pooledActive: 0,
  });
  renderer.dispose();
  assert.equal(assetDisposals, 2, 'a second dispose releases the cache once');
  plain.dispose();
});
