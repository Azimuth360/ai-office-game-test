import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena } from '../../../src/arenas/index.js';
import { createScene, FOG_BEYOND_FOCUS, SHADOW_MAP_SIZE } from '../../../src/render/scene.js';
import { THEMES } from '../../../src/art/themes.js';
import { createRenderer } from '../../../src/render/index.js';
import { makeArena, makeRichState } from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';

test('scene has one 1024 shadow key light, a hemisphere light and distance fog', () => {
  const theme = THEMES.mossgear;
  const bundle = createScene({ theme });
  const lights = [];
  bundle.scene.traverse((object) => { if (object.isLight) lights.push(object); });
  const directional = lights.filter((light) => light.isDirectionalLight);
  const hemisphere = lights.filter((light) => light.isHemisphereLight);
  assert.equal(directional.length, 1);
  assert.equal(hemisphere.length, 1);
  assert.equal(directional[0].castShadow, true);
  assert.equal(directional[0].shadow.mapSize.x, SHADOW_MAP_SIZE);
  assert.equal(SHADOW_MAP_SIZE, 1024);
  assert.equal(directional[0].shadow.mapSize.y, 1024);

  bundle.update({ focus: { x: 3, y: 1, z: -2 }, distance: 50 });
  assert.ok(bundle.fog.near >= 50 + FOG_BEYOND_FOCUS - 1e-9);
  assert.ok(bundle.fog.far > bundle.fog.near);
  assert.equal(directional[0].target.position.x, 3);
  assert.equal(directional[0].target.position.y, 1);
  assert.equal(directional[0].target.position.z, -2);
  assert.ok(directional[0].position.x > 3 && directional[0].position.y > 1);
  assert.equal(bundle.scene.background.getHexString().toUpperCase(), theme.sky.slice(1));
  assert.equal(bundle.fog.color.getHexString().toUpperCase(), theme.fog.slice(1));
  bundle.dispose();
});

test('render updates fog from the live camera distance each frame', () => {
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(makeArena());
  renderer.resize(1600, 900, 1);
  const state = makeRichState();
  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
  const pose = renderer.rig.getPose();
  assert.ok(renderer.scene.fog.near >= pose.distance + 15 - 1e-9);
  const key = renderer.scene.children.find((child) => child.isDirectionalLight);
  assert.ok(key);
  assert.ok(Math.abs(key.target.position.x - pose.focus.x) < 1e-9);
  assert.ok(Math.abs(key.target.position.z - pose.focus.z) < 1e-9);
  // Only rig.apply moves the camera, and the camera never enters the scene graph.
  assert.equal(renderer.scene.children.includes(renderer.camera), false);
  renderer.dispose();
});

test('the shadow camera contains the 26 m / 12 m region for middle and corner foci', () => {
  const arena = getArena('mossgear');
  const bundle = createScene({ theme: THEMES.mossgear });
  const key = bundle.keyLight;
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
    const offset = key.position.clone().sub(new THREE.Vector3(focus.x, focus.y, focus.z));
    assert.ok(offset.length() > 22, 'key light moved further out along its direction');
    assert.ok(
      Math.abs(offset.x / 12 - offset.y / 16) < 1e-9
      && Math.abs(offset.y / 16 - offset.z / 9) < 1e-9,
      'key light keeps its direction',
    );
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
