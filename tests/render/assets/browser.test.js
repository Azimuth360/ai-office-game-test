import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  V2_MANIFEST, createBrowserAssets, meshOf,
} from '../../../src/render/assets/index.js';
import { makeEntry, makeManifest, makeTriangleGlb, loadRealAssets } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Lists every .js file under src as forward-slash relative paths. */
function listSrcFiles() {
  const found = [];
  const visit = (current) => {
    for (const name of readdirSync(current)) {
      const full = path.join(current, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (name.endsWith('.js')) found.push(path.relative(ROOT, full).split(path.sep).join('/'));
    }
  };
  visit(path.join(ROOT, 'src'));
  return found.sort();
}

test('browser assets fetch below assets/v2/ with the exact options', async () => {
  const bytes = makeTriangleGlb({ name: 'tri' });
  const manifest = makeManifest([
    makeEntry({ id: 'bomb.tier1', file: 'bomb-tier1.web.glb', bytes: bytes.byteLength }),
  ]);
  const calls = [];
  const cache = createBrowserAssets({
    manifest,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200, arrayBuffer: async () => bytes.slice(0) };
    },
    warn: () => {},
  });
  const status = await cache.preload();
  assert.equal(status.state, 'ready');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url instanceof URL);
  assert.equal(calls[0].url.protocol, 'file:');
  assert.ok(
    calls[0].url.pathname.endsWith('/assets/v2/bomb-tier1.web.glb'),
    `unexpected URL ${calls[0].url.href}`,
  );
  assert.deepEqual(calls[0].options, { credentials: 'same-origin', redirect: 'error' });
  cache.latch();
  assert.ok(cache.get('bomb.tier1')?.scene);
  assert.equal(meshOf(cache, 'bomb.tier1', 'tri')?.name, 'tri');
  cache.dispose();
});

test('a not-ok response fails only that asset', async () => {
  const bytes = makeTriangleGlb({ name: 'tri' });
  const manifest = makeManifest([
    makeEntry({ id: 'good', file: 'good.glb', bytes: bytes.byteLength }),
    makeEntry({ id: 'missing', file: 'missing.glb', bytes: bytes.byteLength }),
  ]);
  const warned = [];
  const cache = createBrowserAssets({
    manifest,
    fetch: async (url) => {
      if (String(url).endsWith('/missing.glb')) return { ok: false, status: 404 };
      return { ok: true, status: 200, arrayBuffer: async () => bytes.slice(0) };
    },
    warn: (message) => { warned.push(message); },
  });
  const status = await cache.preload();
  assert.equal(status.state, 'partial');
  assert.equal(status.total, 2);
  assert.equal(status.loaded, 1);
  assert.equal(status.failed.length, 1);
  assert.equal(status.failed[0].id, 'missing');
  assert.match(status.failed[0].reason, /404/);
  assert.equal(warned.length, 1);
  cache.latch();
  assert.ok(cache.get('good'));
  assert.equal(cache.get('missing'), null);
  cache.dispose();
});

test('an invalid manifest fails every asset and fetches nothing', async () => {
  let fetches = 0;
  const manifest = {
    version: 1,
    assets: [
      makeEntry({ id: 'one', file: 'one.glb', bytes: 44, sha256: 'bad' }),
      makeEntry({ id: 'two', file: 'two.glb', bytes: 44, sha256: 'a'.repeat(64) }),
    ],
  };
  const cache = createBrowserAssets({
    manifest,
    fetch: () => { fetches += 1; throw new Error('must not fetch'); },
    warn: () => {},
  });
  const status = await cache.preload();
  assert.equal(fetches, 0);
  assert.equal(status.state, 'failed');
  assert.equal(status.total, 2);
  assert.equal(status.loaded, 0);
  assert.equal(status.failed.length, 2);
  for (const failure of status.failed) {
    assert.match(failure.reason, /^invalid manifest: /);
  }
  cache.dispose();
});

test('every real file parses with its authored mesh names and maps', async () => {
  const cache = await loadRealAssets();
  assert.equal(cache.status().state, 'ready');
  assert.equal(cache.status().loaded, V2_MANIFEST.assets.length);
  cache.latch();
  const expected = {
    'bomb.tier1': [
      'SM_Bomb_Tier1_Body', 'SM_Bomb_Tier1_Fuse', 'SM_Bomb_Tier1_Spark', 'SM_Bomb_Tier1_Remote',
    ],
    'bomb.tier2': [
      'SM_Bomb_Tier2_Body', 'SM_Bomb_Tier2_Fuse', 'SM_Bomb_Tier2_Spark', 'SM_Bomb_Tier2_Remote',
    ],
    'bomb.tier3': [
      'SM_Bomb_Tier3_Body', 'SM_Bomb_Tier3_Fuse', 'SM_Bomb_Tier3_Spark', 'SM_Bomb_Tier3_Remote',
    ],
    crate: ['SM_Crate_Wood', 'SM_Crate_Wood_Dmg1'],
    tuggs: ['SK_Tuggs'],
    'mossgear.floor': ['SM_Mossgear_Floor'],
    'mossgear.wall': ['SM_Mossgear_Wall'],
    'mossgear.pillar': ['SM_Mossgear_Pillar'],
    pipla: ['SK_Pipla'],
    mox: ['SK_Mox'],
    dob: ['SK_Dob', 'SM_Dob_Canopy'],
    fenn: ['SK_Fenn'],
    gildy: ['SK_Gildy'],
    overwick: [
      'SM_Overwick_S1_Body', 'SM_Overwick_S1_EyeOpen', 'SM_Overwick_S1_EyeClosed',
      'SM_Overwick_S1_Cap', 'SM_Overwick_S1_HoverCap',
      'SM_Overwick_S2_Body', 'SM_Overwick_S2_EyeOpen', 'SM_Overwick_S2_EyeClosed',
      'SM_Overwick_S2_Cap', 'SM_Overwick_S2_HoverCap',
      'SM_Overwick_S3_Body', 'SM_Overwick_S3_EyeOpen', 'SM_Overwick_S3_EyeClosed',
      'SM_Overwick_S3_Cap', 'SM_Overwick_S3_HoverCap',
    ],
    grandwick: [
      'SM_Grandwick_S1_Body', 'SM_Grandwick_S1_EyeOpen', 'SM_Grandwick_S1_EyeClosed',
      'SM_Grandwick_S1_Cap', 'SM_Grandwick_S1_HoverCap',
      'SM_Grandwick_S2_Body', 'SM_Grandwick_S2_EyeOpen', 'SM_Grandwick_S2_EyeClosed',
      'SM_Grandwick_S2_Cap', 'SM_Grandwick_S2_HoverCap',
      'SM_Grandwick_S3_Body', 'SM_Grandwick_S3_EyeOpen', 'SM_Grandwick_S3_EyeClosed',
      'SM_Grandwick_S3_Cap', 'SM_Grandwick_S3_HoverCap',
    ],
  };
  for (const entry of V2_MANIFEST.assets) {
    const asset = cache.get(entry.id);
    assert.ok(asset && asset.scene, `${entry.id} parsed`);
    const names = expected[entry.id];
    assert.ok(Array.isArray(names), `expected names for ${entry.id}`);
    for (const name of names) {
      const mesh = meshOf(cache, entry.id, name);
      assert.ok(mesh, `${entry.id} has mesh ${name}`);
      const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      assert.ok(material.map, `${entry.id} ${name} map`);
      assert.ok(material.normalMap, `${entry.id} ${name} normalMap`);
      assert.ok(material.roughnessMap, `${entry.id} ${name} roughnessMap`);
    }
    assert.equal(meshOf(cache, entry.id, 'no-such-mesh'), null);
  }
  assert.equal(meshOf(null, 'crate', 'SM_Crate_Wood'), null);
  assert.equal(meshOf({ get: () => ({ scene: null }) }, 'crate', 'SM_Crate_Wood'), null);
  cache.dispose();
});

test('GLTFLoader is imported dynamically only in glb.js and never statically', () => {
  const files = listSrcFiles();
  const dynamic = [];
  for (const file of files) {
    const text = readFileSync(path.join(ROOT, ...file.split('/')), 'utf8');
    // "from" also finds imports over several lines and re-exports.
    assert.doesNotMatch(text, /(?:\bfrom|^\s*import)\s*['"][^'"\n]*GLTFLoader/m, `${file} static import`);
    if (/await\s+import\s*\(/.test(text)) dynamic.push(file);
  }
  assert.deepEqual(dynamic, ['src/render/assets/glb.js']);
});
