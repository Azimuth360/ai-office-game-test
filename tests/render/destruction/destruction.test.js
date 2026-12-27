import test from 'node:test';
import assert from 'node:assert/strict';

import { DEBRIS, PROPS } from '../../../src/contracts/constants.js';
import { solidBoxAt } from '../../../src/contracts/types.js';
import { COVER_LOOK } from '../../../src/art/cover.js';
import {
  DEBRIS_SEEDS, debrisFade,
} from '../../../src/art/debris.js';
import { THEMES } from '../../../src/art/themes.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import {
  box, cloneState, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import {
  collectVisible, findMeshes, lookSignature, solidState,
} from './utils.js';

const THEME = THEMES.graybox;

function makeView(arena) {
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  view.load(arena, THEME);
  return { context, view };
}

function arenaWithSolids(solids) {
  return makeArena({ solids, crates: [], props: [] });
}

function singleSolidArena(def) {
  const base = makeArena();
  return makeArena({
    solids: [...base.solids.filter((solid) => !solid.destructible), def],
    crates: [],
    props: [],
  });
}

function destructibleMeshes(root) {
  return collectVisible(root).filter((mesh) => mesh.userData?.part === 'destructibleSolid');
}

function setSolidState(state, id, stage, over = {}) {
  state.solids = state.solids.map((solid) => (
    solid.id === id ? solidState(id, stage, over) : solid
  ));
}

test('each cover stage gives a different set of meshes or materials ignoring colour', () => {
  const pillar = box(50, 'pillar', [-1, 0, -1], [1, 2.5, 1], true, { coverClass: 'heavy' });
  const bridge = box(60, 'bridge', [-5, 1, 4], [-1, 1.3, 6], true, { coverClass: 'light' });
  for (const def of [pillar, bridge]) {
    const arena = singleSolidArena(def);
    const config = makeConfig(arena);
    const { context, view } = makeView(arena);
    const signatures = new Map();
    for (const stage of ['intact', 'cracked', 'warning', 'toppled', 'gone']) {
      const state = makeState(config);
      state.tick = 200;
      const over = stage === 'toppled'
        ? { toppleDir: '+x', ticks: 0 }
        : stage === 'warning' ? { toppleDir: null, ticks: 0 } : {};
      setSolidState(state, def.id, stage, over);
      view.update({ prev: cloneState(state), curr: state, alpha: 0, events: [], dtMs: 0 });
      const meshes = collectVisible(view.root).filter((mesh) => mesh.userData?.type !== 'cosmetic');
      signatures.set(stage, lookSignature(meshes));
    }
    assert.equal(new Set(signatures.values()).size, 5, `${def.kind} stages all differ`);
    assert.equal(signatures.get('gone').length, 0, `${def.kind} gone shows nothing`);
    view.dispose();
    context.dispose();
  }
});

test('cracked solids are askew with cracks and a missing corner; heavy cover has bands', () => {
  const heavy = box(70, 'pillar', [2, 0, 2], [4, 2.5, 4], true, { coverClass: 'heavy' });
  const light = box(71, 'bridge', [-5, 1, 5], [-1, 1.3, 7], true, { coverClass: 'light' });
  const arena = arenaWithSolids([heavy, light]);
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);

  const intact = makeState(config);
  intact.tick = 10;
  view.update({ prev: cloneState(intact), curr: intact, alpha: 0, events: [], dtMs: 0 });
  const heavyIntact = view.root.getObjectByName(`destructible:${heavy.id}`);
  const lightIntact = view.root.getObjectByName(`destructible:${light.id}`);
  assert.equal(heavyIntact.userData.heavy, true);
  assert.equal(lightIntact.userData.heavy, false);
  const bands = view.root.children.find((node) => node.userData?.batch === 'heavyBands');
  assert.ok(bands && bands.visible && bands.count === 2, 'heavy solid wears two metal bands');
  const intactGeometry = heavyIntact.geometry;

  const cracked = makeState(config);
  cracked.tick = 11;
  setSolidState(cracked, heavy.id, 'cracked');
  setSolidState(cracked, light.id, 'cracked');
  view.update({ prev: cloneState(cracked), curr: cracked, alpha: 0, events: [], dtMs: 0 });
  assert.ok(Math.abs(Math.abs(heavyIntact.rotation.z) - (Math.PI / 180) * COVER_LOOK.askewDegrees) < 1e-9);
  assert.equal(heavyIntact.userData.stage, 'cracked');
  const heavyCrack = heavyIntact.children.find((child) => child.userData?.part === 'solidCrack');
  assert.ok(heavyCrack && heavyCrack.visible, 'cracked pillar shows dark cracks');
  assert.notEqual(heavyIntact.geometry, intactGeometry, 'non-slatted cracked cover loses a corner shape');
  const lightCrack = lightIntact.children.find((child) => child.userData?.part === 'solidCrack');
  const lightChip = lightIntact.children.find((child) => child.userData?.part === 'solidChip');
  assert.ok(lightCrack && lightCrack.visible, 'cracked bridge shows cracks');
  assert.ok(lightChip && lightChip.visible, 'cracked slatted cover shows a corner chip');
  assert.equal(lightIntact.geometry.userData.slatted, true);
  assert.equal(lightIntact.material.userData.slatted, true);

  const toppled = makeState(config);
  toppled.tick = 12;
  setSolidState(toppled, heavy.id, 'toppled', { toppleDir: '+x' });
  view.update({ prev: cloneState(toppled), curr: toppled, alpha: 0, events: [], dtMs: 0 });
  assert.equal(heavyIntact.userData.toppled, true);
  const target = solidBoxAt(heavy, { stage: 'toppled', toppleDir: '+x' });
  assert.ok(Math.abs(heavyIntact.position.x - (target.min.x + target.max.x) / 2) < 1e-9);
  assert.ok(Math.abs(heavyIntact.position.y - (target.min.y + target.max.y) / 2) < 1e-9);
  assert.ok(Math.abs(heavyIntact.scale.x - (target.max.x - target.min.x)) < 1e-9);
  assert.ok(Math.abs(heavyIntact.scale.y - (target.max.y - target.min.y)) < 1e-9);
  assert.ok(Math.abs(heavyIntact.scale.z - (target.max.z - target.min.z)) < 1e-9);
  assert.equal(heavyIntact.rotation.x, 0);
  assert.equal(heavyIntact.rotation.z, 0);
  view.dispose();
  context.dispose();
});

test('warning shakes at 8 Hz by 0.05 m, sags bridges 0.06 m, shows outline and chevrons', () => {
  const bridge = box(80, 'bridge', [-6, 1, 5], [-1, 1.3, 7], true, { coverClass: 'light' });
  const arena = singleSolidArena(bridge);
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);
  const state = makeState(config);
  state.tick = 120;
  setSolidState(state, bridge.id, 'warning', { toppleDir: null });
  const mesh = view.root.getObjectByName(`destructible:${bridge.id}`);
  const cx = (bridge.min.x + bridge.max.x) / 2;
  const cy = (bridge.min.y + bridge.max.y) / 2;
  const cz = (bridge.min.z + bridge.max.z) / 2;

  view.update({ prev: cloneState(state), curr: state, alpha: 0, events: [], dtMs: 0 });
  const firstX = mesh.position.x - cx;
  const firstZ = mesh.position.z - cz;
  assert.ok(Math.abs(mesh.position.y - (cy - COVER_LOOK.bridgeSag)) < 1e-9, 'bridge sags 0.06 m');
  assert.ok(Math.abs(Math.hypot(firstX, firstZ) - COVER_LOOK.shakeAmplitude) < 1e-9, 'shake is 0.05 m');
  assert.equal(mesh.userData.stage, 'warning');
  const outline = mesh.children.find((child) => child.userData?.part === 'solidOutline');
  assert.ok(outline && outline.visible, 'warning shows an outline');
  const chevrons = view.root.children.find((node) => node.userData?.batch === 'warningChevrons');
  assert.ok(chevrons && chevrons.visible && chevrons.count >= 2, 'warning shows top chevrons');
  const outlineMaterial = outline.material;
  const opacityAtStart = outlineMaterial.opacity;

  // 8 Hz: the same phase 0.125 s later, the opposite phase 0.0625 s later.
  const later = cloneState(state);
  later.tick = 127;
  view.update({ prev: cloneState(later), curr: later, alpha: 0.5, events: [], dtMs: 0 });
  assert.ok(Math.abs((mesh.position.x - cx) - firstX) < 1e-8);
  assert.ok(Math.abs((mesh.position.z - cz) - firstZ) < 1e-8);
  const half = cloneState(state);
  half.tick = 123;
  view.update({ prev: cloneState(half), curr: half, alpha: 0.75, events: [], dtMs: 0 });
  assert.ok(Math.abs((mesh.position.z - cz) + firstZ) < 1e-8, 'half a period flips the shake');
  assert.notEqual(outlineMaterial.opacity, opacityAtStart, 'outline pulses');

  view.setReducedMotion(true);
  view.update({ prev: cloneState(state), curr: state, alpha: 0, events: [], dtMs: 0 });
  assert.ok(Math.abs(mesh.position.x - cx) < 1e-12, 'no shake in reduced motion');
  assert.ok(Math.abs(mesh.position.z - cz) < 1e-12);
  assert.ok(Math.abs(mesh.position.y - (cy - COVER_LOOK.bridgeSag)) < 1e-9, 'sag stays');
  assert.ok(outline.visible && chevrons.visible && chevrons.count >= 2, 'outline and pattern stay');
  const staticOpacity = outlineMaterial.opacity;
  const later3 = cloneState(state);
  later3.tick = 130;
  view.update({ prev: cloneState(later3), curr: later3, alpha: 0, events: [], dtMs: 0 });
  assert.equal(outlineMaterial.opacity, staticOpacity, 'outline does not flash in reduced motion');
  view.dispose();
  context.dispose();
});

test('each prop status gives a different set of meshes or materials ignoring colour', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);
  const signatures = new Map();
  for (const status of ['armed', 'primed', 'spent']) {
    const state = makeState(config);
    state.tick = 30;
    state.props = state.props.map((prop) => ({ ...prop, status }));
    view.update({ prev: cloneState(state), curr: state, alpha: 0, events: [], dtMs: 0 });
    const meshes = collectVisible(view.root)
      .filter((mesh) => mesh.userData?.type === 'prop' || mesh.userData?.type === 'propRing');
    signatures.set(status, lookSignature(meshes));
    for (const prop of state.props) {
      const mesh = view.root.getObjectByName(`prop:${prop.id}`);
      assert.equal(mesh.visible, status !== 'spent', `prop ${prop.id} ${status} visible`);
      if (status !== 'spent') {
        const expectedScale = status === 'primed' ? 1.18 : 1;
        assert.ok(Math.abs(mesh.scale.x - expectedScale) < 1e-9, 'status scale');
        assert.ok(mesh.material.name.includes(status), 'status material');
      }
      const ring = view.root.getObjectByName(`propTriggerRing:${prop.id}`);
      if (prop.kind === 'mine') {
        assert.ok(ring, 'mine has trigger ring mesh');
        assert.equal(ring.visible, status === 'primed', 'mine ring only while primed');
        if (status === 'primed') {
          assert.equal(ring.userData.triggerRadius, PROPS.mine.triggerRadius);
          assert.equal(ring.geometry.name, 'propMineTriggerRing');
        }
      }
    }
  }
  assert.equal(new Set(signatures.values()).size, 3, 'armed, primed and spent all differ');
  assert.equal(signatures.get('spent').length, 0, 'spent props show nothing');

  // Primed props flash unless reduced motion freezes the glow at 1.18 scale.
  const primed = makeState(config);
  primed.tick = 40;
  primed.props = primed.props.map((prop) => ({ ...prop, status: 'primed' }));
  view.setReducedMotion(false);
  view.update({ prev: cloneState(primed), curr: primed, alpha: 0, events: [], dtMs: 0 });
  const barrel = view.root.getObjectByName(`prop:${primed.props.find((p) => p.kind === 'barrel').id}`);
  const glowA = barrel.material.emissiveIntensity;
  const laterTick = cloneState(primed);
  laterTick.tick = 44;
  view.update({ prev: cloneState(laterTick), curr: laterTick, alpha: 0, events: [], dtMs: 0 });
  const glowB = barrel.material.emissiveIntensity;
  assert.notEqual(glowA, glowB, 'primed material flashes');
  assert.ok(Math.abs(barrel.scale.x - 1.18) < 1e-9);
  view.setReducedMotion(true);
  view.update({ prev: cloneState(primed), curr: primed, alpha: 0, events: [], dtMs: 0 });
  const stillA = barrel.material.emissiveIntensity;
  view.update({ prev: cloneState(laterTick), curr: laterTick, alpha: 0, events: [], dtMs: 0 });
  assert.equal(barrel.material.emissiveIntensity, stillA, 'no flash in reduced motion');
  assert.ok(Math.abs(barrel.scale.x - 1.18) < 1e-9);
  view.dispose();
  context.dispose();
});

test('barrel, crystal and mine have PROPS sizes and clearly different silhouettes', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);
  const state = makeState(config);
  view.update({ prev: cloneState(state), curr: state, alpha: 0, events: [], dtMs: 0 });
  const sizes = {};
  for (const prop of state.props) {
    const mesh = view.root.getObjectByName(`prop:${prop.id}`);
    mesh.geometry.computeBoundingBox();
    const bbox = mesh.geometry.boundingBox;
    const spec = PROPS[prop.kind];
    const height = (bbox.max.y - bbox.min.y) * mesh.scale.y;
    const width = (bbox.max.x - bbox.min.x) * mesh.scale.x;
    assert.ok(Math.abs(height - spec.height) < 0.06, `${prop.kind} height`);
    assert.ok(width <= spec.radius * 2.12 + 1e-6, `${prop.kind} width`);
    sizes[prop.kind] = { height, width, name: mesh.geometry.name };
  }
  assert.equal(new Set(Object.values(sizes).map((s) => s.name)).size, 3);
  assert.ok(sizes.barrel.height > sizes.crystal.height && sizes.crystal.height > sizes.mine.height);
  assert.ok(sizes.mine.width > sizes.mine.height * 3, 'mine is a flat disc');
  view.dispose();
  context.dispose();
});

test('damaged crates crack and lose a corner; broken crates throw 6 cosmetic shards that shrink', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);
  const crateId = arena.crates[0].id;

  const damaged = makeState(config);
  damaged.tick = 60;
  damaged.crates = damaged.crates.map((crate) => (
    crate.id === crateId ? { ...crate, hp: Math.max(0, crate.hp - 1) } : crate
  ));
  view.update({ prev: cloneState(damaged), curr: damaged, alpha: 0, events: [], dtMs: 0 });
  const mesh = view.root.getObjectByName(`crate:${crateId}`);
  assert.ok(mesh.visible);
  assert.equal(mesh.geometry.name, 'coverNotched', 'missing corner shape');
  const crack = mesh.children.find((child) => child.userData?.part === 'crateCrack');
  assert.ok(crack && crack.visible, 'crack is visible');
  assert.equal(mesh.userData.damaged, true);

  const broken = cloneState(damaged);
  broken.tick = 61;
  broken.crates = broken.crates.map((crate) => (
    crate.id === crateId ? { ...crate, alive: false, hp: 0 } : crate
  ));
  view.update({ prev: cloneState(damaged), curr: broken, alpha: 0, events: [], dtMs: 0 });
  assert.equal(mesh.visible, false, 'broken crate hides its mesh');
  let shards = findMeshes(view.root, (m) => m.userData?.type === 'cosmetic'
    && m.userData?.effect === 'crateShard');
  assert.equal(shards.length, 6, '6 cosmetic crate shards');
  for (const shard of shards) {
    assert.equal(shard.material.name, 'destructionCrate', 'crate texture fits the shards');
    assert.ok(shard.geometry.name.startsWith('shard:'), 'shards use the fracture library');
  }
  view.update({ prev: cloneState(broken), curr: broken, alpha: 0, events: [], dtMs: 800 });
  shards = findMeshes(view.root, (m) => m.userData?.type === 'cosmetic'
    && m.userData?.effect === 'crateShard');
  assert.equal(shards.length, 0, 'shards shrink to zero within 0.8 s');
  view.dispose();
  context.dispose();
});

test('gone solids hide, throw their shards from the cosmetic pool and shrink in 0.8 s', () => {
  const pillar = box(90, 'pillar', [-1, 0, -1], [1, 2.5, 1], true, { coverClass: 'light' });
  const arena = singleSolidArena(pillar);
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);
  const intact = makeState(config);
  intact.tick = 100;
  const gone = cloneState(intact);
  gone.tick = 101;
  setSolidState(gone, pillar.id, 'gone');

  view.update({ prev: cloneState(intact), curr: intact, alpha: 0, events: [], dtMs: 0 });
  const mesh = view.root.getObjectByName(`destructible:${pillar.id}`);
  assert.ok(mesh.visible);
  view.update({ prev: cloneState(intact), curr: gone, alpha: 0, events: [], dtMs: 0 });
  assert.equal(mesh.visible, false);
  assert.equal(mesh.userData.stage, 'gone');
  assert.equal(mesh.userData.box, null);
  let shards = findMeshes(view.root, (m) => m.userData?.type === 'cosmetic'
    && m.userData?.effect === 'solidShard');
  assert.ok(shards.length >= 4 && shards.length <= 8, 'solid throws its 4 to 8 shards');
  const initialScale = shards[0].scale.x;
  view.update({ prev: cloneState(gone), curr: gone, alpha: 0, events: [], dtMs: 400 });
  shards = findMeshes(view.root, (m) => m.userData?.type === 'cosmetic'
    && m.userData?.effect === 'solidShard');
  assert.ok(shards.length > 0 && shards[0].scale.x < initialScale * 0.6, 'shrinks at 0.4 s');
  view.update({ prev: cloneState(gone), curr: gone, alpha: 0, events: [], dtMs: 500 });
  shards = findMeshes(view.root, (m) => m.userData?.type === 'cosmetic'
    && m.userData?.effect === 'solidShard');
  assert.equal(shards.length, 0, 'gone shards gone by 0.8 s');
  view.dispose();
  context.dispose();
});

test('dust spawns once when warning changes to toppled', () => {
  const pillar = box(91, 'pillar', [-1, 0, -1], [1, 2.5, 1], true, { coverClass: 'light' });
  const arena = singleSolidArena(pillar);
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);
  const warning = makeState(config);
  warning.tick = 200;
  setSolidState(warning, pillar.id, 'warning', { toppleDir: '+x', ticks: 0 });
  const toppled = cloneState(warning);
  toppled.tick = 201;
  setSolidState(toppled, pillar.id, 'toppled', { toppleDir: '+x', ticks: 0 });

  view.update({ prev: cloneState(warning), curr: warning, alpha: 0, events: [], dtMs: 0 });
  assert.equal(findMeshes(view.root, (m) => m.userData?.effect === 'dust').length, 0);
  view.update({ prev: cloneState(warning), curr: toppled, alpha: 0, events: [], dtMs: 0 });
  let dust = findMeshes(view.root, (m) => m.userData?.type === 'cosmetic'
    && m.userData?.effect === 'dust');
  assert.ok(dust.length > 0, 'dust appears on the transition');
  const count = dust.length;
  view.update({ prev: cloneState(toppled), curr: toppled, alpha: 0, events: [], dtMs: 0 });
  dust = findMeshes(view.root, (m) => m.userData?.type === 'cosmetic'
    && m.userData?.effect === 'dust');
  assert.equal(dust.length, count, 'dust is not spawned again');
  view.update({ prev: cloneState(toppled), curr: toppled, alpha: 0, events: [], dtMs: 800 });
  dust = findMeshes(view.root, (m) => m.userData?.type === 'cosmetic'
    && m.userData?.effect === 'dust');
  assert.equal(dust.length, 0, 'dust finishes');
  view.dispose();
  context.dispose();
});

function maxVertexRadius(geometry) {
  const position = geometry.getAttribute('position');
  let max = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    max = Math.max(max, Math.hypot(x, y, z));
  }
  return max;
}

test('debris uses one shard set per kind, interpolates, fades by ttl and keeps deterministic rotation', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);
  const state = makeState(config);
  state.tick = 300;
  state.debris = [
    { id: 5000, kind: 'crateShard', pos: { x: 1, y: 2, z: 3 }, vel: { x: 0, y: 0, z: 0 }, ttl: 100, grounded: false },
    { id: 5001, kind: 'stoneChunk', pos: { x: -2, y: 1, z: 4 }, vel: { x: 0, y: 0, z: 0 }, ttl: 60, grounded: true },
    { id: 5002, kind: 'bridgePlank', pos: { x: 5, y: 0.5, z: -3 }, vel: { x: 0, y: 0, z: 0 }, ttl: 30, grounded: true },
    { id: 5003, kind: 'propScrap', pos: { x: -4, y: 3, z: -5 }, vel: { x: 0, y: 0, z: 0 }, ttl: 15, grounded: false },
  ];
  view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 0 });
  const pool = view.root.children.filter((node) => node.userData?.type === 'debris');
  assert.equal(pool.length, DEBRIS.cap, '48 debris meshes in the pool');
  const visible = pool.filter((mesh) => mesh.visible);
  assert.equal(visible.length, 4);
  assert.equal(context.tracker.pooledActive(), 4, 'pooled count tracks active debris');

  for (const debris of state.debris) {
    const mesh = visible.find((node) => node.userData.id === debris.id);
    assert.ok(mesh, `debris ${debris.id} drawn`);
    assert.equal(mesh.userData.kind, debris.kind);
    const expectedIndex = debris.id % 6;
    const expectedName = `shard:${DEBRIS_SEEDS[debris.kind]}:${expectedIndex}`;
    assert.equal(mesh.geometry.name, expectedName, 'set[id % length] of the kind set');
    const radius = maxVertexRadius(mesh.geometry);
    const fade = debrisFade(debris.ttl);
    const expectedScale = (DEBRIS.radius / radius) * fade;
    assert.ok(Math.abs(mesh.scale.x - expectedScale) < 1e-5, `${debris.kind} scale = radius/shard.radius`);
  }

  // Last 30 ttl ticks shrink linearly.
  const fading = cloneState(state);
  fading.debris[2].ttl = 15;
  view.update({ prev: null, curr: fading, alpha: 1, events: [], dtMs: 0 });
  const plank = view.root.children.find((node) => node.userData?.type === 'debris'
    && node.userData.id === 5002);
  const fullGeometryRadius = maxVertexRadius(plank.geometry);
  assert.ok(Math.abs(plank.scale.x - (DEBRIS.radius / fullGeometryRadius) * 0.5) < 1e-5);
  const ended = cloneState(state);
  ended.debris[2].ttl = 0;
  view.update({ prev: null, curr: ended, alpha: 1, events: [], dtMs: 0 });
  assert.equal(plank.visible, false, 'ttl 0 is fully shrunk away');

  // Interpolation: alpha 0.5 lands halfway between prev and curr.
  const before = cloneState(state);
  before.debris[0].pos = { x: 0, y: 2, z: 3 };
  const after = cloneState(before);
  after.debris[0].pos = { x: 1, y: 2, z: 3 };
  view.update({ prev: before, curr: after, alpha: 0.5, events: [], dtMs: 0 });
  const moving = view.root.children.find((node) => node.userData?.type === 'debris'
    && node.userData.id === 5000);
  assert.ok(Math.abs(moving.position.x - 0.5) < 1e-6, 'interpolateList midpoint');

  // Rotation depends only on id and position, so reload gives the same pose.
  const stable = makeState(config);
  stable.tick = 301;
  stable.debris = [{
    id: 7777, kind: 'stoneChunk', pos: { x: 1.25, y: 0.5, z: -2.5 },
    vel: { x: 0, y: 0, z: 0 }, ttl: 90, grounded: false,
  }];
  view.update({ prev: null, curr: stable, alpha: 1, events: [], dtMs: 0 });
  const first = view.root.children.find((node) => node.userData?.type === 'debris' && node.userData.id === 7777);
  const rotationA = first.rotation.toArray();
  const positionA = first.position.toArray();
  view.load(arena, THEME);
  view.update({ prev: null, curr: stable, alpha: 1, events: [], dtMs: 0 });
  const second = view.root.children.find((node) => node.userData?.type === 'debris' && node.userData.id === 7777);
  assert.deepEqual(second.rotation.toArray(), rotationA, 'rotation stable after rebuild');
  assert.deepEqual(second.position.toArray(), positionA, 'position stable after rebuild');
  view.dispose();
  context.dispose();
});

test('five rounds of load and update: at most 48 debris meshes, no count growth, zero after dispose', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  let baseline = null;
  for (let round = 0; round < 5; round++) {
    view.load(arena, THEME);
    const state = makeState(config);
    state.tick = 400 + round;
    state.debris = Array.from({ length: DEBRIS.cap }, (_, i) => ({
      id: 8000 + round * 100 + i,
      kind: ['crateShard', 'stoneChunk', 'bridgePlank', 'propScrap'][i % 4],
      pos: { x: -10 + (i % 10), y: 1 + (i % 3), z: -8 + Math.floor(i / 10) },
      vel: { x: 0, y: 0, z: 0 },
      ttl: 30 + round * 10 + (i % 20),
      grounded: i % 2 === 0,
    }));
    view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
    const debrisMeshes = view.root.children.filter((node) => node.userData?.type === 'debris');
    assert.ok(debrisMeshes.length <= 48, `round ${round} has at most 48 debris meshes`);
    assert.equal(debrisMeshes.length, 48);
    const counts = context.tracker.counts();
    if (baseline === null) baseline = counts;
    else assert.deepEqual(counts, baseline, `round ${round} did not grow resources`);
    assert.ok(counts.geometries > 0 && counts.materials > 0 && counts.textures > 0);

    // A second state change inside the same load also allocates nothing.
    const next = cloneState(state);
    next.tick += 1;
    next.debris[0].ttl = 5;
    next.solids = next.solids.map((solid) => (
      solid.id === arena.solids.find((def) => def.destructible)?.id
        ? solidState(solid.id, 'gone')
        : solid
    ));
    view.update({ prev: state, curr: next, alpha: 0.5, events: [], dtMs: 16 });
    assert.deepEqual(context.tracker.counts(), baseline, `round ${round} update allocated`);
  }
  view.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.equal(context.tracker.pooledActive(), 0);
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('update never creates geometry, even across every destruction transition', () => {
  const pillar = box(110, 'pillar', [-1, 0, -1], [1, 2.5, 1], true, { coverClass: 'heavy' });
  const bridge = box(111, 'bridge', [-6, 1, 5], [-1, 1.3, 7], true, { coverClass: 'light' });
  const arena = makeArena({
    solids: [...makeArena().solids.filter((s) => !s.destructible), pillar, bridge],
  });
  const config = makeConfig(arena);
  const { context, view } = makeView(arena);
  const tracker = context.tracker;
  const known = new Set(tracker.geometries);
  const baseCounts = tracker.counts();

  const sequence = [];
  const intact = makeState(config);
  intact.tick = 500;
  sequence.push(intact);
  for (const stage of ['cracked', 'warning', 'toppled', 'gone']) {
    const next = cloneState(intact);
    next.tick += 1;
    setSolidState(next, pillar.id, stage, stage === 'toppled' || stage === 'warning'
      ? { toppleDir: '+' + (stage === 'toppled' ? 'x' : 'z'), ticks: 5 }
      : {});
    setSolidState(next, bridge.id, stage === 'gone' ? 'warning' : stage, stage === 'toppled'
      ? { toppleDir: '+z' }
      : stage === 'warning' || stage === 'gone' ? { toppleDir: null, ticks: 3 } : {});
    next.props = next.props.map((prop, index) => ({
      ...prop, status: index === 0 ? 'primed' : 'spent',
    }));
    next.crates = next.crates.map((crate) => ({
      ...crate,
      hp: Math.max(0, crate.hp - 1),
      alive: stage !== 'gone',
    }));
    next.debris = [
      { id: 9000 + sequence.length, kind: ['crateShard', 'stoneChunk', 'bridgePlank', 'propScrap'][sequence.length % 4],
        pos: { x: 0, y: 1, z: 0 }, vel: { x: 0, y: 0, z: 0 }, ttl: 20, grounded: false },
    ];
    sequence.push(next);
  }
  let previous = null;
  for (const state of sequence) {
    view.update({ prev: previous, curr: state, alpha: 0.5, events: [], dtMs: 16 });
    previous = state;
    assert.deepEqual(tracker.counts(), baseCounts, 'tracker counts stay fixed during updates');
    for (const mesh of collectVisible(view.root)) {
      assert.ok(known.has(mesh.geometry), `mesh ${mesh.name} uses a load-time geometry`);
    }
  }
  view.dispose();
  context.dispose();
});
