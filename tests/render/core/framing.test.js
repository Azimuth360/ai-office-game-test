import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { PLAYER } from '../../../src/contracts/constants.js';
import { createSlots } from '../../../src/contracts/types.js';
import { createRenderer } from '../../../src/render/index.js';
import { makeArena, makeConfig, makeState } from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';

const ASPECTS = [
  { name: '16:9', width: 1600, height: 900 },
  { name: '4:3', width: 1024, height: 768 },
  { name: '9:16', width: 540, height: 960 },
];

const SPREAD = [
  { x: -17, y: 0, z: -13 },
  { x: 17, y: 0, z: -13 },
  { x: -17, y: 0, z: 13 },
  { x: 17, y: 0, z: 13 },
];

const CLUSTERED = [
  { x: 0, y: 0, z: 9 },
  { x: 1, y: 0, z: 10 },
  { x: -1, y: 0, z: 11 },
  { x: 0.5, y: 0, z: 12 },
];

function frustumOf(camera) {
  camera.updateMatrixWorld(true);
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  return new THREE.Frustum().setFromProjectionMatrix(matrix);
}

test('the real rig keeps spread and clustered living humans inside the frustum at three aspects', () => {
  const arena = makeArena();
  const config = makeConfig(arena, { slots: createSlots(['human', 'human', 'human', 'human']) });
  const base = makeState(config);

  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);

  for (const { name, width, height } of ASPECTS) {
    renderer.resize(width, height, 1);
    for (const [label, positions] of [['spread', SPREAD], ['clustered', CLUSTERED]]) {
      const state = structuredClone(base);
      for (let i = 0; i < 4; i++) {
        state.players[i].pos = { ...positions[i] };
        state.players[i].alive = true;
        state.players[i].active = true;
      }
      renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
      const frustum = frustumOf(renderer.camera);
      for (let i = 0; i < 4; i++) {
        const pos = state.players[i].pos;
        const points = [
          { label: 'feet', y: pos.y + 0.05 },
          { label: 'middle', y: pos.y + PLAYER.height / 2 },
          { label: 'head', y: pos.y + PLAYER.height - 0.05 },
        ];
        for (const point of points) {
          const world = new THREE.Vector3(pos.x, point.y, pos.z);
          assert.ok(
            frustum.containsPoint(world),
            `${name} ${label} player ${i} ${point.label} fell outside the frustum`,
          );
        }
      }
    }
  }
  renderer.dispose();
});
