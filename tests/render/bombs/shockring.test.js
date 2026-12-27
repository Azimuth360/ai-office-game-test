// Protected Opus pack test. A floor ring must never lie about the blast.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BLAST, BOMB, BOMB_MINI, ENUMS, GRAYBOX_ARENA, PLAYER } from '../../../src/contracts/constants.js';
import { shockwaveRadiusFor } from '../../../src/contracts/battle-rules.js';
import { liveSolidBoxes, rampHeightAt } from '../../../src/contracts/types.js';
import { EXPAND_MS, blastGrowth } from '../../../src/art/shaders/plasma.js';
import {
  RING_LOOKS, createRingBatch, floorsOf, ringLook, ringReach, sweepAlpha,
} from '../../../src/art/shaders/shockring.js';

const near = (got, want, message, slack = 1e-5) => assert.ok(Math.abs(got - want) < slack, `${message}: ${got} is not ${want}`);
const v = (x, y, z) => ({ x, y, z });
const box = (min, max, kind = 'floor') => ({ kind, min: v(...min), max: v(...max) });
const SIZES = [['mini', 1], ['standard', 1], ['standard', 2], ['standard', 3]];
const radiusOf = (variant, tier) => (variant === 'mini' ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1]);
const danger = (extra = {}) => ({ x: 0, y: 0.4, z: 0, radius: 3, variant: 'standard', tier: 1, heat: 0, pulse: 1, turn: 0, ...extra });
const shock = (extra = {}) => ({
  x: 0, y: 0.4, z: 0, radius: 3, shockwaveRadius: 4.5, variant: 'standard', tier: 2, chainIndex: 1, ageMs: 0, ...extra,
});
const read = (batch, i) => {
  const a = batch.mesh.geometry.attributes;
  const four = (n) => [a[n].getX(i), a[n].getY(i), a[n].getZ(i), a[n].getW(i)];
  return {
    rect: four('aRect'), plane: four('aPlane').slice(0, 3), sphere: four('aSphere'), color: four('aColor'),
    core: four('aCore'), stroke: four('aStroke'), fill: four('aFill'),
  };
};
const draw = (batch, floors, kind, record) => {
  batch.begin();
  const patches = batch[kind](floors, record);
  batch.end();
  assert.equal(patches, batch.count);
  return Array.from({ length: patches }, (_, i) => read(batch, i));
};
const FLAT = floorsOf([box([-20, -1, -20], [20, 0, 20])]);

test('reach across a floor is the sim rule: nearest point of a standing body', () => {
  const steps = 4000;
  for (const radius of [1.4, 2.25, 4.75]) {
    for (let floorY = -8; floorY <= 6; floorY += 0.37) {
      const centreY = 0.5;
      const reach = ringReach(radius, centreY, floorY);
      // Brute force over points up the middle of the body.
      let best = 0;
      for (let i = 0; i <= steps; i++) {
        const dy = floorY + PLAYER.height * i / steps - centreY;
        if (Math.abs(dy) < radius) best = Math.max(best, Math.sqrt(radius * radius - dy * dy));
      }
      near(reach, best, `radius ${radius}, floor ${floorY.toFixed(2)}`, 0.05);
      assert.ok(reach <= radius);
    }
    assert.equal(ringReach(radius, 0.5, 0), radius, 'on the same floor it is the full radius');
    assert.equal(ringReach(radius, 0.5, 0.5 + radius), 0);
  }
});

test('floors: every walkable box and ramp, but no wall or pillar tops', () => {
  const floors = floorsOf([
    box([0, -1, 0], [4, 0, 4]), box([0, 0, 0], [1, 2, 1], 'wall'), box([2, 0, 2], [3, 2, 3], 'pillar'),
    box([4, 0, 0], [6, 1.5, 4], 'bridge'), box([6, 0, 0], [7, 1, 4], 'crumble'),
    { min: v(0, 0, 0), max: v(3, 0.6, 1) }, // a toppled pillar, as solidBoxAt returns it
  ]);
  assert.deepEqual(floors.map((f) => f.y0), [0, 1.5, 1, 0.6]);
  for (const f of floors) assert.deepEqual([f.slopeX, f.slopeZ, f.lowY, f.highY], [0, 0, f.y0, f.y0]);
});

test('a ramp has the height the contracts say, in all four directions', () => {
  for (const rise of ENUMS.RampRise) {
    const ramp = { id: 1, min: v(-3, 1, 5), max: v(2, 2.5, 9), rise };
    const [f] = floorsOf([], [ramp]);
    for (const x of [-3, -1.2, 0.7, 2]) {
      for (const z of [5, 6.1, 8.8, 9]) near(f.y0 + f.slopeX * x + f.slopeZ * z, rampHeightAt(ramp, x, z), `${rise} at ${x}, ${z}`);
    }
    assert.deepEqual([f.lowY, f.highY], [1, 2.5]);
  }
});

test('danger rings use the bomb blastRadius unchanged, and sizes differ in more than colour', () => {
  const batch = createRingBatch();
  const seen = new Set();
  for (const [variant, tier] of SIZES) {
    for (const radius of [radiusOf(variant, tier), 3.1234]) {
      const [ring] = draw(batch, FLAT, 'addDanger', danger({ variant, tier, radius }));
      assert.equal(ring.sphere[3], Math.fround(radius));
      const [width, core, cue] = ring.stroke;
      near(width, ringLook(variant, tier).width, 'stroke');
      if (tier === 3) near(core, BLAST.coreFraction * radius, 'two-heart zone');
      else assert.equal(core, 0);
      if (tier >= 2) near(cue, shockwaveRadiusFor(variant, tier, radius), 'shockwave ring');
      else assert.equal(cue, 0);
      assert.equal(ring.fill[2] > 0, tier === 3, 'only Tier 3 is dashed');
      assert.equal(ring.fill[2] % 1, 0, 'whole dashes, or the circle shows a seam');
    }
    const { width, core, cueAlpha, dashed } = ringLook(variant, tier);
    seen.add([width, core > 0, cueAlpha > 0, dashed].join());
  }
  assert.equal(seen.size, 4);
  for (let i = 1; i < 4; i++) {
    assert.ok(RING_LOOKS[i].width > RING_LOOKS[i - 1].width);
    assert.ok(RING_LOOKS[i].sweepWidth > RING_LOOKS[i - 1].sweepWidth);
    assert.ok(RING_LOOKS[i].lifeMs > RING_LOOKS[i - 1].lifeMs);
  }
});

test('a ring grows more opaque towards the blast and is always visible', () => {
  const batch = createRingBatch();
  let last = 0;
  for (const heat of [-1, 0, 0.25, 0.5, 0.75, 1, 9]) {
    const [ring] = draw(batch, FLAT, 'addDanger', danger({ heat }));
    assert.ok(ring.color[3] >= 0.5 && ring.color[3] <= 1 && ring.color[3] >= last);
    last = ring.color[3];
  }
  assert.equal(last, 1);
  const alpha = (pulse) => draw(batch, FLAT, 'addDanger', danger({ tier: 3, pulse }))[0].core[3];
  assert.ok(alpha(0) > 0.3 && alpha(1) > alpha(0));
});

test('blast rings stop at exactly the event radius and shockwaveRadius, then fade out', () => {
  const batch = createRingBatch();
  for (const [variant, tier] of SIZES) {
    const { lifeMs } = ringLook(variant, tier);
    assert.ok(lifeMs > EXPAND_MS + 100);
    const record = shock({ variant, tier, radius: 3.21, shockwaveRadius: 5.43 });
    for (const ageMs of [0, 60, EXPAND_MS, lifeMs - 1]) {
      const [ring] = draw(batch, FLAT, 'addShock', { ...record, ageMs });
      near(ring.sphere[3], 3.21 * blastGrowth(ageMs), 'radius');
      if (tier >= 2) near(ring.stroke[2], 5.43 * blastGrowth(ageMs), 'shockwave');
      near(ring.color[3], sweepAlpha(ageMs, lifeMs), 'opacity');
    }
    for (const ageMs of [lifeMs, 1e6, -1, NaN]) assert.equal(draw(batch, FLAT, 'addShock', { ...record, ageMs }).length, 0);
  }
  assert.equal(sweepAlpha(0, 400), 1);
  assert.equal(sweepAlpha(EXPAND_MS, 400), 1, 'full strength when it reaches the radius');
  assert.equal(sweepAlpha(400, 400), 0);
  const colors = [1, 3, 5].map((chainIndex) => draw(batch, FLAT, 'addShock', shock({ chainIndex }))[0].color.slice(0, 3).join());
  assert.equal(new Set(colors).size, 3, 'long chains change colour');
});

test('patches cover every floor the ring reaches, at the right height, and nothing else', () => {
  const boxes = [
    box([-18, -1, -14], [8, 0, 14]), box([8, 0, -14], [18, 1.5, 4]), box([8, -3, 4], [18, -2, 14]), box([12, 4, -14], [18, 9, 14]),
  ];
  const ramp = { id: 1, min: v(4, 0, -12), max: v(8, 1.5, -8), rise: '+x' };
  const floors = floorsOf(boxes, [ramp]);
  const batch = createRingBatch();
  for (const [x, z] of [[7, -3], [6, -9], [8, 4], [-17.5, 13.5], [0, 0], [12.2, 1]]) {
    for (const [variant, tier] of SIZES) {
      const radius = radiusOf(variant, tier);
      const record = danger({ x, z, variant, tier, radius });
      const rings = draw(batch, floors, 'addDanger', record);
      for (const { rect, plane, sphere } of rings) {
        assert.deepEqual(sphere, [x, 0.4, z, radius].map(Math.fround), 'every patch knows the same blast');
        assert.ok(floors.some((f) => rect[0] >= f.minX - 1e-5 && rect[1] >= f.minZ - 1e-5 && rect[2] <= f.maxX + 1e-5
          && rect[3] <= f.maxZ + 1e-5 && Math.fround(f.y0) === plane[0]), 'a patch never leaves its floor');
      }
      // Walk over all floors: wherever the blast reaches a standing player, there is a patch at that height.
      for (const f of floors) {
        for (let px = f.minX + 0.05; px < f.maxX; px += 0.45) {
          for (let pz = f.minZ + 0.05; pz < f.maxZ; pz += 0.45) {
            const height = f.y0 + f.slopeX * px + f.slopeZ * pz;
            if (Math.hypot(px - x, pz - z) > ringReach(radius, 0.4, height)) continue;
            assert.ok(rings.some(({ rect, plane }) => px >= rect[0] - 1e-5 && px <= rect[2] + 1e-5 && pz >= rect[1] - 1e-5
              && pz <= rect[3] + 1e-5 && Math.abs(plane[0] + plane[1] * px + plane[2] * pz - height) < 1e-4), `gap at ${px}, ${pz}`);
          }
        }
      }
    }
  }
});

test('a bomb high in the air shows no ring until a blast could reach the ground', () => {
  const batch = createRingBatch();
  const radius = 2.25;
  assert.equal(draw(batch, FLAT, 'addDanger', danger({ y: 9, radius })).length, 0);
  assert.equal(draw(batch, FLAT, 'addDanger', danger({ y: PLAYER.height + radius + 0.01, radius })).length, 0);
  assert.equal(draw(batch, FLAT, 'addDanger', danger({ y: PLAYER.height + radius - 0.01, radius })).length, 1);
  assert.equal(draw(batch, [], 'addDanger', danger()).length, 0, 'over a void');
});

test('a full batch drops rings instead of growing, and a frame creates nothing', () => {
  const batch = createRingBatch({ capacity: 10 });
  const { geometry, material } = batch.mesh;
  const { array } = geometry.attributes.aSphere.data;
  for (let frame = 0; frame < 3; frame++) {
    batch.begin();
    let patches = 0;
    for (let i = 0; i < 200; i++) patches += batch.addShock(FLAT, shock());
    batch.end();
    assert.equal(patches, 10);
    assert.equal(geometry.instanceCount, 10);
  }
  assert.equal(batch.mesh.geometry, geometry);
  assert.equal(batch.mesh.material, material);
  assert.equal(geometry.attributes.aSphere.data.array, array);
  assert.ok(array.every(Number.isFinite));
  const freed = [];
  geometry.addEventListener('dispose', () => freed.push('geometry'));
  material.addEventListener('dispose', () => freed.push('material'));
  batch.dispose();
  assert.deepEqual(freed.sort(), ['geometry', 'material']);
});

test('the default batch holds the busiest frame, even on a floor built from many tiles', () => {
  const tiles = [];
  for (let x = -18; x < 18; x += 4) for (let z = -14; z < 14; z += 4) tiles.push(box([x, -1, z], [x + 4, 0, z + 4]));
  const batch = createRingBatch();
  batch.begin();
  for (let i = 0; i < 48; i++) batch.addDanger(floorsOf(tiles), danger({ tier: 3, radius: 4.75, x: (i % 8) * 4 - 14, z: Math.floor(i / 8) * 5 - 12 }));
  batch.end();
  assert.ok(batch.count < batch.capacity, `${batch.count} patches`);
});

test('the contract arena: every surface gets its patch', () => {
  const floors = floorsOf(liveSolidBoxes(GRAYBOX_ARENA, null), GRAYBOX_ARENA.ramps);
  assert.equal(floors.length, 4, 'floor, platform, crumble deck and ramp');
  const batch = createRingBatch();
  batch.begin();
  let patches = 0;
  for (let i = 0; i < 48; i++) patches += batch.addDanger(floors, danger({ tier: 3, radius: 8 }));
  for (let i = 0; i < 48; i++) patches += batch.addShock(floors, shock({ tier: 3, radius: 8, shockwaveRadius: 13, ageMs: EXPAND_MS }));
  batch.end();
  assert.equal(patches, 96 * 4);
});
