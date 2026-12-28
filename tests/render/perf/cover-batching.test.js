// R6D: cover, crate and debris batching keeps the same picture and call limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { getArena, listArenas } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { buildDebrisSets } from '../../../src/art/debris.js';
import {
  createCrackGeometry, createFrameGeometry, createNotchGeometry,
} from '../../../src/art/cover.js';
import { createSlots } from '../../../src/contracts/types.js';
import { createFractureLibrary } from '../../../src/art/fracture.js';
import { createSlattedBoxGeometry } from '../../../src/render/arena-mesh.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import { createSim } from '../../../src/sim/index.js';
import {
  box, cloneState, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { collectVisible, solidState } from '../destruction/utils.js';
import {
  bossStageSetup, breakingRules, busiestBossFrames, busiestFrames,
} from './busiest-lib.js';

const SOURCE_TYPES = new Set([
  'crate', 'crateDetail', 'destructibleSolid', 'solidCrack', 'solidChip',
  'solidOutline', 'debris', 'cosmetic',
]);
const FRACTURE_SEEDS = [0x1f3d, 0x2b71, 0x37a9];

/** Rounds a matrix entry to four decimal places without negative zero. */
function roundMatrix(value) {
  const rounded = Math.round(value * 1e4) / 1e4;
  return rounded === 0 ? 0 : rounded;
}

/** Counts the triangles of a geometry, indexed or not. */
function triangleCount(geometry) {
  if (!geometry) return 0;
  const index = geometry.getIndex();
  const position = geometry.getAttribute('position');
  const count = index ? index.count : (position ? position.count : 0);
  return Math.floor(count / 3);
}

/** Returns a stable description of a material for picture comparison. */
function materialKey(material) {
  if (Array.isArray(material)) return material.map(materialKey).join('+');
  if (!material) return 'none';
  return `${material.type}:${material.name}:${material.uuid}`;
}

/** Returns the world matrix of a source mesh relative to the view root. */
function sourceWorldMatrix(mesh) {
  const matrix = mesh.matrix.clone();
  let parent = mesh.parent;
  while (parent) {
    if (parent.isObject3D) matrix.premultiply(parent.matrix);
    parent = parent.parent;
  }
  return matrix;
}

/** Collects every destruction batch in the view root. */
function destructionBatches(root) {
  const batches = [];
  root.traverse((node) => {
    if (node && node.isMesh && node.userData?.type === 'destructionBatch') batches.push(node);
  });
  return batches;
}

/** Collects every BatchedMesh in the view root. */
function allBatches(root) {
  const batches = [];
  root.traverse((node) => {
    if (node && node.isBatchedMesh === true) batches.push(node);
  });
  return batches;
}

/** Counts every mesh node under the view root. */
function countMeshes(root) {
  let count = 0;
  root.traverse((node) => {
    if (node && node.isMesh) count += 1;
  });
  return count;
}

/** Makes a descriptor key from material, shadow flags and triangle count. */
function descriptorKey(material, castShadow, receiveShadow, triangles) {
  return [
    materialKey(material),
    castShadow === true ? '1' : '0',
    receiveShadow === true ? '1' : '0',
    String(triangles),
  ].join(',');
}

/** Describes visible source meshes that the batches must mirror. */
function sourceDescriptors(root) {
  const out = [];
  for (const mesh of collectVisible(root)) {
    if (!SOURCE_TYPES.has(mesh.userData?.type)) continue;
    const matrix = sourceWorldMatrix(mesh);
    const values = [];
    for (let i = 0; i < 16; i++) values.push(roundMatrix(matrix.elements[i]));
    out.push({
      key: descriptorKey(
        mesh.material, mesh.castShadow, mesh.receiveShadow, triangleCount(mesh.geometry),
      ),
      matrix: values,
    });
  }
  return out;
}

/** Describes all visible instances of all destruction batches. */
function batchDescriptors(root) {
  const out = [];
  const matrix = new THREE.Matrix4();
  for (const batch of destructionBatches(root)) {
    const instanceCount = Number.isFinite(batch.instanceCount)
      ? batch.instanceCount : batch.maxInstanceCount;
    if (batch.visible === false) {
      for (let id = 0; id < instanceCount; id++) {
        assert.equal(
          batch.getVisibleAt(id), false,
          `${batch.name}: hidden batch still has a visible instance ${id}`,
        );
      }
      continue;
    }
    let anyVisible = false;
    for (let id = 0; id < instanceCount; id++) {
      if (batch.getVisibleAt(id) !== true) continue;
      anyVisible = true;
      const geometryId = batch.getGeometryIdAt(id);
      const range = batch.getGeometryRangeAt(geometryId);
      const triangles = range ? Math.floor(range.count / 3) : 0;
      batch.getMatrixAt(id, matrix);
      const values = [];
      for (let i = 0; i < 16; i++) values.push(roundMatrix(matrix.elements[i]));
      out.push({
        key: descriptorKey(
          batch.material, batch.castShadow, batch.receiveShadow, triangles,
        ),
        matrix: values,
      });
    }
    assert.equal(anyVisible, true, `${batch.name}: visible batch has no visible instance`);
  }
  return out;
}

/** Asserts the visible sources and the visible batch instances are the same list. */
function assertSamePicture(root, label = '') {
  const sources = sourceDescriptors(root);
  const instances = batchDescriptors(root);
  assert.equal(
    instances.length, sources.length,
    `${label}: ${sources.length} visible sources but ${instances.length} batch instances`,
  );
  const buckets = new Map();
  for (const instance of instances) {
    if (!buckets.has(instance.key)) buckets.set(instance.key, []);
    buckets.get(instance.key).push(instance.matrix);
  }
  for (const source of sources) {
    const candidates = buckets.get(source.key);
    if (!candidates || candidates.length === 0) {
      assert.fail(`${label}: no batch instance matches source ${source.key}`);
    }
    let bestIndex = -1;
    for (let i = 0; i < candidates.length; i++) {
      let matches = true;
      for (let k = 0; k < 16; k++) {
        if (Math.abs(candidates[i][k] - source.matrix[k]) > 0.0001000001) {
          matches = false;
          break;
        }
      }
      if (matches) {
        bestIndex = i;
        break;
      }
    }
    assert.notEqual(
      bestIndex, -1,
      `${label}: source ${source.key} matrix ${source.matrix.join(',')} has no matching instance`,
    );
    candidates.splice(bestIndex, 1);
  }
  return sources;
}

/** Opens a destruction view on a synthetic arena with its own context. */
function openView(arena) {
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEMES.graybox);
  return { context, view };
}

/** Runs one update and checks that the picture matches the batches. */
function stepAndCheck(view, prev, curr, dtMs = 0, alpha = 1, label = '') {
  view.update({ prev, curr, alpha, events: [], dtMs });
  return assertSamePicture(view.root, label);
}

/** Disposes a synthetic view and checks every batch reported its dispose event. */
function disposeChecked(view, context) {
  const batches = allBatches(view.root);
  const disposed = new Set();
  for (const batch of batches) {
    batch.addEventListener('dispose', () => disposed.add(batch));
  }
  view.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.equal(disposed.size, batches.length, 'every batch sent its dispose event');
  assert.ok(batches.length > 0, 'the view owns at least one batch');
  context.dispose();
}

/** Builds the deterministic bot seed used by the busiest measurement. */
function botSeed(seed, id) {
  return (Math.imul((seed >>> 0) + 1, 0x9e3779b1) + Math.imul(id + 1, 0x85ebca6b)) >>> 0;
}

/** Builds the deterministic boss brain seed used by the busiest measurement. */
function bossBrainSeed(seed) {
  return (Math.imul((seed >>> 0) + 1, 0xc2b2ae35) + 0x165667b1) >>> 0;
}

/** Sets the states of the chosen solids. */
function setSolidStages(state, overrides) {
  state.solids = state.solids.map((solid) => {
    const entry = overrides[solid.id];
    return entry ? solidState(solid.id, entry.stage, entry.over ?? {}) : solid;
  });
}

/** Runs a real match directly through the destruction view and checks matching and counts. */
function checkRealMatch(arena, config, seed, maxTicks, withBossBrain, label) {
  const sim = createSim(config);
  if (config.boss) {
    const initial = sim.getState();
    initial.boss.stage = 3;
    initial.boss.hp = config.boss.stageHp[2];
  }
  const bots = config.slots.map((slot, id) => (
    slot.kind === 'bot' || slot.kind === 'human'
      ? createBot({
        playerId: id,
        difficulty: slot.difficulty ?? 'hard',
        seed: botSeed(seed, id),
        arena,
      })
      : null
  ));
  const brain = withBossBrain && config.boss
    ? createBossBrain({ seed: bossBrainSeed(seed), arena, boss: config.boss })
    : null;

  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEMES[arena.id] ?? THEMES.graybox);
  const baselineCounts = context.tracker.counts();
  const baselineMeshes = countMeshes(view.root);
  let prev = structuredClone(sim.getState());
  let checked = 0;
  for (let step = 0; step < maxTicks; step++) {
    const live = sim.getState();
    const inputs = live.players.map((_, id) => (bots[id] ? bots[id].think(live) : null));
    const events = sim.step(inputs, brain ? brain.think(live) : null);
    const curr = sim.getState();
    view.update({ prev, curr, alpha: 1, events, dtMs: 1000 / 60 });
    if (step % 5 === 0) {
      assertSamePicture(view.root, `${label} frame ${step}`);
      checked += 1;
    }
    assert.deepEqual(
      context.tracker.counts(), baselineCounts,
      `${label} frame ${step}: tracker counts changed during play`,
    );
    assert.equal(
      countMeshes(view.root), baselineMeshes,
      `${label} frame ${step}: mesh count changed during play`,
    );
    prev = structuredClone(curr);
  }
  assert.ok(checked >= 100, `${label}: checked many frames`);
  const batches = allBatches(view.root);
  const disposed = new Set();
  for (const batch of batches) {
    batch.addEventListener('dispose', () => disposed.add(batch));
  }
  view.dispose();
  assert.deepEqual(
    context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 },
    `${label}: tracker counts after dispose`,
  );
  assert.equal(disposed.size, batches.length, `${label}: every batch sent its dispose event`);
  context.dispose();
}

/** Checks the per-frame cover and debris call limits of one measured case. */
function checkCallLimits(label, result, maxTotal) {
  assert.equal(result.frames.length, 450, `${label}: measured 450 ticks`);
  for (const frame of result.frames) {
    assert.ok(
      frame.groups.cratesAndCover <= 14,
      `${label} tick ${frame.tick}: cratesAndCover ${frame.groups.cratesAndCover} over 14`,
    );
    assert.ok(
      frame.groups.debris <= 8,
      `${label} tick ${frame.tick}: debris ${frame.groups.debris} over 8`,
    );
    if (maxTotal !== null) {
      assert.ok(
        frame.totalCalls <= maxTotal,
        `${label} tick ${frame.tick}: total calls ${frame.totalCalls} over ${maxTotal}`,
      );
    }
  }
}

/** Reads the de-indexed triangle data of a geometry. */
function originalTriangles(geometry) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const out = {
    position: new Float32Array(count * 3),
    normal: new Float32Array(count * 3),
    uv: new Float32Array(count * 2),
  };
  for (let i = 0; i < count; i++) {
    const vertex = index ? index.getX(i) : i;
    out.position[i * 3] = position.getX(vertex);
    out.position[i * 3 + 1] = position.getY(vertex);
    out.position[i * 3 + 2] = position.getZ(vertex);
    out.normal[i * 3] = normal ? normal.getX(vertex) : 0;
    out.normal[i * 3 + 1] = normal ? normal.getY(vertex) : 1;
    out.normal[i * 3 + 2] = normal ? normal.getZ(vertex) : 0;
    out.uv[i * 2] = uv ? uv.getX(vertex) : 0;
    out.uv[i * 2 + 1] = uv ? uv.getY(vertex) : 0;
  }
  return out;
}

/** Reads one geometry range from a batch geometry. */
function batchRangeTriangles(batch, range) {
  const geometry = batch.geometry;
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const count = range.vertexCount;
  const out = {
    position: new Float32Array(count * 3),
    normal: new Float32Array(count * 3),
    uv: new Float32Array(count * 2),
  };
  for (let i = 0; i < count; i++) {
    const vertex = range.vertexStart + i;
    out.position[i * 3] = position.getX(vertex);
    out.position[i * 3 + 1] = position.getY(vertex);
    out.position[i * 3 + 2] = position.getZ(vertex);
    out.normal[i * 3] = normal.getX(vertex);
    out.normal[i * 3 + 1] = normal.getY(vertex);
    out.normal[i * 3 + 2] = normal.getZ(vertex);
    out.uv[i * 2] = uv.getX(vertex);
    out.uv[i * 2 + 1] = uv.getY(vertex);
  }
  return out;
}

/** Compares two triangle arrays within a tiny tolerance. */
function sameTriangles(left, right) {
  if (left.position.length !== right.position.length) return false;
  for (const key of ['position', 'normal', 'uv']) {
    const a = left[key];
    const b = right[key];
    for (let i = 0; i < a.length; i++) {
      if (Math.abs(a[i] - b[i]) > 1e-6) return false;
    }
  }
  return true;
}

/** Collects every original source geometry an arena can put in its batches. */
function collectOriginalGeometries(arena) {
  const originals = [];
  const manual = [
    new THREE.BoxGeometry(1, 1, 1),
    createSlattedBoxGeometry(8, 0.08, 'x'),
    createSlattedBoxGeometry(8, 0.08, 'z'),
    createNotchGeometry(),
    createCrackGeometry(),
    createFrameGeometry(),
    new THREE.IcosahedronGeometry(0.18, 1),
  ];
  for (const geometry of manual) originals.push(geometry);
  const library = createFractureLibrary();
  const debrisSets = buildDebrisSets(library);
  for (const kind of Object.keys(debrisSets)) {
    for (const shard of debrisSets[kind]) originals.push(shard.geometry);
  }
  for (const seed of FRACTURE_SEEDS) {
    for (const shard of library.shards({ x: 1, y: 1, z: 1 }, seed, 6)) {
      originals.push(shard.geometry);
    }
  }
  const sizes = new Map();
  for (const def of arena.solids ?? []) {
    if (!def.destructible) continue;
    const size = {
      x: def.max.x - def.min.x,
      y: def.max.y - def.min.y,
      z: def.max.z - def.min.z,
    };
    sizes.set(`${size.x},${size.y},${size.z}`, size);
  }
  for (const size of sizes.values()) {
    for (const seed of FRACTURE_SEEDS) {
      for (const shard of library.shards(size, seed, 6)) originals.push(shard.geometry);
    }
  }
  return { originals, manual, library };
}

test('Wickwell real match keeps the same picture, counts and disposes cleanly', () => {
  const arena = getArena('wickwell');
  const config = {
    seed: 1,
    arena,
    slots: createSlots(Array.from({ length: 8 }, () => 'bot'), 'hard'),
    rules: breakingRules({ preset: 'barrelParty' }),
    boss: null,
  };
  checkRealMatch(arena, config, 1, 600, false, 'wickwell');
});

test('Cinderkettle boss match keeps the same picture, counts and disposes cleanly', () => {
  const { arena, config } = bossStageSetup({ seed: 1, preset: 'megaOnly' });
  checkRealMatch(arena, config, 1, 600, true, 'cinderkettle boss');
});

test('a crate notched, broken and back in the next round keeps the same picture', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const { context, view } = openView(arena);
  const crateId = arena.crates[0].id;
  const intact = makeState(config);
  intact.tick = 60;
  stepAndCheck(view, cloneState(intact), intact, 0, 1, 'crate intact');

  const damaged = cloneState(intact);
  damaged.tick = 61;
  damaged.crates = damaged.crates.map((crate) => (
    crate.id === crateId ? { ...crate, hp: 0 } : crate
  ));
  stepAndCheck(view, cloneState(intact), damaged, 0, 1, 'crate notched');

  const broken = cloneState(damaged);
  broken.tick = 62;
  broken.crates = broken.crates.map((crate) => (
    crate.id === crateId ? { ...crate, alive: false, hp: 0 } : crate
  ));
  stepAndCheck(view, cloneState(damaged), broken, 0, 1, 'crate broken');
  const shards = collectVisible(view.root).filter((mesh) => (
    mesh.userData?.type === 'cosmetic' && mesh.userData?.effect === 'crateShard'
  ));
  assert.equal(shards.length, 6, 'broken crate spawns its six cosmetic shards');

  const moving = cloneState(broken);
  moving.tick = 63;
  stepAndCheck(view, cloneState(broken), moving, 120, 1, 'crate shards moving');

  const nextRound = cloneState(intact);
  nextRound.tick = 1;
  stepAndCheck(view, cloneState(moving), nextRound, 0, 1, 'crate next round');

  const settled = cloneState(nextRound);
  settled.tick = 2;
  stepAndCheck(view, cloneState(nextRound), settled, 800, 1, 'crate shards ended');
  assert.equal(collectVisible(view.root).filter((mesh) => (
    mesh.userData?.type === 'cosmetic' && mesh.userData?.effect === 'crateShard'
  )).length, 0, 'crate shards end after 0.8 s');
  disposeChecked(view, context);
});

test('a solid through intact, cracked, warning, toppled and gone keeps the same picture', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const { context, view } = openView(arena);
  const destructibles = arena.solids.filter((solid) => solid.destructible);
  const pillar = destructibles.find((solid) => solid.kind === 'pillar');
  const deck = destructibles.find((solid) => solid.kind !== 'pillar');
  assert.ok(pillar && deck, 'the graybox arena has a pillar and a deck');

  const intact = makeState(config);
  intact.tick = 100;
  stepAndCheck(view, cloneState(intact), intact, 0, 1, 'solid intact');

  const cracked = cloneState(intact);
  cracked.tick = 101;
  setSolidStages(cracked, {
    [pillar.id]: { stage: 'cracked' },
    [deck.id]: { stage: 'cracked' },
  });
  stepAndCheck(view, cloneState(intact), cracked, 0, 1, 'solid cracked');

  const warning = cloneState(cracked);
  warning.tick = 102;
  setSolidStages(warning, {
    [pillar.id]: { stage: 'warning', over: { toppleDir: '+x', ticks: 0 } },
    [deck.id]: { stage: 'warning', over: { toppleDir: null, ticks: 0 } },
  });
  stepAndCheck(view, cloneState(cracked), warning, 0, 1, 'solid warning');

  const toppled = cloneState(warning);
  toppled.tick = 103;
  setSolidStages(toppled, {
    [pillar.id]: { stage: 'toppled', over: { toppleDir: '+x', ticks: 0 } },
    [deck.id]: { stage: 'warning', over: { toppleDir: null, ticks: 0 } },
  });
  stepAndCheck(view, cloneState(warning), toppled, 0, 1, 'solid toppled');
  assert.ok(collectVisible(view.root).some((mesh) => (
    mesh.userData?.type === 'cosmetic' && mesh.userData?.effect === 'dust'
  )), 'toppling spawns dust');

  const gone = cloneState(toppled);
  gone.tick = 104;
  setSolidStages(gone, {
    [pillar.id]: { stage: 'gone' },
    [deck.id]: { stage: 'gone' },
  });
  stepAndCheck(view, cloneState(toppled), gone, 0, 1, 'solid gone');
  assert.ok(collectVisible(view.root).some((mesh) => (
    mesh.userData?.type === 'cosmetic' && mesh.userData?.effect === 'solidShard'
  )), 'gone solids spawn shards');

  const fading = cloneState(gone);
  fading.tick = 105;
  stepAndCheck(view, cloneState(gone), fading, 400, 1, 'solid pieces fading');

  const ended = cloneState(gone);
  ended.tick = 106;
  stepAndCheck(view, cloneState(fading), ended, 500, 1, 'solid pieces ended');
  assert.equal(collectVisible(view.root).filter((mesh) => (
    mesh.userData?.type === 'cosmetic' && mesh.userData?.effect === 'dust'
  )).length, 0, 'dust ends after 0.65 s');
  assert.equal(collectVisible(view.root).filter((mesh) => (
    mesh.userData?.type === 'cosmetic' && mesh.userData?.effect === 'solidShard'
  )).length, 0, 'solid shards end after 0.8 s');
  disposeChecked(view, context);
});

test('all four solid materials batch correctly, including a receiveShadow split', () => {
  const base = makeArena();
  const custom = [
    box(21, 'pillar', [-15, 0, -12], [-14, 2, -11], true, { coverClass: 'light' }),
    box(22, 'floor', [-11, 0, -12], [-9, 1, -10], true, { coverClass: 'light' }),
    box(23, 'bridge', [-5, 1, -12], [-2, 1.3, -10], true, { coverClass: 'light' }),
    box(24, 'pillar', [2, 0, -12], [3, 2.5, -11], true, { coverClass: 'heavy' }),
    box(25, 'crumble', [7, 1, -12], [10, 1.3, -10], true, { coverClass: 'heavy' }),
  ];
  const arena = makeArena({
    solids: [...base.solids.filter((solid) => !solid.destructible), ...custom],
    crates: [],
    props: [],
  });
  const config = makeConfig(arena);
  const { context, view } = openView(arena);
  const batches = destructionBatches(view.root);
  const solidBatches = batches.filter((batch) => batch.name.startsWith('destructible:batch:'));
  const solidMaterials = new Set(solidBatches.map((batch) => batch.material.name));
  for (const name of [
    'destructibleSolid', 'destructibleSlats', 'destructibleHeavySolid', 'destructibleHeavySlats',
  ]) {
    assert.ok(solidMaterials.has(name), `${name} has a batch`);
  }
  const split = solidBatches.filter((batch) => batch.material.name === 'destructibleSolid');
  assert.equal(split.length, 2, 'solidMaterial splits by receiveShadow');
  assert.equal(split.filter((batch) => batch.receiveShadow === false).length, 1);
  assert.equal(split.filter((batch) => batch.receiveShadow === true).length, 1);

  const intact = makeState(config);
  intact.tick = 200;
  stepAndCheck(view, cloneState(intact), intact, 0, 1, 'all materials intact');

  const cracked = cloneState(intact);
  cracked.tick = 201;
  const warned = cloneState(intact);
  warned.tick = 202;
  const toppled = cloneState(intact);
  toppled.tick = 203;
  for (const def of custom) {
    setSolidStages(cracked, { [def.id]: { stage: 'cracked' } });
    setSolidStages(warned, {
      [def.id]: { stage: 'warning', over: { toppleDir: '+x', ticks: 0 } },
    });
    setSolidStages(toppled, {
      [def.id]: { stage: 'toppled', over: { toppleDir: '+x', ticks: 0 } },
    });
  }
  stepAndCheck(view, cloneState(intact), cracked, 0, 1, 'all materials cracked');
  stepAndCheck(view, cloneState(cracked), warned, 0, 1, 'all materials warning');
  stepAndCheck(view, cloneState(warned), toppled, 0, 1, 'all materials toppled');
  const gone = cloneState(toppled);
  gone.tick = 204;
  for (const def of custom) setSolidStages(gone, { [def.id]: { stage: 'gone' } });
  stepAndCheck(view, cloneState(toppled), gone, 0, 1, 'all materials gone');
  assert.ok(collectVisible(view.root).some((mesh) => (
    mesh.userData?.type === 'cosmetic' && mesh.userData?.effect === 'solidShard'
  )), 'all four solid materials spawn shards');
  disposeChecked(view, context);
});

test('48 debris pieces and 48 cosmetic pieces share one material batch at once', () => {
  const crates = Array.from({ length: 8 }, (_, i) => ({
    id: 100 + i,
    pos: { x: -7 + (i % 4) * 4, y: 0, z: -4 + Math.floor(i / 4) * 4 },
    loot: null,
    maxHp: 1,
  }));
  const arena = makeArena({ crates });
  const config = makeConfig(arena);
  const { context, view } = openView(arena);
  const intact = makeState(config);
  intact.tick = 300;
  const broken = cloneState(intact);
  broken.tick = 301;
  broken.crates = broken.crates.map((crate) => ({ ...crate, alive: false, hp: 0 }));
  broken.debris = Array.from({ length: 48 }, (_, i) => ({
    id: 5000 + i,
    kind: 'crateShard',
    pos: { x: -10 + (i % 12), y: 1 + (i % 3) * 0.5, z: -8 + Math.floor(i / 12) },
    vel: { x: 0, y: 0, z: 0 },
    ttl: 100,
    grounded: false,
  }));
  stepAndCheck(view, cloneState(intact), broken, 0, 1, '48 debris and 48 cosmetic');
  const visible = collectVisible(view.root).filter((mesh) => (
    (mesh.userData?.type === 'debris' || mesh.userData?.type === 'cosmetic')
      && mesh.material?.name === 'destructionCrate'
  ));
  assert.equal(visible.filter((mesh) => mesh.userData?.type === 'debris').length, 48);
  assert.equal(visible.filter((mesh) => mesh.userData?.type === 'cosmetic').length, 48);
  const crateBatch = destructionBatches(view.root).find((batch) => (
    batch.name === 'debris:batch:destructionCrate'
  ));
  assert.ok(crateBatch, 'crate debris batch exists');
  let active = 0;
  for (let id = 0; id < crateBatch.instanceCount; id++) {
    if (crateBatch.getVisibleAt(id)) active += 1;
  }
  assert.equal(active, 96, 'one crate material batch holds all 96 pieces');
  assert.equal(crateBatch.maxInstanceCount, 96, 'debris batch capacity is 48 + 48');

  const fewer = cloneState(broken);
  fewer.tick = 302;
  fewer.debris = fewer.debris.slice(0, 10);
  stepAndCheck(view, cloneState(broken), fewer, 800, 1, 'debris pieces reduce');
  const crateBatchAfter = destructionBatches(view.root).find((batch) => (
    batch.name === 'debris:batch:destructionCrate'
  ));
  active = 0;
  for (let id = 0; id < crateBatchAfter.instanceCount; id++) {
    if (crateBatchAfter.getVisibleAt(id)) active += 1;
  }
  assert.equal(active, 10, 'unused instances are hidden again');
  disposeChecked(view, context);
});

test('scrap of a barrel added during play is drawn in an arena without props of its own', () => {
  const arena = makeArena({ props: [] });
  const { context, view } = openView(arena);
  const state = makeState(makeConfig(arena));
  state.tick = 400;
  state.debris = [{
    id: 7001, kind: 'propScrap', pos: { x: 1, y: 1, z: 1 }, vel: { x: 0, y: 0, z: 0 },
    ttl: 100, grounded: false,
  }];
  const sources = stepAndCheck(view, cloneState(state), state, 0, 1, 'scrap without arena props');
  assert.ok(sources.length > 0, 'the picture has visible sources');
  const scrap = destructionBatches(view.root).find((batch) => (
    batch.name === 'debris:batch:debrisPropScrap'
  ));
  assert.ok(scrap, 'the scrap batch exists');
  assert.equal(scrap.visible, true, 'the scrap batch is drawn');
  disposeChecked(view, context);
});

test('geometry copies have the same attributes and triangles as the originals', () => {
  const base = makeArena();
  const custom = [
    box(31, 'pillar', [-15, 0, -12], [-14, 2, -11], true, { coverClass: 'light' }),
    box(32, 'floor', [-11, 0, -12], [-9, 1, -10], true, { coverClass: 'light' }),
    box(33, 'bridge', [-5, 1, -12], [-2, 1.3, -10], true, { coverClass: 'light' }),
    box(34, 'pillar', [2, 0, -12], [3, 2.5, -11], true, { coverClass: 'heavy' }),
    box(35, 'crumble', [7, 1, -12], [10, 1.3, -10], true, { coverClass: 'heavy' }),
  ];
  const arena = makeArena({
    solids: [...base.solids.filter((solid) => !solid.destructible), ...custom],
  });
  const { context, view } = openView(arena);
  const batches = destructionBatches(view.root);
  assert.ok(batches.length > 0, 'batches were built');
  const { originals, manual, library } = collectOriginalGeometries(arena);
  try {
    const expectedByCount = new Map();
    for (const geometry of originals) {
      const triangles = originalTriangles(geometry);
      const count = triangles.position.length / 3;
      if (!expectedByCount.has(count)) expectedByCount.set(count, []);
      expectedByCount.get(count).push(triangles);
    }
    let seenRanges = 0;
    for (const batch of batches) {
      assert.equal(batch.isBatchedMesh, true);
      assert.equal(batch.frustumCulled, false);
      assert.equal(batch.visible, false, `${batch.name}: hidden before any update`);
      assert.deepEqual(batch.userData, {
        type: 'destructionBatch', layer: 'destruction', part: 'destructionBatch',
      });
      for (let id = 0; id < batch.instanceCount; id++) {
        assert.equal(batch.getVisibleAt(id), false, `${batch.name}: instance ${id} starts hidden`);
      }
      const geometry = batch.geometry;
      assert.equal(geometry.getIndex(), null, `${batch.name}: no index`);
      assert.deepEqual(
        Object.keys(geometry.attributes).sort(), ['normal', 'position', 'uv'],
        `${batch.name}: position, normal and uv only`,
      );
      for (let geometryId = 0; ; geometryId++) {
        const range = batch.getGeometryRangeAt(geometryId);
        if (!range) break;
        const triangles = batchRangeTriangles(batch, range);
        const candidates = expectedByCount.get(range.vertexCount) ?? [];
        const matched = candidates.some((expected) => sameTriangles(triangles, expected));
        assert.ok(
          matched,
          `${batch.name} geometry ${geometryId}: triangles differ from every original`,
        );
        seenRanges += 1;
      }
    }
    assert.ok(seenRanges >= batches.length, 'checked every geometry copy in every batch');
  } finally {
    for (const geometry of manual) geometry.dispose();
    library.dispose();
  }
  disposeChecked(view, context);
});

test('all six arenas and the boss stage stay within cover and debris call limits', () => {
  for (const arenaId of listArenas()) {
    const result = busiestFrames(arenaId, 1, { maxTicks: 450 });
    checkCallLimits(arenaId, result, arenaId === 'wickwell' ? 250 : null);
  }
  const boss = busiestBossFrames(1, { maxTicks: 450 });
  checkCallLimits('demo-4', boss, null);
});
