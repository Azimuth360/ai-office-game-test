import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN } from '../../../src/contracts/constants.js';
import { makeEvent } from '../../../src/contracts/events.js';
import { BLASTS, blastPlan, chainPitch, chainRung, playBlast, sizeOf } from '../../../src/audio/blast.js';
import { LEAD_S, PRIORITY, SILENCE, createVoices } from '../../../src/audio/voices.js';
import { FakeContext } from '../helpers/fake-context.js';

const event = (size, chainIndex = 1) => makeEvent('blast', 1, {
  blastId: 1, bombId: 2, propId: null, ownerId: 0, pos: { x: 0, y: 0, z: 0 }, radius: 3, shockwaveRadius: 5,
  tier: Math.max(1, size), variant: size === 0 ? 'mini' : 'standard', chainId: 1, chainIndex, multiplier: 1,
});
const SIZES = [0, 1, 2, 3];
const rising = (values) => values.every((v, i) => i === 0 || v > values[i - 1]);
const falling = (values) => rising([...values].reverse());

function setup() {
  const ctx = new FakeContext();
  const bus = ctx.createGain();
  return { ctx, voices: createVoices({ ctx, output: bus }), idle: ctx.nodes.size };
}

test('Mini to Mega gets louder, deeper, longer and more important', () => {
  const plans = SIZES.map((size) => blastPlan(event(size)));
  assert.deepEqual(plans.map((p) => p.size), SIZES);
  for (const layer of ['sub', 'mid', 'tail']) {
    assert.ok(rising(plans.map((p) => p[layer].gain)), `${layer} gain`);
    assert.ok(rising(plans.map((p) => p[layer].seconds)), `${layer} length`);
    assert.ok(falling(plans.map((p) => p[layer].from)) && falling(plans.map((p) => p[layer].to)), `${layer} pitch`);
  }
  assert.ok(rising(plans.map((p) => p.mid.drive)));
  assert.ok(falling(plans.map((p) => p.crack.from)));
  assert.ok(falling(plans.map((p) => p.duck.db)));
  assert.deepEqual(plans.map((p) => p.priority), [PRIORITY.medium, PRIORITY.high, PRIORITY.high, PRIORITY.critical]);
  assert.deepEqual(plans.map((p) => p.tail.delay), [0, 0, 0, 0.012], "the Mega's sub leads its crack");
  assert.ok(plans.every((p) => p.ping === null));
});

test('a Mini is a Mini whatever its tier says', () => {
  assert.equal(sizeOf({ variant: 'mini', tier: 3 }), 0);
  assert.equal(sizeOf({ variant: 'standard', tier: 3 }), 3);
  assert.throws(() => blastPlan({ variant: 'standard', tier: 4, chainIndex: 1 }), RangeError);
});

test('pitch climbs one semitone per link and stops at twelve', () => {
  const pitches = Array.from({ length: 20 }, (_, i) => chainPitch(i + 1));
  assert.equal(pitches[0], 1);
  for (let i = 1; i <= 12; i++) assert.ok(Math.abs(pitches[i] / pitches[i - 1] - 2 ** (1 / 12)) < 1e-12);
  for (let i = 12; i < 20; i++) assert.equal(pitches[i], 2);
  assert.equal(chainRung(undefined), 0);
  assert.equal(chainRung(0), 0);
  const pings = Array.from({ length: 19 }, (_, i) => blastPlan(event(1, i + 2)).ping.from);
  assert.ok(rising(pings.slice(0, 12)));
  assert.ok(pings.slice(12).every((hz) => hz === pings[11]));
});

test('a long chain keeps the sub short, ducks the music deeper and keeps its pings', () => {
  for (const size of SIZES) {
    const links = Array.from({ length: 15 }, (_, i) => blastPlan(event(size, i + 1)));
    const lengths = links.map((p) => p.sub.seconds);
    assert.ok(lengths.every((s, i) => i === 0 || s <= lengths[i - 1]));
    assert.ok(Math.abs(lengths[14] / lengths[0] - 0.55) < 1e-12);
    assert.ok(links[1].duck.db <= -3 && links[4].duck.db <= -4.5 && links[4].duck.release >= 0.28);
    assert.ok(links.every((p) => p.duck.db <= links[0].duck.db), 'a chain never ducks less than the blast alone');
    assert.ok(links.slice(1).every((p) => p.priority <= PRIORITY.high));
    assert.equal(links[CHAIN.overchargeAt - 2].ping.fifth, false);
    assert.equal(links[CHAIN.overchargeAt - 1].ping.fifth, true);
  }
});

test('one blast is one voice, its layers start together, and nothing is left afterwards', () => {
  for (const size of SIZES) {
    for (const [link, sources] of [[1, 4], [2, 6], [CHAIN.overchargeAt, 7]]) {
      const { ctx, voices, idle } = setup();
      const plan = blastPlan(event(size, link));
      const voice = playBlast(voices, plan, { pan: 0.3, distGain: 0.6 });
      assert.equal(voices.stats().voices, 1);
      assert.equal(voice.sources.length, sources);
      const late = BLASTS[size].late / 1000;
      for (const { source } of voice.sources) {
        const delay = source.kind === 'noise' ? late : 0;
        assert.ok(Math.abs(source.startTime - (LEAD_S + delay)) < 1e-9);
        assert.ok(source.stopTime <= voice.until + 1e-6);
      }
      for (const node of ctx.nodes) {
        if (node.kind === 'gain' && node.gain.events.some((e) => e.kind === 'exp')) {
          const end = node.gain.events.at(-1).time;
          assert.ok(Math.abs(node.gain.at(end) - SILENCE) < 1e-9, 'every layer ends in silence');
        }
      }
      ctx.advance(plan.seconds + LEAD_S + 0.001);
      assert.equal(voices.stats().voices, 0);
      assert.equal(ctx.nodes.size, idle);
    }
  }
});

test('distance lowers a blast, but a Mega never drops below its floor', () => {
  const { voices } = setup();
  const gain = (size, distGain) => playBlast(voices, blastPlan(event(size)), { distGain }).input.gain.value;
  assert.equal(gain(1, 0.2), 0.2);
  assert.equal(gain(3, 0.2), 0.45);
  assert.equal(gain(3, 0.8), 0.8);
});

test('soft clipping keeps silence at zero and never exceeds full scale', () => {
  const { ctx, voices } = setup();
  playBlast(voices, blastPlan(event(3)));
  const { curve } = [...ctx.nodes].find((n) => n.kind === 'shaper');
  assert.equal(curve.length % 2, 1);
  assert.equal(curve[(curve.length - 1) / 2], 0);
  assert.ok(Math.abs(curve[0] + 1) < 1e-6 && Math.abs(curve.at(-1) - 1) < 1e-6);
  assert.ok(rising([...curve].filter((_, i) => i % 64 === 0)));
});

test('blasts work without audio', () => {
  let t = 0;
  const voices = createVoices({ now: () => t });
  assert.ok(playBlast(voices, blastPlan(event(3, 6))));
  assert.equal(voices.stats().voices, 1);
  t = 1;
  assert.equal(voices.stats().voices, 0);
});
