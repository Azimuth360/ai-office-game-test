// Hitstop and screen shake timings.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HITSTOP_IMMUNITY_MS, HITSTOP_MS, MAX_SHAKE_M, SHAKE_AMPS, SHAKE_MS, createHitstop,
} from '../../../src/render/hitstop.js';

const near = (got, want, message, slack = 1e-6) => assert.ok(Math.abs(got - want) <= slack, `${message}: ${got} is not ${want}`);
const makeBlast = (over = {}) => ({
  type: 'blast', tick: 1, blastId: 1, bombId: 1, propId: null, ownerId: 0,
  pos: { x: 0, y: 0.5, z: 0 }, radius: 4.75, shockwaveRadius: 7, tier: 3,
  variant: 'standard', chainId: 1, chainIndex: 1, multiplier: 1, ...over,
});
const ko = () => ({
  type: 'player_ko', tick: 1, playerId: 0, byId: 1, cause: 'blast', pos: { x: 0, y: 0, z: 0 },
});

test('hitstop is 0 for 50 ms of real dtMs on player_ko or a Tier 3 blast, then back to 1', () => {
  for (const event of [makeBlast({ tier: 3 }), ko()]) {
    const hitstop = createHitstop({ reducedMotion: false });
    hitstop.update(16);
    hitstop.handleEvents([event]);
    assert.equal(hitstop.getTimeScale(), 1, 'staged until the next update, matching render order');
    hitstop.update(0);
    assert.equal(hitstop.getTimeScale(), 0);
    hitstop.update(HITSTOP_MS - 1);
    assert.equal(hitstop.getTimeScale(), 0, 'still held just before 50 ms');
    hitstop.update(1);
    assert.equal(hitstop.getTimeScale(), 1, 'recovers at 50 ms');
    hitstop.reset();
  }
  const plain = createHitstop();
  plain.handleEvents([makeBlast({ tier: 2 })]);
  plain.update(10);
  assert.equal(plain.getTimeScale(), 1, 'smaller blasts do not trigger hitstop');
});

test('hitstop does not stack, and 200 ms of immunity follows it', () => {
  const hitstop = createHitstop();
  hitstop.handleEvents([makeBlast({ tier: 3 })]);
  hitstop.update(0);
  hitstop.update(10);
  assert.equal(hitstop.getTimeScale(), 0);
  hitstop.handleEvents([makeBlast({ tier: 3 })]);
  hitstop.update(10);
  assert.equal(hitstop.getTimeScale(), 0);
  hitstop.update(30);
  assert.equal(hitstop.getTimeScale(), 1, 'a second trigger did not restart the 50 ms timer');

  // Immediately after the hitstop, immunity blocks a fresh trigger for 200 ms.
  hitstop.handleEvents([makeBlast({ tier: 3 })]);
  hitstop.update(1);
  assert.equal(hitstop.getTimeScale(), 1, 'blocked during immunity');
  hitstop.update(HITSTOP_IMMUNITY_MS - 2);
  assert.equal(hitstop.getTimeScale(), 1);
  hitstop.handleEvents([ko()]);
  hitstop.update(1);
  assert.equal(hitstop.getTimeScale(), 1, 'still immune until exactly 200 ms have passed');
  hitstop.handleEvents([ko()]);
  hitstop.update(1);
  assert.equal(hitstop.getTimeScale(), 0, 'starts again after immunity expires');
});

test('shake uses Mini..Tier 3 amplitudes, takes the largest, stays under 0.2 m and is gone by 400 ms', () => {
  assert.deepEqual([...SHAKE_AMPS], [0, 0.04, 0.09, 0.16]);
  const cases = [
    [{ tier: 1, variant: 'mini' }, 0],
    [{ tier: 1, variant: 'standard' }, 0.04],
    [{ tier: 2, variant: 'standard' }, 0.09],
    [{ tier: 3, variant: 'standard' }, 0.16],
  ];
  for (const [over, amp] of cases) {
    const hitstop = createHitstop();
    hitstop.handleEvents([makeBlast(over)]);
    hitstop.update(0);
    const shake = hitstop.getShake();
    near(Math.hypot(shake.x, shake.y), amp, `tier ${over.tier} ${over.variant} shake`);
  }

  const hitstop = createHitstop();
  hitstop.handleEvents([
    makeBlast({ tier: 1, variant: 'standard' }),
    makeBlast({ tier: 3, variant: 'standard' }),
    makeBlast({ tier: 2, variant: 'standard' }),
  ]);
  hitstop.update(0);
  near(Math.hypot(hitstop.getShake().x, hitstop.getShake().y), 0.16, 'largest amplitude wins');

  // A weaker overlapping blast never adds to or raises the current shake.
  hitstop.update(100);
  hitstop.handleEvents([makeBlast({ tier: 1, variant: 'standard' })]);
  hitstop.update(0);
  const overlapping = hitstop.getShake();
  assert.ok(Math.hypot(overlapping.x, overlapping.y) <= 0.16);

  let peak = 0;
  const fresh = createHitstop();
  fresh.handleEvents([makeBlast({ tier: 3, variant: 'standard' })]);
  for (let t = 0; t <= SHAKE_MS; t += 16) {
    fresh.update(t === 0 ? 0 : 16);
    const shake = fresh.getShake();
    const magnitude = Math.hypot(shake.x, shake.y);
    peak = Math.max(peak, magnitude);
    assert.ok(magnitude <= MAX_SHAKE_M, `shake ${magnitude} exceeds budget`);
  }
  assert.ok(peak > 0 && peak <= 0.16);
  fresh.update(SHAKE_MS);
  assert.deepEqual(fresh.getShake(), { x: 0, y: 0 }, 'shake is gone within 400 ms');

  const small = createHitstop();
  small.handleEvents([makeBlast({ tier: 1, variant: 'mini' })]);
  small.update(0);
  assert.deepEqual(small.getShake(), { x: 0, y: 0 }, 'Mini does not shake');
});

test('reduced motion forces scale 1 and shake 0 regardless of events', () => {
  const hitstop = createHitstop({ reducedMotion: true });
  hitstop.handleEvents([makeBlast({ tier: 3 }), ko()]);
  hitstop.update(10);
  assert.equal(hitstop.getTimeScale(), 1);
  assert.deepEqual(hitstop.getShake(), { x: 0, y: 0 });

  const toggled = createHitstop();
  toggled.handleEvents([makeBlast({ tier: 3 })]);
  toggled.update(0);
  assert.equal(toggled.getTimeScale(), 0);
  assert.ok(Math.hypot(toggled.getShake().x, toggled.getShake().y) > 0);
  toggled.setReducedMotion(true);
  assert.equal(toggled.getTimeScale(), 1);
  assert.deepEqual(toggled.getShake(), { x: 0, y: 0 });
  toggled.handleEvents([ko()]);
  toggled.update(10);
  assert.equal(toggled.getTimeScale(), 1);
  toggled.setReducedMotion(false);
  toggled.handleEvents([ko()]);
  toggled.update(10);
  assert.equal(toggled.getTimeScale(), 0, 'turning reduced motion off restores hitstop');
});
