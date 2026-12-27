import test from 'node:test';
import assert from 'node:assert/strict';

import { GRAYBOX_ARENA } from '../../../src/contracts/constants.js';
import { createInitialState, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { MIX, createAudio, isWarning } from '../../../src/audio/index.js';
import { FakeContext } from '../helpers/fake-context.js';

const pos = { x: 0, y: 0, z: 0 };
const boss = (phase, attack = null) => ({ type: 'boss_changed', phase, attack, stage: 1, targetPos: pos });
const ring = (phase) => ({ type: 'ring_changed', phase, radius: 9, nextRadius: 8, ticks: 120 });
const prop = (type, kind) => ({ type, propId: 1, kind, pos, ticks: 5, blastId: 1, byId: 0 });

const WARNINGS = {
  bridge: { type: 'bridge_warned', solidId: 1, pos, ticks: 120 },
  drop: { type: 'drop_warned', pos, ticks: 60 },
  mutator: { type: 'mutator_warned', mutatorId: 'hotPotato', ticks: 120 },
  ringWarn: ring('warn'),
  ringFinal: ring('final'),
  slam: boss('telegraph', 'slam'),
  waxSpit: boss('telegraph', 'waxSpit'),
  spin: boss('telegraph', 'spin'),
  mine: prop('prop_primed', 'mine'),
};

// Tonal actions that once drowned the blasts, with the most each may add up to at one moment.
const ACTIONS = {
  ringShrink: ring('shrink'),
  hunt: boss('hunt'),
  exposed: boss('exposed'),
  down: boss('down'),
  sleep: boss('sleep'),
  slam: boss('attack', 'slam'),
  waxSpit: boss('attack', 'waxSpit'),
  crystalPrimed: prop('prop_primed', 'crystal'),
  crystal: prop('prop_detonated', 'crystal'),
  barrel: prop('prop_detonated', 'barrel'),
  bridgeRestored: { type: 'bridge_restored', solidId: 1, pos },
  curse: { type: 'curse_changed', playerId: 0, fromId: null, kind: 'slowpoke' },
  curseOver: { type: 'curse_changed', playerId: 0, fromId: 'slowpoke', kind: null },
  countdown: { type: 'match_phase', phase: 'countdown', round: 1 },
  intro: { type: 'match_phase', phase: 'intro', round: 1 },
};

function makeState() {
  const state = createInitialState({
    seed: 7, arena: GRAYBOX_ARENA, slots: createSlots(['human', 'human', 'human', 'human']),
    rules: createMatchRules(), boss: null,
  });
  state.tick = 100;
  for (const player of state.players) player.pos = { ...pos };
  return state;
}

/**
 * Highest sum of all envelopes at one moment. Notes that follow each other must not be added together:
 * a recipe with three calls in a row is as loud as one call.
 */
async function momentPeak(event) {
  const ctx = new FakeContext();
  const audio = createAudio({ contextFactory: () => ctx });
  await audio.unlock();
  const before = new Set(ctx.nodes);
  audio.handleEvents([{ tick: 1, ...event }], makeState());
  const envelopes = [...ctx.nodes].filter((node) => !before.has(node) && node.kind === 'gain'
    && node.gain.events.some((item) => item.kind === 'linear'));
  assert.ok(envelopes.length > 0, `${event.type} plays`);
  let peak = 0;
  for (let ms = 0; ms <= 2000; ms += 1) {
    const time = ctx.currentTime + ms / 1000;
    peak = Math.max(peak, envelopes.reduce((sum, node) => sum + node.gain.at(time), 0));
  }
  audio.dispose();
  return peak;
}

test('every warning reaches the master at a clear level, and none can fill the headroom alone', async () => {
  for (const [name, event] of Object.entries(WARNINGS)) {
    assert.equal(isWarning(event), true, name);
    const out = (await momentPeak(event)) * MIX.warn * 0.8;
    // Rendered in Chrome, 0.4 here is a peak of -11 dBFS a side. Below 0.3 a chain covers the warning;
    // above 1.0 three warnings and a Tier 3 blast clip. The horn and the noise lose level in their filters.
    const top = ['ringWarn', 'ringFinal', 'waxSpit'].includes(name) ? 0.95 : 0.65;
    assert.ok(out >= 0.3 && out <= top, `${name} is ${out.toFixed(2)}`);
  }
});

test('routine boss, ring, prop and phase sounds stay well below a blast', async () => {
  for (const [name, event] of Object.entries(ACTIONS)) {
    assert.equal(isWarning(event), false, name);
    const peak = await momentPeak(event);
    assert.ok(peak <= 1.05, `${name} adds up to ${peak.toFixed(2)}`);
  }
});

test('a drop warning does not duck the mix, every other warning does', async () => {
  for (const [name, event] of Object.entries(WARNINGS)) {
    const ctx = new FakeContext();
    const audio = createAudio({ contextFactory: () => ctx });
    await audio.unlock();
    const gains = [...ctx.nodes].filter((node) => node.kind === 'gain');
    audio.handleEvents([{ tick: 1, ...event }], makeState());
    ctx.advance(0.06);
    const expected = name === 'drop' ? 1 : 10 ** (MIX.warnDuck.sfx / 20);
    assert.ok(Math.abs(gains[4].gain.value - expected) < 0.03, `${name}: ${gains[4].gain.value}`);
    audio.dispose();
  }
});
