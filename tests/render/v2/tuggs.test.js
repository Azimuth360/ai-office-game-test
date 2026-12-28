// Card V2-1b: Tuggs' skinned Version 2 mesh, the actor view wiring, fallbacks,
// latching, resources and the Mossgear performance budget.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { PLAYER } from '../../../src/contracts/constants.js';
import { createSlots } from '../../../src/contracts/types.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot } from '../../../src/ai/index.js';
import { createSim } from '../../../src/sim/index.js';
import { CHARACTERS } from '../../../src/art/characters/index.js';
import { PALETTES } from '../../../src/art/characters/tuggs.js';
import {
  JOINTS, applyPose, buildModel, createRig, secondsOf, solvePose,
} from '../../../src/art/characters/rig.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { createRenderer } from '../../../src/render/index.js';
import { createTuggsRig, paintedGeometry, readTuggs } from '../../../src/render/views/tuggs-art.js';
import { loadRealAssets } from '../assets/helpers.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import {
  makeArena, makeConfig, makeRichState,
} from '../helpers/fixtures.js';
import { breakingRules, inspectScene } from '../perf/busiest-lib.js';

const EMPTY_COUNTS = { geometries: 0, materials: 0, textures: 0 };
const ZERO_VELOCITY = { x: 0, y: 0, z: 0 };

/** Asserts two numbers are within slack. */
function near(actual, expected, message, slack = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
}

/** Creates a real renderer on the fake GL backend. */
function newRenderer(assets = null, { reducedMotion = false, omitAssets = false } = {}) {
  const fake = createFakeGlFactory();
  const options = {
    glFactory: fake.factory,
    reducedMotion,
    makeEnvironment: () => null,
  };
  if (!omitAssets) options.assets = assets;
  const renderer = createRenderer(options);
  renderer.resize(1280, 720, 1);
  return { renderer, fake };
}

/** A rich state with all seats empty and ready for test seats. */
function baseState(arena = makeArena()) {
  const state = makeRichState(makeConfig(arena));
  state.bombs = [];
  state.blasts = [];
  state.pickups = [];
  for (const player of state.players) {
    player.active = false;
    player.alive = false;
    player.kind = 'off';
    player.carryingId = null;
    player.pumpTicks = 0;
    player.perkCharges = 0;
    player.perkCooldown = 0;
    player.action = 'idle';
    player.actionTicks = 0;
    player.stunTicks = 0;
    player.invulnTicks = 0;
    player.overchargeTicks = 0;
    player.vel = { ...ZERO_VELOCITY };
    player.pos = {
      x: (player.id % 4 - 1.5) * 4,
      y: 0,
      z: Math.floor(player.id / 4) * 4 - 2,
    };
    player.facing = { x: 0, z: 1 };
    player.grounded = true;
  }
  return state;
}

/** Makes one seat active, alive and human with the given fields. */
function seat(state, id, over = {}) {
  const player = state.players[id];
  Object.assign(player, {
    active: true,
    alive: true,
    kind: 'human',
    charId: 'tuggs',
    palette: 0,
  }, over);
  return player;
}

/** Draws one view frame through the renderer. */
function draw(renderer, state, extra = {}) {
  renderer.render({
    prev: null, curr: state, alpha: 1, events: [], dtMs: 0, ...extra,
  });
}

/** True when every ancestor up to root is visible. */
function isVisibleUnder(node, root) {
  let current = node;
  while (current) {
    if (current.visible === false) return false;
    if (current === root) break;
    current = current.parent;
  }
  return true;
}

/** Collects visible meshes matching a predicate under root. */
function visibleMeshes(root, predicate) {
  const found = [];
  root.traverse((node) => {
    if (!node.isMesh || !predicate(node)) return;
    if (isVisibleUnder(node, root)) found.push(node);
  });
  return found;
}

/** Loads an arena and renders one Tuggs seat. */
function renderOneTuggs(renderer, arena, over = {}) {
  renderer.loadArena(arena);
  const state = baseState(arena);
  seat(state, 0, { charId: 'tuggs', palette: 0, pos: { x: 0, y: 0, z: 0 }, ...over });
  draw(renderer, state);
  return state;
}

/** Captures a V1-fallback frame: calls, tracker counts and Tuggs meshes. */
function fallbackResult(renderer, arena) {
  renderOneTuggs(renderer, arena);
  const actors = renderer.scene.getObjectByName('actors');
  const meshes = visibleMeshes(actors, (node) => node.userData?.id === 0);
  const result = {
    calls: countTotalCalls(renderer.scene),
    tracker: { ...renderer.tracker.counts() },
    skinned: meshes.filter((node) => node.isSkinnedMesh === true).length,
    v1Torso: meshes.some((node) => node.name === 'mesh_torso' && node.userData.type === 'player'),
    v1Head: meshes.some((node) => node.name === 'mesh_head'),
  };
  renderer.dispose();
  result.after = { ...renderer.tracker.counts() };
  return result;
}

/** Wraps a real cache, overriding the asset returned for Tuggs. */
function wrappedAssets(real, overrides = {}) {
  real.latch();
  return {
    latch() {},
    status() {
      return { state: 'ready', total: 1, loaded: 1, latched: 0, failed: [] };
    },
    get(id) {
      if (id !== 'tuggs') return null;
      const asset = real.get(id);
      if (!asset) return null;
      return { ...asset, ...overrides };
    },
    dispose() {},
  };
}

/** Clones a scene and removes one bone node. */
function sceneWithBoneRemoved(scene, boneName) {
  const clone = scene.clone(true);
  let bone = null;
  clone.traverse((node) => {
    if (!bone && node.name === boneName) bone = node;
  });
  if (bone?.parent) bone.parent.remove(bone);
  return clone;
}

/** Clones a scene and gives its skinned mesh a geometry without the colour mask. */
function sceneWithoutMask(scene) {
  const clone = scene.clone(true);
  let skin = null;
  clone.traverse((node) => {
    if (!skin && node.isSkinnedMesh === true && node.name === 'SK_Tuggs') skin = node;
  });
  const geometry = skin.geometry.clone();
  geometry.deleteAttribute('color');
  skin.geometry = geometry;
  return { scene: clone, geometry };
}

/** Collects every skeleton used by skinned meshes under root. */
function collectSkeletons(root, set) {
  root.traverse((node) => {
    if (node.isSkinnedMesh === true && node.skeleton) set.add(node.skeleton);
  });
}

/** Bot seed used by the busiest-frame measurement library. */
function botSeed(seed, id) {
  return (Math.imul((seed >>> 0) + 1, 0x9e3779b1) + Math.imul(id + 1, 0x85ebca6b)) >>> 0;
}

/** Runs a deterministic bot match and returns its worst calls and triangles. */
function measureMatch(config, assets, ticks) {
  const sim = createSim(config);
  const bots = config.slots.map((slot, id) => (slot.kind === 'bot'
    ? createBot({
      playerId: id,
      difficulty: slot.difficulty ?? 'hard',
      seed: botSeed(config.seed, id),
      arena: config.arena,
    })
    : null));
  const { renderer } = newRenderer(assets);
  renderer.loadArena(config.arena);
  let prev = structuredClone(sim.getState());
  let worstCalls = 0;
  let worstTriangles = 0;
  try {
    for (let step = 0; step < ticks; step++) {
      const live = sim.getState();
      const inputs = live.players.map((_, id) => (bots[id] ? bots[id].think(live) : null));
      const events = sim.step(inputs, null);
      const curr = sim.getState();
      renderer.render({ prev, curr, alpha: 1, events, dtMs: 1000 / 60 });
      const calls = countTotalCalls(renderer.scene);
      const stats = inspectScene(renderer.scene);
      if (calls > worstCalls) worstCalls = calls;
      if (stats.triangles > worstTriangles) worstTriangles = stats.triangles;
      prev = structuredClone(curr);
    }
  } finally {
    renderer.dispose();
  }
  return { worstCalls, worstTriangles };
}

test('V2 Tuggs is one skinned mesh and Fenn beside him stays V1', async () => {
  const cache = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter(
      (entry) => !['pipla', 'mox', 'dob', 'fenn', 'gildy'].includes(entry.id),
    ),
  });
  const { renderer } = newRenderer(cache);
  const arena = makeArena();
  renderer.loadArena(arena);
  const state = baseState(arena);
  seat(state, 0, { charId: 'tuggs', palette: 0, pos: { x: -2, y: 0, z: 0 } });
  seat(state, 1, { charId: 'fenn', palette: 0, pos: { x: 2, y: 0, z: 0 } });
  draw(renderer, state);

  const actors = renderer.scene.getObjectByName('actors');
  const source = readTuggs(cache);
  assert.ok(source, 'the real Tuggs asset is readable');
  const seat0 = visibleMeshes(actors, (node) => node.userData?.id === 0
    && (node.userData.type === 'player' || node.userData.type === 'playerPart'));
  assert.equal(seat0.length, 1, 'Tuggs has exactly one visible mesh');
  const skin = seat0[0];
  assert.equal(skin.isSkinnedMesh, true);
  assert.equal(skin.name, 'SK_Tuggs');
  assert.equal(skin.userData.type, 'player');
  assert.equal(skin.castShadow, true);
  assert.equal(skin.frustumCulled, false);
  assert.equal(skin.material.vertexColors, true);
  assert.notEqual(skin.geometry, source.skin.geometry, 'painted geometry is a clone');
  assert.notEqual(skin.material, source.skin.material, 'material is a per-seat clone');
  assert.notEqual(skin.skeleton, source.skin.skeleton, 'skeleton is a per-seat clone');
  assert.equal(skin.geometry.getAttribute('color').itemSize, 3);
  assert.equal(skin.geometry.getAttribute('color').count, 4355);

  const fenn = visibleMeshes(actors, (node) => node.userData?.id === 1
    && (node.userData.type === 'player' || node.userData.type === 'playerPart'));
  assert.ok(fenn.length > 0, 'Fenn stays visible');
  assert.ok(fenn.every((mesh) => mesh.isSkinnedMesh !== true), 'Fenn uses V1 meshes');
  assert.ok(fenn.some((mesh) => mesh.name === 'mesh_torso' && mesh.userData.type === 'player'));

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});

test('five palettes paint the palette mask and leave the asset mask unchanged', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const source = readTuggs(cache);
  assert.ok(source);
  const mask = source.skin.geometry.getAttribute('color');
  const original = Array.from(mask.array);
  const originalItemSize = mask.itemSize;
  const red = [];
  const green = [];
  const blue = [];
  for (let i = 0; i < mask.count; i++) {
    const r = mask.getX(i);
    const g = mask.getY(i);
    const b = mask.getZ(i);
    if (r === 1 && g === 0 && b === 0) red.push(i);
    else if (r === 0 && g === 1 && b === 0) green.push(i);
    else if (r === 0 && g === 0 && b === 1) blue.push(i);
  }
  assert.ok(red.length > 0 && green.length > 0 && blue.length > 0);

  for (let palette = 0; palette < 5; palette++) {
    const geometry = paintedGeometry(source.skin, palette);
    assert.ok(geometry);
    assert.notEqual(geometry, source.skin.geometry);
    const color = geometry.getAttribute('color');
    assert.equal(color.itemSize, 3);
    assert.equal(color.count, mask.count);
    assert.ok(color.array instanceof Float32Array);
    const body = new THREE.Color(PALETTES[palette].body);
    const trim = new THREE.Color(PALETTES[palette].trim);
    for (const i of red) {
      near(color.getX(i), body.r, `palette ${palette} red body r`);
      near(color.getY(i), body.g, `palette ${palette} red body g`);
      near(color.getZ(i), body.b, `palette ${palette} red body b`);
    }
    for (const i of green) {
      near(color.getX(i), trim.r, `palette ${palette} green trim r`);
      near(color.getY(i), trim.g, `palette ${palette} green trim g`);
      near(color.getZ(i), trim.b, `palette ${palette} green trim b`);
    }
    for (const i of blue) {
      near(color.getX(i), 1, `palette ${palette} blue white r`);
      near(color.getY(i), 1, `palette ${palette} blue white g`);
      near(color.getZ(i), 1, `palette ${palette} blue white b`);
    }
    geometry.dispose();
  }

  assert.equal(mask.itemSize, originalItemSize);
  assert.deepEqual(Array.from(source.skin.geometry.getAttribute('color').array), original);
  cache.dispose();
});

test('V1 and V2 Tuggs joints match in every player state', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const source = readTuggs(cache);
  assert.ok(source);
  const palette = 2;

  const model = buildModel(CHARACTERS.tuggs.spec(palette));
  const v1Materials = {
    painted: new THREE.MeshStandardMaterial({ vertexColors: true }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true }),
  };
  const v1Rig = createRig(model, v1Materials);
  const geometry = paintedGeometry(source.skin, palette);
  const v2Material = source.skin.material.clone();
  v2Material.vertexColors = true;
  const v2Rig = createTuggsRig(source, geometry, v2Material);
  assert.ok(v2Rig);

  const base = seat(baseState(), 0, { charId: 'tuggs', palette });
  const cases = [
    { name: 'idle', player: { ...base, action: 'idle' } },
    {
      name: 'run',
      player: { ...base, action: 'run', vel: { x: 0, y: 0, z: 5 }, grounded: true },
    },
    {
      name: 'stunned',
      player: { ...base, action: 'stunned', stunTicks: 6, actionTicks: 4 },
    },
    {
      name: 'pump',
      player: { ...base, action: 'pump', carryingId: 1000, pumpTicks: 8, actionTicks: 3 },
    },
    {
      name: 'carrying',
      player: { ...base, action: 'grab', carryingId: 1000, pumpTicks: 0, actionTicks: 4 },
    },
    {
      name: 'reduced motion',
      player: { ...base, action: 'stunned', stunTicks: 5 },
      reducedMotion: true,
    },
  ];
  const seconds = secondsOf(101, 0.5);
  for (const entry of cases) {
    const reducedMotion = entry.reducedMotion === true;
    const pose = solvePose(entry.player, { seconds, reducedMotion, bomb: null });
    applyPose(v1Rig, pose);
    CHARACTERS.tuggs.tell(v1Rig, pose, reducedMotion);
    applyPose(v2Rig, pose);
    CHARACTERS.tuggs.tell(v2Rig, pose, reducedMotion);
    for (const name of Object.keys(JOINTS)) {
      const one = v1Rig.joints[name];
      const two = v2Rig.joints[name];
      assert.equal(two.rotation.order, 'YXZ', `${entry.name} ${name} order`);
      for (const axis of ['x', 'y', 'z']) {
        near(two.position[axis], one.position[axis], `${entry.name} ${name} pos ${axis}`, 1e-4);
        near(two.rotation[axis], one.rotation[axis], `${entry.name} ${name} rot ${axis}`, 1e-4);
        near(two.scale[axis], one.scale[axis], `${entry.name} ${name} scale ${axis}`, 1e-4);
      }
    }
  }

  v1Rig.model.dispose();
  v1Materials.painted.dispose();
  v1Materials.metal.dispose();
  geometry.dispose();
  v2Material.dispose();
  v2Rig.skeleton.dispose();
  cache.dispose();
});

test('two seats move independently and hurt glow stays on one seat', async () => {
  const cache = await loadRealAssets();
  const { renderer } = newRenderer(cache);
  const arena = makeArena();
  renderer.loadArena(arena);
  const state = baseState(arena);
  seat(state, 0, {
    charId: 'tuggs', palette: 0, pos: { x: 0, y: 0, z: 0 }, action: 'idle',
  });
  seat(state, 1, {
    charId: 'tuggs', palette: 1, pos: { x: 0, y: 0, z: 0 },
    action: 'stunned', stunTicks: 8, actionTicks: 4,
  });
  draw(renderer, state);

  const actors = renderer.scene.getObjectByName('actors');
  const skin0 = visibleMeshes(
    actors, (node) => node.userData?.id === 0 && node.isSkinnedMesh === true,
  )[0];
  const skin1 = visibleMeshes(
    actors, (node) => node.userData?.id === 1 && node.isSkinnedMesh === true,
  )[0];
  assert.ok(skin0 && skin1, 'both seats have a V2 skinned Tuggs');
  assert.notEqual(skin0.skeleton, skin1.skeleton);
  assert.notEqual(skin0.material, skin1.material);
  const bone0 = skin0.skeleton.bones.find((bone) => bone.name === 'pivot_body');
  const bone1 = skin1.skeleton.bones.find((bone) => bone.name === 'pivot_body');
  assert.notEqual(bone0, bone1);
  renderer.scene.updateMatrixWorld(true);
  assert.notEqual(
    bone0.matrixWorld.elements.join(','),
    bone1.matrixWorld.elements.join(','),
    'different poses give different bone matrices',
  );
  skin0.skeleton.update();
  skin1.skeleton.update();
  assert.notEqual(
    Array.from(skin0.skeleton.boneMatrices).join(','),
    Array.from(skin1.skeleton.boneMatrices).join(','),
    'skeleton bone matrices differ',
  );

  const material0 = skin0.material;
  const material1 = skin1.material;
  const seat1Emissive = {
    hex: material1.emissive.getHex(),
    intensity: material1.emissiveIntensity,
  };
  assert.equal(material0.emissiveIntensity, 0);
  assert.equal(material1.emissiveIntensity, 0);

  state.players[0].invulnTicks = PLAYER.invulnTicks;
  draw(renderer, state);
  assert.ok(material0.emissiveIntensity > 0, 'hurt glow reaches the V2 material');
  assert.deepEqual({
    hex: material1.emissive.getHex(),
    intensity: material1.emissiveIntensity,
  }, seat1Emissive, 'hurt on seat 0 leaves seat 1 emissive untouched');

  state.players[0].invulnTicks = 0;
  state.players[0].carryingId = 1000;
  state.players[0].pumpTicks = 8;
  state.players[0].action = 'pump';
  draw(renderer, state);
  assert.ok(material0.emissiveIntensity > 0, 'pump glow reaches the V2 material');
  assert.deepEqual({
    hex: material1.emissive.getHex(),
    intensity: material1.emissiveIntensity,
  }, seat1Emissive, 'pump on seat 0 leaves seat 1 emissive untouched');

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});

test('stunned shows three cogs on the crown and swaps keep one rig per seat', async () => {
  const cache = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter(
      (entry) => !['pipla', 'mox', 'dob', 'fenn', 'gildy'].includes(entry.id),
    ),
  });
  const { renderer } = newRenderer(cache);
  const arena = makeArena();
  renderer.loadArena(arena);
  const state = baseState(arena);
  const player = seat(state, 0, {
    charId: 'tuggs', palette: 0, pos: { x: 0, y: 0, z: 0 },
    action: 'stunned', stunTicks: 8, actionTicks: 4,
  });
  draw(renderer, state);

  const actors = renderer.scene.getObjectByName('actors');
  const actorGroup = actors.getObjectByName('actor:0');
  const rigRootCount = () => actorGroup.children
    .filter((child) => child.name !== 'seatRingGroup:0').length;
  const cogs = [];
  actors.traverse((node) => {
    if (node.userData?.type === 'stunCog' && node.userData?.id === 0) cogs.push(node);
  });
  assert.equal(cogs.length, 3);
  assert.ok(cogs.every((cog) => cog.visible === true), 'stunned shows all three cogs');
  const skin = visibleMeshes(
    actors, (node) => node.userData?.id === 0 && node.isSkinnedMesh === true,
  )[0];
  const crown = skin.skeleton.bones.find((bone) => bone.name === 'pivot_fx_crown');
  assert.ok(crown);
  assert.ok(cogs.every((cog) => cog.parent === crown), 'cogs hang on the crown bone');
  assert.equal(rigRootCount(), 1);

  player.palette = 2;
  draw(renderer, state);
  assert.equal(rigRootCount(), 1, 'palette swap leaves one rig root');
  assert.equal(
    visibleMeshes(actors, (node) => node.userData?.id === 0 && node.isSkinnedMesh === true).length,
    1,
  );

  player.charId = 'fenn';
  player.palette = 3;
  draw(renderer, state);
  assert.equal(rigRootCount(), 1, 'character swap leaves one rig root');
  assert.equal(
    visibleMeshes(actors, (node) => node.userData?.id === 0 && node.isSkinnedMesh === true).length,
    0,
    'Fenn uses V1 meshes',
  );
  assert.ok(visibleMeshes(
    actors, (node) => node.userData?.id === 0 && node.name === 'mesh_torso',
  ).length > 0);

  player.charId = 'mox';
  draw(renderer, state);
  assert.equal(rigRootCount(), 1);

  player.charId = 'tuggs';
  player.palette = 4;
  draw(renderer, state);
  assert.equal(rigRootCount(), 1, 'swapping back leaves one rig root');
  const backSkin = visibleMeshes(
    actors, (node) => node.userData?.id === 0 && node.isSkinnedMesh === true,
  )[0];
  assert.ok(backSkin);
  const backCrown = backSkin.skeleton.bones.find((bone) => bone.name === 'pivot_fx_crown');
  assert.ok(cogs.every((cog) => cog.parent === backCrown && cog.visible === true));

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});

test('missing V2 Tuggs inputs keep V1 Tuggs and its calls and tracker counts', async () => {
  const arena = makeArena();
  const plain = fallbackResult(newRenderer(null, { omitAssets: true }).renderer, arena);
  assert.equal(plain.skinned, 0);
  assert.equal(plain.v1Torso, true);
  assert.equal(plain.v1Head, true);
  assert.deepEqual(plain.after, EMPTY_COUNTS);

  const nullAssets = fallbackResult(newRenderer(null).renderer, arena);
  assert.deepEqual(nullAssets, plain);

  const characters = ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy'];
  const noCharacterCache = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => !characters.includes(entry.id)),
  });
  const noCharacter = fallbackResult(newRenderer(noCharacterCache).renderer, arena);
  const tuggsEntry = V2_MANIFEST.assets.find((entry) => entry.id === 'tuggs');
  const missingCache = await loadRealAssets({
    version: 1,
    assets: [
      ...V2_MANIFEST.assets.filter((entry) => !characters.includes(entry.id)),
      { ...tuggsEntry, bytes: tuggsEntry.bytes + 1 },
    ],
  });
  assert.deepEqual(missingCache.status().failed.map((entry) => entry.id), ['tuggs']);
  const missing = fallbackResult(newRenderer(missingCache).renderer, arena);
  assert.equal(missing.skinned, 0);
  assert.equal(missing.v1Torso, true);
  assert.equal(missing.v1Head, true);
  assert.deepEqual(missing, noCharacter);
  assert.equal(missing.calls, plain.calls);
  assert.deepEqual(missing.after, EMPTY_COUNTS);

  const realSceneNull = await loadRealAssets();
  const sceneNull = fallbackResult(
    newRenderer(wrappedAssets(realSceneNull, { scene: null })).renderer,
    arena,
  );
  assert.deepEqual(sceneNull, plain);
  realSceneNull.dispose();

  const realBone = await loadRealAssets();
  realBone.latch();
  const boneAsset = realBone.get('tuggs');
  const boneScene = sceneWithBoneRemoved(boneAsset.scene, 'pivot_fx_crown');
  const boneMissing = fallbackResult(
    newRenderer(wrappedAssets(realBone, { scene: boneScene })).renderer,
    arena,
  );
  assert.deepEqual(boneMissing, plain);
  realBone.dispose();

  const realMask = await loadRealAssets();
  realMask.latch();
  const maskAsset = realMask.get('tuggs');
  const { scene: maskScene, geometry: maskGeometry } = sceneWithoutMask(maskAsset.scene);
  const maskMissing = fallbackResult(
    newRenderer(wrappedAssets(realMask, { scene: maskScene })).renderer,
    arena,
  );
  assert.deepEqual(maskMissing, plain);
  maskGeometry.dispose();
  realMask.dispose();
});

test('latch between two loadArena calls shows V1 first and V2 second', async () => {
  const real = await loadRealAssets();
  real.latch();
  let arrived = false;
  let latched = false;
  const cache = {
    latch() {
      if (arrived) latched = true;
    },
    status() {
      return {
        state: 'ready', total: 1, loaded: 1, latched: latched ? 1 : 0, failed: [],
      };
    },
    get(id) {
      return latched && id === 'tuggs' ? real.get(id) : null;
    },
    dispose() {},
  };
  const { renderer } = newRenderer(cache);
  const arena1 = makeArena();
  const state1 = renderOneTuggs(renderer, arena1);
  const actors = renderer.scene.getObjectByName('actors');
  const skinned = () => visibleMeshes(
    actors, (node) => node.userData?.id === 0 && node.isSkinnedMesh === true,
  ).length;
  assert.equal(skinned(), 0, 'first arena stays V1');
  assert.ok(visibleMeshes(actors, (node) => node.userData?.id === 0 && node.name === 'mesh_torso').length > 0);

  arrived = true;
  draw(renderer, state1);
  assert.equal(skinned(), 0, 'a match never changes its art mid-arena');

  const arena2 = makeArena({ name: 'Second Arena' });
  const state2 = renderOneTuggs(renderer, arena2);
  assert.equal(skinned(), 1, 'second loadArena switches to V2');
  assert.ok(visibleMeshes(actors, (node) => node.userData?.id === 0 && node.name === 'mesh_torso').length === 0);
  assert.ok(state2.players[0].active);

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
  real.dispose();
});

test('300 swapped frames keep tracker counts and dispose every skeleton once', async () => {
  const cache = await loadRealAssets();
  const arena = makeArena();
  const originalDispose = THREE.Skeleton.prototype.dispose;
  const disposals = new Map();
  THREE.Skeleton.prototype.dispose = function disposeSkeleton() {
    disposals.set(this, (disposals.get(this) ?? 0) + 1);
    return originalDispose.call(this);
  };
  let renderer = null;
  try {
    renderer = newRenderer(cache).renderer;
    renderer.loadArena(arena);
    const state = baseState(arena);
    for (let id = 0; id < 8; id++) {
      seat(state, id, {
        charId: 'tuggs',
        palette: id % 5,
        pos: { x: (id % 4 - 1.5) * 4, y: 0, z: Math.floor(id / 4) * 4 },
      });
    }
    draw(renderer, state);
    const baseline = { ...renderer.tracker.counts() };
    const skeletons = new Set();
    collectSkeletons(renderer.scene, skeletons);
    assert.ok(skeletons.size > 0);

    const otherChars = ['fenn', 'mox', 'dob', 'pipla', 'gildy'];
    for (let frame = 0; frame < 300; frame++) {
      const id = frame % 8;
      const player = state.players[id];
      if (frame % 10 < 5) {
        player.charId = 'tuggs';
        player.palette = (frame + id) % 5;
      } else {
        player.charId = otherChars[(frame + id) % otherChars.length];
        player.palette = (frame + id) % 5;
      }
      player.actionTicks = frame;
      draw(renderer, state, { dtMs: 16 });
      collectSkeletons(renderer.scene, skeletons);
      assert.deepEqual(
        renderer.tracker.counts(), baseline, `tracker counts constant on frame ${frame}`,
      );
    }

    for (const skeleton of skeletons) {
      assert.equal(disposals.get(skeleton) ?? 0, 0, 'skeleton not disposed before view dispose');
    }
    renderer.dispose();
    assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
    assert.equal(disposals.size, skeletons.size, 'every V2 skeleton was disposed');
    for (const skeleton of skeletons) {
      assert.equal(disposals.get(skeleton), 1, 'each V2 skeleton disposed exactly once');
    }
    for (const [skeleton, count] of disposals) {
      assert.ok(skeletons.has(skeleton), 'only rig skeletons are disposed');
      assert.equal(count, 1);
    }
  } finally {
    if (renderer) renderer.dispose();
    cache.dispose();
    THREE.Skeleton.prototype.dispose = originalDispose;
  }
});

test('eight V2 Tuggs on Mossgear stay within budget and beat V1 calls', async () => {
  const arena = getArena('mossgear');
  const slots = createSlots(Array.from({ length: 8 }, () => 'bot'), 'hard')
    .map((slot, id) => ({ ...slot, charId: 'tuggs', palette: id % 5 }));
  const config = {
    seed: 1,
    arena,
    slots,
    rules: breakingRules(),
    boss: null,
  };
  const v1 = measureMatch(config, null, 300);
  const cache = await loadRealAssets();
  const v2 = measureMatch(config, cache, 300);
  assert.ok(v2.worstCalls <= 200, `V2 calls ${v2.worstCalls} over 200`);
  assert.ok(v2.worstTriangles <= 300000, `V2 triangles ${v2.worstTriangles} over 300000`);
  assert.ok(
    v2.worstCalls < v1.worstCalls,
    `V2 calls ${v2.worstCalls} should be fewer than V1 calls ${v1.worstCalls}`,
  );
});
