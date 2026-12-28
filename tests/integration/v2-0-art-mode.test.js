import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { BUTTON, MAX_PLAYERS, TICK_RATE } from '../../src/contracts/constants.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState, rngNext,
} from '../../src/contracts/types.js';
import { createSim } from '../../src/sim/index.js';
import { getArena } from '../../src/arenas/index.js';
import { createRenderer } from '../../src/render/index.js';
import {
  assetsOf, createAssetCache, createBrowserAssets,
} from '../../src/render/assets/index.js';
import { createBrowserRenderer, readArtMode } from '../../src/app/browser.js';
import { createFakeGlFactory } from '../render/helpers/fake-gl.js';

const MAIN = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');

test('readArtMode accepts exactly ?art=v2 and everything else is v1', () => {
  const mode = (search) => readArtMode({ location: { search } });
  assert.equal(mode('?art=v1'), 'v1');
  assert.equal(mode('?art=v2'), 'v2');
  assert.equal(mode('?debug=1&art=v2'), 'v2');
  assert.equal(mode('?art=V2'), 'v1');
  assert.equal(mode('?art=v3'), 'v1');
  assert.equal(mode(''), 'v1');
  assert.equal(mode('?art='), 'v1');
  assert.equal(mode('?art'), 'v1');
  assert.equal(readArtMode(null), 'v1');
  assert.equal(readArtMode(undefined), 'v1');
  assert.equal(readArtMode({ get location() { throw new Error('blocked'); } }), 'v1');
});

test('createBrowserRenderer passes assets on only when it is not null', () => {
  const fakeRenderer = {};
  const windowLike = { matchMedia: () => ({ matches: false }) };
  let received = null;
  const create = (options) => { received = options; return fakeRenderer; };

  assert.equal(createBrowserRenderer({
    window: windowLike, canvas: {}, assets: null, createRenderer: create,
  }), fakeRenderer);
  assert.equal(Object.prototype.hasOwnProperty.call(received, 'assets'), false);

  const assets = { mode: 'test' };
  createBrowserRenderer({
    window: windowLike, canvas: {}, assets, createRenderer: create,
  });
  assert.equal(received.assets, assets);
});

test('an empty browser asset cache is ready without fetching anything', async () => {
  let fetches = 0;
  const cache = createBrowserAssets({
    manifest: { version: 1, assets: [] },
    fetch: () => { fetches += 1; throw new Error('must not fetch'); },
    warn: () => {},
  });
  const status = await cache.preload();
  assert.equal(fetches, 0);
  assert.deepEqual(status, {
    state: 'ready', total: 0, loaded: 0, latched: 0, failed: [],
  });
  assert.equal(assetsOf(cache), null);
  assert.equal(assetsOf({ userData: { frAssets: cache } }), cache);
  cache.dispose();
});

/** Builds a deterministic 300-tick input log shared by both art modes. */
function makeInputLog() {
  const holder = { rng: 0x51a7c0de };
  return Array.from({ length: 300 }, () => Array.from({ length: MAX_PLAYERS }, () => createInputFrame({
    moveX: rngNext(holder) - 0.5,
    moveZ: rngNext(holder) - 0.5,
    pressed: rngNext(holder) < 0.12 ? BUTTON.BOMB : 0,
  })));
}

/** Plays 300 ticks with a renderer in one art mode and returns the final hash. */
async function runMode({ withAssets, log }) {
  const arena = getArena('mossgear');
  const sim = createSim({
    seed: 0x1234abcd,
    arena,
    slots: createSlots(Array.from({ length: MAX_PLAYERS }, () => 'human')),
    rules: createMatchRules({ chaos: 0 }),
    boss: null,
  });
  let cache = null;
  if (withAssets) {
    cache = createAssetCache({
      manifest: { version: 1, assets: [] },
      loadBytes: () => { throw new Error('empty manifest'); },
      parse: () => { throw new Error('empty manifest'); },
      warn: () => {},
    });
    await cache.preload();
  }
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: cache,
  });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  let prev = sim.snapshot();
  for (let tick = 0; tick < 300; tick += 1) {
    const events = sim.step(log[tick]);
    const curr = sim.snapshot();
    renderer.render({
      prev, curr, alpha: 0, events, dtMs: 1000 / TICK_RATE,
    });
    prev = curr;
  }
  const finalHash = hashState(sim.getState());
  renderer.dispose();
  return finalHash;
}

test('300 deterministic ticks give the same hashState in v1 and v2', async () => {
  const log = makeInputLog();
  const v1 = await runMode({ withAssets: false, log });
  const v2 = await runMode({ withAssets: true, log });
  assert.equal(v1, v2);
  assert.match(v1, /^[0-9a-f]{8}$/);
});

test('src/main.js creates and preloads assets only in the v2 branch without waiting', () => {
  assert.match(MAIN, /readArtMode\(window\)/);
  assert.match(MAIN, /if\s*\(\s*artMode\s*===\s*'v2'\s*\)\s*\{[\s\S]*?createBrowserAssets\(/);
  assert.match(MAIN, /if\s*\(\s*artMode\s*===\s*'v2'\s*\)\s*\{[\s\S]*?\.preload\(\)/);
  assert.equal([...MAIN.matchAll(/createBrowserAssets\s*\(/g)].length, 1);
  assert.equal([...MAIN.matchAll(/\.preload\s*\(/g)].length, 1);
  assert.doesNotMatch(MAIN, /await\s+[^;]*\.preload\s*\(/);
  assert.match(MAIN, /createBrowserRenderer\(\{[\s\S]*?assets,/);
  assert.match(MAIN, /window\.fuseRiotArt\s*=\s*\(\)\s*=>\s*JSON\.stringify\(\{[\s\S]*?mode:\s*artMode/);
  assert.match(MAIN, /\.\.\.\(assets\s*\?\s*assets\.status\(\)\s*:\s*\{\}\)/);
});
