import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena } from '../../../src/arenas/index.js';
import { rampHeightAt } from '../../../src/contracts/types.js';
import { THEMES, shadeHex } from '../../../src/art/themes.js';
import { createArenaMesh, SIDE_DARKEN } from '../../../src/render/arena-mesh.js';
import { createRenderer } from '../../../src/render/index.js';
import {
  cloneState, makeConfig, makeRichState,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import {
  ARENA_DRAW_CALL_LIMIT, TOTAL_DRAW_CALL_LIMIT,
  countDrawCalls, countShadowDrawCalls, countTotalCalls, measureMossgearArena,
} from '../helpers/draw-calls.js';

function fourPlayerState(arena) {
  const state = makeRichState(makeConfig(arena));
  state.bombs = [];
  state.blasts = [];
  for (let i = 0; i < state.players.length; i++) {
    state.players[i].active = i < 4;
    state.players[i].alive = i < 4;
  }
  return state;
}

function triangleData(root) {
  root.updateMatrixWorld(true);
  const triangles = [];
  root.traverse((mesh) => {
    if (!mesh.isMesh || mesh.userData.part !== 'ramp') return;
    const position = mesh.geometry.attributes.position;
    const normal = mesh.geometry.attributes.normal;
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let t = 0; t < position.count / 3; t++) {
      const vertices = [0, 1, 2].map((k) => {
        const i = t * 3 + k;
        return new THREE.Vector3(position.getX(i), position.getY(i), position.getZ(i))
          .applyMatrix4(mesh.matrixWorld);
      });
      const i = t * 3;
      const stored = new THREE.Vector3(
        normal.getX(i), normal.getY(i), normal.getZ(i),
      ).applyMatrix3(normalMatrix).normalize();
      const centroid = new THREE.Vector3().add(vertices[0]).add(vertices[1]).add(vertices[2])
        .multiplyScalar(1 / 3);
      triangles.push({ vertices, normal: stored, centroid });
    }
  });
  return triangles;
}

test('Mossgear arena mesh and the four-player game stay inside the draw-call budgets', () => {
  const measured = measureMossgearArena();
  assert.equal(measured.limit, ARENA_DRAW_CALL_LIMIT);
  assert.ok(
    measured.calls <= ARENA_DRAW_CALL_LIMIT,
    `Mossgear arena uses ${measured.calls} calls, limit ${ARENA_DRAW_CALL_LIMIT}`,
  );

  const arena = getArena('mossgear');
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  const state = fourPlayerState(arena);
  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
  const normal = countDrawCalls(renderer.scene);
  const shadow = countShadowDrawCalls(renderer.scene);
  assert.ok(shadow > 0, 'shadow casters add shadow-pass calls');
  assert.ok(
    countTotalCalls(renderer.scene) <= TOTAL_DRAW_CALL_LIMIT,
    `Mossgear plus four players uses ${normal} + ${shadow} calls, limit ${TOTAL_DRAW_CALL_LIMIT}`,
  );
  renderer.dispose();
});

test('every Mossgear ramp draws a closed wedge whose top face matches rampHeightAt', () => {
  const arena = getArena('mossgear');
  const root = createArenaMesh(arena, THEMES.mossgear);
  const triangles = triangleData(root);
  assert.ok(triangles.length > 0);

  for (const ramp of arena.ramps) {
    const inside = (p) => p.x >= ramp.min.x - 1e-5 && p.x <= ramp.max.x + 1e-5
      && p.z >= ramp.min.z - 1e-5 && p.z <= ramp.max.z + 1e-5;
    const owned = triangles.filter((triangle) => inside(triangle.centroid));
    assert.ok(owned.length >= 8, `ramp ${ramp.id} has wedge triangles`);

    const minY = Math.min(...owned.flatMap((triangle) => triangle.vertices.map((v) => v.y)));
    assert.ok(Math.abs(minY - ramp.min.y) <= 1e-6, `ramp ${ramp.id} reaches ramp.min.y`);

    const interior = new THREE.Vector3(
      (ramp.min.x + ramp.max.x) / 2,
      ramp.min.y + (ramp.max.y - ramp.min.y) * 0.25,
      (ramp.min.z + ramp.max.z) / 2,
    );
    let topTriangles = 0;
    for (const triangle of owned) {
      const outward = triangle.normal.dot(triangle.centroid.clone().sub(interior));
      assert.ok(outward > 1e-6, `ramp ${ramp.id} triangle normal points outwards`);
      const geometric = new THREE.Vector3()
        .subVectors(triangle.vertices[1], triangle.vertices[0])
        .cross(new THREE.Vector3().subVectors(triangle.vertices[2], triangle.vertices[0]))
        .normalize();
      assert.ok(geometric.dot(triangle.normal) > 0.99, `ramp ${ramp.id} winding matches its normal`);
      if (triangle.normal.y <= 0.5) continue;
      topTriangles += 1;
      const [a, b, c] = triangle.vertices;
      for (const [ua, ub] of [[1, 0], [0, 1], [0, 0], [0.5, 0.5], [0.5, 0],
        [0, 0.5], [1 / 3, 1 / 3]]) {
        const u = ua;
        const v = ub;
        const w = 1 - u - v;
        const sample = new THREE.Vector3()
          .addScaledVector(a, u).addScaledVector(b, v).addScaledVector(c, w);
        const expected = rampHeightAt(ramp, sample.x, sample.z);
        assert.ok(
          Math.abs(sample.y - expected) <= 0.001,
          `ramp ${ramp.id} top sample differs from rampHeightAt by ${Math.abs(sample.y - expected)}`,
        );
      }
    }
    assert.ok(topTriangles > 0, `ramp ${ramp.id} has a top face`);
  }
});

test('casters and receivers are set by mesh type and excluded props cast nothing', () => {
  const arena = getArena('mossgear');
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  renderer.render({
    prev: null, curr: fourPlayerState(arena), alpha: 1, events: [], dtMs: 16,
  });

  const defs = new Map(arena.solids.map((solid) => [solid.id, solid]));
  const permanent = arena.solids.filter((solid) => !solid.destructible);
  const floors = permanent.filter((solid) => solid.kind === 'floor');
  const base = floors.reduce((lowest, solid) => (
    lowest === null || solid.min.y < lowest.min.y ? solid : lowest
  ), null);
  const seen = new Set();

  renderer.scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const type = mesh.userData.type;
    seen.add(type);
    if (type === 'player') {
      assert.equal(mesh.castShadow, true, 'player body casts a shadow');
    } else if (type === 'actorFacingMarker' || type === 'seatRing' || type === 'seatNumberTick') {
      assert.equal(mesh.castShadow, false, `${type} casts nothing`);
    } else if (type === 'crate') {
      assert.equal(mesh.castShadow, true, 'crate casts');
      assert.equal(mesh.receiveShadow, true, 'crate receives');
    } else if (type === 'prop') {
      assert.equal(mesh.castShadow, true, 'prop casts');
    } else if (type === 'destructibleSolid') {
      assert.equal(mesh.castShadow, true, 'destructible solid casts');
      const isDeck = mesh.userData.kind === 'bridge' || mesh.userData.kind === 'crumble'
        || mesh.userData.kind === 'floor';
      assert.equal(mesh.receiveShadow, isDeck, `${mesh.userData.kind} deck receiver rule`);
    } else if (type === 'solid') {
      const def = defs.get(mesh.userData.id);
      assert.ok(def);
      assert.equal(mesh.castShadow, def.id !== base.id, `permanent solid ${def.id} caster rule`);
      if (def.kind === 'floor') assert.equal(mesh.receiveShadow, true, 'floor receives');
      if (def.kind !== 'floor') assert.equal(mesh.receiveShadow, false, 'wall/pillar does not receive');
    } else if (type === 'checker') {
      assert.equal(mesh.castShadow, false, 'checker casts nothing');
    } else if (type === 'trim') {
      assert.equal(mesh.castShadow, false, 'trim casts nothing');
    } else if (type === 'skirt') {
      assert.equal(mesh.castShadow, false, 'skirt casts nothing');
    } else if (type === 'ramp') {
      assert.equal(mesh.castShadow, false, 'ramp casts nothing');
      assert.equal(mesh.receiveShadow, true, 'ramp receives');
      assert.ok(Array.isArray(mesh.material) && mesh.material.length === 2);
      assert.equal(
        mesh.material[0].color.getHexString().toUpperCase(),
        shadeHex(THEMES.mossgear.floorB, 1 - SIDE_DARKEN).slice(1),
        'ramp sides use the darker side colour',
      );
    } else if (type === 'shadow') {
      assert.equal(mesh.castShadow, false, 'shadow decals cast nothing');
    }
  });
  for (const type of ['player', 'crate', 'prop', 'destructibleSolid', 'solid',
    'checker', 'trim', 'skirt', 'ramp', 'shadow']) {
    assert.ok(seen.has(type), `scene contains ${type} meshes`);
  }
  renderer.dispose();
});

test('light bridges and crumble decks both draw slatted geometry', () => {
  const arena = getArena('mossgear');
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  const destructionRoot = renderer.views.find(
    (view) => view.root.userData.view === 'destruction',
  ).root;
  const kinds = new Set();
  destructionRoot.traverse((mesh) => {
    if (!mesh.isMesh || mesh.userData.part !== 'destructibleSolid') return;
    const kind = mesh.userData.kind;
    if (kind !== 'bridge' && kind !== 'crumble') return;
    kinds.add(kind);
    assert.equal(mesh.userData.slatted, true, `${kind} is slatted`);
    assert.equal(mesh.geometry.userData.slatted, true, `${kind} uses slatted geometry`);
    assert.equal(mesh.material.userData.slatted, true, `${kind} uses slatted material`);
  });
  assert.deepEqual([...kinds].sort(), ['bridge', 'crumble']);
  renderer.dispose();
});

test('createRenderer without glFactory throws a clear WebGL error with a cause', () => {
  assert.throws(() => createRenderer(), (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /webgl/i);
    assert.ok(error.cause instanceof Error, 'the original constructor error is the cause');
    return true;
  });
});

test('Mossgear reload returns counts to zero and 300 frames allocate nothing new', () => {
  const arena = getArena('mossgear');
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  const initial = fourPlayerState(arena);
  renderer.render({ prev: null, curr: initial, alpha: 1, events: [], dtMs: 16 });
  const first = renderer.tracker.counts();
  assert.ok(first.geometries > 0 && first.materials > 0 && first.textures > 0);

  renderer.loadArena(arena);
  renderer.render({ prev: null, curr: initial, alpha: 1, events: [], dtMs: 16 });
  assert.deepEqual(renderer.tracker.counts(), first);

  let prev = initial;
  let curr = cloneState(prev);
  curr.tick += 1;
  renderer.render({ prev, curr, alpha: 0.5, events: [], dtMs: 16 });
  const warm = renderer.tracker.counts();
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
  assert.deepEqual(renderer.getStats(), { geometries: 0, textures: 0, drawCalls: 0, pooledActive: 0 });
  assert.equal(renderer.scene.children.length, 0);
});
