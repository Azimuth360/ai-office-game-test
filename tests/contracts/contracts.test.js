import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ARENA_NAMES, ARENA_RULES, ASSIST, BLAST, BOMB, BOMB_MINI, BOMB_PHYSICS, BONK, BOSS, BRIDGE,
  BUTTON, CHAIN, CHAOS_SCHEDULE, CONTRACT_VERSION, COVER, DEBRIS, DT, ENUMS, GRAVITY, GRAYBOX_ARENA,
  INPUT_BUFFER_TICKS, MAX_PLAYERS, MAX_SLOTS, MUTATORS, MUTATOR_WARN_TICKS, PERKS, PLAYER, PROPS,
  SCORE, SHOCKWAVE, SUDDEN_DEATH, TICK_RATE, TITLE, CONTRACT_VERSION as VERSION_ALIAS, deepFreeze,
} from '../../src/contracts/constants.js';
import { CHARACTER_REGISTRY } from '../../src/contracts/characters.js';
import {
  SCHEMAS, assertValid, blocksBody, boxDistanceXZ, check, createInitialState, createInputFrame,
  createMatchRules, createSlots, groundHeightAt, hashState, isOccluded, isSolidGone, liveSolidBoxes,
  rampHeightAt, rngNext, segmentHitsBox, solidBoxAt, validate,
} from '../../src/contracts/types.js';
import {
  EVENT_SCHEMAS, EVENT_TYPES, MATCH_EVENT_TYPES, SIM_EVENT_TYPES, makeEvent, validateEvent,
} from '../../src/contracts/events.js';
import { FACTORIES, INTERFACES, assertImplements } from '../../src/contracts/interfaces.js';

/** Builds a complete valid graybox SimConfig, with optional overrides. */
const makeConfig = (over = {}) => ({
  seed: 123456789,
  arena: GRAYBOX_ARENA,
  slots: createSlots(['human', 'off', 'off', 'off']),
  rules: createMatchRules(),
  boss: null,
  ...over,
});

/** Builds a complete valid BossDef. */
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

/** Recursively asserts that a value and every nested object/array is frozen. */
function assertDeepFrozen(value, path = 'value') {
  if (value === null || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value), `${path} should be frozen`);
  for (const [key, child] of Object.entries(value)) assertDeepFrozen(child, `${path}.${key}`);
}

const PRIMITIVE_SPECS = new Set([
  'num', 'int', 'uint', 'bool', 'str', 'json', 'pid', 'tier', 'vec3', 'dir2',
]);

/** Walks a schema spec and reports any base type that does not resolve. */
function unresolvedSpecs(spec, path, errors) {
  if (Array.isArray(spec)) {
    if (spec.length < 1 || spec.length > 2) {
      errors.push(`${path}: malformed array spec`);
      return;
    }
    if (spec.length === 2 && !(Number.isInteger(spec[1]) && spec[1] >= 0)) {
      errors.push(`${path}: bad array length`);
    }
    unresolvedSpecs(spec[0], `${path}[]`, errors);
    return;
  }
  if (spec !== null && typeof spec === 'object') {
    for (const [key, child] of Object.entries(spec)) unresolvedSpecs(child, `${path}.${key}`, errors);
    return;
  }
  if (typeof spec !== 'string') {
    errors.push(`${path}: spec is not a string/array/object`);
    return;
  }
  const nullable = spec.endsWith('?');
  const base = nullable ? spec.slice(0, -1) : spec;
  if (base.length === 0) errors.push(`${path}: empty spec`);
  else if (PRIMITIVE_SPECS.has(base)) return;
  else if (Object.hasOwn(ENUMS, base)) return;
  else if (Object.hasOwn(SCHEMAS, base)) return;
  else errors.push(`${path}: unknown spec "${spec}"`);
}

const EXPECTED_ENUMS = {
  ArenaId: ['graybox', 'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft'],
  CharId: ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy'],
  SlotKind: ['human', 'bot', 'off'],
  Difficulty: ['easy', 'normal', 'hard'],
  Mode: ['battle', 'campaign'],
  PlayerAction: ['idle', 'run', 'place', 'grab', 'pump', 'throw', 'kick', 'launched', 'stunned', 'ko', 'cheer'],
  BombPhase: ['resting', 'carried', 'airborne', 'sliding'],
  PickupKind: ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack', 'hex'],
  CurseKind: ['slowpoke', 'butterfingers', 'leakyFuse'],
  SolidKind: ['floor', 'wall', 'pillar', 'bridge', 'crumble'],
  SolidStatus: ['intact', 'warning', 'gone'],
  RampRise: ['+x', '-x', '+z', '-z'],
  HazardKind: ['conveyor', 'bouncePad', 'lava', 'tide', 'gust'],
  Surface: ['floor', 'wall', 'crate', 'head', 'boss'],
  KoCause: ['blast', 'bonk', 'ringOut', 'hazard', 'ring', 'boss'],
  MutatorId: ['moonBoots', 'popcornRain', 'magnetMayhem', 'greasedFloor',
    'hotPotato', 'tiltQuake', 'twinFuse', 'bigNoggin'],
  RingPhase: ['idle', 'warn', 'shrink', 'final'],
  BossPhase: ['sleep', 'hunt', 'telegraph', 'attack', 'exposed', 'down'],
  BossAttack: ['slam', 'waxSpit', 'spin'],
  MatchPhase: ['intro', 'countdown', 'playing', 'suddenDeath', 'roundEnd', 'matchEnd'],
  RoundEndReason: ['lastStanding', 'draw', 'bossDown', 'teamWiped', 'objective', 'timeUp'],
  Medal: ['swift', 'untouched', 'chain', 'bonk', 'wrecker'],
  Award: ['mvp', 'chainBoss', 'bonkArtist', 'edgeLord'],
  Screen: ['title', 'modeSelect', 'lobby', 'setup', 'campaign', 'online', 'hud', 'pause', 'results', 'options'],
  UICommandType: ['start', 'resume', 'restart', 'quit', 'option', 'lobby', 'online'],
  OptionKey: ['musicVolume', 'sfxVolume', 'muted', 'reducedMotion', 'nightMode'],
  MenuIntent: ['up', 'down', 'left', 'right', 'confirm', 'back', 'pause'],
  MusicState: ['silent', 'menu', 'battle', 'suddenDeath', 'boss', 'victory', 'defeat'],
  TeamMode: ['ffa', 'teams', 'coop'],
  AssistLevel: ['handicap', 'off', 'light', 'full'],
  BombVariant: ['standard', 'mini'],
  CoverClass: ['none', 'light', 'heavy'],
  DamageStage: ['intact', 'cracked', 'warning', 'toppled', 'gone'],
  Cardinal: ['+x', '-x', '+z', '-z'],
  PropKind: ['barrel', 'crystal', 'mine'],
  PropStatus: ['armed', 'primed', 'spent'],
  DebrisKind: ['crateShard', 'stoneChunk', 'bridgePlank', 'propScrap'],
  PerkId: ['kettleGuard', 'lanternFlare', 'lodestone', 'parasolDrift', 'quickFlick', 'demolitionCharge'],
  BattlePreset: ['none', 'miniMayhem', 'megaOnly', 'lowGravThrows', 'glassBridges', 'chainOverdrive',
    'suddenDeathStart', 'barrelParty', 'popPop'],
  BossId: ['overwick', 'kilnmaw', 'grandwick'],
  ExposeRule: ['blastTier', 'afterSlam'],
  StageAction: ['warnBridges', 'spawnBarrels', 'doubleGusts'],
  ObjectiveKind: ['lastStanding', 'demolish', 'survive', 'boss'],
  CampaignTwist: ['emberCarry', 'demolitionClock', 'oneWick'],
  LobbyActionType: ['join', 'leave', 'setChar', 'setPalette', 'setTeam', 'setAssist', 'setReady', 'setMode',
    'setArena', 'setCampaign', 'setStage', 'setTeamMode', 'setRounds', 'setBotFill', 'setDifficulty',
    'setClassicStats', 'setPreset', 'setChaos'],
  NetPhase: ['local', 'connecting', 'lobby', 'playing', 'stalled', 'desync', 'closed'],
};

const EXPECTED_EVENT_TYPES = [
  'input_consumed', 'footstep', 'taunt', 'bomb_placed', 'bomb_grabbed', 'bomb_pumped',
  'bomb_thrown', 'bomb_kicked', 'bomb_bounced', 'head_bonk', 'blast', 'bomb_launched',
  'player_knocked', 'chain_ended', 'overcharged', 'crate_cracked', 'cover_cracked',
  'cover_shattered', 'pillar_toppled', 'bridge_warned', 'bridge_collapsed', 'bridge_restored',
  'prop_primed', 'prop_detonated', 'debris_hit', 'perk_triggered', 'crate_broken',
  'pickup_spawned', 'pickup_taken', 'curse_changed', 'player_launched', 'player_stunned',
  'player_hurt', 'player_ko', 'solid_changed', 'mutator_warned', 'mutator_started',
  'mutator_ended', 'drop_warned', 'ring_changed', 'boss_changed', 'boss_hit', 'match_phase',
  'round_end', 'match_end', 'objective_progress', 'stage_cleared', 'seat_changed',
];

const EXPECTED_MATCH_EVENTS = [
  'match_phase', 'round_end', 'match_end', 'objective_progress', 'stage_cleared', 'seat_changed',
];

test('contract metadata and constants match the frozen values', () => {
  assert.equal(CONTRACT_VERSION, 2);
  assert.equal(VERSION_ALIAS, 2);
  assert.equal(TITLE, 'FUSE RIOT');
  assert.equal(TICK_RATE, 60);
  assert.equal(DT, 1 / 60);
  assert.equal(MAX_PLAYERS, 4);
  assert.equal(MAX_SLOTS, 8);
  assert.equal(INPUT_BUFFER_TICKS, 6);
  assert.equal(GRAVITY, 22);
  assert.deepEqual(BUTTON, { BOMB: 1, GRAB: 2, PUMP: 4, DETONATE: 8, TAUNT: 16 });
  assert.equal(MUTATOR_WARN_TICKS, 120);

  assert.equal(PLAYER.radius, 0.35);
  assert.equal(PLAYER.height, 1.3);
  assert.equal(PLAYER.speed, 4.6);
  assert.equal(PLAYER.stepHeight, 0.3);
  assert.equal(PLAYER.invulnTicks, 90);
  assert.equal(PLAYER.startBombs, 1);
  assert.equal(PLAYER.maxHearts, 3);

  assert.deepEqual(BOMB.radius, [0.32, 0.5, 0.75]);
  assert.deepEqual(BOMB.blastRadius, [2.25, 3.25, 4.75]);
  assert.deepEqual(BOMB.pumpTicks, [0, 30, 75]);
  assert.equal(BOMB.overcookTicks, 120);
  assert.deepEqual(BOMB.carrySpeed, [1, 0.85, 0.65]);
  assert.equal(BOMB.fuseTicks, 150);
  assert.deepEqual(BOMB.throwSpeed, [9, 8, 7]);

  assert.equal(BOMB_MINI.radius, 0.21);
  assert.equal(BOMB_MINI.blastRadius, 1.4);
  assert.equal(BOMB_MINI.maxBlastRadius, 2.4);
  assert.equal(BOMB_MINI.fuseTicks, 90);
  assert.deepEqual(BOMB_PHYSICS.mass, [1, 1.45, 2.2]);
  assert.deepEqual(SHOCKWAVE.scale, [1.45, 1.55, 1.65]);
  assert.equal(SHOCKWAVE.miniScale, 1.35);
  assert.deepEqual(COVER.crate.tier, [1, 2, 3]);
  assert.deepEqual(COVER.heavy.tier, [0, 1, 3]);
  assert.equal(COVER.chainTierUpAt, 5);
  assert.deepEqual(BRIDGE.warnTicks, 120);
  assert.deepEqual(ARENA_RULES.minShortSide, 28);

  assert.equal(BLAST.expandTicks, 8);
  assert.equal(BLAST.ttlTicks, 24);
  assert.equal(BLAST.coreFraction, 0.4);
  assert.equal(BLAST.maxActive, 32);

  assert.equal(CHAIN.staggerTicks, 5);
  assert.equal(CHAIN.windowTicks, 45);
  assert.deepEqual(CHAIN.multiplier, [1, 1, 1.25, 1.5, 2, 2.5, 3]);
  assert.equal(CHAIN.overchargeAt, 5);
  assert.equal(CHAIN.overchargeTicks, 240);

  assert.equal(BONK.stunTicks, 45);
  assert.equal(BONK.damageFromHop, 2);
  assert.equal(BONK.maxHops, 5);

  assert.equal(SCORE.ko, 100);
  assert.equal(SUDDEN_DEATH.startAtRemaining, 2400);
  assert.equal(SUDDEN_DEATH.steps, 6);
  assert.equal(SUDDEN_DEATH.warnTicks, 120);
  assert.equal(SUDDEN_DEATH.shrinkTicks, 180);
  assert.equal(SUDDEN_DEATH.finalRadius, 2.5);
  assert.equal(SUDDEN_DEATH.collapseTicks, 300);

  assert.equal(BOSS.maxHp, 12);
  assert.deepEqual(BOSS.stageHp, [12, 8, 4]);
  assert.deepEqual(Object.keys(MUTATORS).sort(), [
    'bigNoggin', 'greasedFloor', 'hotPotato', 'magnetMayhem',
    'moonBoots', 'popcornRain', 'tiltQuake', 'twinFuse',
  ]);
  assert.deepEqual(ENUMS.MutatorId, Object.keys(MUTATORS));
  assert.equal(CHAOS_SCHEDULE.length, 4);
  assert.deepEqual(Object.keys(CHARACTER_REGISTRY), ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy']);
  assert.deepEqual(Object.keys(ARENA_NAMES), [
    'graybox', 'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft',
  ]);
});

test('enum lists are pinned to contracts v2', () => {
  assert.deepEqual(ENUMS, EXPECTED_ENUMS);
});

test('every constant object and array is deeply frozen', () => {
  const values = {
    BUTTON, ENUMS, PLAYER, BOMB, BOMB_MINI, BOMB_PHYSICS, SHOCKWAVE, COVER, BRIDGE, PROPS, DEBRIS,
    ASSIST, PERKS, ARENA_RULES, BLAST, CHAIN, BONK, SCORE, SUDDEN_DEATH, BOSS,
    MUTATORS, CHAOS_SCHEDULE, CHARACTER_REGISTRY, ARENA_NAMES, GRAYBOX_ARENA,
  };
  for (const [name, value] of Object.entries(values)) assertDeepFrozen(value, name);
  assert.ok(Object.isFrozen(deepFreeze({ nested: { list: [1, 2] } })));
});

test('tier tables have length 3 and chain multipliers have the placeholder', () => {
  for (const key of ['radius', 'blastRadius', 'pumpTicks', 'carrySpeed', 'throwSpeed', 'throwUp']) {
    assert.equal(BOMB[key].length, 3, `BOMB.${key}`);
  }
  assert.equal(BOSS.stageHp.length, 3);
  assert.equal(CHAIN.multiplier.length, 7);
  assert.equal(CHAIN.multiplier[0], 1);
  assert.equal(CHAIN.multiplier[6], 3);
});

test('graybox arena has the documented geometry', () => {
  assert.equal(GRAYBOX_ARENA.id, 'graybox');
  assert.equal(GRAYBOX_ARENA.spawns.length, 4);
  assert.equal(GRAYBOX_ARENA.rivalSpawns.length, 4);
  assert.equal(GRAYBOX_ARENA.solids.length, 7);
  assert.equal(GRAYBOX_ARENA.ramps.length, 1);
  assert.equal(GRAYBOX_ARENA.crates.length, 4);
  assert.deepEqual(GRAYBOX_ARENA.hazards, []);
  assert.deepEqual(GRAYBOX_ARENA.props, []);

  const floor = GRAYBOX_ARENA.solids.find((s) => s.id === 1);
  assert.deepEqual(floor.min, { x: -6.5, y: -1, z: -6.5 });
  assert.deepEqual(floor.max, { x: 6.5, y: 0, z: 6.5 });
  const platform = GRAYBOX_ARENA.solids.find((s) => s.id === 2);
  assert.deepEqual(platform.min, { x: -1.5, y: 0, z: -1.5 });
  assert.deepEqual(platform.max, { x: 1.5, y: 1, z: 1.5 });
  const ramp = GRAYBOX_ARENA.ramps[0];
  assert.deepEqual(ramp.min, { x: -3.5, y: 0, z: -1 });
  assert.deepEqual(ramp.max, { x: -1.5, y: 1, z: 1 });
  assert.equal(ramp.rise, '+x');
  assert.equal(GRAYBOX_ARENA.solids.filter((s) => s.kind === 'pillar').length, 4);
  assert.equal(GRAYBOX_ARENA.crates.length, 4);
  assert.equal(GRAYBOX_ARENA.solids.filter((s) => s.destructible).length, 1);
});

test('every schema and event spec string resolves', () => {
  const errors = [];
  for (const [name, schema] of Object.entries(SCHEMAS)) unresolvedSpecs(schema, `SCHEMAS.${name}`, errors);
  for (const [type, schema] of Object.entries(EVENT_SCHEMAS)) {
    unresolvedSpecs(schema, `EVENT_SCHEMAS.${type}`, errors);
  }
  assert.deepEqual(errors, []);
});

test('event type lists partition sim and match events', () => {
  assert.deepEqual(EVENT_TYPES, EXPECTED_EVENT_TYPES);
  assert.deepEqual(EVENT_TYPES, Object.keys(EVENT_SCHEMAS));
  assert.deepEqual(MATCH_EVENT_TYPES, EXPECTED_MATCH_EVENTS);
  for (const type of MATCH_EVENT_TYPES) assert.ok(EVENT_TYPES.includes(type));
  assert.equal(SIM_EVENT_TYPES.length + MATCH_EVENT_TYPES.length, EVENT_TYPES.length);
  assert.ok(Object.isFrozen(EVENT_TYPES));
  assert.ok(Object.isFrozen(MATCH_EVENT_TYPES));
  assert.ok(Object.isFrozen(SIM_EVENT_TYPES));
  for (const type of MATCH_EVENT_TYPES) assert.ok(!SIM_EVENT_TYPES.includes(type));
});

test('graybox arena, SimConfig and initial SimState validate', () => {
  assert.deepEqual(validate('ArenaDef', GRAYBOX_ARENA), []);
  const config = makeConfig();
  assert.deepEqual(validate('SimConfig', config), []);
  const state = createInitialState(config);
  assert.deepEqual(validate('SimState', state), []);
  assert.equal(assertValid('SimState', state), state);
  assert.equal(state.tick, 0);
  assert.equal(state.nextId, 1000);
  assert.equal(state.players.length, 8);
  state.players.forEach((player, i) => assert.equal(player.id, i));
  assert.equal(state.players[0].active, true);
  assert.equal(state.players[1].active, false);
  assert.equal(state.players[1].alive, false);
  assert.equal(state.players[1].hearts, 0);
  assert.equal(state.players[7].kind, 'off');
  assert.equal(state.boss, null);
  assert.equal(state.solids.length, 1);
  assert.equal(state.solids[0].id, 7);
  assert.equal(state.solids[0].stage, 'intact');
  assert.equal(state.solids[0].hp, 1);
  assert.equal(state.solids[0].toppleDir, null);

  // A config with a boss also produces a valid initial state.
  const bossState = createInitialState(makeConfig({ boss: makeBoss() }));
  assert.deepEqual(validate('SimState', bossState), []);
  assert.equal(bossState.boss.bossId, 'overwick');
  assert.equal(bossState.boss.hp, 12);
});

test('validators reject unknown keys, missing keys, NaN, bad enums, duplicate ids and long moves', () => {
  assert.ok(validate('InputFrame', { ...createInputFrame(), extra: 1 }).some((e) => /unknown key/.test(e)));
  assert.ok(validate('ArenaDef', { ...structuredClone(GRAYBOX_ARENA), extra: 1 }).some((e) => /unknown key/.test(e)));
  const missing = createInputFrame();
  delete missing.moveX;
  assert.ok(validate('InputFrame', missing).some((e) => /missing/.test(e)));
  assert.ok(validate('InputFrame', createInputFrame({ moveX: Number.NaN })).some((e) => /expected num/.test(e)));
  assert.ok(validate('SimState', { ...createInitialState(makeConfig()), tick: Number.POSITIVE_INFINITY }).length > 0);
  assert.ok(validate('ArenaDef', { ...structuredClone(GRAYBOX_ARENA), id: 'nowhere' }).some((e) => /not a ArenaId/.test(e)));
  assert.ok(validate('PlayerSlot', {
    kind: 'alien', charId: 'tuggs', team: 0, difficulty: 'normal',
  }).some((e) => /not a SlotKind/.test(e)));
  assert.ok(validate('SimConfig', makeConfig({ rules: createMatchRules({ chaos: 4 }) }))
    .some((e) => /chaos/.test(e)));

  const duplicateArena = structuredClone(GRAYBOX_ARENA);
  duplicateArena.solids[1].id = duplicateArena.solids[0].id;
  assert.ok(validate('ArenaDef', duplicateArena).some((e) => /duplicate ids/.test(e)));

  const duplicateCrates = structuredClone(GRAYBOX_ARENA);
  duplicateCrates.crates[1].id = duplicateCrates.crates[0].id;
  assert.ok(validate('ArenaDef', duplicateCrates).some((e) => /duplicate ids/.test(e)));

  const longMove = createInputFrame({ moveX: 1, moveZ: 1 });
  assert.ok(validate('InputFrame', longMove).some((e) => /move length > 1/.test(e)));
  assert.deepEqual(validate('InputFrame', createInputFrame({ moveX: 0.6, moveZ: 0.8 })), []);
  assert.ok(validate('NotASchema', {}).some((e) => /unknown schema/.test(e)));
  assert.throws(() => assertValid('InputFrame', longMove), TypeError);
  assert.throws(() => createInitialState(makeConfig({ seed: -1 })), TypeError);

  const errors = check({ moveX: 1, moveZ: 0, held: 0, pressed: 0 }, 'InputFrame', 'probe', []);
  assert.deepEqual(errors, []);
});

test('makeEvent round-trips valid events and throws on bad payloads', () => {
  const placed = makeEvent('bomb_placed', 7, {
    bombId: 1, ownerId: 0, pos: { x: 1.5, y: 0.32, z: -2 }, tier: 1, variant: 'standard',
  });
  assert.deepEqual(validateEvent(placed), []);
  assert.deepEqual(placed, {
    bombId: 1, ownerId: 0, pos: { x: 1.5, y: 0.32, z: -2 }, tier: 1, variant: 'standard',
    type: 'bomb_placed', tick: 7,
  });

  const blast = makeEvent('blast', 151, {
    blastId: 2, bombId: 1, propId: null, ownerId: 0, pos: { x: 0, y: 0.32, z: 0 }, radius: 2.25,
    shockwaveRadius: 3.2625, tier: 1, variant: 'standard', chainId: 3, chainIndex: 1, multiplier: 1,
  });
  assert.deepEqual(validateEvent(blast), []);
  assert.deepEqual(validateEvent(makeEvent('match_phase', 0, { phase: 'intro', round: 0 })), []);

  assert.throws(() => makeEvent('bomb_placed', 1, { bombId: 1, ownerId: 0, tier: 1 }), TypeError);
  assert.throws(() => makeEvent('bomb_placed', 1, {
    bombId: 1, ownerId: 0, pos: { x: 0, y: 0, z: 0 }, tier: 4, variant: 'standard',
  }), TypeError);
  assert.throws(() => makeEvent('taunt', 1, { playerId: 0, extra: true }), TypeError);
  assert.throws(() => makeEvent('not_a_real_event', 1, {}), TypeError);
  assert.throws(() => makeEvent('taunt', -1, { playerId: 0 }), TypeError);
  assert.ok(validateEvent(null).length > 0);
  assert.ok(validateEvent({ type: 'nope', tick: 0 }).some((e) => /unknown type/.test(e)));
  assert.ok(validateEvent({ type: 'taunt', tick: 0 }).length > 0);
});

test('hashState ignores key order, changes with content and is eight hex characters', () => {
  const a = hashState({ b: 2, a: { y: [1, 2], x: 3 }, c: null });
  const b = hashState({ c: null, a: { x: 3, y: [1, 2] }, b: 2 });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{8}$/);
  assert.notEqual(a, hashState({ b: 2, a: { y: [1, 2], x: 4 }, c: null }));
  assert.notEqual(hashState([1, 2]), hashState([2, 1]));

  const state = createInitialState(makeConfig());
  const reordered = Object.fromEntries(Object.entries(state).reverse());
  assert.equal(hashState(state), hashState(reordered));
  assert.match(hashState(state), /^[0-9a-f]{8}$/);
});

test('rngNext is deterministic, stays in range and mutates only the holder', () => {
  const first = { rng: 0x1234abcd };
  const second = { rng: 0x1234abcd };
  const valuesA = [];
  const valuesB = [];
  for (let i = 0; i < 200; i++) {
    const value = rngNext(first);
    assert.ok(Number.isFinite(value) && value >= 0 && value < 1);
    valuesA.push(value);
    valuesB.push(rngNext(second));
  }
  assert.deepEqual(valuesA, valuesB);
  assert.equal(first.rng, second.rng);
  assert.ok(Number.isInteger(first.rng) && first.rng >= 0 && first.rng <= 0xffffffff);
  assert.notDeepEqual(valuesA, valuesA.map((_, i) => rngNext({ rng: i })));
});

test('groundHeightAt returns floor 0, platform 1, mid-ramp 0.5 and null off the edge', () => {
  const arena = GRAYBOX_ARENA;
  assert.equal(groundHeightAt(arena, null, 5, 5, 0), 0);
  assert.equal(groundHeightAt(arena, null, 0, 0, Infinity), 1);
  assert.equal(groundHeightAt(arena, null, 0, 0, 1), 1);
  // The 1 m platform cannot be stepped onto from the floor (stepHeight 0.3).
  assert.equal(groundHeightAt(arena, null, 0, 0, 0), 0);
  assert.equal(groundHeightAt(arena, null, -2.5, 0, 0.5), 0.5);
  assert.equal(groundHeightAt(arena, null, -2.5, 0, Infinity), 0.5);
  assert.equal(rampHeightAt(arena.ramps[0], -2.5, 0), 0.5);
  assert.equal(groundHeightAt(arena, null, 7, 5, Infinity), null);
  assert.equal(groundHeightAt(arena, null, -7, 0, Infinity), null);
  assert.equal(groundHeightAt(arena, null, 0, 4.2, 0), 0);
});

test('crate tops and destructible solids affect ground, and isSolidGone is pure', () => {
  const state = createInitialState(makeConfig());
  assert.equal(groundHeightAt(GRAYBOX_ARENA, state, 0, -4, 1), 1);
  assert.equal(groundHeightAt(GRAYBOX_ARENA, state, 0, -4, 0), 0);
  assert.equal(isSolidGone(null, 7), false);
  assert.equal(isSolidGone(state, 7), false);

  state.solids[0].status = 'gone';
  state.solids[0].stage = 'gone';
  assert.equal(isSolidGone(state, 7), true);
  assert.equal(groundHeightAt(GRAYBOX_ARENA, state, 7, 0, 0), null);

  // Blasts through the crumble ledge are blocked only while it still exists.
  const from = { x: 6.8, y: -0.25, z: 0 };
  const to = { x: 8.2, y: -0.25, z: 0 };
  const intact = createInitialState(makeConfig());
  assert.equal(isOccluded(GRAYBOX_ARENA, intact, from, to), true);
  assert.equal(isOccluded(GRAYBOX_ARENA, state, from, to), false);
});

test('segmentHitsBox and isOccluded follow the shared occlusion rule', () => {
  assert.equal(segmentHitsBox(
    { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 },
  ), true);
  assert.equal(segmentHitsBox(
    { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 1, y: -1, z: -1 }, { x: 3, y: 1, z: 1 },
  ), true);
  assert.equal(segmentHitsBox(
    { x: 0, y: 2, z: 0 }, { x: 2, y: 2, z: 0 }, { x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 },
  ), false);
  // Grazing the top surface does not count.
  assert.equal(segmentHitsBox(
    { x: 0, y: 1, z: 0 }, { x: 2, y: 1, z: 0 }, { x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 },
  ), false);

  const pillarBlocked = { x: -4.5, y: 0.5, z: -3 };
  const pillarBehind = { x: -1.5, y: 0.5, z: -3 };
  assert.equal(isOccluded(GRAYBOX_ARENA, null, pillarBlocked, pillarBehind), true);
  assert.equal(isOccluded(
    GRAYBOX_ARENA, null, { x: -4.5, y: 0.5, z: 4 }, { x: -1.5, y: 0.5, z: 4 },
  ), false);
  // Ramps and crates do not occlude.
  assert.equal(isOccluded(
    GRAYBOX_ARENA, null, { x: -3.3, y: 0.5, z: 0 }, { x: -1.7, y: 0.5, z: 0 },
  ), false);
  const state = createInitialState(makeConfig());
  assert.equal(isOccluded(
    GRAYBOX_ARENA, state, { x: 0, y: 0.5, z: -5 }, { x: 0, y: 0.5, z: -3 },
  ), false);
});

test('blocksBody lets an overlapping body escape or slide but blocks walls and deeper moves', () => {
  const wall = { min: { x: 0, y: 0, z: -5 }, max: { x: 1, y: 2, z: 5 } };
  const radius = PLAYER.radius;
  const height = PLAYER.height;

  // A normal wall blocks a body moving into it.
  assert.equal(blocksBody(wall, { x: -0.5, z: 0 }, { x: -0.2, z: 0 }, radius, 0, height), true);
  // Moving away from a wall is allowed.
  assert.equal(blocksBody(wall, { x: -0.2, z: 0 }, { x: -0.5, z: 0 }, radius, 0, height), false);
  // A body already overlapping the wall may not push deeper into it.
  assert.equal(blocksBody(wall, { x: -0.1, z: 0 }, { x: 0.1, z: 0 }, radius, 0, height), true);
  // It may move away or slide sideways along the wall.
  assert.equal(blocksBody(wall, { x: -0.1, z: 0 }, { x: -0.5, z: 0 }, radius, 0, height), false);
  assert.equal(blocksBody(wall, { x: -0.1, z: 0 }, { x: -0.1, z: 1 }, radius, 0, height), false);
  // Boxes no taller than step height do not block.
  assert.equal(blocksBody(
    { min: { x: 0, y: 0, z: -1 }, max: { x: 1, y: 0.2, z: 1 } },
    { x: -0.5, z: 0 }, { x: 0.2, z: 0 }, radius, 0, height,
  ), false);
  assert.equal(boxDistanceXZ(wall, -0.1, 0), 0.1);
});

test('solidBoxAt lies down in all four directions and vanishes once gone', () => {
  const def = {
    id: 1, kind: 'pillar', min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 3, z: 1 },
    destructible: true, coverClass: 'heavy', maxHp: 3, toppleable: true,
  };
  const intact = { id: 1, status: 'intact', stage: 'intact', hp: 3, ticks: 0, toppleDir: null };
  const toppled = (dir) => ({ id: 1, status: 'intact', stage: 'toppled', hp: 3, ticks: 0, toppleDir: dir });
  const gone = { id: 1, status: 'gone', stage: 'gone', hp: 0, ticks: 0, toppleDir: null };

  assert.deepEqual(validate('SolidState', toppled('+x')), []);
  assert.deepEqual(validate('SolidState', gone), []);
  assert.deepEqual(solidBoxAt(def, null), def);
  assert.deepEqual(solidBoxAt(def, intact), def);
  assert.deepEqual(solidBoxAt(def, toppled('+x')), {
    min: { x: 1, y: 0, z: 0 }, max: { x: 4, y: 0.6, z: 1 },
  });
  assert.deepEqual(solidBoxAt(def, toppled('-x')), {
    min: { x: -3, y: 0, z: 0 }, max: { x: 0, y: 0.6, z: 1 },
  });
  assert.deepEqual(solidBoxAt(def, toppled('+z')), {
    min: { x: 0, y: 0, z: 1 }, max: { x: 1, y: 0.6, z: 4 },
  });
  assert.deepEqual(solidBoxAt(def, toppled('-z')), {
    min: { x: 0, y: 0, z: -3 }, max: { x: 1, y: 0.6, z: 0 },
  });
  assert.equal(solidBoxAt(def, gone), null);
  assert.equal(solidBoxAt(def, { ...toppled('+x'), toppleDir: null }), null);
  assert.equal(liveSolidBoxes({ solids: [def] }, { solids: [gone] }).length, 0);
});

test('a toppled pillar stops occluding a chest-height segment and an intact one does', () => {
  const from = { x: -4, y: 0.8, z: -3 };
  const to = { x: -2, y: 0.8, z: -3 };
  assert.equal(isOccluded(GRAYBOX_ARENA, null, from, to), true);

  const state = createInitialState(makeConfig());
  state.solids.push({
    id: 3, status: 'intact', stage: 'toppled', hp: 0, ticks: 0, toppleDir: '+x',
  });
  assert.deepEqual(validate('SimState', state), []);
  assert.equal(isOccluded(GRAYBOX_ARENA, state, from, to), false);
});

test('input, rules and slot factories produce valid shapes', () => {
  assert.deepEqual(createInputFrame(), { moveX: 0, moveZ: 0, held: 0, pressed: 0 });
  const rules = createMatchRules();
  assert.deepEqual(validate('MatchRules', rules), []);
  assert.equal(rules.roundTicks, 7200);
  assert.equal(rules.startHearts, 1);
  assert.equal(rules.chaos, 2);
  assert.deepEqual(rules.mutators, ENUMS.MutatorId);
  assert.equal(rules.suddenDeath, true);
  assert.equal(rules.friendlyFire, true);
  assert.equal(rules.classicStats, false);
  assert.equal(rules.preset, 'none');
  assert.equal(rules.startTier, 1);
  assert.equal(rules.bridgeRestoreTicks, 0);
  assert.deepEqual(validate('MatchRules', createMatchRules({ chaos: 3, suddenDeath: false })), []);
  const slots = createSlots(['human', 'bot', 'bot', 'off']);
  assert.equal(slots.length, 8);
  const kinds = ['human', 'bot', 'bot', 'off', 'off', 'off', 'off', 'off'];
  slots.forEach((slot, i) => {
    assert.equal(slot.kind, kinds[i]);
    assert.equal(slot.charId, ENUMS.CharId[i % ENUMS.CharId.length]);
    assert.equal(slot.palette, Math.floor(i / ENUMS.CharId.length));
    assert.equal(slot.team, i);
    assert.equal(slot.difficulty, 'normal');
    assert.equal(slot.assist, 'off');
    assert.equal(slot.startHearts, null);
    assert.equal(slot.loadout, null);
  });
  assert.deepEqual(validate('SimConfig', { ...makeConfig(), slots }), []);
});

test('interfaces and assertImplements report missing methods', () => {
  assert.deepEqual(INTERFACES.Sim, ['step', 'getState', 'snapshot', 'hash']);
  assert.deepEqual(INTERFACES.Renderer, [
    'loadArena', 'render', 'resize', 'getTimeScale', 'getStats', 'setReducedMotion', 'dispose',
  ]);
  assert.deepEqual(INTERFACES.AudioSystem, [
    'unlock', 'handleEvents', 'setMusic', 'update', 'setVolume', 'setMuted',
    'setArena', 'playCue', 'setNightMode', 'getStats', 'dispose',
  ]);
  assert.deepEqual(INTERFACES.InputSource, [
    'sample', 'pollMenu', 'pollDevices', 'listDevices', 'assign', 'dispose',
  ]);
  assert.deepEqual(INTERFACES.InputTransport, ['submit', 'take', 'status', 'dispose']);
  assert.deepEqual(INTERFACES.PressBuffer, ['apply', 'consume', 'reset']);
  assert.deepEqual(INTERFACES.UI, [
    'showScreen', 'getScreen', 'update', 'handleEvents', 'handleIntents', 'setModel', 'dispose',
  ]);
  assert.deepEqual(INTERFACES.Match, [
    'update', 'getState', 'snapshot', 'getView', 'getArena', 'getResult', 'dispose',
  ]);
  assert.deepEqual(INTERFACES.Bot, ['think']);
  assert.deepEqual(INTERFACES.BossBrain, ['think']);
  assert.deepEqual(validate('BossCommand', { moveX: 0, moveZ: 0, attack: null, targetPos: null }), []);
  assert.deepEqual(validate('UICommand', {
    type: 'start', config: null, key: null, value: null, lobby: null, relay: null, room: null,
  }), []);
  assert.equal(FACTORIES.createSim.returns, 'Sim');
  assert.equal(FACTORIES.createMatch.module, 'src/modes/index.js');
  assert.equal(FACTORIES.createLocalTransport.module, 'src/net/index.js');
  assert.equal(FACTORIES.createLocalTransport.returns, 'InputTransport');
  assert.equal(FACTORIES.createPressBuffer.module, 'src/net/index.js');
  assert.equal(FACTORIES.createPressBuffer.returns, 'PressBuffer');
  assert.ok(Object.isFrozen(FACTORIES));

  const sim = { step() {}, getState() {}, snapshot() {}, hash() {} };
  assert.equal(assertImplements('Sim', sim), sim);
  assert.throws(() => assertImplements('Sim', { step() {} }), (error) => {
    assert.ok(error instanceof TypeError);
    assert.match(error.message, /snapshot/);
    assert.match(error.message, /hash/);
    return true;
  });
  assert.throws(() => assertImplements('NotAnInterface', {}), TypeError);
  assert.throws(() => assertImplements('Sim', null), TypeError);
});
