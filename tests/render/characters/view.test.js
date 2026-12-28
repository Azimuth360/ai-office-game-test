// Actor-view checks: characters, seat rings, perks, resources and draw calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BOMB, PLAYER } from '../../../src/contracts/constants.js';
import { getArena } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { buildModel } from '../../../src/art/characters/rig.js';
import { CHARACTERS } from '../../../src/art/characters/index.js';
import { createActorsView, perkReady } from '../../../src/render/views/actors.js';
import { createRenderer } from '../../../src/render/index.js';
import {
  cloneState, makeArena, makeConfig, makeRichState, makeViewContext,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { TOTAL_DRAW_CALL_LIMIT, countTotalCalls } from '../helpers/draw-calls.js';

const CHARS = Object.keys(CHARACTERS);

/** A rich state with bombs removed and eight configurable slots. */
function baseState(arena = makeArena()) {
  const state = makeRichState(makeConfig(arena));
  state.bombs = [];
  state.blasts = [];
  for (const player of state.players) {
    player.active = false;
    player.alive = false;
    player.kind = 'off';
    player.carryingId = null;
    player.pumpTicks = 0;
    player.perkCharges = 0;
    player.perkCooldown = 0;
    player.action = 'idle';
    player.stunTicks = 0;
    player.invulnTicks = 0;
    player.overchargeTicks = 0;
    player.pos = { x: (player.id % 4 - 1.5) * 4, y: 0, z: Math.floor(player.id / 4) * 4 - 2 };
    player.facing = { x: 0, z: 1 };
  }
  return state;
}

/** Makes one seat active, alive and human with the given fields. */
function seat(state, id, over = {}) {
  const player = state.players[id];
  Object.assign(player, {
    active: true, alive: true, kind: 'human', charId: CHARS[id % CHARS.length],
    palette: 0, pos: { x: (id % 4 - 1.5) * 4, y: 0, z: 0 }, facing: { x: 0, z: 1 },
  }, over);
  return player;
}

/** Runs one view update with a single state frame. */
function draw(view, state, extra = {}) {
  view.update({ prev: null, curr: state, alpha: 1, zoom: 0.5, ...extra });
}

/** Collects meshes matching a predicate from the view root. */
function meshes(root, predicate) {
  const found = [];
  root.traverse((node) => { if (node.isMesh && predicate(node)) found.push(node); });
  return found;
}

const ringOf = (view, seatNumber) => meshes(
  view.root,
  (mesh) => mesh.userData.type === 'seatRing' && mesh.userData.seat === seatNumber,
)[0];

/** Minimum radial distance of every vertex from the Y axis. */
function innerRadius(geometry) {
  const position = geometry.getAttribute('position');
  let least = Infinity;
  for (let i = 0; i < position.count; i++) {
    least = Math.min(least, Math.hypot(position.getX(i), position.getZ(i)));
  }
  return least;
}

const geometryShape = (geometry) => Array.from(geometry.getAttribute('position').array);
const geometryColors = (geometry) => Array.from(geometry.getAttribute('color').array);

test('seat rings are one merged mesh each, distinct by seat and kind, with the true body radius', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = makeArena();
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);

  const state = baseState();
  for (let id = 0; id < 8; id++) seat(state, id, { kind: 'human' });
  draw(view, state);

  const human = new Map();
  for (let id = 0; id < 8; id++) {
    const ring = ringOf(view, id + 1);
    assert.ok(ring, `seat ${id + 1} has a ring`);
    assert.equal(ring.userData.type, 'seatRing');
    assert.equal(ring.castShadow, false);
    const radius = innerRadius(ring.geometry);
    assert.ok(Math.abs(radius - PLAYER.radius) < 1e-6, `seat ${id + 1} inner edge ${radius}`);
    human.set(id + 1, ring.geometry);
    const position = ring.geometry.getAttribute('position');
    let maxZ = -Infinity;
    for (let i = 0; i < position.count; i++) maxZ = Math.max(maxZ, position.getZ(i));
    assert.ok(maxZ > PLAYER.radius + 0.05, `seat ${id + 1} digit lies on +Z`);
  }
  assert.equal(new Set(human.values()).size, 8, 'all eight seat rings are distinct');

  for (let id = 0; id < 8; id++) state.players[id].kind = 'bot';
  draw(view, state);
  const bot = new Map();
  for (let id = 0; id < 8; id++) {
    const ring = ringOf(view, id + 1);
    assert.equal(ring.userData.kind, 'bot');
    bot.set(id + 1, ring.geometry);
    assert.notEqual(bot.get(id + 1), human.get(id + 1), `seat ${id + 1} human and bot differ`);
    assert.ok(Math.abs(innerRadius(ring.geometry) - PLAYER.radius) < 1e-6);
  }
  assert.equal(new Set(bot.values()).size, 8, 'all eight bot rings are distinct');

  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('body meshes are the only player-type casters and both seat materials carry the rim settings', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = makeArena();
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);
  const state = baseState();
  seat(state, 0, { charId: 'tuggs', palette: 0, invulnTicks: PLAYER.invulnTicks - 1 });
  draw(view, state);

  const group = view.root.children.find((node) => node.name === 'actor:0');
  assert.ok(group, 'actor group exists');
  assert.deepEqual(group.userData, { type: 'actor', id: 0, playerId: 0, seat: 1 });

  const casters = [];
  const others = [];
  group.traverse((node) => {
    if (!node.isMesh) return;
    if (node.userData.type === 'player') casters.push(node);
    else others.push(node);
  });
  assert.deepEqual(casters.map((mesh) => mesh.name).sort(), ['mesh_head', 'mesh_torso']);
  for (const mesh of casters) {
    assert.equal(mesh.castShadow, true);
    assert.equal(mesh.userData.id, 0);
    assert.equal(mesh.userData.playerId, 0);
    assert.equal(mesh.userData.seat, 1);
  }
  assert.ok(others.length > 0);
  for (const mesh of others) {
    assert.notEqual(mesh.userData.type, 'player');
    assert.equal(mesh.castShadow, false);
  }

  const torso = casters.find((mesh) => mesh.name === 'mesh_torso');
  const torsoMetal = meshes(group, (mesh) => mesh.name === 'mesh_torso_metal')[0];
  assert.ok(torsoMetal);
  for (const [mesh, roughness, metalness] of [
    [torso, 0.5, 0.08], [torsoMetal, 0.4, 0.35],
  ]) {
    const material = mesh.material;
    assert.ok(material.isMeshStandardMaterial);
    assert.equal(material.color.getHexString(), 'ffffff');
    assert.equal(material.vertexColors, true);
    assert.equal(material.roughness, roughness);
    assert.equal(material.metalness, metalness);
    assert.match(material.customProgramCacheKey(), /^rim\|/);
  }
  assert.notEqual(torso.material, torsoMetal.material);

  // Fresh hurt sets the hit glow on both seat materials; going idle clears it.
  assert.ok(torso.material.emissiveIntensity > 0);
  assert.ok(torsoMetal.material.emissiveIntensity > 0);
  assert.equal(torso.material.emissive.getHexString(), 'ffffff');
  state.players[0].invulnTicks = 0;
  draw(view, state);
  assert.equal(torso.material.emissiveIntensity, 0);
  assert.equal(torsoMetal.material.emissiveIntensity, 0);

  view.dispose();
  context.dispose();
});

test('inactive seats hide, knocked-out actors leave the graph, and shadows follow living actors', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = makeArena();
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);
  const state = baseState();
  seat(state, 0, { active: false, alive: true });
  seat(state, 1, { active: true, alive: false });
  seat(state, 2, { active: true, alive: true });

  const projected = [];
  const original = context.shadows.project;
  context.shadows.project = (...args) => {
    projected.push(args[0]);
    return original.apply(context.shadows, args);
  };

  const before = JSON.stringify(state);
  draw(view, state);
  assert.equal(JSON.stringify(state), before, 'update must not mutate curr');

  const actor0 = view.root.children.find((node) => node.name === 'actor:0');
  const actor1 = view.root.children.find((node) => node.name === 'actor:1');
  const actor2 = view.root.children.find((node) => node.name === 'actor:2');
  assert.ok(actor0 && actor0.visible === false, 'inactive seat stays in the group but hidden');
  assert.equal(actor1, undefined, 'knocked-out actor leaves the scene graph');
  assert.ok(actor2 && actor2.visible === true);
  assert.ok(projected.includes('player:2'));
  assert.ok(!projected.includes('player:0') && !projected.includes('player:1'));

  view.dispose();
  context.dispose();
});

test('every perk checks both sides of its limit', () => {
  const base = {
    charId: 'tuggs', carryingId: null, pumpTicks: 0, perkCharges: 0, perkCooldown: 0, action: 'idle',
  };
  assert.equal(perkReady({ ...base, charId: 'tuggs', perkCharges: 0 }), false);
  assert.equal(perkReady({ ...base, charId: 'tuggs', perkCharges: 1 }), true);

  assert.equal(perkReady({ ...base, charId: 'dob', perkCooldown: 1 }), false);
  assert.equal(perkReady({ ...base, charId: 'dob', perkCooldown: 0 }), true);

  assert.equal(perkReady({ ...base, charId: 'pipla', carryingId: 1, pumpTicks: BOMB.pumpTicks[2] - 1 }), false);
  assert.equal(perkReady({ ...base, charId: 'pipla', carryingId: 1, pumpTicks: BOMB.pumpTicks[2] }), true);
  assert.equal(perkReady({ ...base, charId: 'pipla', carryingId: null, pumpTicks: BOMB.pumpTicks[2] }), false);

  assert.equal(perkReady({ ...base, charId: 'fenn', carryingId: 1, pumpTicks: 0 }), true);
  assert.equal(perkReady({ ...base, charId: 'fenn', carryingId: 1, pumpTicks: BOMB.pumpTicks[1] - 1 }), true);
  assert.equal(perkReady({ ...base, charId: 'fenn', carryingId: 1, pumpTicks: BOMB.pumpTicks[1] }), false);
  assert.equal(perkReady({ ...base, charId: 'fenn', carryingId: null, pumpTicks: 0 }), false);

  assert.equal(perkReady({ ...base, charId: 'gildy', carryingId: 1, pumpTicks: BOMB.pumpTicks[1] - 1 }), false);
  assert.equal(perkReady({ ...base, charId: 'gildy', carryingId: 1, pumpTicks: BOMB.pumpTicks[1] }), true);
  assert.equal(perkReady({ ...base, charId: 'gildy', carryingId: 1, pumpTicks: BOMB.pumpTicks[2] - 1 }), true);
  assert.equal(perkReady({ ...base, charId: 'gildy', carryingId: 1, pumpTicks: BOMB.pumpTicks[2] }), false);
  assert.equal(perkReady({ ...base, charId: 'gildy', carryingId: null, pumpTicks: BOMB.pumpTicks[1] }), false);

  assert.equal(perkReady({ ...base, charId: 'mox', action: 'idle' }), true);
  assert.equal(perkReady({ ...base, charId: 'mox', action: 'run' }), true);
  assert.equal(perkReady({ ...base, charId: 'mox', action: 'stunned' }), false);
  assert.equal(perkReady({ ...base, charId: 'nobody', perkCharges: 1 }), false);
});

test('a player on a conveyor gets the ring on top of the belt, elsewhere it lies on the floor', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = getArena('mossgear');
  const belt = arena.hazards.find((hazard) => hazard.kind === 'conveyor');
  view.load(arena, THEMES.mossgear);
  const middle = { x: (belt.min.x + belt.max.x) / 2, y: belt.min.y, z: (belt.min.z + belt.max.z) / 2 };
  const state = baseState();
  seat(state, 0, { pos: { ...middle } }); // feet on the floor under the belt's top
  seat(state, 1, { pos: { ...middle, y: 3 } }); // on the bridge above the belt
  seat(state, 2, { pos: { x: belt.max.x + 6, y: 0, z: middle.z } });
  draw(view, state);
  const heights = [1, 2, 3].map((n) => {
    const ring = ringOf(view, n);
    ring.updateWorldMatrix(true, false);
    return new THREE.Vector3().setFromMatrixPosition(ring.matrixWorld).y;
  });
  assert.ok(heights[0] > belt.max.y && heights[0] < belt.max.y + 0.05, `ring at ${heights[0]}`);
  assert.ok(Math.abs(heights[1] - 3.02) < 1e-6);
  assert.ok(Math.abs(heights[2] - 0.02) < 1e-6);
  view.dispose();
  context.dispose();
});

test('a small four-pointed star appears on the ring -Z side exactly when the perk is ready', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = makeArena();
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);
  const state = baseState();
  const ready = {
    tuggs: { perkCharges: 1 },
    pipla: { carryingId: 5, pumpTicks: BOMB.pumpTicks[2] },
    mox: { action: 'idle' },
    dob: { perkCooldown: 0 },
    fenn: { carryingId: 5, pumpTicks: 0 },
    gildy: { carryingId: 5, pumpTicks: BOMB.pumpTicks[1] },
  };
  const unready = {
    tuggs: { perkCharges: 0 },
    pipla: { carryingId: null, pumpTicks: 0 },
    mox: { action: 'stunned', stunTicks: 40 },
    dob: { perkCooldown: 20 },
    fenn: { carryingId: null, pumpTicks: 0 },
    gildy: { carryingId: 5, pumpTicks: BOMB.pumpTicks[2] },
  };
  for (let id = 0; id < 6; id++) {
    const charId = CHARS[id];
    seat(state, id, { charId, ...ready[charId] });
  }
  draw(view, state);
  const stars = meshes(view.root, (mesh) => mesh.userData.type === 'seatRingPerk');
  assert.equal(stars.length, 8);
  for (let id = 0; id < 6; id++) {
    const star = stars.find((mesh) => mesh.userData.seat === id + 1);
    assert.ok(star.visible, `${CHARS[id]} star is visible`);
    assert.ok(star.position.z < 0, 'star sits on the -Z side');
  }
  const activeStars = stars.filter((mesh) => mesh.visible);
  assert.equal(activeStars.length, 6);

  for (const id of [6, 7]) {
    const charId = CHARS[id];
    seat(state, id, { charId, ...unready[charId] });
  }
  for (let id = 0; id < 6; id++) {
    const charId = CHARS[id];
    Object.assign(state.players[id], unready[charId]);
  }
  draw(view, state);
  assert.equal(stars.filter((mesh) => mesh.visible).length, 0);

  view.dispose();
  context.dispose();
});

test('stunned actors show exactly three cogs on the crown joint', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = makeArena();
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);
  const state = baseState();
  seat(state, 0, { charId: 'pipla', action: 'idle' });
  draw(view, state);
  const group = view.root.children.find((node) => node.name === 'actor:0');
  assert.equal(meshes(group, (mesh) => mesh.userData.type === 'stunCog').length, 3);
  assert.equal(meshes(group, (mesh) => mesh.userData.type === 'stunCog' && mesh.visible).length, 0);

  state.players[0].action = 'stunned';
  state.players[0].stunTicks = 40;
  draw(view, state);
  const crown = [];
  group.traverse((node) => { if (node.name === 'pivot_fx_crown') crown.push(node); });
  assert.equal(crown.length, 1);
  const cogs = crown[0].children.filter((node) => node.isMesh && node.userData.type === 'stunCog');
  assert.equal(cogs.length, 3);
  assert.equal(cogs.filter((mesh) => mesh.visible).length, 3);
  for (const cog of cogs) assert.equal(cog.castShadow, false);

  state.players[0].action = 'idle';
  state.players[0].stunTicks = 0;
  draw(view, state);
  assert.equal(cogs.filter((mesh) => mesh.visible).length, 0);

  view.dispose();
  context.dispose();
});

test('swapping charId, palette and unknown ids reuses shared resources and leaves one rig', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = makeArena();
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);
  const state = baseState();
  seat(state, 0, { charId: 'tuggs', palette: 0 });

  const expected = (charId, palette) => buildModel(CHARACTERS[charId].spec(palette));
  const torsoOf = () => {
    const group = view.root.children.find((node) => node.name === 'actor:0');
    assert.ok(group, 'actor:0 is in the scene');
    assert.equal(group.children.filter((child) => child.parent === group).length, 2,
      'one ring group and one rig root');
    return meshes(group, (mesh) => mesh.name === 'mesh_torso')[0];
  };

  draw(view, state);
  const warm = context.tracker.counts();
  const tuggs0 = expected('tuggs', 0);
  const torso0 = torsoOf();
  assert.deepEqual(geometryShape(torso0.geometry), geometryShape(tuggs0.meshes.find((m) => m.name === 'mesh_torso').geometry));

  state.players[0].charId = 'fenn';
  state.players[0].palette = 3; // reward palette 3
  draw(view, state);
  const fenn3 = expected('fenn', 3);
  const torsoFenn3 = torsoOf();
  const fenn3Geometry = fenn3.meshes.find((m) => m.name === 'mesh_torso').geometry;
  assert.deepEqual(geometryShape(torsoFenn3.geometry), geometryShape(fenn3Geometry));
  assert.deepEqual(geometryColors(torsoFenn3.geometry), geometryColors(fenn3Geometry));
  assert.notDeepEqual(geometryShape(torsoFenn3.geometry), geometryShape(torso0.geometry));

  state.players[0].palette = 2; // reward palette 2
  draw(view, state);
  const fenn2 = expected('fenn', 2);
  const torsoFenn2 = torsoOf();
  const fenn2Geometry = fenn2.meshes.find((m) => m.name === 'mesh_torso').geometry;
  assert.deepEqual(geometryShape(torsoFenn2.geometry), geometryShape(fenn2Geometry));
  assert.deepEqual(geometryColors(torsoFenn2.geometry), geometryColors(fenn2Geometry));
  assert.notDeepEqual(geometryColors(torsoFenn2.geometry), geometryColors(torsoFenn3.geometry));

  state.players[0].palette = 7; // folds modulo two -> palette 1
  draw(view, state);
  const fenn1 = expected('fenn', 1);
  const torsoFenn1 = torsoOf();
  const fenn1Geometry = fenn1.meshes.find((m) => m.name === 'mesh_torso').geometry;
  assert.deepEqual(geometryShape(torsoFenn1.geometry), geometryShape(fenn1Geometry));
  assert.deepEqual(geometryColors(torsoFenn1.geometry), geometryColors(fenn1Geometry));

  state.players[0].palette = 6; // folds modulo two -> palette 0
  draw(view, state);
  const fenn0 = expected('fenn', 0);
  const torsoFenn0 = torsoOf();
  const fenn0Geometry = fenn0.meshes.find((m) => m.name === 'mesh_torso').geometry;
  assert.deepEqual(geometryShape(torsoFenn0.geometry), geometryShape(fenn0Geometry));
  assert.deepEqual(geometryColors(torsoFenn0.geometry), geometryColors(fenn0Geometry));

  state.players[0].charId = 'nobody';
  state.players[0].palette = 0;
  draw(view, state);
  const torsoUnknown = torsoOf();
  assert.deepEqual(geometryShape(torsoUnknown.geometry), geometryShape(torso0.geometry));
  assert.deepEqual(geometryColors(torsoUnknown.geometry), geometryColors(torso0.geometry));

  assert.deepEqual(context.tracker.counts(), warm, 'swapping builds no geometry or material');
  for (const model of [tuggs0, fenn3, fenn2, fenn1, fenn0]) model.dispose();
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('300 frames of movement, actions, perks and swaps create no new geometry or material', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = makeArena();
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);
  let state = baseState();
  for (let id = 0; id < 4; id++) seat(state, id, { charId: CHARS[id], kind: id < 2 ? 'human' : 'bot' });
  draw(view, state);
  const warm = context.tracker.counts();

  for (let frame = 0; frame < 300; frame++) {
    const next = cloneState(state);
    next.tick += 1;
    for (let id = 0; id < 4; id++) {
      const player = next.players[id];
      player.pos = {
        x: player.pos.x + Math.sin((frame + id) * 0.2) * 0.08,
        y: 0,
        z: player.pos.z + Math.cos((frame + id * 2) * 0.17) * 0.08,
      };
      player.facing = { x: Math.sin(frame * 0.07 + id), z: Math.cos(frame * 0.07 + id) };
      player.action = frame % 17 === 0 ? 'stunned' : frame % 5 === 0 ? 'pump' : frame % 2 === 0 ? 'idle' : 'run';
      player.vel = { x: Math.sin(frame * 0.07 + id) * 4, y: 0, z: Math.cos(frame * 0.07 + id) * 4 };
      player.stunTicks = player.action === 'stunned' ? 30 : 0;
      player.carryingId = frame % 3 === 0 ? 1 : null;
      player.pumpTicks = frame % 80;
      player.perkCharges = frame % 23 === 0 ? 1 : 0;
      player.perkCooldown = frame % 19 === 0 ? 0 : 10;
      if (frame % 40 === 0) player.charId = CHARS[(frame / 40 + id) % CHARS.length];
      if (frame % 29 === 0) player.palette += 1;
    }
    state = next;
    draw(view, state);
    assert.deepEqual(context.tracker.counts(), warm, `resources changed on frame ${frame}`);
  }

  view.dispose();
  view.dispose();
  assert.equal(view.root.children.length, 0);
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('four actors fit in 60 calls and Mossgear stays under the total budget', () => {
  const context = makeViewContext();
  const view = createActorsView(context.ctx);
  const arena = makeArena();
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);
  const state = baseState();
  seat(state, 0, { charId: 'tuggs', action: 'stunned', stunTicks: 40, perkCharges: 1 });
  seat(state, 1, { charId: 'pipla', action: 'stunned', stunTicks: 40, carryingId: 5, pumpTicks: 75 });
  seat(state, 2, { charId: 'dob', action: 'stunned', stunTicks: 40, perkCooldown: 0 });
  seat(state, 3, { charId: 'gildy', action: 'stunned', stunTicks: 40, carryingId: 5, pumpTicks: 30 });
  draw(view, state);
  const actorCalls = countTotalCalls(view.root);
  assert.ok(actorCalls <= 60, `four actors use ${actorCalls} calls`);
  view.dispose();
  context.dispose();

  const moss = getArena('mossgear');
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(moss);
  renderer.resize(1280, 720, 1);
  const renderState = makeRichState(makeConfig(moss));
  renderState.blasts = [];
  for (let id = 0; id < renderState.players.length; id++) {
    const player = renderState.players[id];
    player.active = id < 4;
    player.alive = id < 4;
    player.kind = id < 2 ? 'human' : 'bot';
    player.action = 'idle';
    player.carryingId = null;
    player.pumpTicks = 0;
    player.stunTicks = 0;
    player.invulnTicks = 0;
  }
  renderer.render({ prev: null, curr: renderState, alpha: 1, events: [], dtMs: 16 });
  const total = countTotalCalls(renderer.scene);
  assert.ok(total <= TOTAL_DRAW_CALL_LIMIT, `Mossgear with four actors uses ${total} calls`);
  renderer.dispose();
});
