import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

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
