import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS, GRAYBOX_ARENA, deepFreeze } from '../../../src/contracts/constants.js';
import {
  createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { getArena } from '../../../src/arenas/index.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import { campaignRegistry } from '../../../src/campaigns/index.js';
import { carrySlots, createCampaignRun } from '../../../src/modes/campaign-run.js';
import { starCount } from '../../../src/modes/profile.js';

/** Builds one valid StageDef for custom-campaign tests. */
const stageDef = (id, over = {}) => ({
  id,
  title: id,
  arenaId: 'graybox',
  objective: 'lastStanding',
  target: 1,
  clockTicks: 0,
  rivals: [1, 2, 3, 4],
  difficulty: 'normal',
  rules: createMatchRules(),
  bossId: null,
  bossSkill: 0,
  removedSolids: [],
  parTicks: 100,
  rewards: [],
  ...over,
});

/** Builds a CampaignDef-shaped object for engine tests. */
const campaignDef = (id, twist, stages) => ({
  id,
  name: id,
  tagline: '',
  twist,
  requires: [],
  bossId: 'overwick',
  stages,
});

/** Builds a MatchConfig-shaped object for the campaign run. */
const configFor = (campaignId, stage, arenaId, slots, rules = createMatchRules()) => ({
  mode: 'campaign',
  teamMode: 'coop',
  arenaId,
  seed: 7,
  slots,
  roundsToWin: 1,
  campaignId,
  stage,
  rules,
});

/** Builds a base round setup. */
const baseFor = (arena, slots, rules = createMatchRules({ classicStats: true })) => ({
  arena,
  slots,
  rules,
  boss: null,
  objective: { kind: 'lastStanding', target: 1, clockTicks: 0 },
});

/** Creates a frozen player payload for carrySlots / result tests. */
const resultPlayer = (playerId, over = {}) => ({
  playerId,
  charId: 'tuggs',
  hearts: 1,
  stats: { bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0 },
  points: 0,
  kos: 0,
  ringOuts: 0,
  bonkKos: 0,
  bestChain: 0,
  ...over,
});

test('unknown campaigns, unknown stages and arena mismatches pass the base through', () => {
  const slots = createSlots(['human']);
  const base = baseFor(getArena('mossgear'), slots);
  const cases = [
    configFor('missing-campaign', 0, 'mossgear', slots),
    configFor('fuse-gauntlet', 99, 'mossgear', slots),
    configFor('fuse-gauntlet', 0, 'graybox', slots),
  ];
  for (const config of cases) {
    const run = createCampaignRun(config);
    assert.equal(run.setupRound(1, base), base);
    assert.deepEqual(run.finish({ cleared: true, ticks: 1 }), { medals: [], events: [] });
  }
});

test('setupRound builds crews of 1 to 4 with the specified rivals', () => {
  const campaign = campaignRegistry[0];
  const stage = campaign.stages[0];
  const arena = getArena(stage.arenaId);
  const baseRules = createMatchRules({ classicStats: true, chaos: 3 });
  for (let crew = 1; crew <= 4; crew++) {
    const slots = deepFreeze(createSlots(Array.from({ length: crew }, () => 'human')));
    const config = deepFreeze(configFor(campaign.id, 0, stage.arenaId, slots, baseRules));
    const base = deepFreeze(baseFor(arena, slots, baseRules));
    const run = createCampaignRun(config);
    const spec = run.setupRound(1, base);
    assert.notEqual(spec, base);
    assert.equal(spec.arena, arena, 'no removed solids keeps the arena object');
    assert.equal(spec.boss, null);
    assert.deepEqual(spec.objective, {
      kind: 'lastStanding', target: 1, clockTicks: 0, arena,
    });
    assert.equal(Object.hasOwn(spec.objective, 'timeBonus'), false);
    assert.equal(spec.rules.classicStats, true);
    assert.equal(spec.rules.chaos, 0);
    assert.equal(spec.rules.startHearts, 3);
    assert.equal(spec.rules.roundTicks, 7200);
    for (const slot of spec.slots) assert.deepEqual(validate('PlayerSlot', slot), []);

    for (let seat = 0; seat < 4; seat++) {
      assert.equal(spec.slots[seat].kind, seat < crew ? 'human' : 'off');
      if (seat < crew) assert.equal(spec.slots[seat].team, 0);
    }
    const rivals = stage.rivals[crew - 1];
    for (let seat = 4; seat < 8; seat++) {
      const slot = spec.slots[seat];
      if (seat - 4 < rivals) {
        assert.equal(slot.kind, 'bot');
        assert.equal(slot.team, 1);
        assert.equal(slot.difficulty, 'normal');
        assert.equal(slot.startHearts, 1);
        assert.equal(slot.loadout, null);
      } else {
        assert.equal(slot.kind, 'off');
      }
    }

    const replay = run.setupRound(2, base);
    assert.deepEqual(replay.slots, spec.slots, 'a replay rebuilds the same party from base');
  }
});

test('hard stages give rivals two hearts and non-contiguous crew seats count as crew', () => {
  const campaign = campaignRegistry[0];
  const stage = campaign.stages[2];
  const arena = getArena(stage.arenaId);
  const slots = createSlots(['human', 'off', 'bot', 'human']);
  const config = configFor(campaign.id, 2, stage.arenaId, slots);
  const run = createCampaignRun(config);
  const spec = run.setupRound(1, baseFor(arena, slots));
  assert.equal(stage.rivals[2], 4, 'three crew members select rivals[2]');
  for (const seat of [0, 2, 3]) assert.equal(spec.slots[seat].team, 0);
  for (let seat = 4; seat < 8; seat++) {
    assert.equal(spec.slots[seat].kind, 'bot');
    assert.equal(spec.slots[seat].team, 1);
    assert.equal(spec.slots[seat].difficulty, 'hard');
    assert.equal(spec.slots[seat].startHearts, 2);
    assert.equal(spec.slots[seat].loadout, null);
  }
});

test('boss stages scale HP once per extra crew member and apply bossSkill', () => {
  const campaign = campaignRegistry[0];
  const stage = campaign.stages[3];
  const arena = getArena(stage.arenaId);
  const expected = [
    { maxHp: 12, stageHp: [12, 8, 4] },
    { maxHp: 15, stageHp: [15, 10, 5] },
    { maxHp: 19, stageHp: [19, 13, 6] },
    { maxHp: 23, stageHp: [23, 16, 8] },
  ];
  for (let crew = 1; crew <= 4; crew++) {
    const slots = createSlots(Array.from({ length: crew }, () => 'human'));
    const config = configFor(campaign.id, 3, stage.arenaId, slots);
    const spec = createCampaignRun(config).setupRound(1, baseFor(arena, slots));
    assert.equal(spec.boss.id, 'overwick');
    assert.equal(spec.boss.maxHp, expected[crew - 1].maxHp);
    assert.deepEqual(spec.boss.stageHp, expected[crew - 1].stageHp);
    assert.equal(spec.boss.coopHpScale, 1.25);
    assert.equal(spec.objective.kind, 'boss');
    assert.equal(spec.objective.target, expected[crew - 1].maxHp);
    assert.equal(spec.objective.clockTicks, 0);
    assert.equal(spec.rules.suddenDeath, false);
    assert.equal(spec.rules.roundTicks, 36000);
    assert.deepEqual(spec.rules.mutators, ['popcornRain']);
    assert.equal(spec.rules.chaos, 0);
    assert.equal(spec.rules.startHearts, 3);
    for (let seat = 4; seat < 8; seat++) assert.equal(spec.slots[seat].kind, 'off');
  }
  assert.equal(bosses.overwick.maxHp, 12, 'the source BossDef is never changed');

  const customCampaign = campaignDef('custom', 'emberCarry', [
    stageDef('custom-1'),
    stageDef('custom-2'),
    stageDef('custom-3', { objective: 'boss', bossId: 'overwick', bossSkill: 1 }),
  ]);
  const slots = createSlots(['human', 'human', 'human']);
  const config = configFor('custom', 2, 'graybox', slots);
  const run = createCampaignRun(config, { campaigns: [customCampaign] });
  const spec = run.setupRound(1, baseFor(GRAYBOX_ARENA, slots));
  assert.equal(spec.boss.maxHp, 19, 'crew of three scales Overwick');
  assert.deepEqual(
    spec.boss.attacks.map((entry) => [entry.kind, entry.minStage]),
    [['slam', 1], ['waxSpit', 1], ['spin', 2]],
    'bossSkill lowers unlock stages and never below 1',
  );
});

test('removedSolids filters the arena only when it changes something', () => {
  const unchangedCampaign = campaignDef('unchanged', 'emberCarry', [
    stageDef('u-1', { removedSolids: [] }),
    stageDef('u-2'),
    stageDef('u-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human']);
  const config = configFor('unchanged', 0, 'graybox', slots);
  const base = deepFreeze(baseFor(GRAYBOX_ARENA, slots));
  const unchanged = createCampaignRun(config, { campaigns: [unchangedCampaign] })
    .setupRound(1, base);
  assert.equal(unchanged.arena, GRAYBOX_ARENA);

  const removesCampaign = campaignDef('removes', 'emberCarry', [
    stageDef('r-1', { removedSolids: [7] }),
    stageDef('r-2'),
    stageDef('r-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const removeConfig = configFor('removes', 0, 'graybox', slots);
  const removed = createCampaignRun(removeConfig, { campaigns: [removesCampaign] })
    .setupRound(1, base);
  assert.notEqual(removed.arena, GRAYBOX_ARENA);
  assert.equal(removed.arena.id, 'graybox');
  assert.equal(removed.arena.solids.length, GRAYBOX_ARENA.solids.length - 1);
  assert.equal(removed.arena.solids.some((solid) => solid.id === 7), false);
  assert.equal(GRAYBOX_ARENA.solids.some((solid) => solid.id === 7), true);
  assert.equal(removed.arena.crates, GRAYBOX_ARENA.crates);

  const unknownIdCampaign = campaignDef('unknown-id', 'emberCarry', [
    stageDef('k-1', { removedSolids: [999] }),
    stageDef('k-2'),
    stageDef('k-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const unknown = createCampaignRun(
    configFor('unknown-id', 0, 'graybox', slots),
    { campaigns: [unknownIdCampaign] },
  ).setupRound(1, base);
  assert.equal(unknown.arena, GRAYBOX_ARENA);
});

test('oneWick setup clears heart loot and leaves the original arena alone', () => {
  const campaign = campaignDef('wick', 'oneWick', [
    stageDef('w-1', { arenaId: 'mossgear' }),
    stageDef('w-2'),
    stageDef('w-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human']);
  const mossgear = getArena('mossgear');
  assert.ok(mossgear.crates.some((crate) => crate.loot === 'heart'));
  const base = deepFreeze(baseFor(mossgear, slots));
  const spec = createCampaignRun(configFor('wick', 0, 'mossgear', slots), {
    campaigns: [campaign],
  }).setupRound(1, base);
  assert.notEqual(spec.arena, mossgear);
  assert.equal(spec.arena.crates.some((crate) => crate.loot === 'heart'), false);
  assert.equal(mossgear.crates.some((crate) => crate.loot === 'heart'), true);
  const hearts = spec.arena.crates.filter((crate) => crate.loot === null).length;
  assert.equal(hearts, mossgear.crates.filter((crate) => crate.loot === null).length
    + mossgear.crates.filter((crate) => crate.loot === 'heart').length);
});

test('oneWick and demolitionClock change rules and objectives as specified', () => {
  const rush = campaignDef('rush', 'demolitionClock', [
    stageDef('d-1', { objective: 'demolish', target: 5, clockTicks: 600, arenaId: 'mossgear' }),
    stageDef('d-2'),
    stageDef('d-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human']);
  const base = deepFreeze(baseFor(getArena('mossgear'), slots,
    createMatchRules({ classicStats: true, startTier: 1 })));
  const rushSpec = createCampaignRun(configFor('rush', 0, 'mossgear', slots), {
    campaigns: [rush],
  }).setupRound(1, base);
  assert.equal(rushSpec.rules.startTier, 2);
  assert.equal(rushSpec.rules.classicStats, true);
  assert.equal(rushSpec.objective.timeBonus, true);
  assert.equal(rushSpec.objective.arena, rushSpec.arena);
  assert.equal(rushSpec.objective.kind, 'demolish');
  assert.equal(rushSpec.objective.target, 5);
  assert.equal(rushSpec.objective.clockTicks, 600);

  const wick = campaignDef('wick', 'oneWick', [
    stageDef('w-1', { arenaId: 'mossgear' }),
    stageDef('w-2'),
    stageDef('w-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const wickBase = deepFreeze(baseFor(getArena('mossgear'), slots,
    createMatchRules({ classicStats: false })));
  const wickSpec = createCampaignRun(configFor('wick', 0, 'mossgear', slots), {
    campaigns: [wick],
  }).setupRound(1, wickBase);
  assert.equal(wickSpec.rules.startTier, 1);
  assert.equal(wickSpec.objective.timeBonus, undefined);
});

test('emberCarry copies stats into loadout, clears megaCore and keeps KO stats', () => {
  const campaign = campaignDef('trial', 'emberCarry', [
    stageDef('t-1'),
    stageDef('t-2'),
    stageDef('t-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = deepFreeze(createSlots(['human', 'human', 'off', 'off', 'bot']));
  const stats = { bombs: 3, fire: 2, speed: 1, kick: true, remote: true, megaCore: true, mini: 2 };
  const previous = deepFreeze({
    mode: 'campaign',
    campaignId: 'trial',
    stage: 0,
    cleared: true,
    winnerTeam: 0,
    ticks: 1200,
    medals: [],
    assisted: false,
    classicStats: false,
    players: [
      resultPlayer(0, { hearts: 0, stats }),
      resultPlayer(1, { hearts: 2, stats: { ...stats, megaCore: false, bombs: 1 } }),
      resultPlayer(4, { hearts: 3, stats }),
    ],
  });
  const next = carrySlots(campaign, 1, slots, previous);
  assert.notEqual(next, slots);
  for (let seat = 0; seat < 8; seat++) {
    assert.notEqual(next[seat], slots[seat]);
  }
  assert.deepEqual(next[0].loadout, { ...stats, megaCore: false });
  assert.equal(next[0].startHearts, slots[0].startHearts);
  assert.equal(next[0].kind, 'human');
  assert.deepEqual(next[1].loadout, { ...stats, megaCore: false, bombs: 1 });
  assert.equal(next[2].loadout, null, 'off crew seats are untouched');
  assert.equal(next[4].loadout, null, 'rival seats are untouched');
  assert.equal(next[4].startHearts, slots[4].startHearts);
  assert.notEqual(next[0].loadout, next[1].loadout);
});

test('oneWick carries hearts with a floor of one and demolitionClock carries nothing', () => {
  const wick = campaignDef('wick', 'oneWick', [
    stageDef('w-1'), stageDef('w-2'), stageDef('w-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = deepFreeze(createSlots(['human', 'human', 'off', 'bot']));
  const previous = deepFreeze({
    mode: 'campaign', campaignId: 'wick', stage: 1, cleared: true, winnerTeam: 0, ticks: 10,
    medals: [], assisted: false, classicStats: false,
    players: [resultPlayer(0, { hearts: 2 }), resultPlayer(1, { hearts: 0 }), resultPlayer(3, { hearts: 1 })],
  });
  const next = carrySlots(wick, 2, slots, previous);
  assert.equal(next[0].startHearts, 2);
  assert.equal(next[1].startHearts, 1, 'a KO partner returns with one heart');
  assert.equal(next[3].startHearts, 1);
  assert.equal(next[2].startHearts, slots[2].startHearts);
  assert.equal(next[0].loadout, null);
  assert.equal(next[1].loadout, null);

  const rush = campaignDef('rush', 'demolitionClock', [
    stageDef('r-1'), stageDef('r-2'), stageDef('r-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const rushPrev = deepFreeze({ ...previous, campaignId: 'rush', stage: 1 });
  const rushNext = carrySlots(rush, 2, slots, rushPrev);
  assert.deepEqual(rushNext, slots);
  assert.notEqual(rushNext, slots);
});

test('carrySlots leaves slots unchanged unless the previous result is a clear of stageIndex - 1', () => {
  const campaign = campaignDef('trial', 'emberCarry', [
    stageDef('t-1'), stageDef('t-2'), stageDef('t-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = deepFreeze(createSlots(['human', 'human']));
  const valid = deepFreeze({
    mode: 'campaign', campaignId: 'trial', stage: 0, cleared: true, winnerTeam: 0, ticks: 10,
    medals: [], assisted: false, classicStats: false,
    players: [resultPlayer(0, { stats: { bombs: 3, fire: 2, speed: 1, kick: true, remote: true, megaCore: true, mini: 0 } })],
  });
  const rejects = [
    [campaign, 1, slots, null],
    [campaign, 1, slots, { ...valid, cleared: false }],
    [campaign, 1, slots, { ...valid, campaignId: 'other' }],
    [campaign, 1, slots, { ...valid, stage: 1 }],
    [campaign, 0, slots, { ...valid, stage: -1 }],
    [campaign, 2, slots, valid],
  ];
  for (const [camp, index, input, result] of rejects) {
    const next = carrySlots(camp, index, input, result);
    assert.deepEqual(next, input);
    assert.notEqual(next, input);
  }
});

test('medals: swift uses last-round ticks, not the replay sum', () => {
  const campaign = campaignDef('medals', 'emberCarry', [
    stageDef('m-1', { parTicks: 100 }),
    stageDef('m-2'),
    stageDef('m-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human']);
  const config = configFor('medals', 0, 'graybox', slots);
  const base = baseFor(GRAYBOX_ARENA, slots);
  const make = () => {
    const run = createCampaignRun(config, { campaigns: [campaign] });
    run.setupRound(1, base);
    return run;
  };
  const pass = make();
  pass.onTick({ tick: 100, players: [], crates: [] }, []);
  assert.ok(pass.finish({ cleared: true, ticks: 99999 }).medals.includes('swift'));
  const fail = make();
  fail.onTick({ tick: 101, players: [], crates: [] }, []);
  assert.equal(fail.finish({ cleared: true, ticks: 1 }).medals.includes('swift'), false);
  const fallback = make();
  assert.ok(fallback.finish({ cleared: true, ticks: 100 }).medals.includes('swift'));
  assert.equal(fallback.finish({ cleared: true, ticks: 101 }).medals.includes('swift'), false);
});

test('medals: untouched ignores rivals and resets for a new round', () => {
  const campaign = campaignDef('medals', 'emberCarry', [
    stageDef('m-1', { parTicks: 100 }),
    stageDef('m-2'),
    stageDef('m-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human', 'human']);
  const config = configFor('medals', 0, 'graybox', slots);
  const base = baseFor(GRAYBOX_ARENA, slots);
  const fresh = () => {
    const run = createCampaignRun(config, { campaigns: [campaign] });
    run.setupRound(1, base);
    return run;
  };
  const clean = fresh();
  clean.onTick({ tick: 1, players: [], crates: [] }, [
    { type: 'player_hurt', playerId: 4 },
    { type: 'player_ko', playerId: 7 },
  ]);
  assert.ok(clean.finish({ cleared: true, ticks: 1 }).medals.includes('untouched'));
  for (const event of [
    { type: 'player_hurt', playerId: 0 },
    { type: 'player_ko', playerId: 1 },
  ]) {
    const run = fresh();
    run.onTick({ tick: 1, players: [], crates: [] }, [event]);
    assert.equal(run.finish({ cleared: true, ticks: 1 }).medals.includes('untouched'), false);
  }
  const replay = fresh();
  replay.onTick({ tick: 1, players: [], crates: [] }, [{ type: 'player_hurt', playerId: 0 }]);
  replay.setupRound(2, base);
  replay.onTick({ tick: 1, players: [], crates: [] }, []);
  assert.ok(replay.finish({ cleared: true, ticks: 1 }).medals.includes('untouched'));
});

test('medals: chain and bonk read only crew state.players', () => {
  const campaign = campaignDef('medals', 'emberCarry', [
    stageDef('m-1', { parTicks: 100 }),
    stageDef('m-2'),
    stageDef('m-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human', 'bot']);
  const config = configFor('medals', 0, 'graybox', slots);
  const base = baseFor(GRAYBOX_ARENA, slots);
  const award = (players) => {
    const run = createCampaignRun(config, { campaigns: [campaign] });
    run.setupRound(1, base);
    run.onTick({ tick: 1, players, crates: [] }, []);
    return run.finish({ cleared: true, ticks: 1 }).medals;
  };
  assert.ok(award([{ id: 0, bestChain: 5, bonkKos: 0 }]).includes('chain'));
  assert.equal(award([{ id: 0, bestChain: 4, bonkKos: 0 }]).includes('chain'), false);
  assert.equal(award([{ id: 4, bestChain: 9, bonkKos: 0 }]).includes('chain'), false);
  assert.ok(award([{ id: 1, bestChain: 0, bonkKos: 1 }]).includes('bonk'));
  assert.equal(award([{ id: 0, bestChain: 0, bonkKos: 0 }]).includes('bonk'), false);
  assert.equal(award([{ id: 4, bestChain: 0, bonkKos: 2 }]).includes('bonk'), false);
});

test('medals: wrecker needs 80% of arena crates broken by anyone', () => {
  const campaign = campaignDef('medals', 'emberCarry', [
    stageDef('m-1', { parTicks: 100, arenaId: 'graybox' }),
    stageDef('m-2'),
    stageDef('m-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human']);
  const config = configFor('medals', 0, 'graybox', slots);
  const base = baseFor(GRAYBOX_ARENA, slots);
  const award = (state, events = [], arena = GRAYBOX_ARENA) => {
    const run = createCampaignRun(config, { campaigns: [campaign] });
    run.setupRound(1, { ...base, arena });
    run.onTick(state, events);
    return run.finish({ cleared: true, ticks: 1 }).medals;
  };
  const allBrokenByRivals = GRAYBOX_ARENA.crates.map((crate) => ({
    id: crate.id, alive: false, hp: 0, pos: crate.pos,
  }));
  assert.ok(award({ tick: 1, players: [], crates: allBrokenByRivals }).includes('wrecker'));
  const events = GRAYBOX_ARENA.crates.map((crate) => ({
    type: 'crate_broken', crateId: crate.id, byId: 4,
  }));
  assert.ok(award({ tick: 1, players: [], crates: [] }, events).includes('wrecker'));
  const three = events.slice(0, 3);
  assert.equal(award({ tick: 1, players: [], crates: [] }, three).includes('wrecker'), false);
  const emptyArena = { ...GRAYBOX_ARENA, crates: [] };
  assert.equal(award({ tick: 1, players: [], crates: allBrokenByRivals }, events, emptyArena)
    .includes('wrecker'), false, 'an arena with no crates never earns wrecker');
});

test('medals are ordered, starCount sets stars, and uncleared runs award nothing', () => {
  const campaign = campaignDef('medals', 'emberCarry', [
    stageDef('m-1', { parTicks: 100, arenaId: 'graybox' }),
    stageDef('m-2'),
    stageDef('m-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human']);
  const config = configFor('medals', 0, 'graybox', slots);
  const base = baseFor(GRAYBOX_ARENA, slots);
  const all = createCampaignRun(config, { campaigns: [campaign] });
  all.setupRound(1, base);
  all.onTick({
    tick: 100,
    players: [{ id: 0, bestChain: 5, bonkKos: 1 }],
    crates: GRAYBOX_ARENA.crates.map((crate) => ({ id: crate.id, alive: false })),
  }, []);
  const finished = all.finish({ cleared: true, ticks: 100 });
  assert.deepEqual(finished.medals, ENUMS.Medal);
  assert.deepEqual(finished.events, [[
    'stage_cleared',
    { campaignId: 'medals', stage: 0, stars: starCount(true, ENUMS.Medal) },
  ]]);
  assert.equal(finished.events[0][1].stars, 3);

  const two = createCampaignRun(config, { campaigns: [campaign] });
  two.setupRound(1, base);
  two.onTick({ tick: 100, players: [], crates: [] }, []);
  assert.deepEqual(two.finish({ cleared: true, ticks: 100 }).medals, ['swift', 'untouched']);
  assert.equal(two.finish({ cleared: true, ticks: 100 }).events[0][1].stars, 2);

  const four = createCampaignRun(config, { campaigns: [campaign] });
  four.setupRound(1, base);
  four.onTick({ tick: 100, players: [{ id: 0, bestChain: 5, bonkKos: 1 }], crates: [] }, []);
  assert.deepEqual(four.finish({ cleared: true, ticks: 100 }).medals,
    ['swift', 'untouched', 'chain', 'bonk']);
  assert.equal(four.finish({ cleared: true, ticks: 100 }).events[0][1].stars, 3);

  const none = createCampaignRun(config, { campaigns: [campaign] });
  none.setupRound(1, base);
  none.onTick({ tick: 101, players: [], crates: [] }, [{ type: 'player_hurt', playerId: 0 }]);
  assert.deepEqual(none.finish({ cleared: true, ticks: 101 }).medals, []);
  assert.equal(none.finish({ cleared: true, ticks: 101 }).events[0][1].stars, 1);

  const lost = createCampaignRun(config, { campaigns: [campaign] });
  lost.setupRound(1, base);
  lost.onTick({ tick: 1, players: [{ id: 0, bestChain: 9, bonkKos: 2 }], crates: [] }, []);
  assert.deepEqual(lost.finish({ cleared: false, ticks: 1 }), { medals: [], events: [] });
});

test('medal counting restarts on setupRound so only the last round counts', () => {
  const campaign = campaignDef('medals', 'emberCarry', [
    stageDef('m-1', { parTicks: 100, arenaId: 'graybox' }),
    stageDef('m-2'),
    stageDef('m-3', { objective: 'boss', bossId: 'overwick' }),
  ]);
  const slots = createSlots(['human']);
  const config = configFor('medals', 0, 'graybox', slots);
  const base = baseFor(GRAYBOX_ARENA, slots);
  const run = createCampaignRun(config, { campaigns: [campaign] });
  run.setupRound(1, base);
  run.onTick({
    tick: 900,
    players: [{ id: 0, bestChain: 8, bonkKos: 3 }],
    crates: GRAYBOX_ARENA.crates.map((crate) => ({ id: crate.id, alive: false })),
  }, [{ type: 'player_hurt', playerId: 0 }]);
  run.setupRound(2, base);
  run.onTick({ tick: 10, players: [{ id: 0, bestChain: 0, bonkKos: 0 }], crates: [] }, []);
  const result = run.finish({ cleared: true, ticks: 900 });
  assert.deepEqual(result.medals, ['swift', 'untouched']);
});
