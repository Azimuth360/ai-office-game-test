import test from 'node:test';
import assert from 'node:assert/strict';

import { createAssetCache } from '../../../src/render/assets/cache.js';
import { makeEntry, makeManifest } from './helpers.js';

/** A promise with externally callable resolve and reject. */
function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Yields to the event loop so worker continuations can run. */
function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Builds fake GPU resources whose dispose calls are counted. */
function makeResources() {
  const counts = { geometry: 0, material: 0, texture: 0, close: 0 };
  const makeTexture = (closeable = true) => {
    const image = closeable ? { close() { counts.close += 1; } } : {};
    return { isTexture: true, image, dispose() { counts.texture += 1; } };
  };
  const makeMaterial = (texture) => ({
    isMaterial: true, map: texture, dispose() { counts.material += 1; },
  });
  const makeGeometry = () => ({ dispose() { counts.geometry += 1; } });
  const makeMesh = (geometry, material) => ({
    isMesh: true, geometry, material, children: [],
    traverse(fn) { fn(this); },
  });
  const makeScene = (...meshes) => ({
    children: meshes,
    traverse(fn) {
      fn(this);
      for (const mesh of meshes) mesh.traverse(fn);
    },
  });
  return { counts, makeTexture, makeMaterial, makeGeometry, makeMesh, makeScene };
}

test('preload runs once, resolves with status, and follows manifest order', async () => {
  const order = [];
  const entries = [
    makeEntry({ id: 'a', bytes: 1 }),
    makeEntry({ id: 'b', bytes: 2 }),
    makeEntry({ id: 'c', bytes: 3 }),
  ];
  let warnings = 0;
  const cache = createAssetCache({
    manifest: makeManifest(entries),
    loadBytes: async (entry) => {
      order.push(entry.id);
      return new ArrayBuffer(entry.bytes);
    },
    parse: (buffer) => ({ scene: { size: buffer.byteLength }, animations: [] }),
    warn: () => { warnings += 1; },
    concurrency: 1,
  });
  const first = cache.preload();
  assert.equal(cache.preload(), first, 'preload returns the same promise');
  const result = await first;
  assert.equal(cache.preload(), first);
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.equal(warnings, 0);
  assert.deepEqual(result, {
    state: 'ready', total: 3, loaded: 3, latched: 0, failed: [],
  });
  assert.deepEqual(result, cache.status());
});

test('preload keeps at most concurrency entries in flight in manifest order', async () => {
  const entries = ['a', 'b', 'c', 'd', 'e'].map((id, index) => (
    makeEntry({ id, bytes: index + 1 })
  ));
  const started = [];
  const pending = new Map();
  let active = 0;
  let maxActive = 0;
  const cache = createAssetCache({
    manifest: makeManifest(entries),
    loadBytes: (entry) => {
      started.push(entry.id);
      active += 1;
      maxActive = Math.max(maxActive, active);
      const deferred = makeDeferred();
      pending.set(entry.id, deferred);
      return deferred.promise.finally(() => { active -= 1; });
    },
    parse: (buffer) => ({ scene: { size: buffer.byteLength }, animations: [] }),
    warn: () => {},
    concurrency: 2,
  });
  const promise = cache.preload();
  assert.deepEqual(started, ['a', 'b'], 'first two start synchronously in manifest order');
  assert.equal(active, 2);
  assert.equal(maxActive, 2);

  pending.get('a').resolve(new ArrayBuffer(1));
  await tick();
  assert.deepEqual(started, ['a', 'b', 'c']);
  assert.ok(active <= 2);

  pending.get('b').resolve(new ArrayBuffer(2));
  await tick();
  assert.deepEqual(started, ['a', 'b', 'c', 'd']);
  assert.ok(active <= 2);

  pending.get('c').resolve(new ArrayBuffer(3));
  await tick();
  assert.deepEqual(started, ['a', 'b', 'c', 'd', 'e']);
  assert.ok(active <= 2);

  pending.get('d').resolve(new ArrayBuffer(4));
  pending.get('e').resolve(new ArrayBuffer(5));
  const status = await promise;
  assert.equal(maxActive, 2, 'never more than two loads at once');
  assert.equal(status.state, 'ready');
  assert.equal(status.loaded, 5);
});

test('every failure kind fails only its asset and warns once', async () => {
  const entries = [
    makeEntry({ id: 'good', bytes: 8 }),
    makeEntry({ id: 'loadSync', bytes: 9 }),
    makeEntry({ id: 'loadAsync', bytes: 10 }),
    makeEntry({ id: 'mismatch', bytes: 11 }),
    makeEntry({ id: 'parseSync', bytes: 13 }),
    makeEntry({ id: 'parseAsync', bytes: 14 }),
  ];
  const warned = [];
  const cache = createAssetCache({
    manifest: makeManifest(entries),
    loadBytes: (entry) => {
      if (entry.id === 'loadSync') throw new Error('sync load boom');
      if (entry.id === 'loadAsync') return Promise.reject(new Error('async load boom'));
      if (entry.id === 'mismatch') return new ArrayBuffer(entry.bytes + 1);
      return new ArrayBuffer(entry.bytes);
    },
    parse: (buffer) => {
      if (buffer.byteLength === 13) throw new Error('sync parse boom');
      if (buffer.byteLength === 14) return Promise.reject(new Error('async parse boom'));
      return { scene: { size: buffer.byteLength }, animations: [] };
    },
    warn: (message) => { warned.push(message); },
    concurrency: 3,
  });
  const result = await cache.preload();
  assert.equal(result.state, 'partial');
  assert.equal(result.total, 6);
  assert.equal(result.loaded, 1);
  assert.equal(result.failed.length, 5);
  assert.deepEqual(
    result.failed.map((failure) => failure.id),
    ['loadSync', 'loadAsync', 'mismatch', 'parseSync', 'parseAsync'],
    'failed list follows manifest order',
  );
  const reasons = Object.fromEntries(result.failed.map((f) => [f.id, f.reason]));
  assert.match(reasons.loadSync, /sync load boom/);
  assert.match(reasons.loadAsync, /async load boom/);
  assert.match(reasons.mismatch, /byte length 12 does not match 11/);
  assert.match(reasons.parseSync, /sync parse boom/);
  assert.match(reasons.parseAsync, /async parse boom/);
  assert.equal(warned.length, 5, 'warn once per failed asset');
  for (const id of ['loadSync', 'loadAsync', 'mismatch', 'parseSync', 'parseAsync']) {
    assert.equal(warned.filter((message) => message.includes(id)).length, 1, id);
  }
  cache.latch();
  assert.equal(cache.get('good').scene.size, 8);
  for (const id of ['loadSync', 'loadAsync', 'mismatch', 'parseSync', 'parseAsync']) {
    assert.equal(cache.get(id), null, `${id} was not latched`);
  }
  assert.equal(cache.status().latched, 1);
});

test('a throwing warn callback does not stop the preload', async () => {
  let warnCalls = 0;
  const cache = createAssetCache({
    manifest: makeManifest([
      makeEntry({ id: 'good', bytes: 1 }),
      makeEntry({ id: 'bad', bytes: 2 }),
    ]),
    loadBytes: (entry) => (entry.id === 'bad'
      ? Promise.reject(new Error('bad asset'))
      : new ArrayBuffer(entry.bytes)),
    parse: () => ({ scene: {}, animations: [] }),
    warn: () => {
      warnCalls += 1;
      throw new Error('warn boom');
    },
    concurrency: 1,
  });
  const result = await cache.preload();
  assert.equal(warnCalls, 1);
  assert.equal(result.state, 'partial');
  assert.equal(result.loaded, 1);
  assert.equal(result.failed.length, 1);
});

test('latch makes finished assets visible, never before and never mid-load', async () => {
  const pending = new Map();
  const cache = createAssetCache({
    manifest: makeManifest([
      makeEntry({ id: 'a', bytes: 1 }),
      makeEntry({ id: 'b', bytes: 2 }),
    ]),
    loadBytes: (entry) => {
      const deferred = makeDeferred();
      pending.set(entry.id, deferred);
      return deferred.promise;
    },
    parse: (buffer) => ({
      scene: { size: buffer.byteLength },
      animations: [{ name: `anim${buffer.byteLength}` }],
    }),
    warn: () => {},
    concurrency: 2,
  });
  const promise = cache.preload();
  assert.equal(cache.status().state, 'loading');
  assert.equal(cache.get('a'), null);

  pending.get('a').resolve(new ArrayBuffer(1));
  await tick();
  assert.equal(cache.get('a'), null, 'finished but not latched yet');
  assert.equal(cache.status().loaded, 1);
  assert.equal(cache.status().latched, 0);

  cache.latch();
  assert.deepEqual(cache.get('a'), {
    id: 'a', scene: { size: 1 }, animations: [{ name: 'anim1' }],
  });
  assert.equal(cache.get('b'), null);
  assert.equal(cache.get('missing'), null);
  assert.equal(cache.status().latched, 1);

  pending.get('b').resolve(new ArrayBuffer(2));
  const result = await promise;
  assert.equal(cache.get('b'), null, 'an asset finishing after latch waits for the next latch');
  assert.equal(result.state, 'ready');
  assert.equal(result.loaded, 2);
  assert.equal(result.latched, 1, 'status() is taken when preload finishes');
  cache.latch();
  assert.equal(cache.get('b').scene.size, 2);
  cache.latch();
  assert.equal(cache.status().latched, 2);
});

test('status is a new object in every state, including ready when empty', async () => {
  let loads = 0;
  const idleCache = createAssetCache({
    manifest: makeManifest([makeEntry({ id: 'a', bytes: 1 })]),
    loadBytes: () => { loads += 1; },
    parse: () => ({ scene: {}, animations: [] }),
  });
  const idle = idleCache.status();
  assert.deepEqual(idle, { state: 'idle', total: 1, loaded: 0, latched: 0, failed: [] });
  assert.notEqual(idleCache.status(), idle);
  idle.loaded = 99;
  idle.failed.push({ id: 'x', reason: 'y' });
  assert.deepEqual(idleCache.status(), {
    state: 'idle', total: 1, loaded: 0, latched: 0, failed: [],
  });

  const loading = makeDeferred();
  const loadingCache = createAssetCache({
    manifest: makeManifest([makeEntry({ id: 'a', bytes: 1 })]),
    loadBytes: () => loading.promise,
    parse: () => ({ scene: {}, animations: [] }),
  });
  const loadingPromise = loadingCache.preload();
  const loadingStatus = loadingCache.status();
  assert.equal(loadingStatus.state, 'loading');
  assert.notEqual(loadingCache.status(), loadingStatus);
  loading.resolve(new ArrayBuffer(1));
  assert.equal((await loadingPromise).state, 'ready');

  const emptyCache = createAssetCache({
    manifest: makeManifest([]),
    loadBytes: () => { loads += 1; },
    parse: () => ({ scene: {}, animations: [] }),
  });
  const emptyStatus = await emptyCache.preload();
  assert.equal(loads, 0);
  assert.deepEqual(emptyStatus, {
    state: 'ready', total: 0, loaded: 0, latched: 0, failed: [],
  });

  const failedCache = createAssetCache({
    manifest: makeManifest([
      makeEntry({ id: 'a', bytes: 1 }),
      makeEntry({ id: 'b', bytes: 2 }),
    ]),
    loadBytes: (entry) => Promise.reject(new Error(`${entry.id} failed`)),
    parse: () => ({ scene: {}, animations: [] }),
    warn: () => {},
    concurrency: 1,
  });
  const failedStatus = await failedCache.preload();
  assert.equal(failedStatus.state, 'failed');
  assert.equal(failedStatus.total, 2);
  assert.equal(failedStatus.loaded, 0);
  assert.equal(failedStatus.failed.length, 2);
  failedCache.latch();
  assert.equal(failedCache.get('a'), null);
});

test('dispose releases shared resources once, closes images and is safe twice', async () => {
  const resources = makeResources();
  const { counts, makeTexture, makeMaterial, makeGeometry, makeMesh, makeScene } = resources;
  const sharedTexture = makeTexture();
  const materialA = makeMaterial(sharedTexture);
  const materialB = makeMaterial(sharedTexture);
  const sharedGeometry = makeGeometry();
  const otherGeometry = makeGeometry();
  const sceneA = makeScene(
    makeMesh(sharedGeometry, materialA),
    makeMesh(sharedGeometry, materialB),
  );
  const sceneB = makeScene(makeMesh(otherGeometry, materialA));
  const cache = createAssetCache({
    manifest: makeManifest([
      makeEntry({ id: 'a', bytes: 1 }),
      makeEntry({ id: 'b', bytes: 2 }),
    ]),
    loadBytes: (entry) => new ArrayBuffer(entry.bytes),
    parse: (buffer) => ({
      scene: buffer.byteLength === 1 ? sceneA : sceneB,
      animations: [],
    }),
    warn: () => {},
    concurrency: 1,
  });
  await cache.preload();
  cache.latch();
  assert.ok(cache.get('a'));
  assert.ok(cache.get('b'));
  cache.dispose();
  assert.deepEqual(counts, { geometry: 2, material: 2, texture: 1, close: 1 });
  assert.equal(cache.get('a'), null);
  assert.equal(cache.get('b'), null);
  cache.dispose();
  assert.deepEqual(counts, { geometry: 2, material: 2, texture: 1, close: 1 });
});

test('dispose releases finished-but-unlatched assets too', async () => {
  const resources = makeResources();
  const { counts, makeTexture, makeMaterial, makeGeometry, makeMesh, makeScene } = resources;
  const scene = makeScene(makeMesh(makeGeometry(), makeMaterial(makeTexture(false))));
  const cache = createAssetCache({
    manifest: makeManifest([makeEntry({ id: 'a', bytes: 1 })]),
    loadBytes: () => new ArrayBuffer(1),
    parse: () => ({ scene, animations: [] }),
    warn: () => {},
  });
  await cache.preload();
  assert.equal(cache.get('a'), null, 'never latched');
  cache.dispose();
  assert.deepEqual(counts, { geometry: 1, material: 1, texture: 1, close: 0 });
});

test('dispose while loading releases assets the moment they finish', async () => {
  const resources = makeResources();
  const { counts, makeTexture, makeMaterial, makeGeometry, makeMesh, makeScene } = resources;
  const sharedTexture = makeTexture();
  const sceneA = makeScene(makeMesh(makeGeometry(), makeMaterial(sharedTexture)));
  const sceneB = makeScene(makeMesh(makeGeometry(), makeMaterial(sharedTexture)));
  const pending = new Map();
  const cache = createAssetCache({
    manifest: makeManifest([
      makeEntry({ id: 'a', bytes: 1 }),
      makeEntry({ id: 'b', bytes: 2 }),
    ]),
    loadBytes: (entry) => {
      const deferred = makeDeferred();
      pending.set(entry.id, deferred);
      return deferred.promise;
    },
    parse: (buffer) => ({
      scene: buffer.byteLength === 1 ? sceneA : sceneB,
      animations: [],
    }),
    warn: () => {},
    concurrency: 2,
  });
  const promise = cache.preload();
  assert.equal(pending.size, 2, 'both entries are in flight');
  cache.dispose();

  pending.get('a').resolve(new ArrayBuffer(1));
  await tick();
  assert.deepEqual(counts, { geometry: 1, material: 1, texture: 1, close: 1 });

  pending.get('b').resolve(new ArrayBuffer(2));
  await tick();
  assert.deepEqual(counts, { geometry: 2, material: 2, texture: 1, close: 1 });
  cache.latch();
  assert.equal(cache.get('a'), null);
  assert.equal(cache.get('b'), null);

  const status = await promise;
  assert.equal(status.total, 2);
  cache.dispose();
  assert.deepEqual(counts, { geometry: 2, material: 2, texture: 1, close: 1 });
});
