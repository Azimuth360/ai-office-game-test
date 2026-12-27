import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  createArenaMesh, findDropSegments, TRIM_SIZE, SIDE_DARKEN,
} from '../../../src/render/arena-mesh.js';
import { THEMES, shadeHex } from '../../../src/art/themes.js';
import { createRenderer } from '../../../src/render/index.js';
import { box, makeArena, makeConfig, makeRichState } from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';

function simpleTrimArena() {
  return makeArena({
    ramps: [],
    solids: [
      box(1, 'floor', [-18, -1, -14], [18, 0, 14]),
      box(2, 'floor', [-4, 0, -3], [4, 2, 3]),
      box(3, 'wall', [10, 0, 7], [14, 3, 10]),
      box(4, 'crumble', [-10, 0, 7], [-8, 1, 9], true),
    ],
    props: [],
  });
}

test('every arena mesh has finite positions and non-empty bounds', () => {
  const arena = makeArena({
    solids: [
      ...makeArena().solids,
      box(6, 'bridge', [-17, 0, 10], [-8, 0.4, 12], false),
    ],
  });
  const root = createArenaMesh(arena, THEMES.mossgear);
  let meshes = 0;
  root.updateMatrixWorld(true);
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    meshes += 1;
    const position = mesh.geometry.attributes.position;
    assert.ok(position && position.count > 0, `${mesh.name} has no vertices`);
    for (let i = 0; i < position.count; i++) {
      assert.ok(Number.isFinite(position.getX(i)));
      assert.ok(Number.isFinite(position.getY(i)));
      assert.ok(Number.isFinite(position.getZ(i)));
    }
    mesh.geometry.computeBoundingBox();
    const local = mesh.geometry.boundingBox;
    assert.ok(local && !local.isEmpty(), `${mesh.name} has empty local bounds`);
    const world = new THREE.Box3().setFromObject(mesh);
    assert.ok(!world.isEmpty(), `${mesh.name} has empty world bounds`);
    const size = world.getSize(new THREE.Vector3());
    assert.ok(size.x > 0 && size.y > 0 && size.z > 0, `${mesh.name} has a flat world bound`);
    assert.ok(Number.isFinite(size.x) && Number.isFinite(size.y) && Number.isFinite(size.z));
  });
  assert.ok(meshes > 0);
});

test('trim lips exist on every raised edge with a drop of at least 1.2 m', () => {
  const arena = simpleTrimArena();
  const root = createArenaMesh(arena, THEMES.mossgear);
  const platform = arena.solids.find((solid) => solid.id === 2);
  const platformSegments = findDropSegments(arena, platform);
  const platformEdges = new Set(platformSegments.map((segment) => segment.edge));
  assert.deepEqual([...platformEdges].sort(), ['+x', '+z', '-x', '-z']);
  for (const segment of platformSegments) assert.ok(segment.drop >= 1.2 - 1e-6);

  const permanent = arena.solids.filter((solid) => !solid.destructible);
  const allSegments = permanent.flatMap((solid) => findDropSegments(arena, solid));
  assert.equal(root.userData.trimCount, allSegments.length);
  assert.deepEqual(root.userData.trimEdges, allSegments.map((segment) => segment.edge));
  const trims = root.children.filter((child) => child.isMesh && child.userData.part === 'trim');
  assert.equal(trims.length, 1, 'all trim lips merge into one draw call');
  assert.equal(trims[0].castShadow, false);
  assert.ok(Math.abs(trims[0].userData.thickness - 0.22) < 1e-9);
  assert.ok(Math.abs(trims[0].userData.thickness - TRIM_SIZE) < 1e-9);
  assert.equal(trims[0].userData.count, allSegments.length);
  // A 1 m wall is below the 1.2 m drop threshold and gets no trim.
  const lowArena = makeArena({
    ramps: [],
    solids: [
      box(1, 'floor', [-18, -1, -14], [18, 0, 14]),
      box(2, 'floor', [-4, 0, -3], [4, 1, 3]),
    ],
  });
  const lowRoot = createArenaMesh(lowArena, THEMES.mossgear);
  assert.equal(lowRoot.userData.trimCount, 0);
  assert.equal(lowRoot.children.filter((child) => child.userData.part === 'trim').length, 0);
});

test('side faces are 22% darker and floors carry a two-colour checker', () => {
  const arena = simpleTrimArena();
  const theme = THEMES.mossgear;
  const root = createArenaMesh(arena, theme);
  const platform = root.children.find(
    (child) => child.isMesh && child.userData.part === 'solid' && child.userData.solidId === 2,
  );
  assert.ok(platform);
  assert.ok(Array.isArray(platform.material));
  assert.equal(platform.material.length, 2);
  assert.equal(platform.geometry.groups.length, 2, 'a box uses one top group and one side group');
  const top = platform.material[1];
  const sideMaterial = platform.material[0];
  assert.equal(top.color.getHexString().toUpperCase(), theme.floorA.slice(1));
  assert.equal(
    sideMaterial.color.getHexString().toUpperCase(),
    shadeHex(theme.floorA, 1 - SIDE_DARKEN).slice(1),
    'side colour is floor A darkened by 22%',
  );
  assert.equal(platform.userData.sideDarken, 0.22);

  const checkers = root.children.filter((child) => child.userData.part === 'checker');
  assert.equal(checkers.length, 2, 'both floor slabs get a checker overlay');
  for (const checker of checkers) {
    assert.ok(Array.isArray(checker.material) && checker.material.length === 2);
    const colors = checker.material.map((m) => m.color.getHexString().toUpperCase()).sort();
    assert.deepEqual(colors, [theme.floorA.slice(1), theme.floorB.slice(1)].sort());
    assert.equal(checker.userData.colors[0], theme.floorA);
    assert.equal(checker.userData.colors[1], theme.floorB);
  }
});

test('the thick slab skirt, bridges and ramps follow the arena rules', () => {
  const arena = makeArena({
    solids: [
      ...makeArena().solids,
      box(6, 'bridge', [-17, 0, 10], [-8, 0.4, 12], false),
    ],
  });
  const root = createArenaMesh(arena, THEMES.tidelock);
  const skirt = root.children.find((child) => child.userData.part === 'skirt');
  assert.ok(skirt);
  const skirtSize = new THREE.Box3().setFromObject(skirt).getSize(new THREE.Vector3());
  assert.ok(skirtSize.y >= 2.5 - 1e-9 && skirtSize.y <= 3.5 + 1e-9);
  assert.equal(skirt.userData.depth, skirtSize.y);

  const bridge = root.children.find((child) => child.userData.part === 'bridge');
  assert.ok(bridge);
  assert.equal(bridge.userData.slatted, true);
  assert.equal(bridge.geometry.userData.slatted, true);
  assert.ok(bridge.geometry.userData.slats >= 2);
  assert.equal(root.children.some((child) => child.userData.part === 'ramp'), true);
});

test('destructible solids and crates are not in the arena mesh', () => {
  const arena = makeArena();
  arena.solids.push(box(7, 'bridge', [-17, 1, 8], [-12, 1.4, 12], true, { coverClass: 'light' }));
  const root = createArenaMesh(arena, THEMES.graybox);
  const destructibleIds = new Set(arena.solids.filter((solid) => solid.destructible).map((solid) => solid.id));
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    assert.notEqual(mesh.userData.destructible, true, `${mesh.name} is not destructible`);
    assert.equal(destructibleIds.has(mesh.userData.solidId), false, `${mesh.name} uses a destructible id`);
    assert.notEqual(mesh.userData.part, 'crate');
    assert.notEqual(mesh.userData.part, 'prop');
  });

  const { gl, factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  const destructionRoot = renderer.views.find((view) => view.root.userData.view === 'destruction').root;
  const drawnDestructibles = new Set();
  destructionRoot.traverse((mesh) => {
    if (mesh.isMesh && mesh.userData.part === 'destructibleSolid') drawnDestructibles.add(mesh.userData.solidId);
  });
  for (const id of destructibleIds) assert.ok(drawnDestructibles.has(id), `destructible ${id} drawn by destruction view`);
  assert.deepEqual(renderer.getStats().drawCalls >= 0, true);
  assert.equal(gl.disposed, undefined);
  renderer.dispose();
  assert.equal(gl.calls.dispose, 1);
});
