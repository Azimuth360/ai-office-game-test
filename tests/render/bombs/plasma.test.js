// Protected Opus pack test. Everything about the fireball that does not need a GPU.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BLAST, BOMB, BOMB_MINI, CHAIN, TICK_RATE } from '../../../src/contracts/constants.js';
import {
  EXPAND_MS, PLASMA_LOOKS, RENDER_ORDER, blastGrowth, chainStep, createPlasmaBatch, linearRgb, plasmaLook, sizeIndex,
} from '../../../src/art/shaders/plasma.js';

const near = (got, want, message) => assert.ok(Math.abs(got - want) < 1e-5, `${message}: ${got} is not ${want}`);
const blastOf = (variant, tier, extra = {}) => ({
  x: 3, y: 0.5, z: -4, radius: variant === 'mini' ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1],
  look: plasmaLook(variant, tier), ageMs: 0, seed: 7, flash: false, ...extra,
});
const SIZES = [['mini', 1], ['standard', 1], ['standard', 2], ['standard', 3]];
const read = (batch, i) => {
  const a = batch.mesh.geometry.attributes;
  return {
    x: a.aSphere.getX(i), y: a.aSphere.getY(i), z: a.aSphere.getZ(i), radius: a.aSphere.getW(i),
    dent: a.aBoil.getW(i), burnt: a.aFade.getX(i), flat: a.aFade.getW(i),
    hot: [a.aHot.getX(i), a.aHot.getY(i), a.aHot.getZ(i)],
  };
};

test('a blast grows from a visible size to exactly its radius in the contract time', () => {
  near(EXPAND_MS, BLAST.expandTicks * 1000 / TICK_RATE, 'expand time');
  near(blastGrowth(0), 0.3, 'first frame');
  let last = 0;
  for (let ms = 0; ms <= 600; ms += 1) {
    const g = blastGrowth(ms);
    assert.ok(g >= last && g <= 1, `growth at ${ms} ms`);
    last = g;
  }
  assert.ok(blastGrowth(EXPAND_MS - 1) < 1);
  assert.equal(blastGrowth(EXPAND_MS), 1);
  assert.equal(blastGrowth(10000), 1);
});

test('looks: four sizes by three chain steps, and none can reach past the blast radius', () => {
  assert.equal(PLASMA_LOOKS.length, 4);
  for (const steps of PLASMA_LOOKS) {
    assert.equal(steps.length, 3);
    for (const look of steps) {
      const last = look.shells.at(-1);
      assert.equal(last.size, 1, 'the outer shell is the blast radius');
      assert.equal(last.burnTo, 1, 'and is the last to go');
      assert.ok(look.flashSize <= 1 && look.flashMs < look.lifeMs);
      look.shells.forEach((s, i) => {
        if (i > 0) assert.ok(s.size > look.shells[i - 1].size, 'inner shells come first');
        assert.ok(s.size > 0 && s.size <= 1);
        assert.ok(s.dent >= 0 && s.dent < 0.3);
        assert.ok(s.hollow >= 0 && s.hollow < 1);
        assert.ok(s.burnFrom >= 0 && s.burnFrom < s.burnTo && s.burnTo <= 1);
        for (const c of [...s.hot, ...s.body, ...s.edge]) assert.ok(c >= 0 && c <= 1);
      });
    }
  }
  const plain = PLASMA_LOOKS.map((steps) => steps[0]);
  for (let i = 1; i < 4; i++) {
    assert.ok(plain[i].lifeMs > plain[i - 1].lifeMs, 'bigger blasts last longer');
    assert.ok(plain[i].shells.at(-1).dent > plain[i - 1].shells.at(-1).dent, 'and are rougher');
  }
  assert.equal(plain[3].shells.length, 3, 'Tier 3 has three shells');
});

test('chain steps follow the contract, and each one changes the rim colour', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 40].map(chainStep), [0, 0, 1, 1, 2, 2, 2]);
  assert.equal(chainStep(CHAIN.overchargeAt), 2);
  assert.equal(chainStep(CHAIN.overchargeAt - 1), 1);
  assert.deepEqual(SIZES.map(([v, t]) => sizeIndex(v, t)), [0, 1, 2, 3]);
  for (const [variant, tier] of SIZES) {
    const rims = [1, 3, 5].map((n) => plasmaLook(variant, tier, n).shells.at(-1).edge.join());
    assert.equal(new Set(rims).size, 3);
  }
  assert.equal(plasmaLook('standard', 2), plasmaLook('standard', 2, 1), 'looks are shared, not rebuilt');
});

test('the outer shell is drawn at the event radius, and the flash only when asked', () => {
  const batch = createPlasmaBatch();
  for (const [variant, tier] of SIZES) {
    for (const ageMs of [0, 50, EXPAND_MS, 200]) {
      const blast = blastOf(variant, tier, { ageMs, radius: 3.71 });
      batch.begin();
      assert.equal(batch.addBlast(blast), true);
      batch.end();
      const outer = read(batch, batch.count - 1);
      near(outer.radius, 3.71 * blastGrowth(ageMs), `${variant} ${tier} at ${ageMs} ms`);
      assert.deepEqual([outer.x, outer.y, outer.z], [3, 0.5, -4]);
      for (let i = 0; i < batch.count; i++) {
        assert.equal(read(batch, i).flat, 0, 'no flash');
        assert.ok(read(batch, i).radius <= Math.fround(3.71));
      }
    }
    const { look } = blastOf(variant, tier);
    batch.begin();
    batch.addBlast(blastOf(variant, tier, { flash: true }));
    batch.end();
    assert.equal(batch.count, look.shells.length + 1);
    const flash = read(batch, batch.count - 1);
    assert.equal(flash.flat, 1);
    assert.ok(flash.radius <= blastOf(variant, tier).radius);
    linearRgb('#FFFBE6').forEach((c, i) => near(flash.hot[i], c, 'flash colour'));
    batch.begin();
    batch.addBlast(blastOf(variant, tier, { flash: true, ageMs: look.flashMs }));
    batch.end();
    assert.equal(batch.count, look.shells.length, 'the flash is over');
  }
});

test('shells burn away in step with the life, and a finished blast draws nothing', () => {
  const batch = createPlasmaBatch();
  const { look } = blastOf('standard', 3);
  let last = 0;
  for (let ms = 0; ms < look.lifeMs; ms += 5) {
    batch.begin();
    assert.equal(batch.addBlast(blastOf('standard', 3, { ageMs: ms })), true);
    const { burnt } = read(batch, batch.count - 1);
    assert.ok(burnt >= last && burnt < 1);
    last = burnt;
  }
  assert.ok(last > 0.95);
  for (const ageMs of [look.lifeMs, look.lifeMs + 1, 1e9, -1, NaN]) {
    batch.begin();
    assert.equal(batch.addBlast(blastOf('standard', 3, { ageMs })), false);
    batch.end();
    assert.equal(batch.count, 0);
    assert.equal(batch.mesh.geometry.instanceCount, 0);
  }
});

test('200 blasts in one frame reuse the same mesh, material and buffer', () => {
  const batch = createPlasmaBatch({ capacity: 128 });
  const { geometry, material } = batch.mesh;
  const buffer = geometry.attributes.aSphere.data;
  const { array } = buffer;
  const blast = blastOf('standard', 3, { flash: true });
  for (let frame = 0; frame < 3; frame++) {
    batch.begin();
    let drawn = 0;
    for (let i = 0; i < 200; i++) drawn += batch.addBlast(blast) ? 1 : 0;
    batch.end();
    assert.equal(drawn, 32, '32 Tier 3 blasts with a flash fill the default batch');
    assert.equal(batch.count, 128);
  }
  assert.equal(batch.mesh.geometry, geometry);
  assert.equal(batch.mesh.material, material);
  assert.equal(geometry.attributes.aSphere.data, buffer);
  assert.equal(buffer.array, array);
  assert.equal(array.length, 128 * buffer.stride);
  assert.ok(array.every(Number.isFinite));
});

test('only the used part is uploaded, and an empty batch still compiles its shader', () => {
  const batch = createPlasmaBatch();
  const { geometry } = batch.mesh;
  const buffer = geometry.attributes.aSphere.data;
  const fresh = buffer.version;
  batch.begin();
  batch.addBlast(blastOf('standard', 1));
  batch.end();
  assert.ok(buffer.version > fresh, 'three is told to upload');
  assert.equal(geometry.instanceCount, 2);
  assert.deepEqual(buffer.updateRanges, [{ start: 0, count: 2 * buffer.stride }]);
  const { version } = buffer;
  batch.begin();
  batch.end();
  assert.equal(geometry.instanceCount, 0);
  assert.equal(buffer.version, version, 'nothing to upload');
  assert.equal(batch.mesh.visible, true);
  assert.equal(batch.mesh.frustumCulled, false);
});

test('the material suits a see-through effect, and dispose frees what the batch made', () => {
  const batch = createPlasmaBatch();
  const { geometry, material, renderOrder } = batch.mesh;
  assert.ok(material.transparent && material.premultipliedAlpha);
  assert.equal(material.depthWrite, false);
  assert.equal(material.depthTest, true);
  assert.equal(material.blending, THREE.NormalBlending);
  assert.ok(renderOrder > RENDER_ORDER.ring, 'fireballs are drawn over floor rings');
  const freed = [];
  geometry.addEventListener('dispose', () => freed.push('geometry'));
  material.addEventListener('dispose', () => freed.push('material'));
  batch.dispose();
  assert.deepEqual(freed.sort(), ['geometry', 'material']);
});

test('the sphere is closed, round and cheap', () => {
  const { position } = createPlasmaBatch().mesh.geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    near(Math.hypot(position.getX(i), position.getY(i), position.getZ(i)), 1, 'vertex on the unit sphere');
  }
  assert.ok(position.count / 3 <= 1000, 'triangles per shell');
});
