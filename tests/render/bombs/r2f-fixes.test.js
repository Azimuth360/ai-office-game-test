// R2F regression checks: smooth bomb glow phase, hitstop frame accounting,
// chain tether restarts between rounds and the light-free bomb view.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BOMB, BOMB_MINI } from '../../../src/contracts/constants.js';
import { THEMES } from '../../../src/art/themes.js';
import {
  bombGlow, fuseHeat, fullFuseTicks, glowRate, glowTuning,
} from '../../../src/art/bombs.js';
import { HITSTOP_MS, createHitstop } from '../../../src/render/hitstop.js';
import { createVfx } from '../../../src/art/vfx.js';
import { createBombsView } from '../../../src/render/views/bombs.js';
import {
  box, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';

const FRAME_MS = 1000 / 60;
const SIZES = [
  { variant: 'mini', tier: 1 },
  { variant: 'standard', tier: 1 },
  { variant: 'standard', tier: 2 },
  { variant: 'standard', tier: 3 },
];

function upwardCrossings(values) {
  let count = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i - 1] < 0.5 && values[i] >= 0.5) count += 1;
  }
  return count;
}

test('bomb glow phase is the integral of the rate, stays smooth and speeds up over the fuse', () => {
  for (const { variant, tier } of SIZES) {
    const full = fullFuseTicks(variant);
    const tuning = glowTuning(variant, tier);
    // One helper exposes both coefficients, and glowRate uses them.
    assert.ok(Number.isFinite(tuning.base));
    assert.ok(Number.isFinite(tuning.k));
    assert.equal(glowRate(variant, tier, 0), tuning.base);
    assert.equal(glowRate(variant, tier, 1), tuning.base + tuning.k);

    for (const startSeconds of [0, 60, 600]) {
      const startMs = startSeconds * 1000;
      let prev = null;
      const values = [];
      for (let frame = 0; frame <= full; frame++) {
        const fuseTicks = full - frame;
        const glow = bombGlow(variant, tier, fuseTicks, startMs + frame * FRAME_MS);
        if (prev !== null) {
          const delta = Math.abs(glow - prev);
          assert.ok(delta <= 0.45, `${variant} tier ${tier} at ${startSeconds}s frame ${frame} jumped ${delta}`);
        }
        values.push(glow);
        prev = glow;
      }
      const third = Math.floor(full / 3);
      const first = upwardCrossings(values.slice(0, third));
      const last = upwardCrossings(values.slice(full - third + 1));
      assert.ok(last > first, `${variant} tier ${tier} at ${startSeconds}s: last third ${last} <= first ${first}`);
      assert.ok(last > 0, `${variant} tier ${tier} at ${startSeconds}s pulses in the last third`);
    }

    // A frozen fuse has heat 0 and still pulses at the constant base rate.
    assert.equal(fuseHeat(variant, tier, full), 0);
    for (let i = 0; i <= 60; i++) {
      const timeMs = 12345 + i * FRAME_MS;
      const expected = 0.5 + 0.5 * Math.sin(2 * Math.PI * tuning.base * (timeMs / 1000));
      assert.ok(Math.abs(bombGlow(variant, tier, full, timeMs) - expected) < 1e-12);
    }
  }
});

test('hitstop freezes at least 50 ms but less than one frame more at 30, 60 and 144 fps', () => {
  const tier3 = {
    type: 'blast', tick: 1, blastId: 1, bombId: 1, propId: null, ownerId: 0,
    pos: { x: 0, y: 0.5, z: 0 }, radius: 4.75, shockwaveRadius: 7, tier: 3,
    variant: 'standard', chainId: 1, chainIndex: 1, multiplier: 1,
  };
  for (const fps of [30, 60, 144]) {
    const dt = 1000 / fps;
    const hitstop = createHitstop();
    let frozen = 0;
    for (let frame = 0; frame < Math.ceil(500 / dt); frame++) {
      // Exactly the app order: advance reads the scale, then update, then events.
      const scale = hitstop.getTimeScale();
      if (scale === 0) frozen += dt;
      hitstop.update(dt);
      hitstop.handleEvents(frame === 0 ? [tier3] : []);
    }
    assert.ok(frozen >= HITSTOP_MS, `${fps} fps froze ${frozen} ms`);
    assert.ok(frozen < HITSTOP_MS + dt, `${fps} fps froze ${frozen} ms, frame is ${dt} ms`);
  }
});

test('a new round restarts chain 1 at link 1 and never draws a line from the old chain', () => {
  const vfx = createVfx();
  const blast = (chainIndex, x) => ({
    blastId: chainIndex, x, y: 0.5, z: 0, radius: 2.25,
    variant: 'standard', tier: 1, chainId: 1, chainIndex,
  });
  const tetherLines = () => {
    const positions = vfx.tetherLine.geometry.attributes.position.array;
    const count = vfx.counts().tethers;
    const lines = [];
    for (let i = 0; i < count; i++) {
      const at = i * 6;
      lines.push([
        positions[at], positions[at + 1], positions[at + 2],
        positions[at + 3], positions[at + 4], positions[at + 5],
      ]);
    }
    return lines;
  };

  // Round one: link 1 starts the track, links 2 and 3 add lines.
  const first = [0, 1, 2];
  for (let i = 0; i < first.length; i++) {
    vfx.spawnBlast(blast(i + 1, first[i]), null);
    vfx.sync();
    assert.equal(vfx.counts().tethers, i, `first chain link ${i + 1} tether count`);
  }
  assert.deepEqual(tetherLines(), [
    [0, 0.5, 0, 1, 0.5, 0],
    [1, 0.5, 0, 2, 0.5, 0],
  ]);

  // Three seconds pass (the old tethers expire), then round two reuses chain 1.
  vfx.update(3000);
  assert.equal(vfx.counts().tethers, 0, 'old tethers expired');

  const second = [100, 200, 300, 400];
  const expectedLines = [];
  for (let i = 0; i < second.length; i++) {
    vfx.spawnBlast(blast(i + 1, second[i]), null);
    vfx.sync();
    assert.equal(vfx.counts().tethers, i, `second chain link ${i + 1} tether count`);
    if (i > 0) {
      expectedLines.push([
        second[i - 1], 0.5, 0, second[i], 0.5, 0,
      ]);
    }
    assert.deepEqual(tetherLines(), expectedLines, `second chain lines after link ${i + 1}`);
  }

  vfx.dispose();
});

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

function partMesh(root, key, part) {
  let found = null;
  root.traverse((node) => {
    if (node.isInstancedMesh && node.userData.size === key && node.userData.part === part) found = node;
  });
  return found;
}

test('the bomb view has no lights and the remote light part shows only on remote bombs', () => {
  const arena = flatArena();
  const state = makeState(makeConfig(arena));
  const sizes = [
    ['mini', 'mini', 1],
    ['tier1', 'standard', 1],
    ['tier2', 'standard', 2],
    ['tier3', 'standard', 3],
  ];
  state.bombs = [];
  let id = 1;
  for (let i = 0; i < sizes.length; i++) {
    const [key, variant, tier] = sizes[i];
    state.bombs.push(bombOf(id++, variant, tier, -16 + i * 4, -2, { remote: true }));
    state.bombs.push(bombOf(id++, variant, tier, -15 + i * 4, 2, { remote: false }));
  }

  const context = makeViewContext();
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  view.update({
    prev: null, curr: state, alpha: 1, events: [], dtMs: 16,
    zoom: 0.5, pixelsPerMetreAt: () => 20,
  });

  let lightCount = 0;
  view.root.traverse((node) => {
    if (node.isLight === true || node instanceof THREE.Light) lightCount += 1;
  });
  assert.equal(lightCount, 0, 'no THREE.Light anywhere in the view');
  assert.equal(view.root.children.some((node) => node.name === 'bombRemoteLights'), false);

  for (const [key] of sizes) {
    const body = partMesh(view.root, key, 'body');
    const light = partMesh(view.root, key, 'light');
    assert.ok(body && light);
    assert.equal(body.count, 2, `${key} draws both local and remote bombs`);
    assert.equal(light.count, 1, `${key} light part draws only the remote bomb`);
    assert.equal(light.visible, true);
    assert.equal(light.userData.remoteOnly, true);
  }

  // With only local bombs every light part mesh disappears.
  state.bombs = state.bombs.map((bomb) => ({ ...bomb, remote: false }));
  view.update({
    prev: null, curr: state, alpha: 1, events: [], dtMs: 16,
    zoom: 0.5, pixelsPerMetreAt: () => 20,
  });
  for (const [key] of sizes) {
    assert.equal(partMesh(view.root, key, 'body').count, 2);
    assert.equal(partMesh(view.root, key, 'light').count, 0, `${key} light hidden for local bombs`);
    assert.equal(partMesh(view.root, key, 'light').visible, false);
  }

  view.dispose();
  context.dispose();
});

test('bomb view dispose calls dispose() on every InstancedMesh it owns', () => {
  const arena = flatArena();
  const state = makeState(makeConfig(arena));
  state.bombs = [bombOf(1, 'standard', 3, 0, 0)];
  const context = makeViewContext();
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.graybox);
  view.update({
    prev: null, curr: state, alpha: 1, events: [], dtMs: 16,
    zoom: 0.5, pixelsPerMetreAt: () => 20,
  });
  const instanced = [];
  view.root.traverse((node) => { if (node.isInstancedMesh) instanced.push(node); });
  assert.ok(instanced.length > 0);
  const disposed = [];
  for (const mesh of instanced) mesh.addEventListener('dispose', () => disposed.push(mesh));
  view.dispose();
  assert.equal(disposed.length, instanced.length, 'every InstancedMesh disposed once');
  for (const mesh of instanced) assert.ok(disposed.includes(mesh));
  context.dispose();
});
