import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena, listArenas } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { createAssetCache } from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import {
  ARENA_LIGHT, BASE_LIGHT, floorLight, lightFor,
} from '../../../src/render/light-art.js';
import {
  createScene, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE_V2,
} from '../../../src/render/scene.js';
import { SOFT_OPACITY_SCALE } from '../../../src/render/shadows.js';
import {
  cloneState, makeArena, makeConfig, makeRichState,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countTotalCalls } from '../helpers/draw-calls.js';

function near(actual, expected, text, slack = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= slack, `${text}: ${actual} vs ${expected}`);
}

function assertSame(actual, expected, text) {
  assert.ok(actual === expected, text);
}

function makeEnvironment() {
  return { texture: { isTexture: true }, dispose() {} };
}

function makeLatchedAssets(latched = 1) {
  const assets = {
    latched,
    latch() {},
    status() { return { latched: assets.latched }; },
    get() { return null; },
    dispose() {},
  };
  return assets;
}

function shadowMeshes(scene) {
  const out = [];
  scene.traverse((object) => {
    if (object.isMesh && object.userData.type === 'shadow') out.push(object);
  });
  return out;
}

function assertCounts(counts, geometries, materials, textures, text) {
  assert.ok(
    counts.geometries === geometries
    && counts.materials === materials
    && counts.textures === textures,
    `${text}: ${counts.geometries}/${counts.materials}/${counts.textures}`,
  );
}

function activeShadowMap(scene) {
  const map = new Map();
  for (const mesh of shadowMeshes(scene)) {
    if (mesh.userData.active) map.set(mesh.userData.key, mesh);
  }
  return map;
}

test('every arena gets its V2 light look, twice, keeping V1 key direction and colours', () => {
  const expected = {
    graybox: [2.2, 0.4, 0.3, 0],
    mossgear: [2.2, 0.4, 0.3, 0],
    tidelock: [2.0, 0.45, 0.34, 0.4],
    cinderkettle: [2.6, 0.8, 0.26, -0.6],
    nullspire: [2.4, 0.8, 0.3, 1.2],
    wickwell: [2.6, 0.35, 0.24, -0.9],
    clockloft: [2.5, 0.35, 0.25, 0.8],
  };
  const ids = [...listArenas(), 'graybox'];
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: makeLatchedAssets(),
    makeEnvironment,
  });
  for (let round = 0; round < 2; round += 1) {
    for (const id of ids) {
      const arena = getArena(id);
      const theme = THEMES[id];
      renderer.loadArena(arena);
      assert.ok(renderer.scene.environment && renderer.scene.environment.isTexture === true);
      const key = renderer.scene.getObjectByName('key');
      const hemisphere = renderer.scene.getObjectByName('hemisphere');
      const [keyIntensity, hemiIntensity, envIntensity, turn] = expected[id];
      near(key.intensity, keyIntensity, `${id} key intensity`);
      near(hemisphere.intensity, hemiIntensity, `${id} hemisphere intensity`);
      near(renderer.scene.environmentIntensity, envIntensity, `${id} environment intensity`);
      near(renderer.scene.environmentRotation.y, turn, `${id} environment turn`);
      assert.equal(key.shadow.mapSize.x, SHADOW_MAP_SIZE_V2);

      const v1 = createScene({ theme });
      near(key.position.x, v1.keyLight.position.x, `${id} key x`);
      near(key.position.y, v1.keyLight.position.y, `${id} key y`);
      near(key.position.z, v1.keyLight.position.z, `${id} key z`);
      near(key.position.x / 12, key.position.y / 16, `${id} key direction x/y`);
      near(key.position.y / 16, key.position.z / 9, `${id} key direction y/z`);
      assert.equal(key.color.getHexString(), v1.keyLight.color.getHexString(), `${id} key colour`);
      assert.equal(renderer.scene.fog.color.getHexString(), v1.fog.color.getHexString(), `${id} fog`);
      assert.equal(
        renderer.scene.background.getHexString(),
        v1.scene.background.getHexString(),
        `${id} background`,
      );
      assert.equal(key.color.getHexString(), theme.keyLight.slice(1).toLowerCase());
      assert.equal(renderer.scene.fog.color.getHexString(), theme.fog.slice(1).toLowerCase());
      assert.equal(
        renderer.scene.background.getHexString(), theme.sky.slice(1).toLowerCase(),
      );
      v1.dispose();

      if (id === 'mossgear' || id === 'graybox') {
        // These two keep today's V2 values exactly.
        assert.equal(key.intensity, 2.2);
        assert.equal(hemisphere.intensity, 0.4);
        assert.equal(renderer.scene.environmentIntensity, 0.3);
        assert.equal(renderer.scene.environmentRotation.y, 0);
      }
    }
  }
  renderer.dispose();
  assertCounts(renderer.tracker.counts(), 0, 0, 0, 'after dispose');
});

test('floorLight of every look stays within 8 percent of base for its theme', () => {
  for (const id of Object.keys(THEMES)) {
    const theme = THEMES[id];
    const look = lightFor(theme);
    assertSame(look, ARENA_LIGHT[id] ?? BASE_LIGHT, `${id} look identity`);
    const ratio = floorLight(theme, look) / floorLight(theme, BASE_LIGHT);
    assert.ok(
      Math.abs(ratio - 1) <= 0.08,
      `${id} floor ratio ${ratio} is outside 8 percent`,
    );
  }
  const unknown = { keyLight: '#FFFFFF', sky: '#C6C6C6' };
  assertSame(lightFor(unknown), BASE_LIGHT, 'unknown theme uses base light');
  assertSame(lightFor(null), BASE_LIGHT, 'null theme uses base light');
  assert.equal(BASE_LIGHT.key, 2.2);
  assert.equal(BASE_LIGHT.hemisphere, 0.4);
  assert.equal(BASE_LIGHT.environment, 0.3);
  assert.equal(BASE_LIGHT.turn, 0);
});

test('V1, an empty cache and a failed environment keep V1 light, map and disc', async () => {
  const arena = getArena('mossgear');
  let plainCalls = 0;
  const plain = createRenderer({
    glFactory: createFakeGlFactory().factory,
    makeEnvironment: () => { plainCalls += 1; return makeEnvironment(); },
  });
  const emptyCache = createAssetCache({
    manifest: { version: 1, assets: [] },
    loadBytes: () => { throw new Error('empty manifest'); },
    parse: () => { throw new Error('empty manifest'); },
    warn: () => {},
  });
  await emptyCache.preload();
  const empty = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: emptyCache,
    makeEnvironment,
  });
  let failedCalls = 0;
  const failed = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: makeLatchedAssets(),
    makeEnvironment: () => { failedCalls += 1; return null; },
  });
  plain.loadArena(arena);
  empty.loadArena(arena);
  failed.loadArena(arena);
  assert.equal(plainCalls, 0, 'no environment request in plain V1');
  assert.equal(failedCalls, 1, 'failed environment was attempted once');

  for (const [name, renderer] of [['plain', plain], ['empty', empty], ['failed', failed]]) {
    const key = renderer.scene.getObjectByName('key');
    const hemisphere = renderer.scene.getObjectByName('hemisphere');
    assert.equal(renderer.scene.environment, null, `${name} environment`);
    assert.equal(renderer.scene.environmentIntensity, 1, `${name} environment intensity`);
    assert.equal(renderer.scene.environmentRotation.y, 0, `${name} environment turn`);
    assert.equal(hemisphere.intensity, 1.15, `${name} hemisphere`);
    assert.equal(key.intensity, 2.2, `${name} key`);
    assert.equal(key.shadow.mapSize.x, SHADOW_MAP_SIZE, `${name} shadow map x`);
    assert.equal(key.shadow.mapSize.y, SHADOW_MAP_SIZE, `${name} shadow map y`);
    const decals = shadowMeshes(renderer.scene);
    assert.equal(decals.length, 64, `${name} pool size`);
    for (const mesh of decals) {
      assert.equal(mesh.geometry.type, 'CircleGeometry', `${name} V1 disc`);
      assert.equal(mesh.geometry.getAttribute('color'), undefined, `${name} no vertex alpha`);
      assert.equal(mesh.material.vertexColors, false, `${name} no vertex colours`);
    }
  }
  const plainCounts = plain.tracker.counts();
  assertCounts(empty.tracker.counts(), plainCounts.geometries, plainCounts.materials,
    plainCounts.textures, 'empty cache counts match plain V1');
  assertCounts(failed.tracker.counts(), plainCounts.geometries, plainCounts.materials,
    plainCounts.textures, 'failed environment counts match plain V1');

  plain.dispose();
  empty.dispose();
  failed.dispose();
  assertCounts(plain.tracker.counts(), 0, 0, 0, 'plain disposed');
  assertCounts(empty.tracker.counts(), 0, 0, 0, 'empty disposed');
  assertCounts(failed.tracker.counts(), 0, 0, 0, 'failed disposed');
});

test('setTheme and setEnvironment work in either order and null restores V1', () => {
  const texture = { isTexture: true };
  const themeFirst = createScene({ theme: THEMES.graybox });
  themeFirst.setTheme(THEMES.cinderkettle);
  themeFirst.setEnvironment(texture);
  const environmentFirst = createScene({ theme: THEMES.graybox });
  environmentFirst.setEnvironment(texture);
  environmentFirst.setTheme(THEMES.cinderkettle);
  const look = ARENA_LIGHT.cinderkettle;

  for (const [name, bundle] of [['theme first', themeFirst], ['environment first', environmentFirst]]) {
    assert.ok(bundle.scene.environment === texture, `${name} environment identity`);
    near(bundle.scene.environmentIntensity, look.environment, `${name} environment intensity`);
    near(bundle.scene.environmentRotation.y, look.turn, `${name} environment turn`);
    near(bundle.hemisphere.intensity, look.hemisphere, `${name} hemisphere`);
    near(bundle.keyLight.intensity, look.key, `${name} key`);
    assert.equal(bundle.keyLight.shadow.mapSize.x, SHADOW_MAP_SIZE_V2, `${name} map size`);
  }
  near(themeFirst.scene.environmentIntensity, environmentFirst.scene.environmentIntensity,
    'same environment intensity');
  near(themeFirst.scene.environmentRotation.y, environmentFirst.scene.environmentRotation.y,
    'same environment turn');
  near(themeFirst.hemisphere.intensity, environmentFirst.hemisphere.intensity, 'same hemisphere');
  near(themeFirst.keyLight.intensity, environmentFirst.keyLight.intensity, 'same key');

  themeFirst.setEnvironment(null);
  assert.equal(themeFirst.scene.environment, null);
  assert.equal(themeFirst.scene.environmentIntensity, 1);
  assert.equal(themeFirst.scene.environmentRotation.y, 0);
  assert.equal(themeFirst.hemisphere.intensity, 1.15);
  assert.equal(themeFirst.keyLight.intensity, 2.2);
  assert.equal(themeFirst.keyLight.shadow.mapSize.x, SHADOW_MAP_SIZE);
  themeFirst.dispose();
  environmentFirst.dispose();
});

test('a shadow map is disposed once when the size changes and kept when it stays', () => {
  const bundle = createScene({ theme: THEMES.mossgear });
  const key = bundle.keyLight;
  let firstDisposed = 0;
  const firstMap = { dispose() { firstDisposed += 1; } };
  key.shadow.map = firstMap;
  bundle.setEnvironment({ isTexture: true });
  assert.equal(firstDisposed, 1, 'first map disposed once when growing');
  assert.equal(key.shadow.map, null, 'old map cleared so three allocates a new one');
  assert.equal(key.shadow.mapSize.x, SHADOW_MAP_SIZE_V2);

  let secondDisposed = 0;
  const secondMap = { dispose() { secondDisposed += 1; } };
  key.shadow.map = secondMap;
  bundle.setTheme(THEMES.tidelock);
  assert.equal(secondDisposed, 0, 'same V2 size keeps the map on theme change');
  assert.ok(key.shadow.map === secondMap, 'second map is still attached');
  bundle.setEnvironment({ isTexture: true });
  assert.equal(secondDisposed, 0, 'same V2 size keeps the map on environment repeat');
  assert.ok(key.shadow.map === secondMap, 'second map survives a repeated environment');

  bundle.setEnvironment(null);
  assert.equal(secondDisposed, 1, 'second map disposed once when shrinking');
  assert.equal(key.shadow.map, null);
  assert.equal(key.shadow.mapSize.x, SHADOW_MAP_SIZE);
  assert.equal(firstDisposed, 1, 'first map never disposed twice');
  bundle.dispose();
});

test('the 26 m by 12 m shadow region still fits with V2 light on', () => {
  const arena = getArena('mossgear');
  const bundle = createScene({ theme: THEMES.mossgear });
  bundle.setEnvironment({ isTexture: true });
  const key = bundle.keyLight;
  assert.equal(key.shadow.mapSize.x, SHADOW_MAP_SIZE_V2);
  const foci = [
    { x: 0, y: 0, z: 0 },
    { x: arena.boundsMin.x, y: 0, z: arena.boundsMin.z },
    { x: arena.boundsMax.x, y: 0, z: arena.boundsMax.z },
    { x: arena.boundsMin.x, y: 0, z: arena.boundsMax.z },
    { x: arena.boundsMax.x, y: 0, z: arena.boundsMin.z },
  ];
  const shadowCamera = key.shadow.camera;
  for (const focus of foci) {
    bundle.update({ focus, distance: 40 });
    key.updateMatrixWorld(true);
    key.target.updateMatrixWorld(true);
    shadowCamera.position.copy(key.position);
    shadowCamera.lookAt(key.target.position);
    shadowCamera.updateMatrixWorld(true);
    shadowCamera.updateProjectionMatrix();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(
        shadowCamera.projectionMatrix, shadowCamera.matrixWorldInverse,
      ),
    );
    for (const dx of [-26, 0, 26]) {
      for (const dz of [-26, 0, 26]) {
        for (const height of [0, 12]) {
          const point = new THREE.Vector3(focus.x + dx, height, focus.z + dz);
          assert.ok(
            frustum.containsPoint(point),
            `shadow camera misses ${point.toArray().join(',')} for focus ${focus.x},${focus.z}`,
          );
        }
      }
    }
  }
  bundle.dispose();
});

test('V2 decals fade to the V1 radius, scale like V1 and draw the same calls', () => {
  assert.equal(SOFT_OPACITY_SCALE, 1.6);
  const arena = makeArena();
  const state = makeRichState(makeConfig(arena));
  const v1 = createRenderer({ glFactory: createFakeGlFactory().factory });
  v1.loadArena(arena);
  v1.resize(1280, 720, 1);
  const v2 = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: makeLatchedAssets(),
    makeEnvironment,
  });
  v2.loadArena(arena);
  v2.resize(1280, 720, 1);
  const frame = { prev: null, curr: state, alpha: 1, events: [], dtMs: 16 };
  v1.render(frame);
  v2.render(frame);

  const v1Meshes = shadowMeshes(v1.scene);
  const v2Meshes = shadowMeshes(v2.scene);
  assert.equal(v1Meshes.length, 64);
  assert.equal(v2Meshes.length, 64);
  const v1Active = activeShadowMap(v1.scene);
  const v2Active = activeShadowMap(v2.scene);
  assert.equal(v2Active.size, v1Active.size, 'same active decal count');

  for (const [key, a] of v1Active) {
    const b = v2Active.get(key);
    assert.ok(b, `V2 has the same decal for ${key}`);
    assert.equal(b.userData.height, a.userData.height, `${key} height`);
    assert.equal(b.userData.width, a.userData.width, `${key} radius`);
    assert.equal(b.userData.groundY, a.userData.groundY, `${key} ground`);
    assert.equal(b.position.x, a.position.x, `${key} x`);
    assert.equal(b.position.y, a.position.y, `${key} y`);
    assert.equal(b.position.z, a.position.z, `${key} z`);
    assert.equal(b.scale.x, a.scale.x, `${key} scale x`);
    assert.equal(b.scale.z, a.scale.z, `${key} scale z`);
    near(b.material.opacity, a.material.opacity * SOFT_OPACITY_SCALE, `${key} opacity`);
    near(b.userData.opacity, a.userData.opacity * SOFT_OPACITY_SCALE, `${key} user opacity`);
  }
  assert.equal(countTotalCalls(v2.scene), countTotalCalls(v1.scene), 'same draw calls');

  const softGeo = v2Meshes[0].geometry;
  assert.equal(softGeo.type, 'RingGeometry');
  for (const mesh of v2Meshes) {
    assert.ok(mesh.geometry === softGeo, 'all 64 decals share one soft disc');
    assert.equal(mesh.material.vertexColors, true, 'decal material uses vertex colours');
    assert.ok(mesh.material.version > 0, 'decal material needed an update');
  }
  for (const mesh of v1Meshes) {
    assert.equal(mesh.geometry.type, 'CircleGeometry');
    assert.equal(mesh.material.vertexColors, false);
  }

  const position = softGeo.getAttribute('position');
  const color = softGeo.getAttribute('color');
  assert.ok(color && color.itemSize === 4, 'RGBA colour attribute');
  const samples = [];
  for (let i = 0; i < position.count; i += 1) {
    const t = Math.min(1, Math.hypot(position.getX(i), position.getZ(i)));
    const alpha = color.getW(i);
    near(alpha, (1 - t * t) ** 1.2, `vertex ${i} alpha`);
    assert.equal(color.getX(i), 1);
    assert.equal(color.getY(i), 1);
    assert.equal(color.getZ(i), 1);
    samples.push([t, alpha]);
  }
  samples.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < samples.length; i += 1) {
    if (samples[i][0] > samples[i - 1][0]) {
      assert.ok(
        samples[i][1] <= samples[i - 1][1] + 1e-9,
        'alpha falls outwards from the centre',
      );
    }
  }
  const centre = samples.filter((sample) => sample[0] <= 1e-9);
  const edge = samples.filter((sample) => sample[0] >= 1 - 1e-9);
  assert.ok(centre.length > 0 && centre.every((sample) => Math.abs(sample[1] - 1) < 1e-6));
  assert.ok(edge.length > 0 && edge.every((sample) => Math.abs(sample[1]) < 1e-6));

  const voidState = cloneState(state);
  voidState.tick += 1;
  const voidBomb = voidState.bombs.find((entry) => entry.id === 1000);
  voidBomb.pos = { x: 100, y: 5, z: 100 };
  voidState.bombs = [voidBomb];
  const voidFrame = { prev: state, curr: voidState, alpha: 1, events: [], dtMs: 16 };
  v1.render(voidFrame);
  v2.render(voidFrame);
  for (const [name, renderer] of [['V1', v1], ['V2', v2]]) {
    const hidden = shadowMeshes(renderer.scene).find(
      (mesh) => mesh.userData.key === 'bomb:1000' && mesh.userData.source === 'bomb',
    );
    assert.ok(hidden, `${name} pooled decal stays addressable`);
    assert.equal(hidden.visible, false, `${name} void hides the decal`);
    assert.equal(hidden.userData.active, false, `${name} void deactivates the decal`);
  }
  v1.dispose();
  v2.dispose();
  assertCounts(v1.tracker.counts(), 0, 0, 0, 'V1 disposed');
  assertCounts(v2.tracker.counts(), 0, 0, 0, 'V2 disposed');
});

test('decals switch to the soft disc at loadArena and dispose cleanly twice', () => {
  const firstArena = getArena('mossgear');
  const secondArena = getArena('tidelock');
  const assets = makeLatchedAssets(0);
  const texture = { isTexture: true };
  let environmentCalls = 0;
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets,
    makeEnvironment: () => {
      environmentCalls += 1;
      return { texture, dispose() {} };
    },
  });
  renderer.loadArena(firstArena);
  assert.equal(renderer.scene.environment, null);
  assert.equal(renderer.scene.environmentIntensity, 1);
  const v1Decals = shadowMeshes(renderer.scene);
  assert.equal(v1Decals.length, 64);
  assert.ok(v1Decals.every((mesh) => mesh.geometry.type === 'CircleGeometry'));
  const v1Geo = v1Decals[0].geometry;

  assets.latched = 1;
  renderer.loadArena(secondArena);
  assert.equal(environmentCalls, 1);
  assert.ok(renderer.scene.environment === texture);
  near(
    renderer.scene.environmentIntensity,
    ARENA_LIGHT.tidelock.environment,
    'second arena light applied after environment creation',
  );
  assert.equal(renderer.scene.environmentRotation.y, ARENA_LIGHT.tidelock.turn);
  const v2Decals = shadowMeshes(renderer.scene);
  assert.equal(v2Decals.length, 64);
  assert.ok(v2Decals.every((mesh) => mesh.geometry.type === 'RingGeometry'));
  const softGeo = v2Decals[0].geometry;
  const firstMaterial = v2Decals[0].material;
  assert.ok(softGeo !== v1Geo, 'the disc changed at loadArena, not during render');
  assert.ok(v2Decals.every((mesh) => mesh.geometry === softGeo));
  assert.ok(v2Decals.every((mesh) => mesh.material.vertexColors === true));

  renderer.resize(1280, 720, 1);
  const state = makeRichState(makeConfig(secondArena));
  const baseCounts = renderer.tracker.counts();
  for (let frame = 0; frame < 100; frame += 1) {
    renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
    const counts = renderer.tracker.counts();
    assertCounts(counts, baseCounts.geometries, baseCounts.materials, baseCounts.textures,
      `frame ${frame} creates no geometry or material`);
    const decal = shadowMeshes(renderer.scene)[0];
    assert.ok(decal.geometry === softGeo, `frame ${frame} keeps the soft disc`);
    assert.ok(decal.material === firstMaterial, `frame ${frame} keeps decal material`);
  }

  renderer.dispose();
  assertCounts(renderer.tracker.counts(), 0, 0, 0, 'after first dispose');
  renderer.dispose();
  assertCounts(renderer.tracker.counts(), 0, 0, 0, 'after second dispose');
  renderer.shadows.dispose();
  assertCounts(renderer.tracker.counts(), 0, 0, 0, 'after disposing shadows again');
});
