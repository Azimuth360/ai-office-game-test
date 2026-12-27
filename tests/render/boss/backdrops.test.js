import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { createBackdrop } from '../../../src/art/backdrops/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { countShadowDrawCalls, countTotalCalls } from '../helpers/draw-calls.js';
import { makeArena } from '../helpers/fixtures.js';
import {
  backdropPointBad, captureMatrices, triangleCount, visibleMeshes, worldVertices,
} from './helpers.js';

const SUPPORTED = ['wickwell', 'clockloft'];
const UNSUPPORTED = ['graybox', 'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'unknown'];

function backdropFor(id, over = {}, reducedMotion = false) {
  const arena = makeArena({ id, ...over });
  return {
    arena,
    backdrop: createBackdrop({ arena, theme: THEMES[id] ?? THEMES.graybox, reducedMotion }),
  };
}

function allVertices(root) {
  root.updateMatrixWorld(true);
  return worldVertices(visibleMeshes(root));
}

test('backdrops exist only for wickwell and clockloft, with exact keys and a null-root stub elsewhere', () => {
  const keys = ['dispose', 'root', 'setReducedMotion', 'update'];
  for (const arena of [null, undefined, {}, makeArena()]) {
    const backdrop = createBackdrop({ arena, theme: THEMES.graybox, reducedMotion: false });
    assert.deepEqual(Object.keys(backdrop).sort(), keys);
    assert.equal(backdrop.root, null);
    backdrop.update(NaN);
    backdrop.setReducedMotion(true);
    backdrop.setReducedMotion(false);
    backdrop.dispose();
    backdrop.dispose();
  }
  for (const id of UNSUPPORTED) {
    const { backdrop } = backdropFor(id);
    assert.deepEqual(Object.keys(backdrop).sort(), keys);
    assert.equal(backdrop.root, null, `${id} has no backdrop`);
    backdrop.update(16);
    backdrop.dispose();
  }
  for (const id of SUPPORTED) {
    const { backdrop } = backdropFor(id);
    assert.deepEqual(Object.keys(backdrop).sort(), keys);
    assert.ok(backdrop.root?.isObject3D, `${id} has a root`);
    backdrop.dispose();
    backdrop.dispose();
  }
});

test('wickwell and clockloft put nothing inside the play area or on the near side', () => {
  const variants = [
    {},
    {
      boundsMin: { x: -8, y: -1, z: -6 },
      boundsMax: { x: 8, y: 5, z: 6 },
      killY: -4,
    },
    {
      boundsMin: { x: -10, y: -2, z: -9 },
      boundsMax: { x: 14, y: 8, z: 10 },
      killY: -6,
    },
  ];
  for (const id of SUPPORTED) {
    for (const over of variants) {
      const { arena, backdrop } = backdropFor(id, over);
      for (let frame = 0; frame < 12; frame++) {
        backdrop.update(100);
        const vertices = allVertices(backdrop.root);
        assert.ok(vertices.length > 0, `${id} has geometry`);
        for (const vertex of vertices) {
          assert.equal(backdropPointBad(vertex, arena), false,
            `${id} placed a vertex inside the arena or near side: `
              + `${vertex.x.toFixed(2)},${vertex.y.toFixed(2)},${vertex.z.toFixed(2)}`);
        }
      }
      backdrop.dispose();
    }
  }
});

test('backdrops stay within 6 draw calls, cast no shadow and stay under 8,000 triangles', () => {
  for (const id of SUPPORTED) {
    const { backdrop } = backdropFor(id);
    backdrop.update(100);
    const calls = countTotalCalls(backdrop.root);
    assert.ok(calls <= 6, `${id} uses ${calls} calls`);
    assert.equal(countShadowDrawCalls(backdrop.root), 0);
    const meshes = visibleMeshes(backdrop.root);
    assert.ok(triangleCount(meshes) < 8000, `${id} triangles`);
    for (const mesh of meshes) {
      assert.equal(mesh.castShadow, false);
    }
    backdrop.dispose();
  }
});

test('reduced motion holds the backdrops still, including the pendulum', () => {
  for (const id of SUPPORTED) {
    const { backdrop } = backdropFor(id, {}, true);
    backdrop.update(16);
    const baseline = captureMatrices(backdrop.root);
    for (const dt of [16, 100, NaN, Infinity, undefined, -50, 9999]) {
      backdrop.update(dt);
      assert.deepEqual(captureMatrices(backdrop.root), baseline,
        `${id} reduced motion stayed still after ${String(dt)}`);
    }
    if (id === 'clockloft') {
      const pivot = backdrop.root.getObjectByName('backdrop:clockloft:pendulumPivot');
      assert.equal(pivot.rotation.z, 0, 'pendulum hangs still');
    } else {
      const swing = backdrop.root.getObjectByName('backdrop:wickwell:swingPivot');
      assert.equal(swing.rotation.z, 0, 'wickwell swing stays still');
    }
    backdrop.setReducedMotion(false);
    backdrop.update(50);
    backdrop.setReducedMotion(true);
    backdrop.update(16);
    const stillAgain = captureMatrices(backdrop.root);
    backdrop.update(16);
    backdrop.update(16);
    assert.deepEqual(captureMatrices(backdrop.root), stillAgain,
      `${id} re-entering reduced motion stays still`);
    backdrop.dispose();
  }
});

test('backdrop clock ignores broken steps and clamps one step to 100 ms', () => {
  for (const id of SUPPORTED) {
    const a = backdropFor(id);
    const b = backdropFor(id);
    a.backdrop.update(1000);
    b.backdrop.update(100);
    assert.deepEqual(captureMatrices(a.backdrop.root), captureMatrices(b.backdrop.root),
      `${id} clamps a long step to 100 ms`);

    const c = backdropFor(id);
    const start = captureMatrices(c.backdrop.root);
    for (const dt of [NaN, Infinity, -Infinity, 'broken', undefined]) {
      c.backdrop.update(dt);
      assert.deepEqual(captureMatrices(c.backdrop.root), start, `${id} ignores ${String(dt)}`);
    }
    c.backdrop.update(100);
    assert.deepEqual(captureMatrices(c.backdrop.root), captureMatrices(b.backdrop.root),
      `${id} broken numbers did not advance the clock`);

    const moving = backdropFor(id);
    moving.backdrop.update(40);
    const m1 = captureMatrices(moving.backdrop.root);
    moving.backdrop.update(40);
    const m2 = captureMatrices(moving.backdrop.root);
    assert.notDeepEqual(m2, m1, `${id} animates when motion is allowed`);

    a.backdrop.dispose();
    b.backdrop.dispose();
    c.backdrop.dispose();
    moving.backdrop.dispose();
  }
});

test('backdrop dispose removes its root and disposes every geometry and material twice safely', () => {
  for (const id of SUPPORTED) {
    const { backdrop } = backdropFor(id);
    const scene = new THREE.Scene();
    scene.add(backdrop.root);
    backdrop.update(100);
    const geometries = new Set();
    const materials = new Set();
    backdrop.root.traverse((node) => {
      if (!node.isMesh) return;
      geometries.add(node.geometry);
      const list = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of list) materials.add(material);
    });
    assert.ok(geometries.size > 0 && materials.size > 0);
    const counts = new Map();
    for (const geometry of geometries) {
      const original = geometry.dispose.bind(geometry);
      geometry.dispose = () => { counts.set(geometry, (counts.get(geometry) ?? 0) + 1); original(); };
    }
    for (const material of materials) {
      const original = material.dispose.bind(material);
      material.dispose = () => { counts.set(material, (counts.get(material) ?? 0) + 1); original(); };
    }
    backdrop.dispose();
    backdrop.dispose();
    for (const object of [...geometries, ...materials]) {
      assert.equal(counts.get(object), 1, `${id} disposes each resource once`);
    }
    assert.equal(backdrop.root.parent, null);
    assert.equal(backdrop.root.children.length, 0);
  }
});
