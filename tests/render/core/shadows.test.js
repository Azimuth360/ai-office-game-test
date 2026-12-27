import test from 'node:test';
import assert from 'node:assert/strict';

import { groundHeightAt } from '../../../src/contracts/types.js';
import { SHADOW_LIFT, SHADOW_OPACITY } from '../../../src/render/shadows.js';
import { createRenderer } from '../../../src/render/index.js';
import {
  cloneState, makeArena, makeRichState,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';

function shadowMeshes(scene) {
  const out = [];
  scene.traverse((object) => {
    if (object.isMesh && object.userData.type === 'shadow') out.push(object);
  });
  return out;
}

test('a shadow sits at groundHeightAt under an airborne bomb and hides over a void', () => {
  const arena = makeArena();
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);

  const state = makeRichState();
  const bomb = state.bombs.find((entry) => entry.id === 1000);
  bomb.variant = 'standard';
  bomb.tier = 1;
  bomb.pos = { x: 12, y: 5, z: -10 };
  const ground = groundHeightAt(arena, state, bomb.pos.x, bomb.pos.z, bomb.pos.y);
  assert.equal(ground, 0);

  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
  let shadow = shadowMeshes(renderer.scene).find((mesh) => mesh.userData.key === 'bomb:1000');
  assert.ok(shadow, 'airborne bomb has a shadow decal');
  assert.equal(shadow.visible, true);
  assert.equal(shadow.userData.source, 'bomb');
  assert.equal(shadow.userData.groundY, ground);
  assert.ok(Math.abs(shadow.position.y - (ground + SHADOW_LIFT)) < 1e-9);
  assert.equal(shadow.userData.height, 5);
  assert.ok(shadow.userData.width > bomb.blastRadius * 0 + 0.32, 'shadow is wider than the bomb');
  assert.ok(shadow.userData.opacity < SHADOW_OPACITY, 'high shadow is softer');

  // The same bomb over a void: groundHeightAt is null and the decal hides.
  const voidState = cloneState(state);
  voidState.tick += 1;
  const voidBomb = voidState.bombs.find((entry) => entry.id === 1000);
  voidBomb.pos = { x: 100, y: 5, z: 100 };
  voidState.bombs = [voidBomb];
  assert.equal(groundHeightAt(arena, voidState, 100, 100, 5), null);
  renderer.render({ prev: null, curr: voidState, alpha: 1, events: [], dtMs: 16 });
  shadow = shadowMeshes(renderer.scene).find(
    (mesh) => mesh.userData.key === 'bomb:1000' && mesh.userData.source === 'bomb',
  );
  assert.ok(shadow, 'the pooled decal remains addressable');
  assert.equal(shadow.visible, false, 'void hides the decal');
  assert.equal(shadow.userData.active, false);
  assert.equal(shadowMeshes(renderer.scene).some(
    (mesh) => mesh.visible && mesh.userData.source === 'bomb',
  ), false);
  renderer.dispose();
});

test('shadows widen and soften with height above the ground', () => {
  const arena = makeArena();
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  const state = makeRichState();
  state.bombs = [
    {
      id: 1000, ownerId: 0, tier: 1, variant: 'standard', phase: 'airborne',
      pos: { x: 12, y: 0.32, z: -10 }, vel: { x: 0, y: 0, z: 0 },
      fuseTicks: 100, blastRadius: 2.25, remote: false, carrierId: null, hops: 0,
    },
    {
      id: 1001, ownerId: 0, tier: 1, variant: 'standard', phase: 'airborne',
      pos: { x: 12, y: 5, z: -8 }, vel: { x: 0, y: 0, z: 0 },
      fuseTicks: 100, blastRadius: 2.25, remote: false, carrierId: null, hops: 0,
    },
  ];
  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
  const meshes = shadowMeshes(renderer.scene);
  const low = meshes.find((mesh) => mesh.userData.key === 'bomb:1000');
  const high = meshes.find((mesh) => mesh.userData.key === 'bomb:1001');
  assert.ok(low && high);
  assert.ok(high.scale.x > low.scale.x, 'higher shadow is wider');
  assert.ok(high.material.opacity < low.material.opacity, 'higher shadow is softer');
  assert.ok(low.position.y >= SHADOW_LIFT);
  renderer.dispose();
});
