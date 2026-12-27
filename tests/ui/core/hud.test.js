import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import {
  bombSizeLabel, chainTierFor, formatTime,
} from '../../../src/ui/hud/index.js';
import { CHAIN, CHARACTER_NAMES, ENUMS, MUTATORS } from '../../../src/contracts/constants.js';
import { makeEvent } from '../../../src/contracts/events.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  makeState, makeView, screenRoot, visibleText,
} from '../helpers/fixtures.js';

function bombFixture(id, variant, tier) {
  return {
    id, ownerId: 0, tier, variant, phase: 'carried',
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
    fuseTicks: 150, blastRadius: 2, remote: false, carrierId: 0, hops: 0,
  };
}

test('HUD mounts eight player pills and hides inactive ones', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  const state = makeState();
  const view = makeView({ wins: [2, 1, 0, 0, 3, 0, 0, 0] });
  ui.update(state, view);

  const hudRoot = screenRoot(root, 'ui-hud');
  const pills = hudRoot.querySelectorAll('.ui-player');
  assert.equal(pills.length, 8);
  for (let index = 0; index < 8; index += 1) {
    assert.equal(pills[index].hidden, !state.players[index].active, `pill ${index} hidden state`);
  }

  const activeChars = [];
  for (const index of [0, 1, 2, 4]) {
    const pill = pills[index];
    const player = state.players[index];
    const text = visibleText(pill);
    assert.equal(pill.hidden, false);
    assert.ok(text.includes(CHARACTER_NAMES[player.charId]), `pill ${index} shows character name`);
    assert.ok(text.includes(`Wins ${view.wins[index]}`), `pill ${index} shows view wins`);
    assert.ok(text.includes(`\u2665 ${player.hearts}`), `pill ${index} shows hearts`);
    assert.ok(text.includes(`Bombs ${player.stats.bombs}`));
    assert.ok(text.includes(`Fire ${player.stats.fire}`));
    assert.ok(text.includes(`Speed ${player.stats.speed}`));
    const shape = pill.querySelector('.ui-player__shape').textContent;
    assert.ok(shape.length > 0, `pill ${index} has a shape symbol`);
    activeChars.push(shape);
  }
  // Tuggs (barrel), Pipla (cone) and Mox (horseshoe) are distinct shapes, not colours.
  assert.equal(new Set(activeChars.slice(0, 3)).size, 3);
  // Seat numbers are present even for the last pill.
  assert.ok(visibleText(pills[0]).includes('1'));
  assert.ok(visibleText(pills[4]).includes('5'));
  ui.dispose();
});

test('600 changing HUD updates create no nodes after the first and an unchanged update writes nothing', () => {
  const { document: doc, root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  const state = makeState();
  const view = makeView();
  ui.update(state, view);
  const createdAfterFirst = doc.createdCount;

  const writesBeforeLoop = doc.writes;
  for (let i = 0; i < 600; i += 1) {
    state.roundTicksLeft = 7200 - (i % 7200);
    const p0 = state.players[0];
    p0.hearts = i % 4;
    p0.stats.bombs = 1 + (i % 6);
    p0.stats.fire = i % 7;
    p0.stats.speed = i % 6;
    p0.stats.kick = i % 2 === 0;
    p0.stats.remote = i % 3 === 0;
    p0.stats.megaCore = i % 5 === 0;
    p0.stats.mini = i % 4;
    p0.overchargeTicks = i % 4 === 0 ? 200 : 0;
    const p1 = state.players[1];
    p1.hearts = (i + 1) % 3;
    p1.alive = i % 7 !== 0;
    p1.curse = i % 3 === 0
      ? { kind: ENUMS.CurseKind[i % ENUMS.CurseKind.length], ticksLeft: 600 - (i % 100) }
      : null;

    state.mutators = i % 6 === 0
      ? []
      : [{ id: ENUMS.MutatorId[i % ENUMS.MutatorId.length], ticksLeft: 720 - (i % 200) }];
    state.nextMutator = i % 4 === 0
      ? null
      : { id: ENUMS.MutatorId[(i + 3) % ENUMS.MutatorId.length], ticksLeft: 120 - (i % 100) };
    state.ring = {
      phase: ENUMS.RingPhase[i % 4], step: i % 5,
      radius: 9 - (i % 5), nextRadius: 8, ticksLeft: 180 - (i % 150),
    };
    const count = 1 + (i % 6);
    state.chains = i % 5 === 0
      ? []
      : [{ id: 1000 + i, ownerId: 0, count, multiplier: CHAIN.multiplier[count], ticksLeft: 45 }];
    if (i % 4 === 0) {
      state.bombs = [];
      p0.carryingId = null;
    } else {
      const bombId = 5000 + i;
      state.bombs = [bombFixture(bombId, i % 5 === 0 ? 'mini' : 'standard', (i % 3) + 1)];
      p0.carryingId = bombId;
    }
    view.wins = [i % 3, (i + 1) % 3, 0, 0, i % 2, 0, 0, 0];
    view.phaseTicksLeft = i % 200;
    ui.update(state, view);
  }
  assert.equal(doc.createdCount, createdAfterFirst, 'HUD updates must not create nodes');
  assert.ok(doc.writes > writesBeforeLoop, 'changing states should actually update the HUD');

  const writesBeforeRepeat = doc.writes;
  ui.update(state, view);
  assert.equal(doc.writes, writesBeforeRepeat, 'an unchanged update must write nothing');

  const stateClone = JSON.parse(JSON.stringify(state));
  const viewClone = JSON.parse(JSON.stringify(view));
  ui.update(stateClone, viewClone);
  assert.equal(doc.writes, writesBeforeRepeat, 'a structurally identical update must write nothing');
  assert.equal(doc.createdCount, createdAfterFirst);
  ui.dispose();
});

test('carried bomb sizes show Mini, Pop, Bang and Mega from variant and tier', () => {
  assert.equal(bombSizeLabel({ variant: 'mini', tier: 3 }), 'Mini');
  assert.equal(bombSizeLabel({ variant: 'standard', tier: 1 }), 'Pop');
  assert.equal(bombSizeLabel({ variant: 'standard', tier: 2 }), 'Bang');
  assert.equal(bombSizeLabel({ variant: 'standard', tier: 3 }), 'Mega');
  assert.equal(bombSizeLabel(null), '');

  const { root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  const state = makeState();
  const view = makeView();
  const pill = screenRoot(root, 'ui-hud').querySelectorAll('.ui-player')[0];
  const carried = pill.querySelector('.ui-flag--carried');

  const cases = [
    ['mini', 3, 'Mini'],
    ['standard', 1, 'Pop'],
    ['standard', 2, 'Bang'],
    ['standard', 3, 'Mega'],
  ];
  for (const [variant, tier, label] of cases) {
    const id = 4242 + tier;
    state.bombs = [bombFixture(id, variant, tier)];
    state.players[0].carryingId = id;
    ui.update(state, view);
    assert.equal(carried.hidden, false);
    assert.ok(visibleText(carried).includes(label), `expected ${label} in ${visibleText(carried)}`);
    assert.ok(visibleText(pill).includes(`Carrying: ${label}`));
  }

  state.players[0].carryingId = null;
  state.bombs = [];
  ui.update(state, view);
  assert.equal(carried.hidden, true);
  assert.equal(carried.textContent, '');

  // A carryingId with no matching bomb is treated as not carrying.
  state.players[0].carryingId = 9999;
  ui.update(state, view);
  assert.equal(carried.hidden, true);
  ui.dispose();
});

test('HUD timer formats roundTicksLeft as m:ss', () => {
  assert.equal(formatTime(7200), '2:00');
  assert.equal(formatTime(3661), '1:01');
  assert.equal(formatTime(600), '0:10');
  assert.equal(formatTime(59), '0:00');
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(-50), '0:00');

  const { root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  const state = makeState();
  const view = makeView();
  const timer = screenRoot(root, 'ui-hud').querySelector('.ui-hud__timer');
  state.roundTicksLeft = 125;
  ui.update(state, view);
  assert.equal(timer.textContent, '0:02');
  state.roundTicksLeft = 7200;
  ui.update(state, view);
  assert.equal(timer.textContent, '2:00');
  state.roundTicksLeft = 3661;
  ui.update(state, view);
  assert.equal(timer.textContent, '1:01');
  ui.dispose();
});

test('HUD shows round/phase, mutators, chain tiers, ring warning, curses, KOs and flags', () => {
  const { document: doc, root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  const state = makeState();
  const view = makeView({
    round: 2,
    roundsToWin: 5,
    phase: 'suddenDeath',
    phaseTicksLeft: 180,
    wins: [4, 0, 0, 0, 0, 0, 0, 0],
  });
  const hudRoot = screenRoot(root, 'ui-hud');

  const p0 = state.players[0];
  p0.hearts = 1;
  p0.alive = false;
  p0.stats.kick = true;
  p0.stats.remote = true;
  p0.stats.megaCore = true;
  p0.stats.mini = 3;
  p0.overchargeTicks = 120;
  p0.curse = { kind: 'slowpoke', ticksLeft: 300 };
  p0.carryingId = 6001;
  state.bombs = [bombFixture(6001, 'standard', 3)];
  state.mutators = [
    { id: 'moonBoots', ticksLeft: 121 },
    { id: 'magnetMayhem', ticksLeft: 59 },
  ];
  state.nextMutator = { id: 'hotPotato', ticksLeft: 60 };
  state.chains = [
    { id: 1, ownerId: 0, count: 1, multiplier: 1, ticksLeft: 45 },
    { id: 2, ownerId: 1, count: 4, multiplier: 2, ticksLeft: 45 },
    { id: 3, ownerId: 2, count: 6, multiplier: 3, ticksLeft: 0 },
  ];
  state.ring = { phase: 'warn', step: 1, radius: 9, nextRadius: 8, ticksLeft: 90 };

  ui.update(state, view);

  assert.equal(hudRoot.querySelector('.ui-hud__round').textContent, 'Round 2, first to 5');
  const phaseText = hudRoot.querySelector('.ui-hud__phase').textContent;
  assert.ok(phaseText.includes('Sudden Death'));
  assert.ok(phaseText.includes('3s'));

  // Mutator banner: next and active rows with seconds left.
  const banner = hudRoot.querySelector('.ui-hud__mutators');
  assert.equal(banner.hidden, false);
  const nextRow = banner.querySelector('.ui-mutator--next');
  assert.equal(nextRow.hidden, false);
  assert.ok(nextRow.textContent.includes(MUTATORS.hotPotato.name));
  assert.ok(nextRow.textContent.includes('1s'));
  const activeRows = banner.querySelectorAll('.ui-mutator--active');
  const visibleRows = activeRows.filter((row) => !row.hidden).map((row) => row.textContent);
  assert.equal(visibleRows.length, 2);
  assert.ok(visibleRows.some((text) => text.includes(MUTATORS.moonBoots.name) && text.includes('3s')));
  assert.ok(visibleRows.some((text) => text.includes(MUTATORS.magnetMayhem.name) && text.includes('1s')));

  // Chain counter uses the largest live chain and grows its tier with the multiplier.
  const chain = hudRoot.querySelector('.ui-hud__chain');
  assert.equal(chain.hidden, false);
  assert.ok(chain.textContent.includes('Chain \u00D72'));
  assert.ok(chain.textContent.includes('4 links'));
  assert.ok(chain.classList.contains('ui-chain--tier-4'));
  assert.equal(chainTierFor(1), 1);
  assert.equal(chainTierFor(1.25), 2);
  assert.equal(chainTierFor(1.5), 3);
  assert.equal(chainTierFor(2), 4);
  assert.equal(chainTierFor(2.5), 5);
  assert.equal(chainTierFor(3), 6);

  state.chains = [{ id: 4, ownerId: 0, count: 6, multiplier: 3, ticksLeft: 20 }];
  ui.update(state, view);
  assert.ok(chain.textContent.includes('Chain \u00D73'));
  assert.ok(chain.textContent.includes('6 links'));
  assert.ok(chain.classList.contains('ui-chain--tier-6'));
  assert.ok(!chain.classList.contains('ui-chain--tier-4'));

  // Ring warning appears whenever the phase is not idle.
  const ring = hudRoot.querySelector('.ui-hud__ring');
  assert.equal(ring.hidden, false);
  assert.ok(ring.textContent.includes('Ring warning'));
  assert.ok(ring.textContent.includes('Warn'));
  assert.ok(ring.textContent.includes('2s'));
  state.ring = { phase: 'final', step: 3, radius: 4, nextRadius: 2.5, ticksLeft: 30 };
  ui.update(state, view);
  assert.ok(ring.textContent.includes('Final'));
  assert.ok(ring.classList.contains('ui-ring--final'));
  state.ring = { phase: 'idle', step: 0, radius: 9, nextRadius: 9, ticksLeft: 0 };
  ui.update(state, view);
  assert.equal(ring.hidden, true);
  assert.equal(ring.textContent, '');
  assert.ok(!ring.classList.contains('ui-ring--final'));

  // Player flags, curse, KO and carried size.
  const pills = hudRoot.querySelectorAll('.ui-player');
  const pillText = visibleText(pills[0]);
  assert.ok(pillText.includes('Kick'));
  assert.ok(pillText.includes('Remote'));
  assert.ok(pillText.includes('Mega Core'));
  assert.ok(pillText.includes('Minis 3'));
  assert.ok(pillText.includes('Overcharged'));
  assert.ok(pillText.includes('Curse Slowpoke'));
  assert.ok(pillText.includes("KO'd"));
  assert.ok(pillText.includes('Carrying: Mega'));
  assert.ok(pillText.includes('Wins 4'));
  assert.ok(pillText.includes(CHARACTER_NAMES.tuggs));

  const p1Text = visibleText(pills[1]);
  assert.ok(!p1Text.includes('Kick'));
  assert.ok(!p1Text.includes('Remote'));
  assert.ok(!p1Text.includes('Mega Core'));
  assert.ok(!p1Text.includes('Overcharged'));
  assert.ok(!p1Text.includes('Curse '));
  assert.ok(!p1Text.includes("KO'd"));
  assert.ok(!p1Text.includes('Carrying:'));
  for (const cls of ['kick', 'remote', 'megacore', 'minis', 'overcharged', 'curse', 'ko', 'carried']) {
    assert.equal(pills[1].querySelector(`.ui-flag--${cls}`).hidden, true, `${cls} hidden for p2`);
  }

  // Clearing mutators hides the banner rows.
  state.mutators = [];
  state.nextMutator = null;
  ui.update(state, view);
  assert.equal(banner.hidden, true);
  assert.equal(nextRow.hidden, true);
  assert.ok(activeRows.every((row) => row.hidden));

  // The objective panel is mounted inside the HUD as a hidden stub.
  const objective = hudRoot.querySelector('.ui-objective');
  assert.ok(objective);
  assert.equal(objective.hidden, true);

  // Events are accepted without creating HUD nodes.
  const created = doc.createdCount;
  ui.handleEvents([makeEvent('mutator_warned', 12, { mutatorId: 'moonBoots', ticks: 120 })]);
  assert.equal(doc.createdCount, created);
  ui.dispose();
});

test('HUD uses first-to round wording, omits zero phase seconds and tags the ring with ui-ring', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  const state = makeState();
  const view = makeView({
    round: 2,
    roundsToWin: 3,
    phase: 'playing',
    phaseTicksLeft: 120,
  });
  ui.update(state, view);
  const hudRoot = screenRoot(root, 'ui-hud');
  assert.equal(hudRoot.querySelector('.ui-hud__round').textContent, 'Round 2, first to 3');
  const phase = hudRoot.querySelector('.ui-hud__phase');
  assert.equal(phase.textContent, 'Playing 2s');

  const ring = hudRoot.querySelector('.ui-hud__ring');
  assert.ok(ring.classList.contains('ui-ring'));
  state.ring = { phase: 'warn', step: 1, radius: 9, nextRadius: 8, ticksLeft: 90 };
  ui.update(state, view);
  assert.equal(ring.hidden, false);
  assert.ok(ring.classList.contains('ui-ring'));

  view.phaseTicksLeft = 0;
  ui.update(state, view);
  assert.equal(phase.textContent, 'Playing');
  view.phase = 'countdown';
  view.phaseTicksLeft = 30;
  ui.update(state, view);
  assert.equal(phase.textContent, 'Countdown 1s');
  ui.dispose();
});
