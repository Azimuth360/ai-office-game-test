import test from 'node:test';
import assert from 'node:assert/strict';

import { BOSS, GRAYBOX_ARENA } from '../../src/contracts/constants.js';
import { CHARACTER_REGISTRY } from '../../src/contracts/characters.js';
import {
  SCHEMAS, createInitialState, createInputFrame, createLobbyState, createMatchRules, createProfile,
  createSlots, validate,
} from '../../src/contracts/types.js';

const at = (x, y, z) => ({ x, y, z });

const makeBoss = (over = {}) => ({
  id: 'overwick', name: 'Overwick', maxHp: 12, stageHp: [12, 8, 4], coopHpScale: 1.25,
  radius: BOSS.radius, height: BOSS.height, speed: BOSS.speed,
  exposeRule: 'blastTier', exposeTier: [2, 2, 3], exposedTicks: [240, 240, 240], attackGapTicks: 60,
  attacks: [
    { kind: 'slam', minStage: 1, telegraphTicks: 60, activeTicks: 30, radius: 3.5, knockback: 9 },
    { kind: 'waxSpit', minStage: 2, telegraphTicks: 45, activeTicks: 20, radius: 2.5, knockback: 6 },
  ],
  triggers: [{ stage: 2, action: 'warnBridges' }],
  ...over,
});

const makeStage = (over = {}) => ({
  id: 'stage-1', title: 'Stage One', arenaId: 'mossgear', objective: 'lastStanding', target: 1,
  clockTicks: 3600, rivals: [1, 2, 3, 4], difficulty: 'normal', rules: createMatchRules(),
  bossId: null, bossSkill: 0, removedSolids: [], parTicks: 1800, rewards: ['star:1'],
  ...over,
});

const makeCampaign = (over = {}) => ({
  id: 'fuse-gauntlet', name: 'The Fuse Gauntlet', tagline: 'A test campaign', twist: 'emberCarry',
  requires: [], bossId: 'overwick',
  stages: [
    makeStage({ id: 'fg-1', title: 'Yard', arenaId: 'mossgear' }),
    makeStage({ id: 'fg-2', title: 'Baths', arenaId: 'tidelock' }),
    makeStage({
      id: 'fg-3', title: 'Overwick', arenaId: 'nullspire', objective: 'boss', bossId: 'overwick',
    }),
  ],
  ...over,
});

const makeMatchConfig = (over = {}) => ({
  mode: 'battle', teamMode: 'ffa', arenaId: 'mossgear', seed: 123456789,
  slots: createSlots(['human', 'human', 'human', 'human', 'bot', 'bot', 'bot', 'bot']),
  roundsToWin: 3, campaignId: null, stage: 0, rules: createMatchRules(),
  ...over,
});

const makeConfig = (over = {}) => ({
  seed: 123456789,
  arena: GRAYBOX_ARENA,
  slots: createSlots(['human', 'human', 'human', 'human', 'bot', 'bot', 'bot', 'bot']),
  rules: createMatchRules(),
  boss: null,
  ...over,
});

const baseState = createInitialState(makeConfig());
const lobby = createLobbyState();
const profile = createProfile();
const boss = makeBoss();
const campaign = makeCampaign();
const matchConfig = makeMatchConfig();

/** Builds a valid BombState. */
const makeBombState = (id, over = {}) => ({
  id, ownerId: 0, tier: 1, variant: 'standard', phase: 'resting',
  pos: at(0, 0.32, 0), vel: at(0, 0, 0), fuseTicks: 150, blastRadius: 2.25,
  remote: false, carrierId: null, hops: 0, ...over,
});

/** Builds a valid BlastState. */
const makeBlastState = (id) => ({
  id, ownerId: 0, tier: 1, variant: 'standard', pos: at(0, 0.32, 0),
  radius: 2.25, shockwaveRadius: 3.2625, age: 0, chainId: 1,
});

/** Builds a valid PropState. */
const makePropState = (id) => ({
  id, kind: 'barrel', pos: at(1, 0, 1), status: 'armed', ticks: 0,
});

/** Builds a valid DebrisState. */
const makeDebrisState = (id) => ({
  id, kind: 'crateShard', pos: at(0, 0, 0), vel: at(0, 0, 0), ttl: 180, grounded: false,
});

const FIXTURES = {
  InputFrame: createInputFrame(),
  BossCommand: { moveX: 0, moveZ: 0, attack: null, targetPos: null },
  RampDef: GRAYBOX_ARENA.ramps[0],
  HazardDef: {
    id: 1, kind: 'conveyor', min: at(-1, 0, -1), max: at(1, 1, 1),
    dir: at(1, 0, 0), power: 1, periodTicks: 0, activeTicks: 0,
  },
  CurseState: { kind: 'slowpoke', ticksLeft: 1 },
  PickupState: { id: 1, kind: 'bombUp', pos: at(0, 0, 0), age: 0 },
  ChainState: { id: 1, ownerId: null, count: 1, multiplier: 1, ticksLeft: 1 },
  MutatorState: { id: 'moonBoots', ticksLeft: 1 },
  RingState: {
    phase: 'idle', step: 0, radius: GRAYBOX_ARENA.ringStartRadius,
    nextRadius: GRAYBOX_ARENA.ringStartRadius, ticksLeft: 0,
  },
  SolidDef: GRAYBOX_ARENA.solids[0],
  CrateDef: GRAYBOX_ARENA.crates[0],
  PropDef: { id: 1, kind: 'barrel', pos: at(1, 0, 1) },
  ArenaDef: GRAYBOX_ARENA,
  PlayerStats: {
    bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
  },
  PlayerSlot: createSlots(['human'])[0],
  MatchRules: createMatchRules(),
  SimConfig: makeConfig(),
  MatchConfig: matchConfig,
  PlayerState: baseState.players[0],
  BombState: makeBombState(1),
  BlastState: makeBlastState(1),
  CrateState: { id: 1, pos: at(0, 0, -4), alive: true, hp: 1 },
  SolidState: { id: 7, status: 'intact', stage: 'intact', hp: 1, ticks: 0, toppleDir: null },
  PropState: makePropState(1),
  DebrisState: makeDebrisState(1),
  BossState: {
    bossId: 'overwick', pos: at(0, 0, 0), vel: at(0, 0, 0), facing: { x: 0, z: 1 },
    hp: 12, maxHp: 12, stage: 1, phase: 'sleep', phaseTicks: 0, attack: null, targetPos: null,
  },
  SimState: baseState,
  ObjectiveView: { kind: 'lastStanding', progress: 0, target: 1, ticksLeft: null },
  MatchView: {
    mode: 'battle', teamMode: 'ffa', phase: 'intro', phaseTicksLeft: 0, round: 0, roundsToWin: 3,
    wins: [0, 0, 0, 0, 0, 0, 0, 0], roundWinnerId: null, roundWinnerTeam: null,
    matchWinnerId: null, matchWinnerTeam: null, campaignId: null, stage: 0, objective: null,
    medals: [], awards: [],
  },
  MatchResult: {
    mode: 'battle', campaignId: null, stage: 0, cleared: true, winnerTeam: null,
    ticks: 120, medals: [], assisted: false, classicStats: false, players: [],
  },
  LobbySeat: lobby.seats[0],
  LobbyState: lobby,
  LobbyAction: { type: 'setReady', seat: 0, value: true },
  UICommand: {
    type: 'start', config: null, key: null, value: null, lobby: null, relay: null, room: null,
  },
  CharacterStats: CHARACTER_REGISTRY.tuggs.stats,
  AiWeights: CHARACTER_REGISTRY.tuggs.ai,
  CharacterDef: CHARACTER_REGISTRY.tuggs,
  BossDef: boss,
  StageDef: campaign.stages[0],
  CampaignDef: campaign,
  ProfileState: profile,
  NetStatus: {
    phase: 'local', delayTicks: 0, rttMs: 0, stalledTicks: 0, waitingFor: [], roomCode: null,
  },
};

/** Asserts that validating `value` produces at least one error matching `pattern`. */
function expectError(schema, value, pattern) {
  const errors = validate(schema, value);
  assert.ok(
    errors.some((error) => pattern.test(error)),
    `expected ${pattern} for ${schema}, got ${JSON.stringify(errors)}`,
  );
}

test('eight-slot initial state, lobby, profile, campaign and boss validate', () => {
  const config = makeConfig();
  assert.deepEqual(validate('SimConfig', config), []);
  const state = createInitialState(config);
  assert.equal(state.players.length, 8);
  assert.equal(state.players.filter((player) => player.active).length, 8);
  assert.equal(state.players.filter((player) => player.kind === 'human').length, 4);
  assert.equal(state.nextId, 1000);
  assert.deepEqual(validate('SimState', state), []);

  assert.deepEqual(validate('LobbyState', createLobbyState()), []);
  assert.deepEqual(validate('ProfileState', createProfile()), []);
  assert.deepEqual(validate('BossDef', boss), []);
  assert.deepEqual(validate('CampaignDef', campaign), []);
  for (const character of Object.values(CHARACTER_REGISTRY)) {
    assert.deepEqual(validate('CharacterDef', character), []);
  }
});

test('every schema fixture validates and rejects unknown and missing keys', () => {
  assert.deepEqual(Object.keys(FIXTURES).sort(), Object.keys(SCHEMAS).sort());
  for (const [name, fixture] of Object.entries(FIXTURES)) {
    assert.deepEqual(validate(name, fixture), [], `${name} fixture should be valid`);

    const extra = structuredClone(fixture);
    extra.unexpectedKey = true;
    assert.ok(
      validate(name, extra).some((error) => /unknown key/.test(error)),
      `${name} should reject an unknown key`,
    );

    const missing = structuredClone(fixture);
    const firstKey = Object.keys(SCHEMAS[name])[0];
    delete missing[firstKey];
    assert.ok(
      validate(name, missing).some((error) => /missing/.test(error)),
      `${name} should reject a missing ${firstKey}`,
    );
  }
});

test('createSlots pads to eight slots with seven off', () => {
  const slots = createSlots(['human']);
  assert.equal(slots.length, 8);
  assert.equal(slots[0].kind, 'human');
  assert.equal(slots.filter((slot) => slot.kind === 'off').length, 7);
  assert.ok(slots.slice(1).every((slot) => slot.kind === 'off'));
});

test('duplicate crate, solid, chain, prop and debris ids are rejected', () => {
  const arenaCrates = structuredClone(GRAYBOX_ARENA);
  arenaCrates.crates[1].id = arenaCrates.crates[0].id;
  expectError('ArenaDef', arenaCrates, /crates: duplicate ids/);

  const arenaSolids = structuredClone(GRAYBOX_ARENA);
  arenaSolids.solids[1].id = arenaSolids.solids[0].id;
  expectError('ArenaDef', arenaSolids, /solids: duplicate ids/);

  const chains = createInitialState(makeConfig());
  chains.chains.push(
    { id: 50, ownerId: 0, count: 1, multiplier: 1, ticksLeft: 1 },
    { id: 50, ownerId: 0, count: 1, multiplier: 1, ticksLeft: 1 },
  );
  expectError('SimState', chains, /chains: duplicate ids/);

  const props = createInitialState(makeConfig());
  props.props.push(makePropState(51), makePropState(51));
  expectError('SimState', props, /props: duplicate ids/);

  const debris = createInitialState(makeConfig());
  debris.debris.push(makeDebrisState(52), makeDebrisState(52));
  expectError('SimState', debris, /debris: duplicate ids/);
});

test('arena entity ids must stay below 1000', () => {
  const arena = structuredClone(GRAYBOX_ARENA);
  arena.crates[0].id = 1000;
  expectError('ArenaDef', arena, /must be below 1000/);
});

test('solid status must match stage and a toppled solid needs a direction', () => {
  expectError('SolidState', {
    id: 7, status: 'gone', stage: 'intact', hp: 0, ticks: 0, toppleDir: null,
  }, /does not match stage/);
  expectError('SolidState', {
    id: 7, status: 'intact', stage: 'toppled', hp: 1, ticks: 0, toppleDir: null,
  }, /toppled needs a toppleDir/);
  assert.deepEqual(validate('SolidState', {
    id: 7, status: 'intact', stage: 'toppled', hp: 1, ticks: 0, toppleDir: '-z',
  }), []);
});

test('a carried bomb must agree with the carrying player', () => {
  const state = createInitialState(makeConfig());
  state.bombs.push(makeBombState(60, { phase: 'carried', carrierId: 0 }));
  expectError('SimState', state, /carrierId has no matching player/);
  state.players[0].carryingId = 60;
  assert.deepEqual(validate('SimState', state), []);

  const orphan = createInitialState(makeConfig());
  orphan.players[0].carryingId = 61;
  expectError('SimState', orphan, /carryingId has no matching bomb/);
});

test('roundsToWin must be 1-5 and stage must be below 16', () => {
  expectError('MatchConfig', makeMatchConfig({ roundsToWin: 0 }), /roundsToWin: expected 1-5/);
  expectError('MatchConfig', makeMatchConfig({ roundsToWin: 6 }), /roundsToWin: expected 1-5/);
  expectError('MatchConfig', makeMatchConfig({ stage: 16 }), /stage: expected 0-15/);
  assert.deepEqual(validate('MatchConfig', makeMatchConfig({ roundsToWin: 5, stage: 15 })), []);
});

test('every entity cap is enforced', () => {
  const arenaProps = structuredClone(GRAYBOX_ARENA);
  for (let i = 0; i < 33; i++) {
    arenaProps.props.push({ id: i + 1, kind: 'barrel', pos: at(i, 0, 0) });
  }
  expectError('ArenaDef', arenaProps, /props: more than 32/);

  const bombs = createInitialState(makeConfig());
  for (let i = 0; i < 49; i++) bombs.bombs.push(makeBombState(100 + i));
  expectError('SimState', bombs, /bombs: more than 48/);

  const blasts = createInitialState(makeConfig());
  for (let i = 0; i < 33; i++) blasts.blasts.push(makeBlastState(200 + i));
  expectError('SimState', blasts, /blasts: more than 32/);

  const props = createInitialState(makeConfig());
  for (let i = 0; i < 33; i++) props.props.push(makePropState(300 + i));
  expectError('SimState', props, /props: more than 32/);

  const debris = createInitialState(makeConfig());
  for (let i = 0; i < 49; i++) debris.debris.push(makeDebrisState(400 + i));
  expectError('SimState', debris, /debris: more than 48/);
});

test('campaign rules reject bad stage lists, rivals and boss endings', () => {
  const twoStages = structuredClone(campaign);
  twoStages.stages = twoStages.stages.slice(0, 2);
  expectError('CampaignDef', twoStages, /at least 3/);

  const duplicateStages = structuredClone(campaign);
  duplicateStages.stages[1].id = duplicateStages.stages[0].id;
  expectError('CampaignDef', duplicateStages, /stages: duplicate ids/);

  const fiveRivals = makeStage({ rivals: [5, 4, 4, 4] });
  expectError('StageDef', fiveRivals, /more than 4 rivals/);

  const noFinalBoss = structuredClone(campaign);
  noFinalBoss.stages.at(-1).objective = 'demolish';
  noFinalBoss.stages.at(-1).bossId = null;
  expectError('CampaignDef', noFinalBoss, /need exactly one "overwick" boss stage/);

  const wrongBoss = structuredClone(campaign);
  wrongBoss.stages.at(-1).bossId = 'kilnmaw';
  expectError('CampaignDef', wrongBoss, /need exactly one "overwick" boss stage/);
});

test('campaign boss stages place the campaign boss once, last, and allow earlier bosses', () => {
  const clockloft = structuredClone(campaign);
  clockloft.id = 'grandwicks-clockloft';
  clockloft.name = 'The Clockloft';
  clockloft.bossId = 'grandwick';
  clockloft.stages = [
    makeStage({
      id: 'gc-1', title: 'Overwick', objective: 'boss', bossId: 'overwick',
    }),
    makeStage({
      id: 'gc-2', title: 'Kilnmaw', objective: 'boss', bossId: 'kilnmaw',
    }),
    makeStage({
      id: 'gc-3', title: 'Grandwick', objective: 'boss', bossId: 'grandwick',
    }),
  ];
  assert.deepEqual(validate('CampaignDef', clockloft), []);

  const earlyOwnBoss = structuredClone(clockloft);
  earlyOwnBoss.stages = [
    makeStage({
      id: 'gc-1', title: 'Grandwick', objective: 'boss', bossId: 'grandwick',
    }),
    makeStage({
      id: 'gc-2', title: 'Overwick', objective: 'boss', bossId: 'overwick',
    }),
    makeStage({
      id: 'gc-3', title: 'Kilnmaw', objective: 'boss', bossId: 'kilnmaw',
    }),
  ];
  expectError(
    'CampaignDef',
    earlyOwnBoss,
    /need exactly one "grandwick" boss stage, and it must be the last/,
  );

  const twiceOwnBoss = structuredClone(clockloft);
  twiceOwnBoss.stages = [
    makeStage({
      id: 'gc-1', title: 'Grandwick', objective: 'boss', bossId: 'grandwick',
    }),
    makeStage({
      id: 'gc-2', title: 'Overwick', objective: 'boss', bossId: 'overwick',
    }),
    makeStage({
      id: 'gc-3', title: 'Grandwick Again', objective: 'boss', bossId: 'grandwick',
    }),
  ];
  expectError(
    'CampaignDef',
    twiceOwnBoss,
    /need exactly one "grandwick" boss stage, and it must be the last/,
  );
});

test('profile star values must be whole numbers from 0 to 3', () => {
  expectError('ProfileState', createProfile({
    stars: { 'fuse-gauntlet-1': 4 },
  }), /stars: expected an object with values 0-3/);
  assert.deepEqual(validate('ProfileState', createProfile({
    stars: { 'fuse-gauntlet-1': 3, nested: { deep: 0 } },
  })), []);
});
