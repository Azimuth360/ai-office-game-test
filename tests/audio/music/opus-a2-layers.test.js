import test from 'node:test';
import assert from 'node:assert/strict';

import { createMusic } from '../../../src/audio/music/index.js';
import { midiToHz } from '../../../src/audio/music/instruments.js';
import {
  EXPOSED_ACCENT_GAIN, EXPOSED_LEAD_LOWPASS, GLIDE_DOWN, GLIDE_UP, HOLDS, LAYERS, STEM_NAMES,
} from '../../../src/audio/music/layers.js';
import { FakeContext } from '../helpers/fake-context.js';

const TICK = 1 / 60;
const near = (a, b, eps = 1e-9, message = 'values differ') => (
  assert.ok(Math.abs(a - b) <= eps, `${message}: ${a} and ${b}`)
);

function setupMusic() {
  const ctx = new FakeContext();
  const output = ctx.createGain();
  output.connect(ctx.destination);
  const idle = ctx.nodes.size;
  const music = createMusic({ ctx, output });
  const run = (seconds) => {
    const frames = Math.round(seconds / TICK);
    for (let i = 0; i < frames; i++) {
      ctx.advance(TICK);
      music.update();
    }
  };
  return { ctx, output, idle, music, run };
}

function inspectSection(ctx, output) {
  const nodes = [...ctx.nodes];
  const bus = nodes.find((node) => node.kind === 'gain' && node.outputs.has(output));
  const filters = nodes.filter((node) => node.kind === 'biquad');
  const stems = nodes.filter((node) => node.kind === 'gain' && node !== bus && node !== output
    && node !== ctx.destination
    && (node.outputs.has(bus)
      || [...node.outputs].some((child) => child.kind === 'biquad' && child.outputs.has(bus))));
  return {
    bus,
    stems,
    leadFilter: filters[0],
    arpFilter: filters[1],
    stem(name) { return stems[STEM_NAMES.indexOf(name)]; },
  };
}

function lastTarget(param) {
  return param.events.filter((event) => event.kind === 'target').at(-1);
}

function targetValues(section) {
  return section.stems.map((stem) => lastTarget(stem.gain)?.value);
}

test('the layer table holds the documented gains, offsets, holds and glide constants', () => {
  assert.deepEqual([...STEM_NAMES], ['drums', 'bass', 'chordArp', 'lead', 'accentPerc', 'tensionDrone']);
  assert.deepEqual([...LAYERS.menu.gains], [1, 1, 1, 1, 1, 0]);
  assert.deepEqual([...LAYERS.stings.gains], [1, 1, 1, 1, 1, 0]);
  assert.equal(LAYERS.menu.lowpass, 0);
  assert.deepEqual([...LAYERS.exploration.gains], [0.65, 0.8, 0.7, 0.55, 0.3, 0]);
  assert.equal(LAYERS.exploration.lowpass, -500);
  assert.deepEqual([...LAYERS.combat.gains], [1, 1, 0.9, 1, 0.75, 0]);
  assert.equal(LAYERS.combat.lowpass, 0);
  assert.deepEqual([...LAYERS.chain.gains], [1.05, 1, 1.1, 1.1, 1, 0.25]);
  assert.equal(LAYERS.chain.lowpass, 800);
  assert.equal(LAYERS.chain.bpmScale, 1.03);
  assert.equal(LAYERS.chain.semitones, 1);
  assert.deepEqual([...LAYERS.suddenDeath.gains], [1.1, 1.05, 1.05, 1.1, 1, 0.45]);
  assert.equal(LAYERS.suddenDeath.lowpass, 1000);
  assert.deepEqual([...LAYERS.boss1.gains], [0.95, 1, 0.7, 1, 0.65, 0.3]);
  assert.equal(LAYERS.boss1.lowpass, 0);
  assert.deepEqual([...LAYERS.boss2.gains], [1.05, 1.05, 1, 1.05, 0.9, 0.45]);
  assert.equal(LAYERS.boss2.lowpass, 500);
  assert.deepEqual([...LAYERS.boss3.gains], [1.15, 1.1, 1.15, 1.15, 1.1, 0.7]);
  assert.equal(LAYERS.boss3.lowpass, 1200);
  assert.deepEqual(HOLDS, { combat: 6.0, chain: 3.5 });
  assert.deepEqual([GLIDE_UP, GLIDE_DOWN], [0.12, 0.4]);
  assert.equal(EXPOSED_LEAD_LOWPASS, 900);
  near(EXPOSED_ACCENT_GAIN, 10 ** (3 / 20), 1e-15);
});

test('menu, stings and a battle start at their layer values', () => {
  {
    const rig = setupMusic();
    rig.music.setState('menu');
    rig.run(0.5);
    const section = inspectSection(rig.ctx, rig.output);
    assert.equal(section.stems.length, 6);
    assert.deepEqual(section.stems.map((stem) => stem.gain.value), [1, 1, 1, 1, 1, 0]);
    assert.equal(section.leadFilter.frequency.value, 4200);
    assert.equal(section.arpFilter.frequency.value, 3600);
    rig.music.dispose();
  }
  {
    const rig = setupMusic();
    rig.music.setState('victory');
    rig.run(0.5);
    const section = inspectSection(rig.ctx, rig.output);
    assert.deepEqual(section.stems.map((stem) => stem.gain.value), [1, 1, 1, 1, 1, 0]);
    assert.equal(section.leadFilter.frequency.value, 4200);
    assert.equal(section.arpFilter.frequency.value, 3200);
    rig.music.dispose();
  }
  {
    const rig = setupMusic();
    rig.music.setScene({ arenaId: 'mossgear' });
    rig.music.setState('battle');
    rig.run(0.5);
    const section = inspectSection(rig.ctx, rig.output);
    assert.deepEqual(section.stems.map((stem) => stem.gain.value), [0.65, 0.8, 0.7, 0.55, 0.3, 0]);
    assert.equal(section.leadFilter.frequency.value, 3400 - 500);
    assert.equal(section.arpFilter.frequency.value, 3200 - 500);
    assert.equal(rig.music.getStats().state, 'battle');
    rig.music.dispose();
  }
});

test('combat holds for 6.0 seconds after the last trigger and glides up fast, down slow', () => {
  const rig = setupMusic();
  rig.music.setScene({ arenaId: 'mossgear' });
  rig.music.setState('battle');
  rig.run(0.2);
  const section = inspectSection(rig.ctx, rig.output);
  rig.music.handleEvents([{ type: 'blast', tier: 1, chainIndex: 1 }]);
  assert.deepEqual(targetValues(section), [...LAYERS.combat.gains]);
  for (const name of ['drums', 'bass', 'chordArp', 'lead', 'accentPerc']) {
    const event = lastTarget(section.stem(name).gain);
    assert.equal(event.constant, 0.12, `${name} rises with 0.12`);
  }
  assert.equal(lastTarget(section.leadFilter.frequency).value, 3400);
  assert.equal(lastTarget(section.leadFilter.frequency).constant, 0.12);
  assert.equal(lastTarget(section.arpFilter.frequency).value, 3200);

  rig.run(5.8);
  assert.deepEqual(targetValues(section), [...LAYERS.combat.gains], 'still combat just before 6 s');
  rig.run(0.4);
  assert.deepEqual(targetValues(section).slice(0, 5), [...LAYERS.exploration.gains.slice(0, 5)]);
  for (const name of ['drums', 'bass', 'chordArp', 'lead', 'accentPerc']) {
    const event = lastTarget(section.stem(name).gain);
    assert.equal(event.constant, 0.4, `${name} falls with 0.4`);
  }
  assert.equal(lastTarget(section.leadFilter.frequency).value, 3400 - 500);
  assert.equal(lastTarget(section.leadFilter.frequency).constant, 0.4);
  assert.equal(lastTarget(section.arpFilter.frequency).value, 3200 - 500);
  assert.equal(lastTarget(section.arpFilter.frequency).constant, 0.4);
  rig.music.dispose();
});

test('a blast every five seconds never leaves combat', () => {
  const rig = setupMusic();
  rig.music.setState('battle');
  rig.run(0.2);
  const section = inspectSection(rig.ctx, rig.output);
  for (let i = 0; i < 3; i++) {
    rig.music.handleEvents([{ type: 'blast', tier: 1, chainIndex: 1 }]);
    rig.run(5.0);
    assert.deepEqual(targetValues(section), [...LAYERS.combat.gains], `after blast ${i}`);
  }
  rig.run(1.5);
  assert.deepEqual(targetValues(section).slice(0, 5), [...LAYERS.exploration.gains.slice(0, 5)]);
  rig.music.dispose();
});

test('the other combat triggers count and bomb_pumped needs tier 2', () => {
  for (const event of [{ type: 'player_hurt' }, { type: 'crate_broken' }, { type: 'bomb_pumped', tier: 2 }]) {
    const rig = setupMusic();
    rig.music.setState('battle');
    rig.run(0.2);
    const section = inspectSection(rig.ctx, rig.output);
    rig.music.handleEvents([event]);
    assert.deepEqual(targetValues(section), [...LAYERS.combat.gains], event.type);
    rig.music.dispose();
  }
  {
    const rig = setupMusic();
    rig.music.setState('battle');
    rig.run(0.2);
    const section = inspectSection(rig.ctx, rig.output);
    rig.music.handleEvents([{ type: 'bomb_pumped', tier: 1 }]);
    assert.equal(lastTarget(section.stem('drums').gain), undefined);
    rig.music.dispose();
  }
});

test('chain holds 3.5 seconds, glides faster, and only works in battle', () => {
  const rig = setupMusic();
  rig.music.setScene({ arenaId: 'mossgear' });
  rig.music.setState('battle');
  rig.run(0.2);
  const section = inspectSection(rig.ctx, rig.output);
  rig.music.handleEvents([{ type: 'overcharged' }]);
  assert.deepEqual(targetValues(section), [...LAYERS.chain.gains]);
  for (const name of ['drums', 'chordArp', 'lead', 'accentPerc', 'tensionDrone']) {
    assert.equal(lastTarget(section.stem(name).gain).constant, 0.12, `${name} rises with 0.12`);
  }
  assert.equal(lastTarget(section.leadFilter.frequency).value, 3400 + 800);
  assert.equal(lastTarget(section.arpFilter.frequency).value, 3200 + 800);
  rig.run(3.4);
  assert.deepEqual(targetValues(section), [...LAYERS.chain.gains], 'still chain just before 3.5 s');
  rig.run(0.3);
  assert.deepEqual(targetValues(section), [...LAYERS.exploration.gains]);
  assert.equal(lastTarget(section.stem('drums').gain).constant, 0.4);
  assert.equal(lastTarget(section.leadFilter.frequency).value, 3400 - 500);

  // Chain wins over combat, then falls back to combat until the combat hold ends.
  const rig2 = setupMusic();
  rig2.music.setState('battle');
  rig2.run(0.2);
  const section2 = inspectSection(rig2.ctx, rig2.output);
  rig2.music.handleEvents([{ type: 'blast', tier: 2, chainIndex: 4 }]);
  assert.deepEqual(targetValues(section2), [...LAYERS.chain.gains]);
  rig2.run(3.6);
  assert.deepEqual(targetValues(section2), [...LAYERS.combat.gains]);
  rig2.run(2.6);
  assert.deepEqual(targetValues(section2), [...LAYERS.exploration.gains]);
  rig2.music.dispose();

  // The chain holds are ignored while the menu is playing.
  const rig3 = setupMusic();
  rig3.music.setState('menu');
  rig3.run(0.2);
  const menuSection = inspectSection(rig3.ctx, rig3.output);
  rig3.music.handleEvents([{ type: 'overcharged' }, { type: 'blast', tier: 1, chainIndex: 1 }]);
  assert.equal(lastTarget(menuSection.stem('drums').gain), undefined);
  rig3.music.dispose();
});

test('chain also starts from a chained blast or a chain_ended with three or more links', () => {
  for (const event of [
    { type: 'blast', tier: 1, chainIndex: 3 },
    { type: 'chain_ended', count: 3 },
  ]) {
    const rig = setupMusic();
    rig.music.setState('battle');
    rig.run(0.2);
    const section = inspectSection(rig.ctx, rig.output);
    rig.music.handleEvents([event]);
    assert.deepEqual(targetValues(section), [...LAYERS.chain.gains], JSON.stringify(event));
    rig.music.dispose();
  }
  {
    const rig = setupMusic();
    rig.music.setState('battle');
    rig.run(0.2);
    const section = inspectSection(rig.ctx, rig.output);
    rig.music.handleEvents([{ type: 'chain_ended', count: 2 }]);
    rig.music.handleEvents([{ type: 'blast', tier: 1, chainIndex: 2 }]);
    assert.deepEqual(targetValues(section).slice(0, 5), [...LAYERS.combat.gains.slice(0, 5)]);
    rig.music.dispose();
  }
});

test('boss layers follow the stage and exposed adds accent +3 dB, an octave-up arp and lead lowpass +900', () => {
  for (const stage of [1, 2, 3]) {
    const rig = setupMusic();
    rig.music.setScene({ bossId: 'overwick', bossStage: stage });
    rig.music.setState('boss');
    rig.run(0.3);
    const section = inspectSection(rig.ctx, rig.output);
    assert.deepEqual(section.stems.map((stem) => stem.gain.value), [...LAYERS[`boss${stage}`].gains]);
    assert.equal(section.leadFilter.frequency.value, 1500 + LAYERS[`boss${stage}`].lowpass);
    assert.equal(section.arpFilter.frequency.value, 1300 + LAYERS[`boss${stage}`].lowpass);
    rig.music.dispose();
  }

  {
    const rig = setupMusic();
    rig.music.setScene({ bossId: 'overwick', bossStage: 1 });
    rig.music.setState('boss');
    rig.run(0.5);
    const section = inspectSection(rig.ctx, rig.output);
    let beforeMax = 0;
    for (let frame = 0; frame < 30; frame++) {
      rig.ctx.advance(TICK);
      rig.music.update();
      for (const node of rig.ctx.nodes) {
        if (node.kind === 'oscillator') beforeMax = Math.max(beforeMax, node.frequency.value);
      }
    }
    const exposedAt = midiToHz(62 + 12);
    assert.ok(beforeMax < exposedAt - 1, 'without exposed no voice is an octave above the root');
    rig.music.setScene({ exposed: true });
    const accentTarget = 0.65 * EXPOSED_ACCENT_GAIN;
    near(lastTarget(section.stem('accentPerc').gain).value, accentTarget, 1e-12);
    assert.equal(lastTarget(section.stem('accentPerc').gain).constant, 0.12);
    near(lastTarget(section.leadFilter.frequency).value, 1500 + EXPOSED_LEAD_LOWPASS, 1e-9);
    assert.equal(lastTarget(section.arpFilter.frequency).value, 1300);
    let afterMax = 0;
    for (let frame = 0; frame < 45; frame++) {
      rig.ctx.advance(TICK);
      rig.music.update();
      for (const node of rig.ctx.nodes) {
        if (node.kind === 'oscillator') afterMax = Math.max(afterMax, node.frequency.value);
      }
    }
    assert.ok(afterMax >= exposedAt * 0.99, `exposed arp reaches ${afterMax} Hz`);
    rig.music.setScene({ exposed: false });
    near(lastTarget(section.stem('accentPerc').gain).value, 0.65, 1e-12);
    assert.equal(lastTarget(section.stem('accentPerc').gain).constant, 0.4);
    near(lastTarget(section.leadFilter.frequency).value, 1500, 1e-9);
    assert.equal(lastTarget(section.leadFilter.frequency).constant, 0.4);
    rig.music.dispose();
  }
});

test('boss stage changes wait for the bar line before the new layer starts', () => {
  const rig = setupMusic();
  rig.music.setScene({ bossId: 'overwick', bossStage: 1 });
  rig.music.setState('boss');
  rig.run(0.5);
  const old = inspectSection(rig.ctx, rig.output);
  assert.deepEqual(old.stems.map((stem) => stem.gain.value), [...LAYERS.boss1.gains]);
  rig.music.setScene({ bossStage: 3 });
  rig.run(0.4);
  assert.deepEqual(old.stems.map((stem) => stem.gain.value), [...LAYERS.boss1.gains]);
  rig.run(1.4);
  const next = inspectSection(rig.ctx, rig.output);
  assert.notEqual(next.bus, old.bus);
  assert.deepEqual(next.stems.map((stem) => stem.gain.value), [...LAYERS.boss3.gains]);
  assert.equal(next.leadFilter.frequency.value, 1500 + 1200);
  rig.music.dispose();
});
