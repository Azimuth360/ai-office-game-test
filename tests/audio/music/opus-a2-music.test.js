import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS } from '../../../src/contracts/constants.js';
import { createAudio } from '../../../src/audio/index.js';
import { createMusic } from '../../../src/audio/music/index.js';
import { MOTIFS, SCALES, lineForBar } from '../../../src/audio/music/motifs.js';
import { STING_NOTES, STINGS, THEMES, arenaThemeKey, themeFor } from '../../../src/audio/music/themes.js';
import { BOSS_THEMES, bossThemeFor } from '../../../src/audio/bosses.js';
import { FakeContext } from '../helpers/fake-context.js';

const TICK = 1 / 60;
const near = (a, b, eps = 1e-6, message = 'values differ') => (
  assert.ok(Math.abs(a - b) <= eps, `${message}: ${a} and ${b}`)
);

/**
 * A music rig on a FakeContext with a caller-owned output bus.
 * Every source's start time is recorded while frames run, for bar-by-bar checks.
 */
function setupMusic() {
  const ctx = new FakeContext();
  const output = ctx.createGain();
  output.connect(ctx.destination);
  const idle = ctx.nodes.size;
  const music = createMusic({ ctx, output });
  const starts = new Set();
  let maxVoices = 0;
  let errors = 0;

  const collect = () => {
    for (const node of ctx.nodes) {
      if ((node.kind === 'oscillator' || node.kind === 'noise') && node.startTime !== null) {
        starts.add(node.startTime);
      }
    }
  };

  const step = () => {
    ctx.advance(TICK);
    music.update();
    collect();
    const stats = music.getStats();
    if (stats.voices > maxVoices) maxVoices = stats.voices;
    if (stats.errors > errors) errors = stats.errors;
  };

  const run = (seconds) => {
    const frames = Math.round(seconds / TICK);
    for (let i = 0; i < frames; i++) step();
  };

  return {
    ctx, output, music, idle, starts, run, step,
    get maxVoices() { return maxVoices; },
    get errors() { return errors; },
  };
}

/** Finds the live section bus, its six stems in STEM order and the two lowpass filters. */
function inspectSection(ctx, output) {
  const nodes = [...ctx.nodes];
  const bus = nodes.find((node) => node.kind === 'gain' && node.outputs.has(output));
  const filters = nodes.filter((node) => node.kind === 'biquad');
  const stems = nodes.filter((node) => node.kind === 'gain' && node !== bus && node !== output
    && node !== ctx.destination
    && (node.outputs.has(bus)
      || [...node.outputs].some((child) => child.kind === 'biquad' && child.outputs.has(bus))));
  return { bus, stems, filters };
}

/** Collects how many distinct note onsets each bar has, starting from the first note. */
function onsetsPerBar(rig, bars, bpm) {
  const barLen = 60 / bpm * 4;
  const sorted = [...rig.starts].sort((a, b) => a - b);
  const first = sorted[0];
  const counts = new Array(bars).fill(0);
  for (const time of sorted) {
    const bar = Math.floor((time - first + 1e-6) / barLen);
    if (bar >= 0 && bar < bars) counts[bar] += 1;
  }
  return { counts, first, barLen };
}

test('the theme table has the documented tempo, root, scale and sound markers', () => {
  assert.deepEqual(Object.keys(THEMES).sort(), [
    'cinderkettle', 'clockloft', 'menu', 'mossgear', 'nullspire', 'tidelock', 'wickwell',
  ]);
  assert.deepEqual([THEMES.menu.bpm, THEMES.menu.root, THEMES.menu.scale],
    [118, 60, [0, 2, 4, 5, 7, 9, 11]]);
  assert.deepEqual(THEMES.menu.bar4Scale, [0, 2, 4, 6, 7, 9, 11]);
  assert.deepEqual([THEMES.mossgear.bpm, THEMES.mossgear.root, THEMES.mossgear.scale],
    [136, 67, [0, 2, 4, 5, 7, 9, 11]]);
  assert.equal(THEMES.mossgear.sound.lead.lowpass, 3400);
  assert.equal(THEMES.mossgear.sound.arp.name, 'marimba arp');
  assert.deepEqual(THEMES.mossgear.sound.kick, { from: 125, to: 45 });
  assert.equal(THEMES.mossgear.sound.snare, 1800);
  assert.deepEqual(THEMES.mossgear.sound.woodblock, [920, 1180]);
  assert.deepEqual([THEMES.tidelock.bpm, THEMES.tidelock.root, THEMES.tidelock.scale],
    [132, 65, [0, 2, 4, 6, 7, 9, 11]]);
  assert.deepEqual(THEMES.tidelock.sound.chordArp.name, '16th triads');
  assert.equal(THEMES.tidelock.sound.chordArp.lowpass, 1800);
  assert.deepEqual(THEMES.tidelock.sound.tom, { from: 180, to: 95 });
  assert.deepEqual(THEMES.tidelock.sound.droplet, { from: 680, to: 1360 });
  assert.deepEqual([THEMES.cinderkettle.bpm, THEMES.cinderkettle.root, THEMES.cinderkettle.scale],
    [142, 64, [0, 1, 3, 5, 7, 8, 10]]);
  assert.equal(THEMES.cinderkettle.sound.lead.lowpass, 2800);
  assert.deepEqual(THEMES.cinderkettle.sound.bass.notes, [40, 40, 41, 40, 43, 40, 41, 38]);
  assert.deepEqual(THEMES.cinderkettle.sound.fifths, [[52, 59], [53, 60], [50, 57]]);
  assert.deepEqual(THEMES.cinderkettle.sound.kick, { from: 110, to: 38 });
  assert.equal(THEMES.cinderkettle.sound.anvil.hz, 740);
  assert.deepEqual(THEMES.cinderkettle.sound.anvil.ratios, [1, 1.41, 2.13]);
  assert.deepEqual([THEMES.nullspire.bpm, THEMES.nullspire.root, THEMES.nullspire.scale],
    [138, 62, [0, 2, 3, 5, 7, 8, 10, 11]]);
  assert.deepEqual(THEMES.nullspire.sound.bass.notes, [38, 34, 36, 33]);
  assert.deepEqual(THEMES.nullspire.sound.arp.offsets, [0, 3, 7, 12, 10, 7, 3, 7]);
  assert.equal(THEMES.nullspire.sound.arp.gain, 0.22);
  assert.deepEqual(THEMES.nullspire.sound.timpani.hz, [146.8, 110]);
  assert.deepEqual([THEMES.wickwell.bpm, THEMES.wickwell.root, THEMES.wickwell.scale],
    [134, 69, [0, 2, 3, 5, 7, 9, 10]]);
  assert.deepEqual([THEMES.clockloft.bpm, THEMES.clockloft.root, THEMES.clockloft.scale],
    [140, 60, [0, 2, 3, 5, 7, 8, 11]]);
  assert.equal(themeFor('graybox'), THEMES.mossgear);
  assert.equal(themeFor('not-an-arena'), THEMES.mossgear);
  assert.equal(arenaThemeKey('graybox'), 'mossgear');
  assert.equal(arenaThemeKey('tidelock'), 'tidelock');
  assert.equal(arenaThemeKey('other'), 'mossgear');
});

test('all motifs are four lines of eight values and stay in their theme scale', () => {
  const given = {
    mossgear: [
      [0, 4, 7, 12, 11, 7, 4, 2], [9, 7, 4, 0, 2, 4, 7, 9],
      [0, 4, 7, 14, 12, 11, 9, 7], [5, 7, 9, 11, 12, 11, 9, 7],
    ],
    tidelock: [
      [0, 4, 6, 7, 12, 11, 7, 6], [4, 7, 9, 11, 9, 7, 4, 2],
      [0, 6, 7, 11, 14, 12, 11, 7], [9, 7, 6, 4, 2, 4, 7, 0],
    ],
    cinderkettle: [
      [0, 1, 0, 5, 7, 5, 1, 0], [3, 5, 7, 8, 7, 5, 3, 1],
      [0, 7, 8, 7, 10, 8, 7, 5], [8, 7, 5, 3, 1, 0, -2, 0],
    ],
    nullspire: [
      [0, 3, 7, 10, 12, 10, 7, 5], [8, 7, 5, 3, 5, 7, 3, 2],
      [0, 7, 12, 15, 14, 12, 10, 7], [8, 10, 12, 11, 12, 10, 7, 0],
    ],
  };
  const scalesOf = (name) => {
    if (Object.hasOwn(SCALES, name)) return SCALES[name];
    const boss = bossThemeFor(name);
    return boss ? boss.scale : null;
  };
  for (const [name, lines] of Object.entries(MOTIFS)) {
    assert.equal(lines.length, 4, `${name} lines`);
    for (const line of lines) {
      assert.equal(line.length, 8, `${name} line length`);
      for (const value of line) {
        assert.ok(value === null || Number.isFinite(value), `${name} value`);
        if (value === null) continue;
        const scale = scalesOf(name);
        assert.ok(scale, `${name} has a scale`);
        assert.ok(scale.includes(((value % 12) + 12) % 12), `${name}: ${value} is outside the scale`);
      }
    }
  }
  for (const [name, lines] of Object.entries(given)) {
    assert.deepEqual(MOTIFS[name], lines);
  }
  assert.equal(lineForBar(0, 8), 0);
  assert.equal(lineForBar(1, 8), 0);
  assert.equal(lineForBar(2, 8), 1);
  assert.equal(lineForBar(3, 4), 3);
  assert.equal(lineForBar(4, 4), 0);
});

test('boss themes have three stages of 8, 8, 4 bars and the third moves up two semitones', () => {
  const expected = {
    overwick: { root: 62, bpms: [144, 150, 158], scale: SCALES.nullspire },
    kilnmaw: { root: 64, bpms: [132, 140, 150], scale: SCALES.cinderkettle },
    grandwick: { root: 60, bpms: [148, 154, 162], scale: SCALES.clockloft },
  };
  assert.deepEqual(Object.keys(BOSS_THEMES).sort(), Object.keys(expected).sort());
  for (const [id, want] of Object.entries(expected)) {
    const theme = bossThemeFor(id);
    assert.ok(theme);
    assert.equal(theme.root, want.root);
    assert.deepEqual(theme.scale, want.scale);
    assert.deepEqual(theme.stages.map((stage) => stage.bpm), want.bpms);
    assert.deepEqual(theme.stages.map((stage) => stage.bars), [8, 8, 4]);
    assert.deepEqual(theme.stages.map((stage) => stage.semitones), [0, 0, 2]);
  }
  assert.equal(bossThemeFor('unknown'), null);
  assert.equal(bossThemeFor('__proto__'), null);
});

test('the stings carry the written notes and a bass in bars 0-1', () => {
  assert.deepEqual(STING_NOTES.victory.map((n) => [n.midi, n.step, n.length]), [
    [60, 0, 1], [60, 1, 1], [64, 2, 1], [67, 3, 2], [64, 5, 1], [67, 6, 1], [72, 7, 6],
  ]);
  assert.deepEqual(STING_NOTES.defeat.map((n) => [n.midi, n.step, n.length]), [
    [67, 0, 2], [65, 2, 2], [63, 4, 2], [62, 6, 2], [60, 8, 5],
  ]);
  assert.deepEqual(STINGS.victory.bassBars, [0, 1]);
  assert.deepEqual(STINGS.defeat.bassBars, [0, 1]);
  assert.deepEqual(STINGS.victory.pad, {
    fromBar: 2, bars: 4, midis: [60, 64, 67, 71, 74], db: -6, gain: 10 ** (-6 / 20),
  });
  assert.equal(STINGS.defeat.stopAtBar, 2);
});

test('every state but silent and defeat sounds in every bar, for all arenas, bosses and stages', () => {
  // Menu.
  {
    const rig = setupMusic();
    rig.music.setState('menu');
    rig.run(8 * (60 / 118 * 4) + 0.3);
    const { counts } = onsetsPerBar(rig, 8, 118);
    assert.ok(counts.every((count) => count > 0), `menu bars: ${counts}`);
    assert.equal(rig.errors, 0);
    assert.ok(rig.maxVoices <= 20);
    rig.music.dispose();
  }

  // Seven arenas in battle and in Sudden Death.
  const arenaBpm = {
    graybox: 136, mossgear: 136, tidelock: 132, cinderkettle: 142,
    nullspire: 138, wickwell: 134, clockloft: 140,
  };
  for (const arenaId of ENUMS.ArenaId) {
    for (const mode of ['battle', 'suddenDeath']) {
      const bpm = mode === 'battle' ? arenaBpm[arenaId] : 160;
      const bars = mode === 'battle' ? 8 : 4;
      const rig = setupMusic();
      rig.music.setScene({ arenaId });
      rig.music.setState(mode);
      rig.run(bars * (60 / bpm * 4) + 0.3);
      const { counts } = onsetsPerBar(rig, bars, bpm);
      assert.ok(counts.every((count) => count > 0), `${mode} ${arenaId} bars: ${counts}`);
      assert.equal(rig.errors, 0, `${mode} ${arenaId}`);
      assert.ok(rig.maxVoices <= 20, `${mode} ${arenaId} voices ${rig.maxVoices}`);
      rig.music.dispose();
    }
  }

  // Three bosses, three stages each.
  const bossBpm = {
    overwick: [144, 150, 158],
    kilnmaw: [132, 140, 150],
    grandwick: [148, 154, 162],
  };
  for (const bossId of ENUMS.BossId) {
    for (let stage = 1; stage <= 3; stage++) {
      const bpm = bossBpm[bossId][stage - 1];
      const bars = stage < 3 ? 8 : 4;
      const rig = setupMusic();
      rig.music.setScene({ bossId, bossStage: stage });
      rig.music.setState('boss');
      rig.run(bars * (60 / bpm * 4) + 0.3);
      const { counts } = onsetsPerBar(rig, bars, bpm);
      assert.ok(counts.every((count) => count > 0), `boss ${bossId} stage ${stage}: ${counts}`);
      assert.equal(rig.errors, 0);
      assert.ok(rig.maxVoices <= 20);
      rig.music.dispose();
    }
  }

  // Victory: sting, bass in bars 0-1 and the calm pad from bar 2, still sounding in later bars.
  {
    const rig = setupMusic();
    rig.music.setState('victory');
    rig.run(8 * (60 / 136 * 4) + 0.3);
    const { counts } = onsetsPerBar(rig, 8, 136);
    assert.ok(counts.every((count) => count > 0), `victory bars: ${counts}`);
    assert.equal(rig.errors, 0);
    rig.music.dispose();
  }
});

test('defeat sounds only in bars 0-1', () => {
  const bpm = 104;
  const barLen = 60 / bpm * 4;
  const rig = setupMusic();
  rig.music.setState('defeat');
  rig.run(3 * barLen + 0.3);
  const { counts } = onsetsPerBar(rig, 3, bpm);
  assert.ok(counts[0] > 0 && counts[1] > 0, `defeat bars 0-1: ${counts}`);
  assert.equal(counts[2], 0, `defeat bar 2: ${counts}`);
  assert.equal(rig.ctx.sounding().length, 0);
  rig.music.dispose();
});

test('defeat ends silent even when setState asks for defeat every frame', () => {
  const rig = setupMusic();
  const frames = Math.round((3 * (60 / 104 * 4) + 0.5) / TICK);
  for (let i = 0; i < frames; i++) {
    rig.ctx.advance(TICK);
    rig.music.setState('defeat');
    rig.music.update();
  }
  const stats = rig.music.getStats();
  assert.deepEqual([stats.state, stats.playing, stats.voices, stats.errors], ['silent', false, 0, 0]);
  assert.equal(rig.ctx.nodes.size, rig.idle);
  rig.music.dispose();
});

test('state and scene changes wait for the bar line, while victory, defeat and silent interrupt at once', () => {
  // Menu to battle: the menu section stays until the next bar line.
  {
    const rig = setupMusic();
    rig.music.setState('menu');
    rig.run(0.5);
    const before = inspectSection(rig.ctx, rig.output);
    assert.equal(rig.music.getStats().state, 'menu');
    rig.music.setState('battle');
    rig.run(0.5);
    assert.equal(rig.music.getStats().state, 'menu');
    assert.equal(inspectSection(rig.ctx, rig.output).bus, before.bus);
    rig.run(1.4);
    assert.equal(rig.music.getStats().state, 'battle');
    assert.notEqual(inspectSection(rig.ctx, rig.output).bus, before.bus);
    rig.music.dispose();
  }
  // Arena scene change in battle: the old section stays until the next bar line.
  {
    const rig = setupMusic();
    rig.music.setState('battle');
    rig.music.setScene({ arenaId: 'mossgear' });
    rig.run(0.5);
    const before = inspectSection(rig.ctx, rig.output);
    rig.music.setScene({ arenaId: 'tidelock' });
    rig.run(0.6);
    assert.equal(inspectSection(rig.ctx, rig.output).bus, before.bus);
    rig.run(1.2);
    assert.notEqual(inspectSection(rig.ctx, rig.output).bus, before.bus);
    assert.equal(rig.music.getStats().state, 'battle');
    rig.music.dispose();
  }
  // Immediate states interrupt mid-bar and fade the old bus to silence within 50 ms.
  for (const state of ['victory', 'defeat', 'silent']) {
    const rig = setupMusic();
    rig.music.setState('battle');
    rig.run(0.5);
    const old = inspectSection(rig.ctx, rig.output);
    assert.ok(old.bus);
    rig.music.setState(state);
    rig.step();
    const stats = rig.music.getStats();
    assert.equal(stats.state, state);
    assert.equal(stats.playing, state !== 'silent');
    rig.run(0.0505);
    const last = old.bus.gain.events.at(-1);
    assert.equal(last.kind, 'exp');
    assert.equal(last.value, 1e-4);
    near(old.bus.gain.value, 1e-4, 1e-9, `${state} old bus`);
    assert.ok(!rig.ctx.nodes.has(old.bus), `${state} old bus is disconnected on a later update`);
    if (state !== 'silent') {
      const next = inspectSection(rig.ctx, rig.output);
      assert.ok(next.bus && next.bus !== old.bus);
      near(next.bus.gain.value, 1, 1e-9);
    }
    rig.music.dispose();
  }
});

test('chain tempo and key changes wait for the bar line', () => {
  const rig = setupMusic();
  rig.music.setState('battle');
  rig.music.setScene({ arenaId: 'mossgear' });
  rig.run(0.5);
  rig.music.handleEvents([{ type: 'overcharged' }]);
  rig.run(2.8);
  const oldStep = 60 / 136 / 4;
  const chainStep = 60 / (136 * 1.03) / 4;
  const starts = [...rig.starts].sort((a, b) => a - b);
  const first = starts[0];
  const barLine = first + 16 * oldStep;
  const nearBar = starts.filter((time) => time >= barLine - 1e-5 && time <= barLine + 1e-5);
  assert.ok(nearBar.some((time) => Math.abs(time - barLine) < 1e-4), 'the new bar starts on the old grid');
  const after = starts.filter((time) => time > barLine + 1e-4);
  assert.ok(after.length > 0);
  near(after[0] - barLine, chainStep, 1e-4, 'the chain tempo starts on the next 16th');
  const before = starts.filter((time) => time < barLine - 1e-4);
  assert.ok(before.length > 0);
  near(barLine - before.at(-1), oldStep, 1e-4, 'the old tempo runs to the bar line');
  rig.music.dispose();
});

test('a 60 second clock jump starts notes of at most two steps and none before the clock', () => {
  const rig = setupMusic();
  rig.music.setState('battle');
  rig.run(3);
  rig.music.handleEvents([{ type: 'blast', tier: 1, chainIndex: 1 }]);
  rig.run(0.5);
  const oldNodes = new Set(rig.ctx.nodes);
  const clock = rig.ctx.currentTime + 60;
  rig.ctx.advance(60);
  rig.music.update();
  const fresh = [...rig.ctx.nodes].filter((node) => !oldNodes.has(node)
    && (node.kind === 'oscillator' || node.kind === 'noise') && node.startTime !== null);
  assert.ok(fresh.length > 0);
  for (const source of fresh) {
    assert.ok(source.startTime >= clock, `source at ${source.startTime} before ${clock}`);
  }
  const distinct = [...new Set(fresh.map((source) => source.startTime))].sort((a, b) => a - b);
  assert.ok(distinct.length <= 2, `${distinct.length} step onsets at once`);
  assert.equal(rig.music.getStats().errors, 0);
  rig.music.dispose();
});

test('ten simulated minutes of seeded random states, scenes and events stay bounded and clean', () => {
  const rig = setupMusic();
  let seed = 0x2f6e2b1;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const states = ['silent', 'menu', 'battle', 'suddenDeath', 'boss', 'victory', 'defeat'];
  const arenas = ['graybox', 'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft', 'other'];
  const bosses = ['overwick', 'kilnmaw', 'grandwick', 'other'];
  const events = [
    { type: 'blast', tier: 1, chainIndex: 1 },
    { type: 'blast', tier: 2, chainIndex: 4 },
    { type: 'blast', tier: 3, chainIndex: 7 },
    { type: 'player_hurt' },
    { type: 'crate_broken' },
    { type: 'bomb_pumped', tier: 2 },
    { type: 'bomb_pumped', tier: 1 },
    { type: 'chain_ended', count: 3 },
    { type: 'chain_ended', count: 2 },
    { type: 'overcharged' },
  ];
  const frames = 60 * 600;
  let worst = 0;
  for (let frame = 0; frame < frames; frame++) {
    if (frame % 300 === 0) {
      const choice = random();
      if (choice < 0.25) rig.music.setState(pick(states));
      else if (choice < 0.5) rig.music.setScene({ arenaId: pick(arenas) });
      else if (choice < 0.65) rig.music.setScene({ bossId: pick(bosses), bossStage: 1 + Math.floor(random() * 3) });
      else if (choice < 0.8) rig.music.setScene({ exposed: random() < 0.5 });
      else {
        rig.music.setState(pick(states));
        rig.music.setScene({ arenaId: pick(arenas), bossId: pick(bosses), bossStage: 1 + Math.floor(random() * 3) });
      }
    }
    if (random() < 0.1) {
      const count = 1 + Math.floor(random() * 5);
      const batch = [];
      for (let i = 0; i < count; i++) batch.push({ ...pick(events), tick: frame });
      rig.music.handleEvents(batch);
    }
    rig.ctx.advance(TICK);
    rig.music.update();
    const stats = rig.music.getStats();
    if (stats.voices > worst) worst = stats.voices;
    assert.ok(stats.voices <= 20, `voices ${stats.voices} at frame ${frame}`);
    assert.equal(stats.errors, 0, `errors at frame ${frame}`);
  }
  assert.ok(worst <= 20);
  rig.music.setState('silent');
  rig.run(3);
  const stats = rig.music.getStats();
  assert.deepEqual([stats.state, stats.playing, stats.voices, stats.errors], ['silent', false, 0, 0]);
  assert.equal(rig.ctx.nodes.size, rig.idle);
  rig.music.dispose();
});

test('dispose in mid-bar leaves no music node behind', () => {
  const rig = setupMusic();
  rig.music.setScene({ bossId: 'grandwick', bossStage: 2 });
  rig.music.setState('boss');
  rig.run(1.2);
  assert.ok(rig.music.getStats().voices > 0);
  assert.ok(rig.ctx.nodes.size > rig.idle);
  rig.music.dispose();
  assert.equal(rig.ctx.nodes.size, rig.idle);
  assert.deepEqual(rig.music.getStats(), { state: 'silent', playing: false, voices: 0, errors: 0 });
  rig.music.dispose();
  rig.music.setState('battle');
  rig.music.update();
  assert.equal(rig.ctx.nodes.size, rig.idle);
});

test('createMusic needs no context and never throws on bad calls', () => {
  for (const options of [undefined, {}, { ctx: null, output: null }]) {
    const music = createMusic(options);
    assert.doesNotThrow(() => {
      music.setState('battle');
      music.setScene({ arenaId: 'mossgear', bossId: 'overwick', bossStage: 2, exposed: true });
      music.handleEvents([{ type: 'blast' }, null, 7]);
      music.update();
    });
    assert.deepEqual(music.getStats(), { state: 'silent', playing: false, voices: 0, errors: 0 });
    music.dispose();
  }
  const rig = setupMusic();
  assert.doesNotThrow(() => {
    for (const bad of [null, 7, '', 'polka', 'toString', '__proto__', {}, Symbol('x')]) rig.music.setState(bad);
    rig.music.setScene(null);
    rig.music.setScene({ arenaId: 7, bossStage: 'x', exposed: 'yes' });
    rig.music.handleEvents(null);
    rig.music.handleEvents([null, undefined, 4, { type: 'blast', tier: 'x', chainIndex: null }]);
    rig.run(0.2);
  });
  assert.equal(rig.music.getStats().errors, 0);
  rig.music.dispose();
});

test('createAudio on a FakeContext unlocks, plays menu music for two seconds and leaves no node after dispose', async () => {
  const ctx = new FakeContext();
  const audio = createAudio({ contextFactory: () => ctx });
  await audio.unlock();
  const afterUnlock = ctx.nodes.size;
  audio.setMusic('menu');
  let heard = false;
  for (let frame = 0; frame < 120; frame++) {
    ctx.advance(TICK);
    audio.update();
    if (ctx.sounding().length > 0) heard = true;
  }
  assert.ok(heard, 'menu music made sound');
  assert.ok(ctx.nodes.size > afterUnlock, 'music nodes were built');
  assert.equal(audio.getStats().music, 'menu');
  audio.dispose();
  assert.equal(ctx.nodes.size, 1, 'only the destination remains');
});
