import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { createObjectivePanel } from '../../../src/ui/hud/objective.js';
import { makeEvent } from '../../../src/contracts/events.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  makeState, makeView, screenRoot, visibleText,
} from '../helpers/fixtures.js';
import { makeCampaignSet, makeProfile } from './fixtures.js';

function panelFixture() {
  const { document: doc, root } = createFakeDom();
  const ctx = { el: (tag, className, text) => doc.createElement(tag) };
  const panel = createObjectivePanel({
    el: (tag, className, text) => {
      doc.createElement(tag);
      const node = doc.createdNodes.at(-1);
      if (className) node.className = className;
      if (text !== undefined && text !== '') node.textContent = String(text);
      return node;
    },
  });
  root.appendChild(panel.root);
  return { doc, root, panel };
}

function bossFixture(over = {}) {
  return {
    bossId: 'overwick',
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    facing: { x: 1, z: 0 },
    hp: 7,
    maxHp: 12,
    stage: 1,
    phase: 'hunt',
    phaseTicks: 0,
    attack: null,
    targetPos: null,
    ...over,
  };
}

test('objective panel is hidden in battle without an objective or boss', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  ui.update(makeState(), makeView());
  const hudRoot = screenRoot(root, 'ui-hud');
  const objective = hudRoot.querySelector('.ui-objective');
  assert.ok(objective);
  assert.equal(objective.hidden, true);
  assert.equal(visibleText(objective), '');
  ui.dispose();

  const { panel } = panelFixture();
  panel.update(makeState(), makeView());
  assert.equal(panel.root.hidden, true);
  panel.update(null, null);
  assert.equal(panel.root.hidden, true);
});

test('objective pill shows words for every objective kind, demolish progress and timers', () => {
  const { panel } = panelFixture();
  const view = makeView({ mode: 'campaign', campaignId: 'three', stage: 0 });

  panel.update({ boss: null }, { ...view, objective: { kind: 'lastStanding', progress: 1, target: 1, ticksLeft: null } });
  assert.equal(panel.root.hidden, false);
  assert.ok(visibleText(panel.root).includes('Last crew standing'));
  assert.ok(!visibleText(panel.root).includes('Hurry'));

  panel.update({ boss: null }, { ...view, objective: { kind: 'demolish', progress: 12, target: 40, ticksLeft: 3600 } });
  let text = visibleText(panel.root);
  assert.ok(text.includes('Break 40 points of structures'));
  assert.ok(text.includes('12 / 40'));
  assert.ok(text.includes('1:00'));

  panel.update({ boss: null }, { ...view, objective: { kind: 'survive', progress: 0, target: 90, ticksLeft: 600 } });
  text = visibleText(panel.root);
  assert.ok(text.includes('Survive 90 seconds'));
  assert.ok(text.includes('0:10'));
  assert.ok(text.includes('Hurry'));
  const pill = panel.root.querySelector('.ui-objective__pill');
  assert.ok(pill.classList.contains('ui-objective__pill--hurry'));
  assert.ok(panel.root.classList.contains('ui-objective--hurry'));

  panel.update({ boss: null }, { ...view, objective: { kind: 'survive', progress: 0, target: 90, ticksLeft: 601 } });
  text = visibleText(panel.root);
  assert.ok(text.includes('0:10'));
  assert.ok(!text.includes('Hurry'));
  assert.equal(pill.classList.contains('ui-objective__pill--hurry'), false);

  panel.update({ boss: bossFixture() }, {
    ...view,
    objective: { kind: 'boss', progress: 0, target: 0, ticksLeft: null },
  });
  assert.ok(visibleText(panel.root).includes('Defeat Overwick'));
});

test('boss bar shows name, hp bar and numbers, three stage notches, Exposed and telegraph warnings', () => {
  const { panel } = panelFixture();
  const view = makeView({ mode: 'campaign', campaignId: 'three', stage: 2 });
  const state = { boss: bossFixture() };
  panel.update(state, view);
  const bossRoot = panel.root.querySelector('.ui-objective__boss');
  assert.equal(panel.root.hidden, false);
  assert.equal(bossRoot.hidden, false);
  const text = visibleText(bossRoot);
  assert.ok(text.includes('Overwick'));
  assert.ok(text.includes('7 / 12'));
  assert.ok(!text.includes('Exposed'));
  const fill = panel.root.querySelector('.ui-objective__boss-fill');
  assert.ok(fill);
  assert.equal(fill.style.width, '58.33%');
  const notches = panel.root.querySelectorAll('.ui-objective__boss-notch');
  assert.equal(notches.length, 3);
  assert.equal(notches.filter((node) => node.classList.contains('ui-objective__boss-notch--filled')).length, 2);

  state.boss = bossFixture({ phase: 'exposed', stage: 2, hp: 3 });
  panel.update(state, view);
  assert.ok(visibleText(bossRoot).includes('Exposed'));
  assert.equal(fill.style.width, '25%');
  assert.equal(
    panel.root.querySelectorAll('.ui-objective__boss-notch--filled').length,
    3,
  );

  state.boss = bossFixture({ phase: 'telegraph', attack: 'slam' });
  panel.update(state, view);
  assert.ok(visibleText(bossRoot).includes('Warning: Slam'));
  assert.ok(!visibleText(bossRoot).includes('Exposed'));

  state.boss = bossFixture({ phase: 'telegraph', attack: 'waxSpit' });
  panel.update(state, view);
  assert.ok(visibleText(bossRoot).includes('Warning: Wax Spit'));

  state.boss = bossFixture({ phase: 'attack', attack: 'spin' });
  panel.update(state, view);
  assert.ok(!visibleText(bossRoot).includes('Warning'));
  assert.ok(!visibleText(bossRoot).includes('Spin'));

  state.boss = null;
  panel.update(state, view);
  assert.equal(bossRoot.hidden, true);
  assert.equal(panel.root.hidden, true);
});

test('600 objective/boss updates create no nodes and an unchanged update writes nothing', () => {
  const { doc, panel } = panelFixture();
  const view = makeView({
    mode: 'campaign',
    campaignId: 'three',
    stage: 3,
    objective: { kind: 'demolish', progress: 0, target: 40, ticksLeft: 7200 },
  });
  const state = { boss: bossFixture() };
  panel.update(state, view);
  const createdAfterFirst = doc.createdCount;
  const writesAfterFirst = doc.writes;

  for (let i = 0; i < 600; i += 1) {
    view.objective = {
      kind: 'demolish',
      progress: i % 41,
      target: 40,
      ticksLeft: 7200 - (i % 7200),
    };
    state.boss = bossFixture({
      hp: i % 13,
      stage: i % 3,
      phase: ['hunt', 'telegraph', 'attack', 'exposed', 'down'][i % 5],
      attack: i % 2 === 0 ? null : ['slam', 'waxSpit', 'spin'][i % 3],
    });
    panel.update(state, view);
  }
  assert.equal(doc.createdCount, createdAfterFirst, 'updates must not create nodes');
  assert.ok(doc.writes > writesAfterFirst, 'changing values should write');

  const writesBeforeRepeat = doc.writes;
  panel.update(state, view);
  assert.equal(doc.writes, writesBeforeRepeat, 'an unchanged update must write nothing');

  const stateClone = JSON.parse(JSON.stringify(state));
  const viewClone = JSON.parse(JSON.stringify(view));
  panel.update(stateClone, viewClone);
  assert.equal(doc.writes, writesBeforeRepeat, 'a structurally identical update must write nothing');
  assert.equal(doc.createdCount, createdAfterFirst);
});

test('HUD forwards objective updates and events without creating nodes', () => {
  const { document: doc, root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  ui.setModel({ campaigns: makeCampaignSet(), profile: makeProfile() });
  const state = makeState();
  state.boss = bossFixture();
  const view = makeView({
    mode: 'campaign',
    campaignId: 'three',
    stage: 2,
    objective: { kind: 'boss', progress: 0, target: 0, ticksLeft: null },
  });
  ui.update(state, view);
  const objective = screenRoot(root, 'ui-hud').querySelector('.ui-objective');
  assert.equal(objective.hidden, false);
  assert.ok(visibleText(objective).includes('Defeat Overwick'));
  assert.ok(visibleText(objective).includes('Overwick'));

  const created = doc.createdCount;
  ui.handleEvents([
    makeEvent('boss_changed', 10, { phase: 'telegraph', attack: 'slam', stage: 1, targetPos: null }),
    makeEvent('objective_progress', 10, { kind: 'boss', progress: 1, target: 1 }),
  ]);
  assert.equal(doc.createdCount, created);
  ui.dispose();
});
