// Bomb view checks: silhouettes, contract radii, minimum screen size, danger
// rings, draw-call budget and prev/curr immutability.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BOMB, BOMB_MINI } from '../../../src/contracts/constants.js';
import { hashState } from '../../../src/contracts/types.js';
import { THEMES } from '../../../src/art/themes.js';
import { createBombsView } from '../../../src/render/views/bombs.js';
import {
  box, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';

const near = (got, want, message, slack = 1e-4) => assert.ok(Math.abs(got - want) <= slack, `${message}: ${got} is not ${want}`);

/** A flat arena so each danger ring is one patch. */
function flatArena() {
  return makeArena({
    solids: [box(1, 'floor', [-18, -1, -14], [18, 0, 14])],
    ramps: [], crates: [], hazards: [], props: [],
  });
}

function bombOf(id, variant, tier, x, z, extra = {}) {
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const blastRadius = variant === 'mini' ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1];
  return {
    id, ownerId: 0, tier, variant, phase: 'resting', pos: { x, y: radius, z },
    vel: { x: 0, y: 0, z: 0 }, fuseTicks: 30, blastRadius, remote: false,
    carrierId: null, hops: 0, ...extra,
  };
}

function stateWith(arena, bombs) {
  const state = makeState(makeConfig(arena));
  state.bombs = bombs;
  return state;
}

function bodyMesh(root, key) {
  let found = null;
  root.traverse((node) => {
    if (node.isInstancedMesh && node.userData.body === true && node.userData.size === key) found = node;
  });
  return found;
}

function partMesh(root, key, part) {
  let found = null;
  root.traverse((node) => {
    if (node.isInstancedMesh && node.userData.size === key && node.userData.part === part) found = node;
  });
  return found;
}

function instanceScale(mesh, i = 0) {
  const m = mesh.instanceMatrix.array;
  const at = i * 16;
  return Math.hypot(m[at], m[at + 1], m[at + 2]);
}

function ringBatchView(root) {
  return root.children.find((node) => node.name === 'shockring');
}

test('mesh radii match the contract, rise Mini to Tier 3, and outlines differ', () => {
  const arena = flatArena();
  const state = stateWith(arena, [
    bombOf(1, 'mini', 1, -6, 0),
    bombOf(2, 'standard', 1, -2, 0),
    bombOf(3, 'standard', 2, 2, 0),
    bombOf(4, 'standard', 3, 6, 0),
  ]);
  const context = makeViewContext();
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 10000 });

  const expected = [BOMB_MINI.radius, BOMB.radius[0], BOMB.radius[1], BOMB.radius[2]];
  const keys = ['mini', 'tier1', 'tier2', 'tier3'];
  const radii = [];
  for (let i = 0; i < keys.length; i++) {
    const mesh = bodyMesh(view.root, keys[i]);
    assert.ok(mesh, `${keys[i]} body mesh exists`);
    assert.equal(mesh.isInstancedMesh, true);
    assert.equal(mesh.count, 1);
    const radius = mesh.geometry.boundingSphere.radius;
    near(radius, expected[i], `${keys[i]} geometry radius`, 1e-5);
    near(mesh.userData.radius, expected[i], `${keys[i]} userData radius`, 1e-9);
    near(instanceScale(mesh), 1, `${keys[i]} body scale at full size`);
    radii.push(radius);
  }
  for (let i = 1; i < radii.length; i++) assert.ok(radii[i] > radii[i - 1], 'sizes strictly increase');

  // Shape cues, not only scale.
  assert.ok(partMesh(view.root, 'mini', 'cap'));
  assert.ok(partMesh(view.root, 'tier1', 'fuse'));
  assert.ok(partMesh(view.root, 'tier2', 'band'));
  assert.ok(partMesh(view.root, 'tier3', 'studs'));
  assert.ok(partMesh(view.root, 'tier3', 'core'));

  view.dispose();
  context.dispose();
});

test('the 14 and 18 px minimum scales Mini and Tier 1 bodies only, never a ring', () => {
  const arena = flatArena();
  const state = stateWith(arena, [
    bombOf(1, 'mini', 1, -6, 0, { blastRadius: 1.4 }),
    bombOf(2, 'standard', 1, -2, 0, { blastRadius: 2.25 }),
    bombOf(3, 'standard', 2, 2, 0, { blastRadius: 3.25 }),
    bombOf(4, 'standard', 3, 6, 0, { blastRadius: 4.75 }),
  ]);
  const context = makeViewContext();
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  const ppm = 10;
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => ppm });

  const mini = bodyMesh(view.root, 'mini');
  const tier1 = bodyMesh(view.root, 'tier1');
  const tier2 = bodyMesh(view.root, 'tier2');
  const tier3 = bodyMesh(view.root, 'tier3');
  near(instanceScale(mini), 14 / (2 * BOMB_MINI.radius * ppm), 'Mini min-px scale');
  near(instanceScale(tier1), 18 / (2 * BOMB.radius[0] * ppm), 'Tier 1 min-px scale');
  near(instanceScale(tier2), 1, 'Tier 2 stays at 1');
  near(instanceScale(tier3), 1, 'Tier 3 stays at 1');
  assert.ok(instanceScale(mini) > 1 && instanceScale(tier1) > 1);

  const ring = ringBatchView(view.root);
  assert.ok(ring);
  const attr = ring.geometry.attributes.aSphere;
  const seen = new Map();
  for (let i = 0; i < attr.count; i++) {
    // Geometry attribute count is capacity; the used part is instanceCount.
    if (i >= ring.geometry.instanceCount) break;
    seen.set(Math.round(attr.getX(i) * 100) / 100, attr.getW(i));
  }
  near(seen.get(-6), Math.fround(1.4), 'Mini ring radius');
  near(seen.get(-2), Math.fround(2.25), 'Tier 1 ring radius');
  near(seen.get(2), Math.fround(3.25), 'Tier 2 ring radius');
  near(seen.get(6), Math.fround(4.75), 'Tier 3 ring radius');

  view.dispose();
  context.dispose();
});

test('danger rings use bomb.blastRadius from state, including custom values', () => {
  const arena = flatArena();
  const state = stateWith(arena, [
    bombOf(1, 'standard', 1, 0, 0, { blastRadius: 3.1234 }),
    bombOf(2, 'mini', 1, 3, 0, { blastRadius: 1.9876 }),
  ]);
  const context = makeViewContext();
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 5 });
  const ring = ringBatchView(view.root);
  const attr = ring.geometry.attributes.aSphere;
  const radii = [];
  for (let i = 0; i < ring.geometry.instanceCount; i++) radii.push(attr.getW(i));
  assert.ok(radii.includes(Math.fround(3.1234)));
  assert.ok(radii.includes(Math.fround(1.9876)));
  assert.equal(radii.length, 2);
  view.dispose();
  context.dispose();
});

test('48 mixed bombs cost at most 30 draw calls and never mutate prev or curr', () => {
  const arena = flatArena();
  const bombs = [];
  for (let i = 0; i < 48; i++) {
    const size = i % 4;
    const variant = size === 0 ? 'mini' : 'standard';
    const tier = size === 0 ? 1 : size;
    bombs.push(bombOf(100 + i, variant, tier, -16 + (i % 8) * 4, -10 + Math.floor(i / 8) * 3, {
      remote: i % 7 === 0,
    }));
  }
  const curr = stateWith(arena, bombs);
  const prev = structuredClone(curr);
  const before = { prev: hashState(prev), curr: hashState(curr) };

  const context = makeViewContext();
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  context.shadows.beginFrame(curr);
  view.update({ prev, curr, alpha: 0.5, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  context.shadows.endFrame();

  let drawCalls = 0;
  let meshCount = 0;
  view.root.traverse((node) => {
    if (!node.isMesh) return;
    meshCount += 1;
    if (node.isInstancedMesh) {
      if (node.visible && node.count > 0) drawCalls += 1;
    } else if (node.visible) {
      drawCalls += 1;
    }
  });
  assert.ok(drawCalls <= 30, `${drawCalls} draw calls`);
  assert.ok(meshCount <= 30, `${meshCount} mesh objects`);
  assert.equal(bodyMesh(view.root, 'mini').count, 12);
  assert.equal(bodyMesh(view.root, 'tier3').count, 12);

  // Remote bombs are marked by the small bright light part, never a scene light.
  const remoteBombs = bombs.filter((bomb) => bomb.remote === true).length;
  let lights = 0;
  let lightInstances = 0;
  view.root.traverse((node) => {
    if (node.isLight) lights += 1;
    if (node.isInstancedMesh && node.userData.part === 'light' && node.visible) {
      lightInstances += node.count;
    }
  });
  assert.equal(lights, 0, 'the bomb view has no lights');
  assert.equal(lightInstances, remoteBombs, 'each remote bomb shows its light part');

  for (let frame = 0; frame < 5; frame++) {
    view.update({ prev, curr, alpha: frame / 5, events: [], dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20 });
  }
  assert.deepEqual({ prev: hashState(prev), curr: hashState(curr) }, before, 'prev and curr unchanged');

  view.dispose();
  context.dispose();
});
