import test from 'node:test';
import assert from 'node:assert/strict';

import { createMusic } from '../../../src/audio/music/index.js';
import { STINGS } from '../../../src/audio/music/themes.js';
import { FakeContext } from '../helpers/fake-context.js';

const TICK = 1 / 60;

function rig(state) {
  const ctx = new FakeContext();
  const output = ctx.createGain();
  const music = createMusic({ ctx, output });
  music.setState(state);
  const run = (seconds, each) => {
    for (let i = 0; i < Math.round(seconds / TICK); i++) { ctx.advance(TICK); each?.(); music.update(); }
  };
  return { ctx, music, run };
}

test('a slow frame over the end of the defeat sting never swallows the music that waits', () => {
  // The sting ends 4.615 s after it starts. Each hitch jumps over that bar line from another moment.
  for (const next of ['menu', 'battle', 'boss']) {
    for (let start = 4.2; start < 4.7; start += 0.05) {
      const { ctx, music, run } = rig('defeat');
      run(3);
      music.setState(next);
      run(start - 3);
      ctx.advance(0.4);
      music.update();
      run(3, () => music.setState(next));
      const stats = music.getStats();
      assert.equal(stats.state, next, `${next}, hitch at ${start.toFixed(2)} s`);
      assert.ok(stats.voices > 0);
      assert.equal(stats.errors, 0);
      music.dispose();
    }
  }
});

test('defeat with nothing waiting still ends silent after a slow frame', () => {
  const { ctx, music, run } = rig('defeat');
  run(4.4);
  ctx.advance(0.4);
  run(1, () => music.setState('defeat'));
  assert.deepEqual(music.getStats(), { state: 'silent', playing: false, voices: 0, errors: 0 });
});

test('the victory pad is 6 dB below the sting melody', () => {
  const { ctx, run } = rig('victory');
  const into = (node) => [...ctx.nodes].filter((other) => other.outputs.has(node));
  // Levels of the voices on the two filtered stems, where the melody (lead) and the pad (chordArp) play. A voice is
  // decays -> level -> out -> panner -> stem -> lowpass.
  const levels = () => [...ctx.nodes].filter((node) => node.kind === 'biquad').flatMap(into).flatMap(into)
    .filter((node) => node.kind === 'panner').flatMap(into).flatMap(into).map((node) => node.gain.value);
  run(0.1);
  const melody = levels();
  run(5.9);
  const pad = levels();
  assert.ok(melody.length > 0 && pad.length > 0);
  const decibels = 20 * Math.log10(Math.max(...pad) / Math.max(...melody));
  assert.ok(Math.abs(decibels + 6) < 0.1, `${decibels} dB`);
});

test('the defeat bass stays in the C minor of its melody', () => {
  for (const midi of STINGS.defeat.bassNotes) {
    assert.ok([0, 2, 3, 5, 7, 8, 10].includes(midi % 12), `MIDI ${midi}`);
  }
  assert.equal(STINGS.defeat.bassNotes.at(-1) % 12, 0, 'ends on its key note');
});
