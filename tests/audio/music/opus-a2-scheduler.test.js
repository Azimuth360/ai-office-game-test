import test from 'node:test';
import assert from 'node:assert/strict';
import { ENUMS } from '../../../src/contracts/constants.js';
import { LEAD_S } from '../../../src/audio/voices.js';
import {
  IMMEDIATE_STATES, LOOKAHEAD_SEC, SCHEDULER_TICK_MS, START_LEAD_SEC, STATE_DEFAULTS, STEPS_PER_BAR, createScheduler,
} from '../../../src/audio/music/scheduler.js';
import { FakeContext } from '../helpers/fake-context.js';

const TICK = SCHEDULER_TICK_MS / 1000;
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-9, `${message ?? 'values differ'}: ${a} and ${b}`);
const sixteenth = (bpm) => 60 / bpm / 4;

/** A scheduler that logs every step and change, together with the clock at that moment. */
function setup({ state, onStep, onChange } = {}) {
  const ctx = new FakeContext(state);
  const steps = [];
  const changes = [];
  const music = createScheduler({
    ctx,
    onStep(step) { steps.push({ ...step, now: ctx.currentTime }); onStep?.(step, music); },
    onChange(change) { changes.push({ ...change, now: ctx.currentTime }); onChange?.(change, music); },
  });
  const run = (seconds, tick = TICK) => {
    for (let n = Math.round(seconds / tick); n > 0; n--) { ctx.advance(tick); music.update(); }
  };
  return { ctx, music, steps, changes, run };
}

/** Runs until the given step of a bar was the last one handed out. */
function runTo(rig, step) {
  for (let n = 0; n < 1000; n++) {
    if (rig.steps.at(-1)?.step === step) return;
    rig.run(TICK);
  }
  assert.fail(`never reached step ${step}`);
}

const ahead = (steps) => {
  for (const s of steps) {
    assert.ok(Number.isFinite(s.time));
    assert.ok(s.time >= s.now + LEAD_S - 1e-9, `step at ${s.time} is late at ${s.now}`);
    assert.ok(s.time < s.now + LOOKAHEAD_SEC, `step at ${s.time} is too early at ${s.now}`);
  }
};

test('the tempo table covers every MusicState with the numbers of the plan', () => {
  assert.deepEqual(Object.keys(STATE_DEFAULTS).sort(), [...ENUMS.MusicState].sort());
  const bpm = Object.fromEntries(Object.entries(STATE_DEFAULTS).map(([state, d]) => [state, d.bpm]));
  assert.deepEqual(bpm, { silent: 0, menu: 118, battle: 136, suddenDeath: 160, boss: 144, victory: 136, defeat: 104 });
  assert.equal(STATE_DEFAULTS.suddenDeath.semitones, 2);
  assert.deepEqual([...IMMEDIATE_STATES].sort(), ['defeat', 'silent', 'victory']);
  assert.deepEqual([LOOKAHEAD_SEC, SCHEDULER_TICK_MS, START_LEAD_SEC, STEPS_PER_BAR], [0.1, 25, 0.015, 16]);
});

test('it is silent until a request, then starts at once on bar 0', () => {
  const rig = setup();
  rig.run(1);
  assert.equal(rig.steps.length, 0);
  rig.music.request('menu');
  assert.equal(rig.steps.length, 0, 'a request alone schedules nothing');
  assert.deepEqual([rig.music.getStats().state, rig.music.getStats().pending], ['silent', 'menu']);
  rig.music.update();
  near(rig.steps[0].time, 1 + START_LEAD_SEC);
  const { now, time, ...first } = rig.steps[0];
  assert.deepEqual(first, {
    state: 'menu', theme: null, bpm: 118, semitones: 0, bar: 0, step: 0, seconds: sixteenth(118),
  });
  assert.equal(rig.changes.length, 1);
  assert.equal(rig.changes[0].from.state, 'silent');
  assert.equal(rig.changes[0].to.state, 'menu');
  assert.equal(rig.changes[0].time, time);
  assert.deepEqual(rig.music.getStats(), {
    state: 'menu', theme: null, bpm: 118, semitones: 0, playing: true, pending: null, skipped: 0, errors: 0,
  });
});

test('every step comes once, in order, inside the look-ahead window, at any update rate', () => {
  for (const tick of [1 / 240, 1 / 60, TICK, 1 / 30, 0.09]) {
    const rig = setup();
    rig.music.request('battle');
    rig.music.update();
    rig.run(20, tick);
    assert.ok(rig.steps.length > 180);
    rig.steps.forEach((s, i) => {
      assert.equal(s.bar * STEPS_PER_BAR + s.step, i);
      near(s.time, START_LEAD_SEC + i * sixteenth(136));
    });
    ahead(rig.steps);
    assert.equal(rig.music.getStats().skipped, 0);
  }
});

test('calling update twice at the same moment repeats nothing', () => {
  const rig = setup();
  rig.music.request('menu');
  rig.music.update();
  const count = rig.steps.length;
  for (let i = 0; i < 10; i++) rig.music.update();
  assert.equal(rig.steps.length, count);
});

test('a looping change waits for the bar line, from any step, and meets it exactly', () => {
  for (let from = 0; from < STEPS_PER_BAR; from++) {
    const rig = setup();
    rig.music.request('battle', { theme: 'tidelock', bpm: 132 });
    rig.music.update();
    runTo(rig, from);
    rig.music.request('suddenDeath', { theme: 'tidelock' });
    assert.equal(rig.music.getStats().pending, 'suddenDeath');
    rig.run(4);
    const first = rig.steps.findIndex((s) => s.state === 'suddenDeath');
    assert.equal(first % STEPS_PER_BAR, 0, `requested after step ${from}`);
    assert.equal(first, STEPS_PER_BAR, 'the very next bar line');
    near(rig.steps[first].time, START_LEAD_SEC + first * sixteenth(132), 'no gap and no overlap');
    near(rig.steps[first + 1].time - rig.steps[first].time, sixteenth(160));
    assert.deepEqual([rig.steps[first].bar, rig.steps[first].step], [0, 0]);
    assert.equal(rig.steps[first].semitones, 2);
    assert.equal(rig.changes.at(-1).time, rig.steps[first].time);
    ahead(rig.steps);
  }
});

test('many tempo changes add up to the exact sum of their bars', () => {
  const rig = setup();
  const tempos = [118, 136, 132, 142, 138, 160, 144, 150, 158, 101.7];
  rig.music.request('battle', { bpm: tempos[0] });
  rig.music.update();
  let bars = 0;
  let expected = START_LEAD_SEC;
  while (bars < 200) {
    runTo(rig, 3);
    const bpm = tempos[(bars + 1) % tempos.length];
    rig.music.request('battle', { bpm });
    expected += STEPS_PER_BAR * sixteenth(tempos[bars % tempos.length]);
    runTo(rig, 0);
    bars += 1;
    near(rig.steps.at(-1).time, expected, `bar ${bars}`);
    assert.equal(rig.steps.at(-1).bpm, bpm);
  }
  assert.equal(rig.steps.length, 200 * STEPS_PER_BAR + 1);
});

test('a new tempo or key alone keeps the place in the tune; a new state or theme starts it over', () => {
  const rig = setup();
  rig.music.request('battle', { theme: 'mossgear' });
  rig.music.update();
  runTo(rig, 5);
  rig.music.request('battle', { theme: 'mossgear', bpm: 140, semitones: 1 });
  runTo(rig, 0);
  assert.deepEqual([rig.steps.at(-1).bar, rig.steps.at(-1).bpm, rig.steps.at(-1).semitones], [1, 140, 1]);
  runTo(rig, 5);
  rig.music.request('battle', { theme: 'mossgear' });
  runTo(rig, 0);
  assert.deepEqual([rig.steps.at(-1).bar, rig.steps.at(-1).bpm], [2, 136]);
  runTo(rig, 5);
  rig.music.request('battle', { theme: 'nullspire' });
  runTo(rig, 0);
  assert.deepEqual([rig.steps.at(-1).bar, rig.steps.at(-1).theme], [0, 'nullspire']);
});

test('the latest request wins, and asking for what already plays cancels a waiting change', () => {
  const rig = setup();
  rig.music.request('menu');
  rig.music.update();
  runTo(rig, 2);
  rig.music.request('battle');
  rig.music.request('boss');
  runTo(rig, 0);
  assert.equal(rig.steps.at(-1).state, 'boss');
  runTo(rig, 2);
  rig.music.request('menu');
  rig.music.request('boss');
  assert.equal(rig.music.getStats().pending, null);
  rig.run(5);
  assert.equal(rig.steps.at(-1).state, 'boss');
  assert.equal(rig.changes.length, 2);
});

test('repeating the same request every frame changes nothing', () => {
  const plain = setup();
  const eager = setup();
  for (const rig of [plain, eager]) { rig.music.request('defeat'); rig.music.update(); }
  for (let i = 0; i < 400; i++) {
    eager.music.request('defeat');
    plain.run(TICK);
    eager.run(TICK);
  }
  assert.deepEqual(eager.steps, plain.steps);
  assert.equal(eager.changes.length, 1);
});

test('victory, defeat and silent interrupt in the middle of a bar', () => {
  for (const state of IMMEDIATE_STATES) {
    const rig = setup();
    rig.music.request('battle');
    rig.music.update();
    runTo(rig, 6);
    rig.music.request('suddenDeath'); // is dropped
    rig.music.request(state);
    const before = rig.steps.length;
    rig.music.update();
    const change = rig.changes.at(-1);
    assert.equal(change.to.state, state);
    near(change.time, rig.ctx.currentTime + START_LEAD_SEC);
    if (state !== 'silent') {
      const first = rig.steps[before];
      assert.deepEqual([first.state, first.bar, first.step, first.time], [state, 0, 0, change.time]);
    }
    rig.run(10);
    assert.equal(rig.changes.length, 2, 'the change that was waiting is gone');
    assert.equal(rig.music.getStats().playing, state !== 'silent');
    if (state === 'silent') assert.equal(rig.steps.length, before);
    ahead(rig.steps);
  }
});

test('an interrupting state that is asked for again with another tempo starts over on a whole bar', () => {
  const rig = setup();
  rig.music.request('victory');
  rig.music.update();
  runTo(rig, 7);
  rig.music.request('victory', { bpm: 120 });
  const before = rig.steps.length;
  rig.music.update();
  assert.deepEqual([rig.steps[before].bar, rig.steps[before].step, rig.steps[before].bpm], [0, 0, 120]);
});

test('a sting is left on a bar line, and stop() then start again works', () => {
  const rig = setup();
  rig.music.request('victory');
  rig.music.update();
  runTo(rig, 9);
  rig.music.request('menu');
  runTo(rig, 0);
  assert.equal(rig.steps.at(-1).state, 'menu');
  near(rig.steps.at(-1).time, START_LEAD_SEC + 16 * sixteenth(136));
  rig.music.stop();
  rig.run(3);
  assert.deepEqual([rig.music.getStats().state, rig.music.getStats().playing], ['silent', false]);
  const before = rig.steps.length;
  rig.music.request('menu');
  rig.music.update();
  near(rig.steps[before].time, rig.ctx.currentTime + START_LEAD_SEC);
  assert.equal(rig.steps[before].bar, 0);
});

test('after a sleeping tab the missed notes are dropped and the tune is where it would have been', () => {
  for (const sleep of [0.15, 0.5, 1.7646, 7, 61.3, 3600, 86400]) {
    const rig = setup();
    rig.music.request('battle');
    rig.music.update();
    rig.run(3);
    const before = rig.steps.length;
    rig.ctx.advance(sleep);
    rig.music.update();
    const burst = rig.steps.length - before;
    assert.ok(burst <= 1 + Math.ceil(LOOKAHEAD_SEC / sixteenth(136)), `${burst} steps at once after ${sleep} s`);
    rig.run(3);
    ahead(rig.steps);
    const { skipped } = rig.music.getStats();
    assert.ok(skipped > 0);
    const next = rig.steps[before];
    const index = next.bar * STEPS_PER_BAR + next.step;
    assert.equal(index, before + skipped);
    assert.ok(Math.abs(next.time - (START_LEAD_SEC + index * sixteenth(136))) < 1e-6, 'still on the old grid');
    assert.ok(next.time - (3 + sleep) < LEAD_S + sixteenth(136) + 1e-6, 'and no longer silence than one step');
  }
});

test('a step that is due almost now is late too, whatever the length of the pause', () => {
  for (let pause = 0.1; pause < 0.35; pause += 0.001) {
    const rig = setup();
    rig.music.request('battle');
    rig.music.update();
    rig.ctx.advance(pause);
    rig.music.update();
    ahead(rig.steps);
  }
});

test('a change that was waiting while the tab slept still lands on a bar line', () => {
  const rig = setup();
  rig.music.request('menu');
  rig.music.update();
  runTo(rig, 4);
  rig.music.request('battle');
  rig.ctx.advance(33.3);
  rig.music.update();
  rig.run(4);
  const first = rig.steps.findIndex((s) => s.state === 'battle');
  const bars = (rig.steps[first].time - START_LEAD_SEC) / (STEPS_PER_BAR * sixteenth(118));
  assert.ok(Math.abs(bars - Math.round(bars)) < 1e-6, `${bars} bars`);
  assert.equal(rig.steps[first - 1].step, 15);
  assert.deepEqual([rig.steps[first].bar, rig.steps[first].step], [0, 0]);
  ahead(rig.steps);
});

test('while the context is not running nothing is handed out, and nothing bursts out on resume', async () => {
  for (const state of ['suspended', 'interrupted']) {
    const rig = setup({ state });
    rig.music.request('menu');
    for (let i = 0; i < 500; i++) rig.music.update();
    assert.equal(rig.steps.length + rig.changes.length, 0);
    assert.equal(rig.music.getStats().pending, 'menu');
    await rig.ctx.resume();
    rig.music.update();
    near(rig.steps[0].time, START_LEAD_SEC);
    rig.run(2);
    rig.ctx.state = state;
    const before = rig.steps.length;
    for (let i = 0; i < 500; i++) rig.music.update();
    assert.equal(rig.steps.length, before);
    await rig.ctx.resume();
    rig.run(2);
    assert.equal(rig.music.getStats().skipped, 0, 'the clock stood still, so nothing was missed');
    rig.steps.forEach((s, i) => assert.equal(s.bar * STEPS_PER_BAR + s.step, i));
    ahead(rig.steps);
  }
});

test('a callback that throws is counted, and the music goes on', () => {
  const fail = () => { throw new Error('bad pattern'); };
  const rig = setup({ onStep: fail, onChange: fail });
  rig.music.request('battle');
  assert.doesNotThrow(() => { rig.music.update(); rig.run(5); });
  rig.steps.forEach((s, i) => assert.equal(s.bar * STEPS_PER_BAR + s.step, i));
  assert.equal(rig.music.getStats().errors, rig.steps.length + 1);
});

test('callbacks may call the scheduler, even against each other, without a loop', () => {
  const rig = setup({
    onStep: (step, music) => {
      if (step.state === 'defeat' && step.bar >= 2) music.stop();
    },
  });
  rig.music.request('defeat');
  rig.music.update();
  rig.run(10);
  assert.equal(rig.music.getStats().state, 'silent');
  assert.equal(rig.steps.length, 2 * STEPS_PER_BAR + 1);

  // One update hands out both step 15 and the bar line here, so the bar line itself meets this stop().
  const fast = setup({ onStep: (step, music) => { if (step.step === 15) music.stop(); } });
  fast.music.request('battle', { bpm: 300 });
  fast.music.update();
  fast.run(2.7, 0.09);
  assert.equal(fast.steps.length, STEPS_PER_BAR);
  assert.ok(fast.steps.every((s) => s.state === 'battle'));
  assert.equal(fast.music.getStats().playing, false);

  const flip = setup({ onStep: (step, music) => music.request(step.state === 'victory' ? 'defeat' : 'victory') });
  flip.music.request('victory');
  flip.music.update();
  assert.ok(flip.steps.length <= 2, `${flip.steps.length} steps in one update`);

  const again = setup({ onChange: (change, music) => music.request(change.to.state === 'menu' ? 'boss' : 'menu') });
  again.music.request('menu');
  again.music.update();
  again.run(6);
  assert.ok(again.changes.length >= 3 && again.changes.length <= 5, `${again.changes.length} changes in 6 s`);
});

test('dispose is final, also from inside a callback', () => {
  for (const hook of ['onStep', 'onChange']) {
    const rig = setup({ [hook]: (_, music) => music.dispose() });
    rig.music.request('battle');
    rig.music.update();
    const count = rig.steps.length;
    assert.equal(count, hook === 'onStep' ? 1 : 0);
    rig.music.request('menu');
    rig.run(5);
    rig.music.dispose();
    assert.equal(rig.steps.length, count);
    assert.deepEqual([rig.music.getStats().playing, rig.music.getStats().pending], [false, null]);
  }
});

test('without a context, or with bad input, nothing plays and nothing throws', () => {
  for (const music of [createScheduler(), createScheduler({ ctx: null, onStep: assert.fail }),
    createScheduler({ ctx: { currentTime: NaN }, onStep: assert.fail })]) {
    music.request('battle');
    music.update();
    assert.equal(music.getStats().playing, false);
    music.stop();
    music.dispose();
  }
  const rig = setup();
  for (const bad of [undefined, null, 7, '', 'polka', 'toString', '__proto__', {}, Symbol('x')]) rig.music.request(bad);
  assert.equal(rig.music.getStats().pending, null);
  rig.music.request('battle', { bpm: NaN, semitones: Infinity, theme: 4 });
  rig.music.update();
  assert.deepEqual([rig.steps[0].bpm, rig.steps[0].semitones, rig.steps[0].theme], [136, 0, null]);
  for (const bpm of [0, -120, 1e9, Infinity, '140']) {
    rig.music.request('battle', { bpm });
    assert.equal(rig.music.getStats().pending, null, `bpm ${String(bpm)} falls back to the default`);
  }
  rig.music.request('menu', null);
  assert.equal(rig.music.getStats().pending, 'menu');
});

test('it needs no timer, makes no nodes, and two runs are the same', (t) => {
  const timers = ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask']
    .map((name) => t.mock.method(globalThis, name));
  const play = () => {
    const rig = setup();
    const idle = rig.ctx.nodes.size;
    rig.music.request('menu');
    for (let i = 0; i < 8; i++) {
      rig.music.request(['battle', 'boss', 'suddenDeath', 'victory'][i % 4], { theme: `t${i}` });
      rig.run(7.3, 1 / 60);
      if (i === 5) rig.ctx.advance(12.34);
    }
    assert.equal(rig.ctx.nodes.size, idle);
    assert.equal(rig.ctx.created, 0);
    return { steps: rig.steps, changes: rig.changes };
  };
  assert.deepEqual(play(), play());
  for (const timer of timers) assert.equal(timer.mock.callCount(), 0);
});

test('ten simulated minutes at 60 updates per second stay on the grid', () => {
  const rig = setup();
  rig.music.request('boss');
  rig.music.update();
  rig.run(600, 1 / 60);
  ahead(rig.steps);
  assert.equal(rig.music.getStats().skipped, 0);
  assert.ok(rig.steps.length >= Math.floor(600 / sixteenth(144)));
  const last = rig.steps.at(-1);
  near(last.time, START_LEAD_SEC + (rig.steps.length - 1) * sixteenth(144));
});
