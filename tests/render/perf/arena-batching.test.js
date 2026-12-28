// R6C: arena batching keeps the exact ground picture while collapsing each
// arena to at most seven visible meshes and nine draw calls including shadows.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena, listArenas } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { batchArena } from '../../../src/art/batching.js';
import { createArenaMesh } from '../../../src/render/arena-mesh.js';
import { createRenderer } from '../../../src/render/index.js';
import { createResourceTracker } from '../../../src/render/resources.js';
import {
  countDrawCalls, countShadowDrawCalls, countTotalCalls,
} from '../helpers/draw-calls.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import {
  box, cloneState, makeArena, makeConfig, makeRichState,
} from '../helpers/fixtures.js';

/** Rounds a number to four decimal places without producing -0. */
function round4(value) {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Lists the draw ranges of a mesh and the material each range uses.
 * @param {object} mesh
 * @returns {{start:number, count:number, material:object}[]}
 */
function rangesFor(mesh) {
  const geometry = mesh.geometry;
  const material = mesh.material;
  const total = geometry.index
    ? geometry.index.count
    : geometry.attributes.position.count;
  if (!Array.isArray(material)) return [{ start: 0, count: total, material }];
  const groups = geometry.groups;
  if (!groups || groups.length === 0) {
    return [{ start: 0, count: total, material: material[0] }];
  }
  return groups
    .filter((group) => group && group.count > 0)
    .map((group) => ({
      start: Math.max(0, Math.floor(group.start ?? 0)),
      count: Math.floor(group.count),
      material: material[group.materialIndex],
    }));
}

/** Compares two cyclic corner triples lexicographically. */
function compareCorners(left, right) {
  for (let corner = 0; corner < 3; corner++) {
    for (let i = 0; i < 9; i++) {
      const a = left[corner][i];
      const b = right[corner][i];
      if (a !== b) return a - b;
    }
  }
  return 0;
}

/**
 * Collects every visible-picture triangle under a root in root space, rounded to
 * 1e-4 and canonicalised by cyclic corner rotation so winding is preserved.
 * @param {object} root
 * @param {(mesh: object) => boolean} [selector]
 * @returns {string[]}
 */
function triangleKeys(root, selector = () => true) {
  root.updateMatrixWorld(true);
  const rootInverse = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const meshes = [];
  root.traverse((node) => {
    if (node.isMesh === true && selector(node)) meshes.push(node);
  });
  const records = [];
  for (const mesh of meshes) {
    const matrix = new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld);
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const flipWinding = matrix.determinant() < 0;
    for (const range of rangesFor(mesh)) {
      const geometry = mesh.geometry;
      const position = geometry.attributes.position;
      const normal = geometry.attributes.normal;
      const index = geometry.index;
      const total = index ? index.count : position.count;
      const start = Math.min(Math.max(0, range.start), total);
      const end = Math.min(start + Math.max(0, range.count), total);
      const sourceIndexAt = (offset) => (index ? index.getX(offset) : offset);
      const material = range.material;
      const color = material?.color ?? { r: 1, g: 1, b: 1 };
      const vertexColor = geometry.attributes.color;
      const roughness = round4(material?.roughness ?? 1);
      const metalness = round4(material?.metalness ?? 0);
      const castShadow = mesh.castShadow === true ? 1 : 0;
      const receiveShadow = mesh.receiveShadow === true ? 1 : 0;
      for (let i = start; i + 2 < end; i += 3) {
        const ids = [sourceIndexAt(i), sourceIndexAt(i + 1), sourceIndexAt(i + 2)];
        if (flipWinding) {
          const swap = ids[1];
          ids[1] = ids[2];
          ids[2] = swap;
        }
        const corners = ids.map((vertexIndex) => {
          const point = new THREE.Vector3(
            position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex),
          ).applyMatrix4(matrix);
          const vector = new THREE.Vector3(
            normal.getX(vertexIndex), normal.getY(vertexIndex), normal.getZ(vertexIndex),
          ).applyMatrix3(normalMatrix).normalize();
          const cr = vertexColor ? color.r * vertexColor.getX(vertexIndex) : color.r;
          const cg = vertexColor ? color.g * vertexColor.getY(vertexIndex) : color.g;
          const cb = vertexColor ? color.b * vertexColor.getZ(vertexIndex) : color.b;
          return [
            round4(point.x), round4(point.y), round4(point.z),
            round4(vector.x), round4(vector.y), round4(vector.z),
            round4(cr), round4(cg), round4(cb),
          ];
        });
        const rotations = [
          [corners[0], corners[1], corners[2]],
          [corners[1], corners[2], corners[0]],
          [corners[2], corners[0], corners[1]],
        ];
        let best = rotations[0];
        if (compareCorners(rotations[1], best) < 0) best = rotations[1];
        if (compareCorners(rotations[2], best) < 0) best = rotations[2];
        records.push(JSON.stringify([
          ...best[0], ...best[1], ...best[2],
          roughness, metalness, castShadow, receiveShadow,
        ]));
      }
    }
  }
  return records.sort();
}

/** Counts meshes reachable without passing through a hidden branch. */
function visibleMeshCount(root) {
  let count = 0;
  const visit = (object, parentVisible) => {
    if (!object) return;
    const visible = parentVisible && object.visible !== false;
    if (!visible) return;
    if (object.isMesh === true) count += 1;
    for (const child of object.children ?? []) visit(child, visible);
  };
  visit(root, true);
  return count;
}

for (const arenaId of listArenas()) {
  test(`${arenaId} batched arena draws the same triangles as the unbatched arena`, () => {
    const arena = getArena(arenaId);
    const theme = THEMES[arenaId];
    const fresh = createArenaMesh(arena, theme);
    const expected = triangleKeys(fresh);
    assert.ok(expected.length > 0, `${arenaId}: fresh arena has triangles`);

    const root = batchArena(createArenaMesh(arena, theme));
    const merged = triangleKeys(root, (mesh) => mesh.userData?.type === 'arenaBatch');
    assert.deepEqual(merged, expected, `${arenaId}: merged picture matches the fresh arena`);
    const sources = triangleKeys(root, (mesh) => mesh.userData?.type !== 'arenaBatch');
    assert.deepEqual(sources, expected, `${arenaId}: hidden source picture stays unchanged`);
  });
}

for (const arenaId of listArenas()) {
  test(`${arenaId} batched arena stays within 7 visible meshes and 9 calls`, () => {
    const arena = getArena(arenaId);
    const theme = THEMES[arenaId];
    const raw = createArenaMesh(arena, theme);
    const originals = raw.children.slice();
    const snapshots = originals.map((mesh) => ({
      mesh,
      userData: structuredClone(mesh.userData),
      material: mesh.material,
      materialStates: Array.isArray(mesh.material)
        ? mesh.material.map((material) => ({
          ref: material,
          color: material.color?.getHexString(),
          roughness: material.roughness,
          metalness: material.metalness,
          transparent: material.transparent,
          side: material.side,
          vertexColors: material.vertexColors,
          wireframe: material.wireframe,
        }))
        : null,
      geometry: mesh.geometry,
      castShadow: mesh.castShadow,
      receiveShadow: mesh.receiveShadow,
      visible: mesh.visible,
      position: mesh.position.toArray(),
      scale: mesh.scale.toArray(),
      quaternion: mesh.quaternion.toArray(),
    }));

    const root = batchArena(raw);
    assert.equal(root, raw, `${arenaId}: batching changes the root in place`);
    assert.ok(countDrawCalls(root) <= 7, `${arenaId}: draw calls at most 7`);
    assert.ok(countShadowDrawCalls(root) <= 2, `${arenaId}: shadow calls at most 2`);
    assert.ok(countTotalCalls(root) <= 9, `${arenaId}: total calls at most 9`);
    assert.ok(visibleMeshCount(root) <= 7, `${arenaId}: visible meshes at most 7`);

    const sourceGroup = root.children.find((child) => child.name === 'arena:source');
    assert.ok(sourceGroup, `${arenaId}: hidden source group exists`);
    assert.equal(sourceGroup.visible, false);
    assert.deepEqual(sourceGroup.userData, { type: 'arenaSource', layer: 'arena' });
    assert.equal(sourceGroup.parent, root);

    const batches = root.children.filter(
      (child) => child.isMesh === true && child.userData?.type === 'arenaBatch',
    );
    assert.equal(batches.length, 7, `${arenaId}: seven material/shadow batches`);
    let batchNumber = 0;
    for (const mesh of batches) {
      batchNumber += 1;
      assert.equal(mesh.name, `arenaBatch:${batchNumber}`);
      assert.deepEqual(mesh.userData, {
        type: 'arenaBatch', layer: 'arena', part: 'arenaBatch',
      });
      assert.equal(typeof mesh.castShadow, 'boolean');
      assert.equal(typeof mesh.receiveShadow, 'boolean');
      assert.equal(mesh.matrixAutoUpdate, false);
      assert.equal(mesh.frustumCulled, true);
      assert.equal(mesh.material.isMeshStandardMaterial, true);
      assert.equal(mesh.material.color.getHexString(), 'ffffff');
      assert.equal(mesh.material.vertexColors, true);
      assert.equal(mesh.material.transparent, false);
      assert.equal(mesh.material.map, null);
      assert.equal(mesh.material.side, THREE.FrontSide);
      const geometry = mesh.geometry;
      assert.ok(geometry.attributes.position instanceof THREE.BufferAttribute);
      assert.ok(geometry.attributes.normal instanceof THREE.BufferAttribute);
      assert.ok(geometry.attributes.color instanceof THREE.BufferAttribute);
      assert.equal(geometry.attributes.position.itemSize, 3);
      assert.equal(geometry.attributes.normal.itemSize, 3);
      assert.equal(geometry.attributes.color.itemSize, 3);
      assert.equal(geometry.attributes.uv, undefined);
      const expectedIndexType =
        geometry.attributes.position.count > 65535 ? Uint32Array : Uint16Array;
      assert.ok(geometry.index.array instanceof expectedIndexType);
      assert.ok(geometry.boundingBox && !geometry.boundingBox.isEmpty());
      assert.ok(geometry.boundingSphere && geometry.boundingSphere.radius > 0);
    }

    for (const snapshot of snapshots) {
      const { mesh } = snapshot;
      assert.equal(mesh.parent, sourceGroup, `${mesh.name}: source moved behind the hidden group`);
      assert.equal(mesh.visible, snapshot.visible);
      assert.equal(mesh.castShadow, snapshot.castShadow);
      assert.equal(mesh.receiveShadow, snapshot.receiveShadow);
      assert.deepEqual(mesh.userData, snapshot.userData);
      assert.equal(mesh.material, snapshot.material);
      assert.equal(mesh.geometry, snapshot.geometry);
      assert.deepEqual(mesh.position.toArray(), snapshot.position);
      assert.deepEqual(mesh.scale.toArray(), snapshot.scale);
      assert.deepEqual(mesh.quaternion.toArray(), snapshot.quaternion);
      if (snapshot.materialStates) {
        assert.equal(mesh.material.length, snapshot.materialStates.length);
        snapshot.materialStates.forEach((state, i) => {
          const current = mesh.material[i];
          assert.equal(current, state.ref);
          assert.equal(current.color.getHexString(), state.color);
          assert.equal(current.roughness, state.roughness);
          assert.equal(current.metalness, state.metalness);
          assert.equal(current.transparent, state.transparent);
          assert.equal(current.side, state.side);
          assert.equal(current.vertexColors, state.vertexColors);
          assert.equal(current.wireframe, state.wireframe);
        });
      }
    }
  });
}

test('uneven bridge scaling normalises normals and transparent meshes stay visible', () => {
  const arena = makeArena({
    ramps: [
      { id: 1, min: { x: 6, y: 0, z: -2 }, max: { x: 10, y: 2, z: 2 }, rise: '-x' },
    ],
    solids: [
      box(1, 'floor', [-18, -1, -14], [18, 0, 14]),
      box(2, 'floor', [-5, 0, -4], [5, 2, 4]),
      box(6, 'bridge', [-17, 1, 8], [-7, 1.4, 11], false),
    ],
  });
  const root = createArenaMesh(arena, THEMES.mossgear);
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshStandardMaterial({ color: 0xff0000, transparent: true, opacity: 0.5 }),
  );
  glass.name = 'glass';
  glass.position.set(0, 3, 0);
  root.add(glass);

  const batched = batchArena(root);
  assert.equal(batched, root);
  assert.equal(glass.parent, root);
  assert.equal(glass.visible, true);
  assert.equal(root.children.includes(glass), true);

  const batches = [];
  batched.traverse((mesh) => {
    if (mesh.isMesh === true && mesh.userData?.type === 'arenaBatch') batches.push(mesh);
  });
  assert.ok(batches.length > 0 && batches.length <= 7);
  assert.equal(visibleMeshCount(batched), batches.length + 1, 'only the glass stays outside the batches');

  for (const mesh of batches) {
    const geometry = mesh.geometry;
    const position = geometry.attributes.position;
    const normal = geometry.attributes.normal;
    const index = geometry.index;
    assert.ok(index, 'merged geometries are indexed');
    for (let t = 0; t + 2 < index.count; t += 3) {
      const ids = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      const a = new THREE.Vector3(position.getX(ids[0]), position.getY(ids[0]), position.getZ(ids[0]));
      const b = new THREE.Vector3(position.getX(ids[1]), position.getY(ids[1]), position.getZ(ids[1]));
      const c = new THREE.Vector3(position.getX(ids[2]), position.getY(ids[2]), position.getZ(ids[2]));
      const edge1 = new THREE.Vector3().subVectors(b, a).normalize();
      const edge2 = new THREE.Vector3().subVectors(c, a).normalize();
      for (const id of ids) {
        const vector = new THREE.Vector3(normal.getX(id), normal.getY(id), normal.getZ(id));
        assert.ok(Math.abs(vector.length() - 1) <= 1e-4, `normal length ${vector.length()}`);
        assert.ok(Math.abs(vector.dot(edge1)) <= 1e-4, 'normal is perpendicular to edge 1');
        assert.ok(Math.abs(vector.dot(edge2)) <= 1e-4, 'normal is perpendicular to edge 2');
      }
    }
  }

  const sourceGroup = root.children.find((child) => child.name === 'arena:source');
  const bridgeSource = sourceGroup?.children.find((child) => child.userData?.part === 'bridge');
  assert.ok(bridgeSource, 'the bridge source stays behind the hidden group');
  assert.notEqual(bridgeSource.scale.x, bridgeSource.scale.y);
  assert.notEqual(bridgeSource.scale.y, bridgeSource.scale.z);
});

test('renderer reloads, renders and disposes the batched arena without leaks', () => {
  const ids = [...listArenas()];
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });

  const baseline = new Map();
  for (const id of ids) {
    renderer.loadArena(getArena(id));
    baseline.set(id, renderer.tracker.counts());
  }
  for (let call = 0; call < 10; call++) {
    const id = ids[call % ids.length];
    renderer.loadArena(getArena(id));
    assert.deepEqual(
      renderer.tracker.counts(),
      baseline.get(id),
      `resources changed after loading ${id} on call ${call}`,
    );
  }

  const arena = getArena(ids[0]);
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  const initial = makeRichState(makeConfig(arena));
  renderer.render({ prev: null, curr: initial, alpha: 1, events: [], dtMs: 16 });
  const warm = renderer.tracker.counts();
  let prev = initial;
  let curr = initial;
  for (let frame = 0; frame < 300; frame++) {
    prev = curr;
    curr = cloneState(prev);
    curr.tick += 1;
    for (let i = 0; i < curr.players.length; i++) {
      if (!curr.players[i].active) continue;
      curr.players[i].pos = {
        x: -12 + ((frame + i * 3) % 24),
        y: curr.players[i].pos.y,
        z: -12 + ((frame + i * 5) % 24),
      };
    }
    if (curr.crates.length) {
      curr.crates[0].alive = frame % 4 !== 0;
      curr.crates[0].pos = { ...curr.crates[0].pos, x: -10 + (frame % 8) * 0.25 };
    }
    renderer.render({ prev, curr, alpha: (frame % 10) / 10, events: [], dtMs: 16 });
    assert.deepEqual(renderer.tracker.counts(), warm, `resources changed at frame ${frame}`);
  }

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('a second batch call and a root without meshes change nothing', () => {
  const arenaId = listArenas()[0];
  const arena = getArena(arenaId);
  const theme = THEMES[arenaId];
  const tracker = createResourceTracker();
  const root = batchArena(createArenaMesh(arena, theme, tracker), tracker);

  const batches = root.children.filter(
    (child) => child.isMesh === true && child.userData?.type === 'arenaBatch',
  );
  for (const mesh of batches) {
    assert.ok(root.userData.ownedGeometries.includes(mesh.geometry));
    assert.ok(root.userData.ownedMaterials.includes(mesh.material));
  }
  assert.equal(tracker.counts().geometries, root.userData.ownedGeometries.length);
  assert.equal(tracker.counts().materials, root.userData.ownedMaterials.length);
  assert.ok(tracker.counts().geometries > 0 && tracker.counts().materials > 0);

  const beforeCounts = tracker.counts();
  const beforeChildren = root.children.slice();
  const beforeOwnedGeometries = root.userData.ownedGeometries.slice();
  const beforeOwnedMaterials = root.userData.ownedMaterials.slice();
  const beforeNames = root.children.map((child) => child.name);

  const returned = batchArena(root, tracker);
  assert.equal(returned, root);
  assert.deepEqual(tracker.counts(), beforeCounts);
  assert.equal(root.children.length, beforeChildren.length);
  for (let i = 0; i < beforeChildren.length; i++) {
    assert.equal(root.children[i], beforeChildren[i]);
  }
  assert.deepEqual(root.userData.ownedGeometries, beforeOwnedGeometries);
  assert.deepEqual(root.userData.ownedMaterials, beforeOwnedMaterials);
  assert.deepEqual(root.children.map((child) => child.name), beforeNames);

  const empty = new THREE.Group();
  const returnedEmpty = batchArena(empty);
  assert.equal(returnedEmpty, empty);
  assert.equal(empty.children.length, 0);
  assert.deepEqual(empty.userData, {});

  const onlyGroup = new THREE.Group();
  const kept = new THREE.Group();
  kept.name = 'keep';
  onlyGroup.add(kept);
  const beforeOnly = onlyGroup.children.slice();
  assert.equal(batchArena(onlyGroup), onlyGroup);
  assert.deepEqual(onlyGroup.children, beforeOnly);
  assert.equal(onlyGroup.children[0], kept);
});
