// Card V2-2a: the five V2 characters (Pipla, Mox, Dob, Fenn, Gildy), their
// palettes and joints, Dob's rigid canopy, cleanup 1, fallbacks, swapping and
// the Mossgear performance budget.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { PLAYER } from '../../../src/contracts/constants.js';
import { createSlots } from '../../../src/contracts/types.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot } from '../../../src/ai/index.js';
import { createSim } from '../../../src/sim/index.js';
import { CHARACTERS } from '../../../src/art/characters/index.js';
import { PALETTES as PIPLA_PALETTES } from '../../../src/art/characters/pipla.js';
import { PALETTES as MOX_PALETTES } from '../../../src/art/characters/mox.js';
import { PALETTES as DOB_PALETTES } from '../../../src/art/characters/dob.js';
import { PALETTES as FENN_PALETTES } from '../../../src/art/characters/fenn.js';
import { PALETTES as GILDY_PALETTES } from '../../../src/art/characters/gildy.js';
import {
  JOINTS, PROPORTIONS, applyPose, buildModel, createRig, secondsOf, solvePose,
} from '../../../src/art/characters/rig.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { createRenderer } from '../../../src/render/index.js';
import {
  createCharacterRig, paintMask, readCharacter,
} from '../../../src/render/views/character-art.js';
import { loadRealAssets } from '../assets/helpers.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import { breakingRules, inspectScene } from '../perf/busiest-lib.js';
import { makeArena, makeConfig, makeRichState } from '../helpers/fixtures.js';

const EMPTY_COUNTS = { geometries: 0, materials: 0, textures: 0 };
const ZERO_VELOCITY = { x: 0, y: 0, z: 0 };

const CHARACTER_ART = Object.freeze({
  pipla: Object.freeze({
    skin: 'SK_Pipla',
    palettes: PIPLA_PALETTES,
    keys: Object.freeze(['body', 'dark', 'trim']),
    black: true,
    canopy: null,
  }),
  mox: Object.freeze({
    skin: 'SK_Mox',
    palettes: MOX_PALETTES,
    keys: Object.freeze(['paint', 'dark', 'steel']),
    black: true,
    canopy: null,
  }),
  dob: Object.freeze({
    skin: 'SK_Dob',
    palettes: DOB_PALETTES,
    keys: Object.freeze(['main', 'cream', 'trim']),
    black: true,
    canopy: 'SM_Dob_Canopy',
  }),
  fenn: Object.freeze({
    skin: 'SK_Fenn',
    palettes: FENN_PALETTES,
    keys: Object.freeze(['body', 'thread']),
    black: false,
    canopy: null,
  }),
  gildy: Object.freeze({
    skin: 'SK_Gildy',
    palettes: GILDY_PALETTES,
    keys: Object.freeze(['metal', 'dark']),
    black: false,
    canopy: null,
  }),
});

const CHARACTER_IDS = Object.freeze(Object.keys(CHARACTER_ART));
const ALL_CHARACTER_IDS = Object.freeze(['tuggs', ...CHARACTER_IDS]);

/** Skin/canopy names for characters needed outside the five-strong palette tests. */
function artDef(charId) {
  if (charId === 'tuggs') return { skin: 'SK_Tuggs', canopy: null };
  return CHARACTER_ART[charId];
}

/** Expected tone strings in the order V1 writes them for one palette. */
function expectedTones(charId, palette) {
  const def = CHARACTER_ART[charId];
  const tone = def.palettes[palette];
  const tones = def.keys.map((key) => tone[key]);
  if (charId === 'gildy' && palette === 0) {
    assert.equal(tones[0], '#B08D3C', 'Gildy palette 0 keeps V1 bronze');
  }
  return tones;
}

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

/** Visible player meshes belonging to one seat. */
function seatMeshes(actors, id) {
  return visibleMeshes(actors, (node) => node.userData?.id === id
    && (node.userData.type === 'player' || node.userData.type === 'playerPart'));
}

/** Wraps a real cache, optionally overriding one asset's fields. */
function wrappedAssets(real, overrides = {}) {
  real.latch();
  return {
    latch() {},
    status() {
      return { state: 'ready', total: 1, loaded: 1, latched: 0, failed: [] };
    },
    get(id) {
      const asset = real.get(id);
      if (!asset) return null;
      return { ...asset, ...(overrides[id] ?? {}) };
    },
    dispose() {},
  };
}

/** Clones a scene and removes Dob's canopy node. */
function sceneWithoutCanopy(scene) {
  const clone = scene.clone(true);
  let canopy = null;
  clone.traverse((node) => {
    if (!canopy && node.name === 'SM_Dob_Canopy') canopy = node;
  });
  if (canopy?.parent) canopy.parent.remove(canopy);
  return clone;
}

/** Captures a no-V2 fallback frame: calls, tracker counts and player meshes. */
function fallbackResult(renderer, arena) {
  renderer.loadArena(arena);
  const state = baseState(arena);
  ALL_CHARACTER_IDS.forEach((charId, id) => {
    seat(state, id, {
      charId,
      palette: id % 5,
      pos: { x: (id % 4 - 1.5) * 4, y: 0, z: Math.floor(id / 4) * 4 },
    });
  });
  draw(renderer, state);
  const actors = renderer.scene.getObjectByName('actors');
  const meshes = visibleMeshes(actors, (node) => node.userData?.type === 'player'
    || node.userData?.type === 'playerPart');
  const result = {
    calls: countTotalCalls(renderer.scene),
    tracker: { ...renderer.tracker.counts() },
    skinned: meshes.filter((node) => node.isSkinnedMesh === true).length,
    v1Torso: meshes.some((node) => node.name === 'mesh_torso'
      && node.userData.type === 'player'),
    v1Head: meshes.some((node) => node.name === 'mesh_head'),
  };
  renderer.dispose();
  result.after = { ...renderer.tracker.counts() };
  return result;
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

test('each V2 character is one skinned mesh and Dob adds its rigid canopy', async () => {
  const cache = await loadRealAssets();
  const { renderer } = newRenderer(cache);
  const arena = makeArena();
  renderer.loadArena(arena);
  const actors = renderer.scene.getObjectByName('actors');
  const state = baseState(arena);
  for (const charId of CHARACTER_IDS) {
    const def = CHARACTER_ART[charId];
    seat(state, 0, { charId, palette: 0, pos: { x: 0, y: 0, z: 0 } });
    draw(renderer, state);
    const source = readCharacter(cache, charId);
    assert.ok(source, `${charId} asset is readable`);
    const meshes = seatMeshes(actors, 0);
    const skins = meshes.filter((mesh) => mesh.isSkinnedMesh === true);
    assert.equal(skins.length, 1, `${charId} has exactly one visible SkinnedMesh`);
    const skin = skins[0];
    assert.equal(skin.name, def.skin);
    assert.equal(skin.userData.type, 'player');
    assert.equal(skin.castShadow, true);
    assert.equal(skin.frustumCulled, false);
    assert.equal(skin.material.vertexColors, true);
    assert.notEqual(skin.geometry, source.skin.geometry, `${charId} geometry is a clone`);
    assert.notEqual(skin.material, source.skin.material, `${charId} material is a clone`);
    assert.notEqual(skin.skeleton, source.skin.skeleton, `${charId} skeleton is a clone`);
    assert.equal(skin.geometry.getAttribute('color').itemSize, 3);
    assert.equal(
      skin.geometry.getAttribute('color').count,
      source.skin.geometry.getAttribute('color').count,
    );
    assert.ok(!meshes.some((mesh) => mesh.name === 'mesh_torso' || mesh.name === 'mesh_head'),
      `${charId} has no V1 mesh`);
    if (def.canopy !== null) {
      assert.equal(meshes.length, 2, 'Dob has skin and canopy only');
      const canopy = meshes.find((mesh) => mesh.name === def.canopy);
      assert.ok(canopy, 'Dob canopy is visible');
      assert.equal(canopy.isMesh, true);
      assert.notEqual(canopy.isSkinnedMesh, true, 'Dob canopy stays a normal Mesh');
      assert.equal(canopy.castShadow, true);
      assert.notEqual(canopy.geometry, source.rigid.geometry);
      assert.notEqual(canopy.material, source.rigid.material);
      assert.notEqual(canopy.material, skin.material, 'Dob canopy has its own material');
      assert.equal(canopy.geometry.getAttribute('color').itemSize, 3);
    } else {
      assert.equal(meshes.length, 1, `${charId} has no rigid mesh`);
    }
    const calls = meshes.reduce((count, mesh) => count + 1 + (mesh.castShadow ? 1 : 0), 0);
    assert.equal(calls, def.canopy === null ? 2 : 4, `${charId} draw and shadow calls`);
  }
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});

test('five palettes paint every mask channel and leave the asset attributes unchanged', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  for (const charId of CHARACTER_IDS) {
    const def = CHARACTER_ART[charId];
    const source = readCharacter(cache, charId);
    assert.ok(source, `${charId} asset is readable`);
    const meshes = [{ role: 'skin', mesh: source.skin }];
    if (def.canopy !== null) meshes.push({ role: 'canopy', mesh: source.rigid });
    for (const { role, mesh } of meshes) {
      const mask = mesh.geometry.getAttribute('color');
      const original = Array.from(mask.array);
      const originalItemSize = mask.itemSize;
      const originalCount = mask.count;
      const red = [];
      const green = [];
      const blue = [];
      const black = [];
      for (let i = 0; i < mask.count; i++) {
        const r = mask.getX(i);
        const g = mask.getY(i);
        const b = mask.getZ(i);
        if (r === 1 && g === 0 && b === 0) red.push(i);
        else if (r === 0 && g === 1 && b === 0) green.push(i);
        else if (r === 0 && g === 0 && b === 1) blue.push(i);
        else if (r === 0 && g === 0 && b === 0) black.push(i);
      }
      assert.ok(red.length > 0, `${charId} ${role} has red mask vertices`);
      assert.ok(green.length > 0, `${charId} ${role} has green mask vertices`);
      if (def.black) assert.ok(black.length > 0, `${charId} ${role} has black mask vertices`);
      else assert.equal(black.length, 0, `${charId} ${role} has no black mask vertices`);
      for (let palette = 0; palette < 5; palette++) {
        const tones = expectedTones(charId, palette);
        const geometry = paintMask(mesh, tones);
        assert.ok(geometry, `${charId} ${role} palette ${palette}`);
        assert.notEqual(geometry, mesh.geometry);
        const color = geometry.getAttribute('color');
        assert.equal(color.itemSize, 3);
        assert.equal(color.count, mask.count);
        assert.ok(color.array instanceof Float32Array);
        const first = new THREE.Color(tones[0]);
        const second = new THREE.Color(tones[1]);
        const third = tones[2] !== undefined
          ? new THREE.Color(tones[2])
          : new THREE.Color(0, 0, 0);
        const check = (indices, tone, label) => {
          for (const i of indices) {
            near(color.getX(i), tone.r, `${charId} ${role} p${palette} ${label} r`);
            near(color.getY(i), tone.g, `${charId} ${role} p${palette} ${label} g`);
            near(color.getZ(i), tone.b, `${charId} ${role} p${palette} ${label} b`);
          }
        };
        check(red, first, 'red tone1');
        check(green, second, 'green tone2');
        check(blue, new THREE.Color(1, 1, 1), 'blue white');
        check(black, third, 'black tone3');
        geometry.dispose();
      }
      assert.equal(mask.itemSize, originalItemSize, `${charId} ${role} mask item size unchanged`);
      assert.equal(mask.count, originalCount, `${charId} ${role} mask count unchanged`);
      assert.deepEqual(
        Array.from(mesh.geometry.getAttribute('color').array),
        original,
        `${charId} ${role} asset mask unchanged`,
      );
    }
  }
  cache.dispose();
});

test('V1 and V2 joints match for all five characters in every player state', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const seconds = secondsOf(101, 0.5);
  for (const charId of CHARACTER_IDS) {
    const palette = 2;
    const model = buildModel(CHARACTERS[charId].spec(palette));
    const v1Materials = {
      painted: new THREE.MeshStandardMaterial({ vertexColors: true }),
      metal: new THREE.MeshStandardMaterial({ vertexColors: true }),
    };
    const v1Rig = createRig(model, v1Materials);
    const source = readCharacter(cache, charId);
    assert.ok(source, `${charId} asset is readable`);
    const tones = expectedTones(charId, palette);
    const geometry = paintMask(source.skin, tones);
    const material = source.skin.material.clone();
    material.vertexColors = true;
    let rigidGeometry = null;
    let rigidMaterial = null;
    if (source.rigid) {
      rigidGeometry = paintMask(source.rigid, tones);
      rigidMaterial = source.rigid.material.clone();
      rigidMaterial.vertexColors = true;
    }
    const v2Rig = createCharacterRig(source, geometry, material, rigidGeometry, rigidMaterial);
    assert.ok(v2Rig, `${charId} V2 rig builds`);
    assert.deepEqual(v2Rig.model.size, {
      x: PROPORTIONS[charId].width,
      y: PROPORTIONS[charId].height,
      z: PROPORTIONS[charId].width,
    }, `${charId} rig model size`);

    const base = seat(baseState(), 0, { charId, palette });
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
        name: 'hurt',
        player: {
          ...base, action: 'idle', invulnTicks: PLAYER.invulnTicks - 1, actionTicks: 2,
        },
      },
      {
        name: 'reduced motion',
        player: { ...base, action: 'stunned', stunTicks: 5 },
        reducedMotion: true,
      },
    ];
    for (const entry of cases) {
      const reducedMotion = entry.reducedMotion === true;
      const pose = solvePose(entry.player, { seconds, reducedMotion, bomb: null });
      applyPose(v1Rig, pose);
      CHARACTERS[charId].tell(v1Rig, pose, reducedMotion);
      applyPose(v2Rig, pose);
      CHARACTERS[charId].tell(v2Rig, pose, reducedMotion);
      for (const name of Object.keys(JOINTS)) {
        const one = v1Rig.joints[name];
        const two = v2Rig.joints[name];
        assert.equal(two.rotation.order, 'YXZ', `${charId} ${entry.name} ${name} order`);
        for (const axis of ['x', 'y', 'z']) {
          near(two.position[axis], one.position[axis],
            `${charId} ${entry.name} ${name} pos ${axis}`, 1e-4);
          near(two.rotation[axis], one.rotation[axis],
            `${charId} ${entry.name} ${name} rot ${axis}`, 1e-4);
          near(two.scale[axis], one.scale[axis],
            `${charId} ${entry.name} ${name} scale ${axis}`, 1e-4);
        }
      }
    }
    v1Rig.model.dispose();
    v1Materials.painted.dispose();
    v1Materials.metal.dispose();
    geometry.dispose();
    material.dispose();
    if (rigidGeometry) rigidGeometry.dispose();
    if (rigidMaterial) rigidMaterial.dispose();
    v2Rig.skeleton.dispose();
  }
  cache.dispose();
});

test('Dob canopy matrixWorld determinant flips negative on stun and positive on idle', async () => {
  const cache = await loadRealAssets();
  const { renderer } = newRenderer(cache);
  const arena = makeArena();
  renderer.loadArena(arena);
  const state = baseState(arena);
  const player = seat(state, 0, {
    charId: 'dob', palette: 0, pos: { x: 0, y: 0, z: 0 }, action: 'idle',
  });
  draw(renderer, state);
  const actors = renderer.scene.getObjectByName('actors');
  const canopy = () => visibleMeshes(
    actors, (node) => node.userData?.id === 0 && node.name === 'SM_Dob_Canopy',
  )[0];
  const first = canopy();
  assert.ok(first);
  assert.notEqual(first.isSkinnedMesh, true);
  renderer.scene.updateMatrixWorld(true);
  assert.ok(first.matrixWorld.determinant() > 0, 'idle canopy faces outward');

  player.action = 'stunned';
  player.stunTicks = 8;
  player.actionTicks = 4;
  draw(renderer, state);
  const stunned = canopy();
  assert.ok(stunned);
  renderer.scene.updateMatrixWorld(true);
  assert.ok(stunned.matrixWorld.determinant() < 0, 'stunned canopy is flipped inside out');

  player.action = 'idle';
  player.stunTicks = 0;
  player.actionTicks = 0;
  draw(renderer, state);
  const idle = canopy();
  assert.ok(idle);
  renderer.scene.updateMatrixWorld(true);
  assert.ok(idle.matrixWorld.determinant() > 0, 'idle canopy flips back');

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});

test('CLEANUP 1: all painted geometries and seat materials are tracked and disposed exactly once', async () => {
  const cache = await loadRealAssets();
  const { renderer } = newRenderer(cache);
  const arena = makeArena();
  renderer.loadArena(arena);
  const actors = renderer.scene.getObjectByName('actors');
  const state = baseState(arena);
  const player = seat(state, 0, {
    charId: 'tuggs', palette: 0, pos: { x: 0, y: 0, z: 0 },
  });
  const painted = new Set();
  const materials = new Set();
  for (const charId of ['tuggs', 'dob']) {
    for (let palette = 0; palette < 5; palette++) {
      player.charId = charId;
      player.palette = palette;
      draw(renderer, state);
      const meshes = seatMeshes(actors, 0);
      const skins = meshes.filter((mesh) => mesh.isSkinnedMesh === true);
      assert.equal(skins.length, 1, `${charId} palette ${palette} draws one skin`);
      painted.add(skins[0].geometry);
      for (const mesh of meshes) materials.add(mesh.material);
      if (charId === 'dob') {
        const canopy = meshes.find((mesh) => mesh.name === 'SM_Dob_Canopy');
        assert.ok(canopy);
        painted.add(canopy.geometry);
      }
    }
  }
  assert.equal(painted.size, 15, 'five Tuggs and ten Dob painted geometries');
  assert.equal(materials.size, 3, 'one Tuggs, one Dob skin and one canopy material for the seat');
  const tuggsSource = readCharacter(cache, 'tuggs');
  const dobSource = readCharacter(cache, 'dob');
  const countOf = (mesh) => mesh.geometry.getAttribute('position').count;
  const countIndices = new Map([
    [countOf(tuggsSource.skin), { label: 'Tuggs', count: 0 }],
    [countOf(dobSource.skin), { label: 'Dob skin', count: 0 }],
    [countOf(dobSource.rigid), { label: 'Dob canopy', count: 0 }],
  ]);
  for (const geometry of painted) {
    const entry = countIndices.get(geometry.getAttribute('position').count);
    assert.ok(entry, 'painted geometry belongs to Tuggs or Dob');
    entry.count += 1;
  }
  for (const { label, count } of countIndices.values()) assert.equal(count, 5, `${label} count`);
  const disposed = new Map();
  for (const geometry of painted) {
    assert.ok(renderer.tracker.geometries.has(geometry), 'painted geometry is owned');
    disposed.set(geometry, 0);
    geometry.addEventListener('dispose', () => {
      disposed.set(geometry, (disposed.get(geometry) ?? 0) + 1);
    });
  }
  const disposedMaterials = new Map();
  for (const material of materials) {
    disposedMaterials.set(material, 0);
    material.addEventListener('dispose', () => {
      disposedMaterials.set(material, disposedMaterials.get(material) + 1);
    });
  }
  renderer.dispose();
  assert.deepEqual([...disposedMaterials.values()], [1, 1, 1],
    'every seat material is disposed exactly once');
  for (const [geometry, count] of disposed) {
    assert.equal(count, 1, 'every painted geometry is disposed exactly once');
    assert.ok(geometry);
  }
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});

test('missing Mox or Dob canopy falls back only that character while null assets match V1', async () => {
  const arena = makeArena();
  const noMoxCache = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'mox'),
  });
  const first = newRenderer(noMoxCache).renderer;
  first.loadArena(arena);
  const state = baseState(arena);
  const order = ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy'];
  order.forEach((charId, id) => {
    seat(state, id, {
      charId,
      palette: id % 5,
      pos: { x: (id % 4 - 1.5) * 4, y: 0, z: Math.floor(id / 4) * 4 },
    });
  });
  draw(first, state);
  const actors = first.scene.getObjectByName('actors');
  order.forEach((charId, id) => {
    const def = artDef(charId);
    const meshes = seatMeshes(actors, id);
    if (charId === 'mox') {
      assert.equal(meshes.filter((mesh) => mesh.isSkinnedMesh === true).length, 0,
        'Mox stays V1 without mox.web.glb');
      assert.ok(meshes.some((mesh) => mesh.name === 'mesh_torso'
        && mesh.userData.type === 'player'));
    } else {
      const skins = meshes.filter((mesh) => mesh.isSkinnedMesh === true);
      assert.equal(skins.length, 1, `${charId} stays V2 beside missing Mox`);
      assert.equal(skins[0].name, def.skin);
      assert.ok(!meshes.some((mesh) => mesh.name === 'mesh_torso' || mesh.name === 'mesh_head'));
      if (def.canopy !== null) {
        assert.ok(meshes.some((mesh) => mesh.name === def.canopy
          && mesh.isSkinnedMesh !== true));
      }
    }
  });
  first.dispose();
  assert.deepEqual(first.tracker.counts(), EMPTY_COUNTS);

  const real = await loadRealAssets();
  real.latch();
  const dobAsset = real.get('dob');
  assert.ok(dobAsset, 'real Dob asset exists');
  const wrapped = wrappedAssets(real, {
    dob: { scene: sceneWithoutCanopy(dobAsset.scene) },
  });
  const second = newRenderer(wrapped).renderer;
  second.loadArena(arena);
  const dobState = baseState(arena);
  seat(dobState, 0, { charId: 'dob', palette: 0, pos: { x: 0, y: 0, z: 0 } });
  seat(dobState, 1, { charId: 'tuggs', palette: 1, pos: { x: 2, y: 0, z: 0 } });
  draw(second, dobState);
  const actors2 = second.scene.getObjectByName('actors');
  const dobMeshes = seatMeshes(actors2, 0);
  assert.equal(dobMeshes.filter((mesh) => mesh.isSkinnedMesh === true).length, 0,
    'Dob without canopy stays V1');
  assert.ok(dobMeshes.some((mesh) => mesh.name === 'mesh_torso'
    && mesh.userData.type === 'player'));
  assert.ok(!dobMeshes.some((mesh) => mesh.name === 'SM_Dob_Canopy'));
  const tuggsMeshes = seatMeshes(actors2, 1);
  assert.equal(tuggsMeshes.filter((mesh) => mesh.isSkinnedMesh === true).length, 1,
    'Tuggs stays V2 beside broken Dob');
  second.dispose();
  assert.deepEqual(second.tracker.counts(), EMPTY_COUNTS);
  real.dispose();

  const plain = fallbackResult(newRenderer(null, { omitAssets: true }).renderer, makeArena());
  assert.equal(plain.skinned, 0);
  assert.equal(plain.v1Torso, true);
  assert.equal(plain.v1Head, true);
  assert.deepEqual(plain.after, EMPTY_COUNTS);
  const nullAssets = fallbackResult(newRenderer(null).renderer, makeArena());
  assert.deepEqual(nullAssets, plain);
});

test('hurt and pump glow reach all Dob V2 materials while other seats stay untouched', async () => {
  const cache = await loadRealAssets();
  const { renderer } = newRenderer(cache);
  const arena = makeArena();
  renderer.loadArena(arena);
  const state = baseState(arena);
  const seat0 = seat(state, 0, {
    charId: 'dob', palette: 0, pos: { x: -2, y: 0, z: 0 }, action: 'idle',
  });
  seat(state, 1, {
    charId: 'tuggs', palette: 1, pos: { x: 2, y: 0, z: 0 }, action: 'idle',
  });
  seat(state, 2, {
    charId: 'dob', palette: 0, pos: { x: 4, y: 0, z: 0 }, action: 'idle',
  });
  draw(renderer, state);
  const actors = renderer.scene.getObjectByName('actors');
  const materialsOf = (id) => [...new Set(seatMeshes(actors, id).map((mesh) => mesh.material))];
  const seat0Materials = materialsOf(0);
  const otherMaterials = [...materialsOf(1), ...materialsOf(2)];
  assert.ok(seat0Materials.length >= 2, 'Dob skin and canopy use separate V2 materials');
  assert.equal(otherMaterials.length, 3, 'Tuggs plus skin and canopy of the second Dob');
  assert.ok(!otherMaterials.some((material) => seat0Materials.includes(material)),
    'no material is shared between seats');
  const snapshot = (materials) => materials.map((material) => ({
    hex: material.emissive.getHex(),
    intensity: material.emissiveIntensity,
  }));
  const otherBaseline = snapshot(otherMaterials);
  assert.ok(seat0Materials.every((material) => material.emissiveIntensity === 0));

  seat0.invulnTicks = PLAYER.invulnTicks;
  draw(renderer, state);
  for (const material of seat0Materials) {
    assert.ok(material.emissiveIntensity > 0, 'hurt glow reaches all Dob V2 materials');
  }
  assert.deepEqual(snapshot(otherMaterials), otherBaseline,
    'hurt on seat 0 leaves the other seats untouched');

  seat0.invulnTicks = 0;
  seat0.carryingId = 1000;
  seat0.pumpTicks = 8;
  seat0.action = 'pump';
  draw(renderer, state);
  for (const material of seat0Materials) {
    assert.ok(material.emissiveIntensity > 0, 'pump glow reaches all Dob V2 materials');
  }
  assert.deepEqual(snapshot(otherMaterials), otherBaseline,
    'pump on seat 0 leaves the other seats untouched');

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});

test('swapping through all six characters keeps one rig per seat and constant tracker counts', async () => {
  const cache = await loadRealAssets();
  const { renderer } = newRenderer(cache);
  const arena = makeArena();
  renderer.loadArena(arena);
  const state = baseState(arena);
  const chars = ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy'];
  for (let id = 0; id < 8; id++) {
    seat(state, id, {
      charId: chars[id % chars.length],
      palette: id % 5,
      pos: {
        x: (id % 4 - 1.5) * 4,
        y: 0,
        z: Math.floor(id / 4) * 4,
      },
    });
  }
  draw(renderer, state);
  const actors = renderer.scene.getObjectByName('actors');
  const rigRootCount = (id) => {
    const group = actors.getObjectByName(`actor:${id}`);
    assert.ok(group);
    return group.children.filter((child) => child.name !== `seatRingGroup:${id}`).length;
  };
  for (let id = 0; id < 8; id++) assert.equal(rigRootCount(id), 1, `seat ${id} starts with one rig`);
  const baseline = { ...renderer.tracker.counts() };
  for (let frame = 0; frame < 300; frame++) {
    const id = frame % 8;
    const player = state.players[id];
    player.charId = chars[(frame + id) % chars.length];
    player.palette = (frame + id * 3) % 5;
    player.actionTicks = frame;
    draw(renderer, state, { dtMs: 16 });
    assert.equal(rigRootCount(id), 1, `seat ${id} keeps one rig root on frame ${frame}`);
    assert.deepEqual(
      renderer.tracker.counts(), baseline, `tracker counts constant on frame ${frame}`,
    );
  }
  for (let id = 0; id < 8; id++) assert.equal(rigRootCount(id), 1, `seat ${id} ends with one rig`);
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});

test('all V2 characters stay in the Mossgear budget and beat V1 calls', async () => {
  const arena = getArena('mossgear');
  const bots = Array.from({ length: 8 }, () => 'bot');
  const slotsFor = (ids) => createSlots(bots, 'hard')
    .map((slot, id) => ({ ...slot, charId: ids[id % ids.length], palette: id % 5 }));
  const cases = [
    {
      name: 'eight Dobs',
      slots: slotsFor(['dob']),
    },
    {
      name: 'six mixed',
      slots: slotsFor(['tuggs', 'dob', 'pipla', 'mox', 'fenn', 'gildy']),
    },
  ];
  for (const entry of cases) {
    const config = {
      seed: 1,
      arena,
      slots: entry.slots,
      rules: breakingRules(),
      boss: null,
    };
    const v1 = measureMatch(config, null, 200);
    const cache = await loadRealAssets();
    const v2 = measureMatch(config, cache, 200);
    assert.ok(v2.worstCalls <= 200, `${entry.name}: V2 calls ${v2.worstCalls} over 200`);
    assert.ok(
      v2.worstTriangles <= 300000,
      `${entry.name}: V2 triangles ${v2.worstTriangles} over 300000`,
    );
    assert.ok(
      v2.worstCalls < v1.worstCalls,
      `${entry.name}: V2 calls ${v2.worstCalls} should be fewer than V1 calls ${v1.worstCalls}`,
    );
  }
});
