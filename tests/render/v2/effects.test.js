// V2 blast effects and fuse sparks: the fireball and floor rings stay identical,
// while the soft look and sparks fall back to V1 per asset and allocate nothing
// per frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { BOMB, BOMB_MINI } from '../../../src/contracts/constants.js';
import { hashState } from '../../../src/contracts/types.js';
import { THEMES } from '../../../src/art/themes.js';
import { bombLook } from '../../../src/art/bombs.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { meshOf } from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import { createBlastsView } from '../../../src/render/views/blasts.js';
import {
  BOMB_INSTANCE_CAPACITY, FUSE_SPARKS, bombRadius, createBombsView,
} from '../../../src/render/views/bombs.js';
import {
  box, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countDrawCalls } from '../helpers/draw-calls.js';
import { loadRealAssets } from '../assets/helpers.js';

const SCORCH_SCALE = [0.68, 0.72, 0.76, 0.8];

/**
 * Measured by running the frame of the last test in this file on main 44f71d68,
 * the commit before V2-5: with V2 art 'bombs' 17 plus 'blasts' 12 = 29 calls
 * (18 + 12 = 30 on the V2-5 base), and with V1 art 25 plus 12 = 37 calls on
 * both commits.
 */
const DRAW_CALL_BASELINE = Object.freeze({
  v1: Object.freeze({ bombs: 25, blasts: 12 }),
  v2BeforeEffects: Object.freeze({ bombs: 17, blasts: 12 }),
});

const near = (actual, expected, message, slack = 1e-4) => {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
};

/** Identity comparison without ever printing the object on failure. */
const assertSame = (a, b, message) => assert.ok(a === b, message);

function flatArena() {
  return makeArena({
    solids: [box(1, 'floor', [-18, -1, -14], [18, 0, 14])],
    ramps: [], crates: [], hazards: [], props: [],
  });
}

function emptyState(arena) {
  return makeState(makeConfig(arena));
}

function blastEvent(over = {}) {
  return {
    type: 'blast', tick: 100, blastId: 1002, bombId: 1000, propId: null, ownerId: 0,
    pos: { x: 0, y: 0.5, z: 0 }, radius: 3.21, shockwaveRadius: 5.43, tier: 2,
    variant: 'standard', chainId: 1, chainIndex: 1, multiplier: 1,
    ...over,
  };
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

/** Builds one Mini and one Tier 1-3 blast at spread-out positions. */
function mixedBlasts(baseId = 9100) {
  const sizes = [
    ['mini', 1, BOMB_MINI.blastRadius],
    ['standard', 1, BOMB.blastRadius[0]],
    ['standard', 2, BOMB.blastRadius[1]],
    ['standard', 3, BOMB.blastRadius[2]],
  ];
  const blasts = sizes.map(([variant, tier, radius], index) => ({
    variant,
    tier,
    radius,
    x: -12 + index * 8,
    z: index % 2 === 0 ? -4 : 4,
  }));
  const events = blasts.map((blast, index) => blastEvent({
    blastId: baseId + index,
    bombId: baseId + index,
    pos: { x: blast.x, y: 0.5, z: blast.z },
    radius: blast.radius,
    shockwaveRadius: blast.radius * 1.5,
    tier: blast.tier,
    variant: blast.variant,
    chainId: baseId + index,
    chainIndex: 1,
  }));
  return { blasts, events };
}

function manifestWithout(...ids) {
  return {
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => !ids.includes(entry.id)),
  };
}

function partMeshes(root, size, part) {
  const found = [];
  root.traverse((node) => {
    if (node.isInstancedMesh && node.userData?.size === size && node.userData?.part === part) {
      found.push(node);
    }
  });
  return found;
}

function v1Part(root, size, part) {
  return partMeshes(root, size, part).find((mesh) => mesh.userData.asset !== true) ?? null;
}

function v2Part(root, size, part) {
  return partMeshes(root, size, part).find((mesh) => mesh.userData.asset === true) ?? null;
}

function fuseSparkMesh(root) {
  let found = null;
  root.traverse((node) => {
    if (!found && node.userData?.type === 'fuseSparks') found = node;
  });
  return found;
}

function scorchMeshes(root) {
  const found = [];
  root.traverse((node) => {
    if (node.isMesh && node.userData?.kind === 'scorch') found.push(node);
  });
  return found;
}

function instancedNumbers(mesh) {
  const geometry = mesh.geometry;
  const data = geometry.attributes.aSphere.data;
  const total = geometry.instanceCount * data.stride;
  const values = new Array(total);
  for (let i = 0; i < total; i++) values[i] = data.array[i];
  return values;
}

function assertSameNumbers(a, b, label) {
  assert.equal(a.length, b.length, `${label}: length ${a.length} vs ${b.length}`);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) assert.fail(`${label}: value ${i} is ${a[i]}, expected ${b[i]}`);
  }
}

function instancePosition(mesh, index = 0) {
  const m = mesh.instanceMatrix.array;
  const at = index * 16;
  return { x: m[at + 12], y: m[at + 13], z: m[at + 14] };
}

function instanceScale(mesh, index = 0) {
  const m = mesh.instanceMatrix.array;
  const at = index * 16;
  return Math.hypot(m[at], m[at + 1], m[at + 2]);
}

/**
 * Decomposes every smoke instance matrix and collects its turn and position.
 * @param {object} mesh
 */
function smokeInstanceStats(mesh) {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const count = mesh.count;
  const positions = new Array(count * 3);
  const sizes = new Array(count);
  let worstOffDiagonal = 0;
  let maxTurnAngle = 0;
  for (let i = 0; i < count; i++) {
    mesh.getMatrixAt(i, matrix);
    matrix.decompose(position, quaternion, scale);
    const e = matrix.elements;
    positions[i * 3] = position.x;
    positions[i * 3 + 1] = position.y;
    positions[i * 3 + 2] = position.z;
    sizes[i] = Math.hypot(e[0], e[1], e[2]);
    const offDiagonal = Math.max(
      Math.abs(e[1]), Math.abs(e[2]), Math.abs(e[4]),
      Math.abs(e[6]), Math.abs(e[8]), Math.abs(e[9]),
    );
    if (offDiagonal > worstOffDiagonal) worstOffDiagonal = offDiagonal;
    const angle = 2 * Math.acos(Math.min(1, Math.abs(quaternion.w)));
    if (angle > maxTurnAngle) maxTurnAngle = angle;
  }
  return { count, positions, sizes, worstOffDiagonal, maxTurnAngle };
}

/**
 * Decomposes every ember instance matrix and collects its scale and position.
 * @param {object} mesh
 */
function emberInstanceStats(mesh) {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const count = mesh.count;
  const positions = new Array(count * 3);
  const expectedXZ = 0.7 / 2.6;
  let worstScaleSpread = 0;
  let worstStretchDeviation = 0;
  for (let i = 0; i < count; i++) {
    mesh.getMatrixAt(i, matrix);
    matrix.decompose(position, quaternion, scale);
    positions[i * 3] = position.x;
    positions[i * 3 + 1] = position.y;
    positions[i * 3 + 2] = position.z;
    const sx = Math.abs(scale.x);
    const sy = Math.abs(scale.y);
    const sz = Math.abs(scale.z);
    const largest = Math.max(sx, sy, sz);
    const smallest = Math.min(sx, sy, sz);
    const spread = largest > 0 ? (largest - smallest) / largest : 0;
    if (spread > worstScaleSpread) worstScaleSpread = spread;
    if (sx > 0 && sy > 0 && sz > 0) {
      const deviation = Math.max(
        Math.abs(sx / sy - expectedXZ),
        Math.abs(sz / sy - expectedXZ),
        Math.abs(sx / sz - 1),
      );
      if (deviation > worstStretchDeviation) worstStretchDeviation = deviation;
    }
  }
  return { count, positions, worstScaleSpread, worstStretchDeviation };
}

/**
 * Finds the worst distance a smoke puff goes past its blast radius.
 * @param {{ count: number, positions: number[], sizes: number[] }} smokeStats
 * @param {{ x: number, z: number, radius: number }[]} blasts
 */
function worstSmokeReach(smokeStats, blasts) {
  let worst = -Infinity;
  for (let i = 0; i < smokeStats.count; i++) {
    const px = smokeStats.positions[i * 3];
    const pz = smokeStats.positions[i * 3 + 2];
    let nearest = blasts[0];
    let bestDistance = Infinity;
    for (const blast of blasts) {
      const distance = Math.hypot(px - blast.x, pz - blast.z);
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = blast;
      }
    }
    const past = bestDistance + smokeStats.sizes[i] - nearest.radius;
    if (past > worst) worst = past;
  }
  return worst;
}

test('V1 and V2 write identical plasma and shockring buffers at every age', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const state = emptyState(arena);
  const plain = makeViewContext();
  const soft = makeViewContext();
  soft.scene.userData.frAssets = cache;
  const v1 = createBlastsView(plain.ctx);
  const v2 = createBlastsView(soft.ctx);
  v1.load(arena, THEMES.graybox);
  v2.load(arena, THEMES.graybox);

  const plasma1 = v1.root.children.find((node) => node.name === 'plasma');
  const plasma2 = v2.root.children.find((node) => node.name === 'plasma');
  const ring1 = v1.root.children.find((node) => node.name === 'shockring');
  const ring2 = v2.root.children.find((node) => node.name === 'shockring');
  const sizes = [
    ['mini', 1, BOMB_MINI.blastRadius],
    ['standard', 1, BOMB.blastRadius[0]],
    ['standard', 2, BOMB.blastRadius[1]],
    ['standard', 3, BOMB.blastRadius[2]],
  ];
  const chains = [1, 3, 5];
  const events = [];
  let eventIndex = 0;
  for (const [variant, tier, radius] of sizes) {
    for (const chainIndex of chains) {
      events.push(blastEvent({
        blastId: 6000 + eventIndex,
        pos: { x: -10 + (eventIndex % 6) * 4, y: 0.5, z: (eventIndex % 2) * 4 - 2 },
        radius,
        shockwaveRadius: radius * 1.5,
        tier,
        variant,
        chainId: 70 + eventIndex,
        chainIndex,
      }));
      eventIndex += 1;
    }
  }
  const ages = [0, 60, 150, 300, 500];
  const deltas = [0, 60, 90, 150, 200];
  for (let step = 0; step < ages.length; step++) {
    const frame = {
      prev: null, curr: state, alpha: 1, events: step === 0 ? events : [],
      dtMs: deltas[step], zoom: 0.5, pixelsPerMetreAt: () => 20,
    };
    v1.update(frame);
    v2.update(frame);
    const label = `age ${ages[step]} ms`;
    assert.equal(plasma1.geometry.instanceCount, plasma2.geometry.instanceCount, `${label}: plasma count`);
    assert.equal(ring1.geometry.instanceCount, ring2.geometry.instanceCount, `${label}: ring count`);
    assertSameNumbers(instancedNumbers(plasma1), instancedNumbers(plasma2), `${label}: plasma`);
    assertSameNumbers(instancedNumbers(ring1), instancedNumbers(ring2), `${label}: shockring`);
    if (step === 0) {
      assert.ok(ring1.geometry.instanceCount > 0, 'the main check has active rings');
    }
  }

  v1.dispose();
  v2.dispose();
  plain.dispose();
  soft.dispose();
  cache.dispose();
});

test('200 V2 blasts keep smoke sideways, ember centres and scorch edges inside their bounds', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const state = emptyState(arena);
  const context = makeViewContext();
  context.scene.userData.frAssets = cache;
  const view = createBlastsView(context.ctx);
  view.load(arena, THEMES.graybox);
  const smoke = view.root.getObjectByName('vfx:smoke');
  const embers = view.root.getObjectByName('vfx:embers');
  const scorches = scorchMeshes(view.root);
  const expectedScorch = new Map();
  let worstSmoke = -Infinity;
  let worstEmber = -Infinity;
  let worstScorch = -Infinity;

  const checkFrame = (radius) => {
    const sm = smoke.instanceMatrix.array;
    for (let i = 0; i < smoke.count; i++) {
      const at = i * 16;
      const px = sm[at + 12];
      const pz = sm[at + 14];
      const drawnSize = Math.hypot(sm[at], sm[at + 1], sm[at + 2]);
      const past = Math.hypot(px, pz) + drawnSize - radius;
      if (past > worstSmoke) worstSmoke = past;
    }
    const em = embers.instanceMatrix.array;
    for (let i = 0; i < embers.count; i++) {
      const at = i * 16;
      const px = em[at + 12];
      const pz = em[at + 14];
      const past = Math.hypot(px, pz) - radius;
      if (past > worstEmber) worstEmber = past;
    }
    for (const mesh of scorches) {
      if (!mesh.visible || !mesh.userData.active) continue;
      const bound = expectedScorch.get(mesh.userData.blastId);
      if (!Number.isFinite(bound)) continue;
      const edge = Math.hypot(mesh.position.x, mesh.position.z) + Math.abs(mesh.scale.x);
      const past = edge - bound;
      if (past > worstScorch) worstScorch = past;
    }
  };

  for (let b = 0; b < 200; b++) {
    const size = b % 4;
    const variant = size === 0 ? 'mini' : 'standard';
    const tier = size === 0 ? 1 : size;
    const radius = size === 0 ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1];
    const blastId = 7000 + b;
    expectedScorch.set(blastId, radius * SCORCH_SCALE[size]);
    view.update({
      prev: null, curr: state, alpha: 1,
      events: [blastEvent({
        blastId, pos: { x: 0, y: 0.5, z: 0 }, radius,
        shockwaveRadius: radius * 1.5, tier, variant, chainId: 1, chainIndex: 1,
      })],
      dtMs: 0, zoom: 0.5, pixelsPerMetreAt: () => 20,
    });
    checkFrame(radius);
    for (let step = 0; step < 100 && (smoke.count > 0 || embers.count > 0); step++) {
      view.update({
        prev: null, curr: state, alpha: 1, events: [],
        dtMs: 20, zoom: 0.5, pixelsPerMetreAt: () => 20,
      });
      checkFrame(radius);
    }
  }

  const worst = Math.max(worstSmoke, worstEmber, worstScorch);
  assert.ok(
    Number.isFinite(worstSmoke) && Number.isFinite(worstEmber) && Number.isFinite(worstScorch)
      && worst <= 0.001,
    `worst past bound ${worst} m (smoke ${worstSmoke}, ember ${worstEmber}, scorch ${worstScorch})`,
  );
  view.dispose();
  context.dispose();
  cache.dispose();
});

test('soft smoke shader marks, varyings, writes and program key are present', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const context = makeViewContext();
  context.scene.userData.frAssets = cache;
  const view = createBlastsView(context.ctx);
  view.load(arena, THEMES.graybox);
  const smoke = view.root.getObjectByName('vfx:smoke');
  const material = smoke.material;
  assert.equal(material.opacity, 0.62);
  assert.equal(material.transparent, true);
  assert.equal(material.depthWrite, false);
  assert.equal(material.fog, false);
  assert.ok(typeof material.onBeforeCompile === 'function', 'soft smoke has onBeforeCompile');
  assert.ok(typeof material.customProgramCacheKey === 'function', 'soft smoke has a program key');
  const key = material.customProgramCacheKey();
  assert.ok(typeof key === 'string' && key.length > 0 && key !== THREE.ShaderLib.basic.name);

  const shader = {
    vertexShader: THREE.ShaderLib.basic.vertexShader,
    fragmentShader: THREE.ShaderLib.basic.fragmentShader,
  };
  material.onBeforeCompile(shader);
  const { vertexShader, fragmentShader } = shader;
  for (const name of ['vFrUp', 'vFrFacing']) {
    const declaration = new RegExp(`varying\\s+float\\s+${name}\\s*;`, 'g');
    assert.equal((vertexShader.match(declaration) ?? []).length, 1, `${name} declared once in vertex`);
    assert.equal((fragmentShader.match(declaration) ?? []).length, 1, `${name} declared once in fragment`);
    const write = new RegExp(`\\b${name}\\s*=(?!=)`, 'g');
    const writes = (vertexShader.match(write) ?? []).length + (fragmentShader.match(write) ?? []).length;
    assert.equal(writes, 1, `${name} written once`);
    assert.ok(
      vertexShader.indexOf(`varying float ${name};`) > vertexShader.indexOf('#include <common>'),
      `${name} vertex declaration after common`,
    );
    assert.ok(
      fragmentShader.indexOf(`varying float ${name};`) > fragmentShader.indexOf('#include <common>'),
      `${name} fragment declaration after common`,
    );
  }
  assert.ok(vertexShader.includes('#include <project_vertex>'), 'vertex mark still present');
  assert.ok(fragmentShader.includes('#include <color_fragment>'), 'fragment mark still present');
  assert.ok(
    vertexShader.indexOf('vec3 frWorld = normalize(mat3(instanceMatrix) * position);')
      > vertexShader.indexOf('#include <project_vertex>'),
    'vertex code follows the mark',
  );
  assert.ok(vertexShader.includes('vFrUp = frWorld.y;'));
  assert.ok(
    vertexShader.includes('vFrFacing = abs(dot(normalize(normalMatrix * frWorld), normalize(-mvPosition.xyz)));'),
  );
  assert.ok(
    fragmentShader.indexOf('diffuseColor.rgb *= 0.86 + 0.14 * vFrUp;')
      > fragmentShader.indexOf('#include <color_fragment>'),
    'fragment code follows the mark',
  );
  assert.ok(fragmentShader.includes('diffuseColor.a *= smoothstep(0.05, 0.85, vFrFacing);'));

  view.dispose();
  context.dispose();
  cache.dispose();
});

test('fuse sparks follow heat count, the drawn tip, closed-form flight and the 380 ms loop', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const context = makeViewContext();
  context.scene.userData.frAssets = cache;
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  const spark = fuseSparkMesh(view.root);
  assert.ok(spark, 'V2 load builds the fuse spark mesh');
  assert.equal(spark.name, 'bomb:fuseSparks');
  assert.equal(spark.userData.type, 'fuseSparks');
  assert.equal(spark.count, 0);
  assert.equal(spark.visible, false);

  const state = stateWith(arena, [
    bombOf(11, 'standard', 1, -6, 0, { fuseTicks: BOMB.fuseTicks }),
    bombOf(12, 'standard', 2, 0, 0, { fuseTicks: BOMB.fuseTicks }),
    bombOf(13, 'standard', 3, 6, 0, { fuseTicks: BOMB.fuseTicks }),
  ]);
  const frame = (ppm, dtMs = 0) => ({
    prev: null, curr: state, alpha: 1, events: [], dtMs,
    zoom: 0.5, pixelsPerMetreAt: () => ppm,
  });

  view.update(frame(10000));
  assert.equal(spark.count, 6, 'heat below 0.5 gives two sparks per bomb');
  for (const bomb of state.bombs) bomb.fuseTicks = 76;
  view.update(frame(10000));
  assert.equal(spark.count, 6, 'fuseTicks 76 is still below heat 0.5');
  for (const bomb of state.bombs) bomb.fuseTicks = 75;
  view.update(frame(10000));
  assert.equal(spark.count, 12, 'heat 0.5 gives four sparks per bomb');
  for (const bomb of state.bombs) bomb.fuseTicks = 0;

  for (const tier of [1, 2, 3]) {
    cache.get(`bomb.tier${tier}`).scene.updateMatrixWorld(true);
  }

  const checkFlight = (ppm) => {
    let maxHorizontal = 0;
    for (let b = 0; b < state.bombs.length; b++) {
      const bomb = state.bombs[b];
      const tier = bomb.tier;
      const radius = bombRadius(bomb);
      const look = bombLook('standard', tier);
      const needed = look.minPx > 0 ? look.minPx / (2 * look.radius * ppm) : 0;
      const drawScale = needed > 1 ? needed : 1;
      const node = meshOf(cache, `bomb.tier${tier}`, `SM_Bomb_Tier${tier}_Spark`);
      assert.ok(node, `tier ${tier} spark node exists`);
      const tip = {
        x: bomb.pos.x + node.matrixWorld.elements[12] * drawScale,
        y: bomb.pos.y + node.matrixWorld.elements[13] * drawScale,
        z: bomb.pos.z + node.matrixWorld.elements[14] * drawScale,
      };
      const baseSize = 0.03 + 0.05 * radius;
      for (let k = 0; k < FUSE_SPARKS; k++) {
        const index = b * FUSE_SPARKS + k;
        const at = instancePosition(spark, index);
        const scale = instanceScale(spark, index);
        const t = 1 - scale / baseSize;
        assert.ok(t >= -1e-4 && t <= 1 + 1e-4, `spark ${index} t in [0,1]: ${t}`);
        const dx = at.x - tip.x;
        const dz = at.z - tip.z;
        const horizontal = Math.hypot(dx, dz);
        if (horizontal > maxHorizontal) maxHorizontal = horizontal;
        assert.ok(horizontal <= 0.6 * radius + 1e-4, `spark ${index} sideways ${horizontal}`);
        near(at.y - tip.y, radius * (0.9 * t - 1.1 * t * t), `spark ${index} vertical`, 1e-4);
        near(scale, baseSize * (1 - t), `spark ${index} size`, 1e-6);
      }
    }
    assert.ok(maxHorizontal > 0.01, 'sparks move sideways from the tip');
  };

  view.update(frame(10000));
  checkFlight(10000);
  const before = Array.from(spark.instanceMatrix.array.subarray(0, 12 * 16));
  view.update(frame(10000, 380));
  for (let i = 0; i < before.length; i++) {
    near(spark.instanceMatrix.array[i], before[i], 'spark position and scale repeat after 380 ms', 1e-4);
  }
  // Drawn scale from the minimum pixel size also moves the tip.
  view.update(frame(5));
  checkFlight(5);

  view.dispose();
  context.dispose();
  cache.dispose();
});

test('fuse sparks cap at 48 bombs, skip Mini/carried/gone, toggle with reduced motion, keep prev/curr', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const context = makeViewContext();
  context.scene.userData.frAssets = cache;
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  const spark = fuseSparkMesh(view.root);
  assert.ok(spark);
  const frameOf = (prev, curr, dtMs = 0) => ({
    prev, curr, alpha: prev === null ? 1 : 0.5, events: [], dtMs,
    zoom: 0.5, pixelsPerMetreAt: () => 20,
  });

  const miniState = stateWith(arena, [
    bombOf(21, 'mini', 1, 0, 0, { fuseTicks: 0 }),
    bombOf(22, 'standard', 2, 4, 0, { fuseTicks: 0 }),
  ]);
  view.update(frameOf(null, miniState));
  assert.equal(spark.count, FUSE_SPARKS, 'Mini draws no sparks');
  assert.equal(spark.visible, true);

  const resting = bombOf(31, 'standard', 2, 0, 0, { fuseTicks: 0 });
  const carried = bombOf(32, 'standard', 2, 4, 0, {
    fuseTicks: 0, phase: 'carried', carrierId: 0,
  });
  const state = stateWith(arena, [resting, carried]);
  const prev = structuredClone(state);
  const before = { prev: hashState(prev), curr: hashState(state) };
  view.update(frameOf(prev, state, 16));
  assert.equal(spark.count, FUSE_SPARKS, 'carried bombs draw no sparks');
  assert.deepEqual({ prev: hashState(prev), curr: hashState(state) }, before, 'prev and curr unchanged');

  const gone = structuredClone(state);
  gone.bombs = [];
  const gonePrev = structuredClone(state);
  const goneBefore = { prev: hashState(gonePrev), curr: hashState(gone) };
  view.update(frameOf(gonePrev, gone, 16));
  assert.equal(spark.count, 0, 'gone bombs draw no sparks');
  assert.equal(spark.visible, false);
  assert.deepEqual(
    { prev: hashState(gonePrev), curr: hashState(gone) }, goneBefore,
    'gone frame leaves prev and curr unchanged',
  );

  view.update(frameOf(prev, state));
  assert.equal(spark.count, FUSE_SPARKS);
  view.setReducedMotion(true);
  view.update(frameOf(prev, state));
  assert.equal(spark.count, 0, 'reduced motion removes every spark');
  assert.equal(spark.visible, false);
  const ring = view.root.children.find((node) => node.name === 'shockring');
  assert.ok(ring.geometry.instanceCount > 0, 'danger rings stay on under reduced motion');
  view.setReducedMotion(false);
  view.update(frameOf(prev, state));
  assert.equal(spark.count, FUSE_SPARKS, 'sparks return at once when reduced motion turns off');
  assert.deepEqual({ prev: hashState(prev), curr: hashState(state) }, before, 'prev and curr unchanged');

  const many = [];
  for (let i = 0; i < 48; i++) {
    many.push(bombOf(200 + i, 'standard', (i % 3) + 1, -16 + (i % 8) * 4, -9 + Math.floor(i / 8) * 3, {
      fuseTicks: 0, remote: i % 9 === 0,
    }));
  }
  const bigState = stateWith(arena, many);
  view.update(frameOf(null, bigState));
  assert.equal(spark.count, 48 * FUSE_SPARKS, '48 bombs times four sparks');
  assert.equal(spark.count, BOMB_INSTANCE_CAPACITY * FUSE_SPARKS);
  assert.equal(spark.instanceMatrix.count, BOMB_INSTANCE_CAPACITY * FUSE_SPARKS, 'fixed capacity');

  view.dispose();
  context.dispose();
  cache.dispose();
});

test('soft look falls back to V1 for null, missing or scene-less bomb.tier1 with V1 counts', async () => {
  const arena = flatArena();
  const state = emptyState(arena);
  const probe = (cache) => {
    const context = makeViewContext();
    if (cache !== undefined) context.scene.userData.frAssets = cache;
    const view = createBlastsView(context.ctx);
    view.load(arena, THEMES.graybox);
    view.update({
      prev: null, curr: state, alpha: 1, events: [blastEvent()],
      dtMs: 0, zoom: 0.5, pixelsPerMetreAt: () => 20,
    });
    const smoke = view.root.getObjectByName('vfx:smoke');
    const active = scorchMeshes(view.root).find((mesh) => mesh.visible && mesh.userData.active);
    const result = {
      opacity: smoke.material.opacity,
      smokeName: smoke.material.name,
      programKey: typeof smoke.material.customProgramCacheKey === 'function'
        ? smoke.material.customProgramCacheKey() : '',
      scorchType: active ? active.geometry.type : null,
      vertexColors: active ? active.material.vertexColors : null,
      counts: context.tracker.counts(),
    };
    view.dispose();
    context.dispose();
    assert.deepEqual(
      context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 },
      'fallback probe releases all resources',
    );
    return result;
  };
  const expectV1 = (result, baseline, label) => {
    assert.equal(result.opacity, 0.5, `${label}: V1 smoke opacity`);
    assert.notEqual(result.programKey, 'fr-vfx-soft-smoke', `${label}: no soft program key`);
    assert.notEqual(result.smokeName, 'vfx:smoke:soft', `${label}: V1 smoke material`);
    assert.equal(result.scorchType, 'CircleGeometry', `${label}: V1 scorch geometry`);
    assert.equal(result.vertexColors, false, `${label}: V1 scorch material`);
    assert.deepEqual(result.counts, baseline.counts, `${label}: same V1 tracker counts`);
  };

  const baseline = probe(undefined);
  expectV1(probe(null), baseline, 'assets null');

  const missing = await loadRealAssets(manifestWithout('bomb.tier1'));
  missing.latch();
  expectV1(probe(missing), baseline, 'bomb.tier1 missing');
  missing.dispose();

  const full = await loadRealAssets();
  full.latch();
  const nullScene = {
    get(id) {
      if (id === 'bomb.tier1') return { id, scene: null, animations: [] };
      return full.get(id);
    },
  };
  expectV1(probe(nullScene), baseline, 'bomb.tier1 scene null');
  full.dispose();
});

test('bomb fallbacks: assets null stays V1, missing or null tier1/tier2 lose only those sparks', async () => {
  const arena = flatArena();
  const state = stateWith(arena, [
    bombOf(1, 'standard', 1, -4, 0, { fuseTicks: 0 }),
    bombOf(2, 'standard', 2, 0, 0, { fuseTicks: 0 }),
    bombOf(3, 'standard', 3, 4, 0, { fuseTicks: 0 }),
  ]);
  const probe = (cache) => {
    const context = makeViewContext();
    if (cache !== undefined) context.scene.userData.frAssets = cache;
    const view = createBombsView(context.ctx);
    view.load(arena, THEMES.graybox);
    view.update({
      prev: null, curr: state, alpha: 1, events: [],
      dtMs: 0, zoom: 0.5, pixelsPerMetreAt: () => 10000,
    });
    const spark = fuseSparkMesh(view.root);
    const result = {
      sparkCount: spark ? spark.count : 0,
      sparkVisible: spark ? spark.visible : false,
      v2: {
        tier1: Boolean(v2Part(view.root, 'tier1', 'body')),
        tier2: Boolean(v2Part(view.root, 'tier2', 'body')),
        tier3: Boolean(v2Part(view.root, 'tier3', 'body')),
      },
      v1Drawn: {
        tier1: v1Part(view.root, 'tier1', 'body')?.count ?? 0,
        tier2: v1Part(view.root, 'tier2', 'body')?.count ?? 0,
        tier3: v1Part(view.root, 'tier3', 'body')?.count ?? 0,
      },
      counts: context.tracker.counts(),
    };
    view.dispose();
    context.dispose();
    assert.deepEqual(
      context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 },
      'bomb fallback probe releases all resources',
    );
    return result;
  };

  const plain = probe(undefined);
  const nullAssets = probe(null);
  assert.equal(plain.sparkCount, 0, 'no spark mesh without assets');
  assert.equal(nullAssets.sparkCount, 0, 'assets null has no sparks');
  assert.equal(nullAssets.v2.tier1, false);
  assert.equal(nullAssets.v2.tier2, false);
  assert.equal(nullAssets.v2.tier3, false);
  assert.deepEqual(nullAssets.v1Drawn, { tier1: 1, tier2: 1, tier3: 1 });
  assert.deepEqual(nullAssets.counts, plain.counts, 'assets null keeps V1 tracker counts');

  const missingTier1 = await loadRealAssets(manifestWithout('bomb.tier1'));
  missingTier1.latch();
  const noTier1 = probe(missingTier1);
  missingTier1.dispose();
  assert.equal(noTier1.v2.tier1, false);
  assert.equal(noTier1.v1Drawn.tier1, 1);
  assert.equal(noTier1.v2.tier2, true);
  assert.equal(noTier1.v2.tier3, true);
  assert.equal(noTier1.sparkCount, 2 * FUSE_SPARKS, 'tier1 fallback has no sparks');

  const missingTier2 = await loadRealAssets(manifestWithout('bomb.tier2'));
  missingTier2.latch();
  const noTier2 = probe(missingTier2);
  missingTier2.dispose();
  assert.equal(noTier2.v2.tier1, true);
  assert.equal(noTier2.v2.tier2, false);
  assert.equal(noTier2.v1Drawn.tier2, 1);
  assert.equal(noTier2.v2.tier3, true);
  assert.equal(noTier2.sparkCount, 2 * FUSE_SPARKS, 'only Tier 2 loses its sparks');

  const full = await loadRealAssets();
  full.latch();
  const nullScene = {
    get(id) {
      if (id === 'bomb.tier1') return { id, scene: null, animations: [] };
      return full.get(id);
    },
  };
  const noScene = probe(nullScene);
  full.dispose();
  assert.equal(noScene.v2.tier1, false);
  assert.equal(noScene.v1Drawn.tier1, 1);
  assert.equal(noScene.v2.tier2, true);
  assert.equal(noScene.v2.tier3, true);
  assert.equal(noScene.sparkCount, 2 * FUSE_SPARKS);
});

test('the soft look latches at arena load, never changes during update, and turns off again', async () => {
  const arena = flatArena();
  const state = emptyState(arena);
  const context = makeViewContext();
  const view = createBlastsView(context.ctx);
  view.load(arena, THEMES.graybox);
  view.update({
    prev: null, curr: state, alpha: 1,
    events: [blastEvent({ blastId: 41 })], dtMs: 0, zoom: 0.5, pixelsPerMetreAt: () => 20,
  });
  let smoke = view.root.getObjectByName('vfx:smoke');
  const v1Material = smoke.material;
  assert.equal(v1Material.opacity, 0.5, 'first arena without assets is V1');
  assert.ok(
    scorchMeshes(view.root).every((mesh) => mesh.geometry.type === 'CircleGeometry'),
    'first arena uses V1 scorch geometry',
  );
  // The drawn material must be the one that fades: a mesh left on the other look's
  // material stays at opacity 0 and the mark is never seen.
  const drawnScorch = (label, soft) => {
    const active = scorchMeshes(view.root).filter((mesh) => mesh.visible);
    assert.equal(active.length, 1, `${label}: one visible scorch`);
    const { material, userData } = active[0];
    assert.equal(material.vertexColors, soft, `${label}: scorch vertex alpha`);
    assert.ok(material.opacity > 0, `${label}: scorch is drawn, opacity ${material.opacity}`);
    assert.equal(material.opacity, userData.opacity, `${label}: drawn opacity is the faded one`);
    return material.opacity;
  };
  const v1ScorchOpacity = drawnScorch('V1', false);
  const v1ScorchMaterials = scorchMeshes(view.root).map((mesh) => mesh.material);
  const v1Counts = context.tracker.counts();

  const cache = await loadRealAssets();
  cache.latch();
  context.scene.userData.frAssets = cache;
  view.load(arena, THEMES.graybox);
  smoke = view.root.getObjectByName('vfx:smoke');
  const softMaterial = smoke.material;
  assert.equal(softMaterial.opacity, 0.62, 'second arena with latched tier1 is soft');
  assert.ok(v1Material !== softMaterial, 'soft smoke uses a second material');
  assert.ok(
    scorchMeshes(view.root).every((mesh) => mesh.geometry.type === 'RingGeometry'),
    'soft scorch geometry is the ring disc',
  );
  assert.ok(
    scorchMeshes(view.root).every((mesh, i) => mesh.material.name === `vfx:scorch:soft:${i}`),
    'every scorch mesh draws its own soft material',
  );
  const softCounts = context.tracker.counts();
  assert.ok(softCounts.geometries > v1Counts.geometries, 'first soft load builds the soft geometry');
  assert.ok(softCounts.materials > v1Counts.materials, 'first soft load builds the soft materials');

  // Updates never re-check or change the soft look, even if the cache leaves the scene.
  context.scene.userData.frAssets = null;
  for (let i = 0; i < 6; i++) {
    view.update({
      prev: null, curr: state, alpha: 1,
      events: i === 0 ? [blastEvent({ blastId: 42 })] : [],
      dtMs: 16, zoom: 0.5, pixelsPerMetreAt: () => 20,
    });
    const currentSmoke = view.root.getObjectByName('vfx:smoke');
    assertSame(currentSmoke.material, softMaterial, 'smoke material stays soft during update');
    assert.ok(
      scorchMeshes(view.root).every((mesh) => mesh.geometry.type === 'RingGeometry'),
      'scorch geometry stays soft during update',
    );
    assert.deepEqual(context.tracker.counts(), softCounts, 'update creates nothing');
    const opacity = drawnScorch(`soft update ${i}`, true);
    if (i === 0) assert.equal(opacity, v1ScorchOpacity, 'a new soft scorch is as strong as V1');
  }

  view.load(arena, THEMES.graybox);
  smoke = view.root.getObjectByName('vfx:smoke');
  assert.equal(smoke.material.opacity, 0.5, 'setSoft(false) restores the V1 smoke material');
  assert.ok(
    scorchMeshes(view.root).every((mesh) => mesh.geometry.type === 'CircleGeometry'),
    'setSoft(false) restores the V1 scorch geometry',
  );
  assert.ok(
    scorchMeshes(view.root).every((mesh, i) => mesh.material === v1ScorchMaterials[i]),
    'setSoft(false) restores the V1 scorch materials',
  );
  assert.deepEqual(context.tracker.counts(), softCounts, 'V1 switch keeps the soft assets until dispose');

  view.dispose();
  context.dispose();
  cache.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('300 busy frames and six arena loads allocate nothing, then dispose returns 0/0/0', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const context = makeViewContext();
  context.scene.userData.frAssets = cache;
  const bombsList = [];
  for (let i = 0; i < 12; i++) {
    const size = i % 4;
    const variant = size === 0 ? 'mini' : 'standard';
    const tier = size === 0 ? 1 : size;
    bombsList.push(bombOf(500 + i, variant, tier, -14 + (i % 6) * 5, -3 + Math.floor(i / 6) * 6, {
      fuseTicks: 10 + i * 7, remote: i % 5 === 0,
    }));
  }
  const state = stateWith(arena, bombsList);
  const statePrev = structuredClone(state);
  const blasts = createBlastsView(context.ctx);
  const bombs = createBombsView(context.ctx);
  let baseCounts = null;
  for (let load = 0; load < 6; load++) {
    blasts.load(arena, THEMES.graybox);
    bombs.load(arena, THEMES.graybox);
    if (load === 0) baseCounts = context.tracker.counts();
    else assert.deepEqual(context.tracker.counts(), baseCounts, `load ${load + 1} reuses resources`);
  }

  const roots = [blasts.root, bombs.root];
  const meshRefs = [];
  const geometryRefs = [];
  const materialRefs = [];
  const collect = (list, geometryList, materialList) => {
    for (const root of roots) {
      root.traverse((node) => {
        if (!node.isMesh && !node.isLine) return;
        list.push(node);
        geometryList.push(node.geometry);
        if (Array.isArray(node.material)) materialList.push(...node.material);
        else materialList.push(node.material);
      });
    }
  };
  collect(meshRefs, geometryRefs, materialRefs);
  const childCounts = roots.map((root) => root.children.length);

  let blastId = 9000;
  for (let frame = 0; frame < 300; frame++) {
    const events = [];
    for (let e = 0; e < 8; e++) {
      const size = (frame + e) % 4;
      const variant = size === 0 ? 'mini' : 'standard';
      const tier = size === 0 ? 1 : size;
      const radius = size === 0 ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1];
      events.push(blastEvent({
        blastId: blastId++,
        pos: { x: -12 + ((frame + e) % 9) * 3, y: 0.5, z: -8 + ((frame * 3 + e) % 7) * 2 },
        radius,
        shockwaveRadius: radius * 1.4,
        tier,
        variant,
        chainId: 30 + (frame % 5),
        chainIndex: 1 + ((frame + e) % 5),
      }));
    }
    blasts.update({
      prev: null, curr: state, alpha: 1, events,
      dtMs: 16.05, zoom: 0.5, pixelsPerMetreAt: () => 20,
    });
    bombs.update({
      prev: statePrev, curr: state, alpha: 0.5, events: [],
      dtMs: 16.05, zoom: 0.5, pixelsPerMetreAt: () => 20,
    });
    assert.deepEqual(context.tracker.counts(), baseCounts, `busy frame ${frame} allocates nothing`);
  }

  const meshAfter = [];
  const geometryAfter = [];
  const materialAfter = [];
  collect(meshAfter, geometryAfter, materialAfter);
  assert.equal(meshAfter.length, meshRefs.length, 'same mesh count after 300 frames');
  for (let i = 0; i < meshRefs.length; i++) assertSame(meshAfter[i], meshRefs[i], `mesh ${i} identity`);
  assert.equal(geometryAfter.length, geometryRefs.length, 'same geometry count after 300 frames');
  for (let i = 0; i < geometryRefs.length; i++) {
    assertSame(geometryAfter[i], geometryRefs[i], `geometry ${i} identity`);
  }
  assert.equal(materialAfter.length, materialRefs.length, 'same material count after 300 frames');
  for (let i = 0; i < materialRefs.length; i++) {
    assertSame(materialAfter[i], materialRefs[i], `material ${i} identity`);
  }
  for (let i = 0; i < roots.length; i++) {
    assert.equal(roots[i].children.length, childCounts[i], `root ${i} children stay fixed`);
  }

  blasts.dispose();
  bombs.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('reduced motion keeps soft smoke and embers still while V1 keeps turning and even scales', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const state = emptyState(arena);
  const v2NormalCtx = makeViewContext();
  v2NormalCtx.scene.userData.frAssets = cache;
  const v2ReducedCtx = makeViewContext({ reducedMotion: true });
  v2ReducedCtx.scene.userData.frAssets = cache;
  const v1NormalCtx = makeViewContext();
  const v1ReducedCtx = makeViewContext({ reducedMotion: true });
  const v2Normal = createBlastsView(v2NormalCtx.ctx);
  const v2Reduced = createBlastsView(v2ReducedCtx.ctx);
  const v1Normal = createBlastsView(v1NormalCtx.ctx);
  const v1Reduced = createBlastsView(v1ReducedCtx.ctx);
  const setups = [
    { name: 'V2 full motion', view: v2Normal },
    { name: 'V2 reduced motion', view: v2Reduced },
    { name: 'V1 full motion', view: v1Normal },
    { name: 'V1 reduced motion', view: v1Reduced },
  ];
  for (const setup of setups) {
    setup.view.load(arena, THEMES.graybox);
    setup.smoke = setup.view.root.getObjectByName('vfx:smoke');
    setup.embers = setup.view.root.getObjectByName('vfx:embers');
    assert.ok(
      setup.smoke && setup.smoke.isInstancedMesh,
      `${setup.name}: vfx:smoke is an InstancedMesh below the blasts root`,
    );
    assert.ok(
      setup.embers && setup.embers.isInstancedMesh,
      `${setup.name}: vfx:embers is an InstancedMesh below the blasts root`,
    );
  }
  const v2NormalSmoke = setups[0].smoke;
  const v2ReducedSmoke = setups[1].smoke;
  const v1NormalSmoke = setups[2].smoke;
  const v1ReducedSmoke = setups[3].smoke;
  const v2NormalEmbers = setups[0].embers;
  const v2ReducedEmbers = setups[1].embers;
  const v1NormalEmbers = setups[2].embers;
  const v1ReducedEmbers = setups[3].embers;
  const { blasts, events } = mixedBlasts();
  const frame = (dtMs, frameEvents) => ({
    prev: null, curr: state, alpha: 1, events: frameEvents,
    dtMs, zoom: 0.5, pixelsPerMetreAt: () => 20,
  });
  for (const setup of setups) setup.view.update(frame(0, events));

  const v2NormalWorst = {
    smokeTurnAngle: 0,
    emberStretchDeviation: 0,
    reachPast: -Infinity,
  };
  const v2ReducedWorst = {
    smokeOffDiagonal: 0,
    emberSpread: 0,
    reachPast: -Infinity,
  };
  const v1NormalWorst = { smokeTurnAngle: 0, emberSpread: 0 };
  const v1ReducedWorst = { smokeTurnAngle: 0, emberSpread: 0 };

  const ages = [100, 300, 600];
  const deltas = [100, 200, 300];
  for (let step = 0; step < ages.length; step++) {
    const label = `age ${ages[step]} ms`;
    for (const setup of setups) setup.view.update(frame(deltas[step], []));
    for (const setup of setups) {
      assert.ok(
        setup.smoke.count > 0 && setup.smoke.visible,
        `${label} ${setup.name}: smoke is present`,
      );
      assert.ok(
        setup.embers.count > 0 && setup.embers.visible,
        `${label} ${setup.name}: embers are present`,
      );
    }
    const v2NSmoke = smokeInstanceStats(v2NormalSmoke);
    const v2RSmoke = smokeInstanceStats(v2ReducedSmoke);
    const v2NEmber = emberInstanceStats(v2NormalEmbers);
    const v2REmber = emberInstanceStats(v2ReducedEmbers);
    const v1NSmoke = smokeInstanceStats(v1NormalSmoke);
    const v1RSmoke = smokeInstanceStats(v1ReducedSmoke);
    const v1NEmber = emberInstanceStats(v1NormalEmbers);
    const v1REmber = emberInstanceStats(v1ReducedEmbers);

    assert.equal(v2RSmoke.count, v2NSmoke.count, `${label}: V2 reduced smoke count`);
    assert.equal(v2REmber.count, v2NEmber.count, `${label}: V2 reduced ember count`);
    assertSameNumbers(v2RSmoke.positions, v2NSmoke.positions, `${label}: V2 reduced smoke places`);
    assertSameNumbers(v2REmber.positions, v2NEmber.positions, `${label}: V2 reduced ember places`);
    assert.equal(v1RSmoke.count, v1NSmoke.count, `${label}: V1 reduced smoke count`);
    assert.equal(v1REmber.count, v1NEmber.count, `${label}: V1 reduced ember count`);
    assertSameNumbers(v1RSmoke.positions, v1NSmoke.positions, `${label}: V1 reduced smoke places`);
    assertSameNumbers(v1REmber.positions, v1NEmber.positions, `${label}: V1 reduced ember places`);

    v2NormalWorst.smokeTurnAngle = Math.max(v2NormalWorst.smokeTurnAngle, v2NSmoke.maxTurnAngle);
    v2NormalWorst.emberStretchDeviation = Math.max(
      v2NormalWorst.emberStretchDeviation, v2NEmber.worstStretchDeviation,
    );
    v2NormalWorst.reachPast = Math.max(v2NormalWorst.reachPast, worstSmokeReach(v2NSmoke, blasts));
    v2ReducedWorst.smokeOffDiagonal = Math.max(
      v2ReducedWorst.smokeOffDiagonal, v2RSmoke.worstOffDiagonal,
    );
    v2ReducedWorst.emberSpread = Math.max(
      v2ReducedWorst.emberSpread, v2REmber.worstScaleSpread,
    );
    v2ReducedWorst.reachPast = Math.max(v2ReducedWorst.reachPast, worstSmokeReach(v2RSmoke, blasts));
    v1NormalWorst.smokeTurnAngle = Math.max(v1NormalWorst.smokeTurnAngle, v1NSmoke.maxTurnAngle);
    v1NormalWorst.emberSpread = Math.max(v1NormalWorst.emberSpread, v1NEmber.worstScaleSpread);
    v1ReducedWorst.smokeTurnAngle = Math.max(v1ReducedWorst.smokeTurnAngle, v1RSmoke.maxTurnAngle);
    v1ReducedWorst.emberSpread = Math.max(v1ReducedWorst.emberSpread, v1REmber.worstScaleSpread);
  }

  assert.ok(
    v2ReducedWorst.smokeOffDiagonal <= 1e-6,
    `V2 reduced smoke has no turn (worst off-diagonal ${v2ReducedWorst.smokeOffDiagonal})`,
  );
  assert.ok(
    v2ReducedWorst.emberSpread <= 1e-5,
    `V2 reduced embers have equal scales (worst relative spread ${v2ReducedWorst.emberSpread})`,
  );
  assert.ok(
    v2NormalWorst.smokeTurnAngle > 1e-3,
    `V2 smoke turns without reduced motion (max angle ${v2NormalWorst.smokeTurnAngle})`,
  );
  assert.ok(
    v2NormalWorst.emberStretchDeviation <= 1e-3,
    `V2 embers stretch 0.7:2.6:0.7 without reduced motion (worst deviation ${v2NormalWorst.emberStretchDeviation})`,
  );
  assert.ok(
    Math.min(v1NormalWorst.smokeTurnAngle, v1ReducedWorst.smokeTurnAngle) > 1e-3,
    `V1 smoke turns in both settings (angles ${v1NormalWorst.smokeTurnAngle}, ${v1ReducedWorst.smokeTurnAngle})`,
  );
  assert.ok(
    Math.max(v1NormalWorst.emberSpread, v1ReducedWorst.emberSpread) <= 1e-5,
    `V1 embers have equal scales in both settings (spreads ${v1NormalWorst.emberSpread}, ${v1ReducedWorst.emberSpread})`,
  );
  const worstReach = Math.max(v2NormalWorst.reachPast, v2ReducedWorst.reachPast);
  assert.ok(
    worstReach <= 0.001,
    `V2 soft smoke stays inside the blast radius (worst past ${worstReach} m; full ${v2NormalWorst.reachPast}, reduced ${v2ReducedWorst.reachPast})`,
  );

  for (const setup of setups) setup.view.dispose();
  v2NormalCtx.dispose();
  v2ReducedCtx.dispose();
  v1NormalCtx.dispose();
  v1ReducedCtx.dispose();
  cache.dispose();
});

test('reduced motion switched in play changes soft smoke and embers on the next update', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const state = emptyState(arena);
  const context = makeViewContext();
  context.scene.userData.frAssets = cache;
  const view = createBlastsView(context.ctx);
  view.load(arena, THEMES.graybox);
  const smoke = view.root.getObjectByName('vfx:smoke');
  const embers = view.root.getObjectByName('vfx:embers');
  assert.ok(smoke && smoke.isInstancedMesh, 'vfx:smoke is an InstancedMesh below the blasts root');
  assert.ok(embers && embers.isInstancedMesh, 'vfx:embers is an InstancedMesh below the blasts root');
  const { events } = mixedBlasts(9200);
  const frame = (dtMs, frameEvents) => ({
    prev: null, curr: state, alpha: 1, events: frameEvents,
    dtMs, zoom: 0.5, pixelsPerMetreAt: () => 20,
  });
  view.update(frame(0, events));
  view.update(frame(100, []));
  assert.ok(smoke.count > 0 && smoke.visible, 'smoke is flying before the switch');
  assert.ok(embers.count > 0 && embers.visible, 'embers are flying before the switch');

  const fullSmoke = smokeInstanceStats(smoke);
  const fullEmbers = emberInstanceStats(embers);
  view.setReducedMotion(true);
  view.update(frame(0, []));
  const reducedSmoke = smokeInstanceStats(smoke);
  const reducedEmbers = emberInstanceStats(embers);
  assert.ok(
    reducedSmoke.count > 0 && reducedEmbers.count > 0,
    'effects stay present after switching reduced motion on',
  );
  assert.ok(
    reducedSmoke.worstOffDiagonal <= 1e-6,
    `smoke turn stops on the next update (off-diagonal ${reducedSmoke.worstOffDiagonal})`,
  );
  assert.ok(
    reducedEmbers.worstScaleSpread <= 1e-5,
    `ember stretch stops on the next update (spread ${reducedEmbers.worstScaleSpread})`,
  );
  assert.equal(reducedSmoke.count, fullSmoke.count, 'smoke count unchanged by reduced motion');
  assert.equal(reducedEmbers.count, fullEmbers.count, 'ember count unchanged by reduced motion');
  assertSameNumbers(reducedSmoke.positions, fullSmoke.positions, 'smoke places unchanged by reduced motion');
  assertSameNumbers(reducedEmbers.positions, fullEmbers.positions, 'ember places unchanged by reduced motion');

  view.setReducedMotion(false);
  view.update(frame(0, []));
  const restoredSmoke = smokeInstanceStats(smoke);
  const restoredEmbers = emberInstanceStats(embers);
  assert.ok(
    restoredSmoke.maxTurnAngle > 1e-3,
    `smoke turn returns on the next update (max angle ${restoredSmoke.maxTurnAngle})`,
  );
  assert.ok(
    restoredEmbers.worstStretchDeviation <= 1e-3 && restoredEmbers.worstScaleSpread > 1e-3,
    `ember stretch returns on the next update (deviation ${restoredEmbers.worstStretchDeviation}, spread ${restoredEmbers.worstScaleSpread})`,
  );
  assert.equal(restoredSmoke.count, fullSmoke.count, 'smoke count unchanged after restoring motion');
  assert.equal(restoredEmbers.count, fullEmbers.count, 'ember count unchanged after restoring motion');
  assertSameNumbers(restoredSmoke.positions, fullSmoke.positions, 'smoke places unchanged after restoring motion');
  assertSameNumbers(restoredEmbers.positions, fullEmbers.positions, 'ember places unchanged after restoring motion');

  view.dispose();
  context.dispose();
  cache.dispose();
});

test('a frame with 48 bombs and 8 blasts costs at most one more draw call', async () => {
  const cache = await loadRealAssets();
  const arena = flatArena();
  const bombs = [];
  for (let i = 0; i < 48; i++) {
    const size = i % 4;
    const variant = size === 0 ? 'mini' : 'standard';
    const tier = size === 0 ? 1 : size;
    bombs.push(bombOf(700 + i, variant, tier, -16 + (i % 8) * 4, -9 + Math.floor(i / 8) * 3, {
      fuseTicks: 0, remote: i % 7 === 0,
    }));
  }
  const state = stateWith(arena, bombs);
  const events = [];
  for (let i = 0; i < 8; i++) {
    const size = i % 4;
    const variant = size === 0 ? 'mini' : 'standard';
    const tier = size === 0 ? 1 : size;
    const radius = size === 0 ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1];
    events.push(blastEvent({
      blastId: 8000 + i,
      pos: { x: -12 + i * 3, y: 0.5, z: -2 + i },
      radius,
      shockwaveRadius: radius * 1.4,
      tier,
      variant,
      chainId: 40,
      chainIndex: 1 + (i % 5),
    }));
  }
  const fake = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: fake.factory, assets: cache });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  const frame = {
    prev: null, curr: state, alpha: 1, events, dtMs: 16.6667,
  };
  renderer.render(frame);
  const bombsRoot = renderer.scene.getObjectByName('bombs');
  const blastsRoot = renderer.scene.getObjectByName('blasts');
  assert.ok(bombsRoot && blastsRoot, 'both view roots exist');
  const spark = fuseSparkMesh(bombsRoot);
  assert.ok(spark && spark.visible && spark.count > 0, 'the spark batch is drawn in this frame');

  const bombsCalls = countDrawCalls(bombsRoot);
  const blastsCalls = countDrawCalls(blastsRoot);
  assert.equal(
    blastsCalls, DRAW_CALL_BASELINE.v2BeforeEffects.blasts,
    'V2 blasts keep exactly 12 draw calls',
  );
  assert.ok(
    bombsCalls <= DRAW_CALL_BASELINE.v2BeforeEffects.bombs + 1,
    `V2 bombs ${bombsCalls} calls vs baseline ${DRAW_CALL_BASELINE.v2BeforeEffects.bombs} + 1`,
  );
  assert.ok(
    bombsCalls + blastsCalls <= DRAW_CALL_BASELINE.v2BeforeEffects.bombs
      + DRAW_CALL_BASELINE.v2BeforeEffects.blasts + 1,
    `V2 frame ${bombsCalls + blastsCalls} calls vs baseline `
      + `${DRAW_CALL_BASELINE.v2BeforeEffects.bombs + DRAW_CALL_BASELINE.v2BeforeEffects.blasts} + 1`,
  );
  // Reduced motion turns off only the spark mesh here; the soft blast materials
  // and geometry keep exactly the same nodes and draw calls as before this card.
  renderer.setReducedMotion(true);
  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  assert.equal(
    countDrawCalls(bombsRoot), DRAW_CALL_BASELINE.v2BeforeEffects.bombs,
    'reduced motion leaves 17 bomb calls because only the sparks go away',
  );
  assert.equal(
    countDrawCalls(blastsRoot), DRAW_CALL_BASELINE.v2BeforeEffects.blasts,
    'reduced motion leaves 12 blast calls',
  );

  const v1Fake = createFakeGlFactory();
  const v1Renderer = createRenderer({ glFactory: v1Fake.factory });
  v1Renderer.loadArena(arena);
  v1Renderer.resize(1280, 720, 1);
  v1Renderer.render(frame);
  const v1BombsRoot = v1Renderer.scene.getObjectByName('bombs');
  const v1BlastsRoot = v1Renderer.scene.getObjectByName('blasts');
  assert.ok(v1BombsRoot && v1BlastsRoot, 'both V1 view roots exist');
  assert.equal(
    countDrawCalls(v1BombsRoot), DRAW_CALL_BASELINE.v1.bombs,
    'V1 bombs keep exactly 25 draw calls',
  );
  assert.equal(
    countDrawCalls(v1BlastsRoot), DRAW_CALL_BASELINE.v1.blasts,
    'V1 blasts keep exactly 12 draw calls',
  );

  renderer.dispose();
  v1Renderer.dispose();
});
