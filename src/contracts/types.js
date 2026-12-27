// FROZEN after CX1 (contracts v2). Shapes, validators, factories and shared pure queries.
import {
  BLAST, BOMB_PHYSICS, CHAOS_SCHEDULE, COVER, DEBRIS, ENUMS, MAX_PLAYERS, MAX_PROPS, MAX_SLOTS, PLAYER,
  SUDDEN_DEATH, deepFreeze,
} from './constants.js';
import { len2 } from './dmath.js';

const FIRST_RUNTIME_ID = 1000; // arena entity ids stay below this, runtime ids start here

export const SCHEMAS = deepFreeze({
  // Unchanged from v1
  InputFrame: { moveX: 'num', moveZ: 'num', held: 'uint', pressed: 'uint' },
  BossCommand: { moveX: 'num', moveZ: 'num', attack: 'BossAttack?', targetPos: 'vec3?' },
  RampDef: { id: 'uint', min: 'vec3', max: 'vec3', rise: 'RampRise' },
  // Active while periodTicks is 0, or (tick % periodTicks) < activeTicks.
  HazardDef: {
    id: 'uint', kind: 'HazardKind', min: 'vec3', max: 'vec3', dir: 'vec3', power: 'num',
    periodTicks: 'uint', activeTicks: 'uint',
  },
  CurseState: { kind: 'CurseKind', ticksLeft: 'uint' },
  PickupState: { id: 'uint', kind: 'PickupKind', pos: 'vec3', age: 'uint' },
  ChainState: { id: 'uint', ownerId: 'pid?', count: 'uint', multiplier: 'num', ticksLeft: 'uint' },
  MutatorState: { id: 'MutatorId', ticksLeft: 'uint' },
  RingState: { phase: 'RingPhase', step: 'uint', radius: 'num', nextRadius: 'num', ticksLeft: 'uint' },

  // Arena
  SolidDef: {
    id: 'uint', kind: 'SolidKind', min: 'vec3', max: 'vec3', destructible: 'bool',
    coverClass: 'CoverClass', maxHp: 'uint', toppleable: 'bool',
  },
  CrateDef: { id: 'uint', pos: 'vec3', loot: 'PickupKind?', maxHp: 'uint' },
  PropDef: { id: 'uint', kind: 'PropKind', pos: 'vec3' },
  ArenaDef: {
    id: 'ArenaId', name: 'str', boundsMin: 'vec3', boundsMax: 'vec3', killY: 'num',
    ringStartRadius: 'num', spawns: ['vec3', 4], rivalSpawns: ['vec3', 4], solids: ['SolidDef'],
    ramps: ['RampDef'], crates: ['CrateDef'], hazards: ['HazardDef'], props: ['PropDef'],
  },

  // Match setup. PlayerStats.mini counts the Mini bombs left from a miniPack.
  PlayerStats: {
    bombs: 'uint', fire: 'uint', speed: 'uint', kick: 'bool', remote: 'bool', megaCore: 'bool', mini: 'uint',
  },
  PlayerSlot: {
    kind: 'SlotKind', charId: 'CharId', palette: 'uint', team: 'uint', difficulty: 'Difficulty',
    assist: 'AssistLevel', startHearts: 'uint?', loadout: 'PlayerStats?',
  },
  MatchRules: {
    roundTicks: 'uint', startHearts: 'uint', chaos: 'uint', mutators: ['MutatorId'],
    suddenDeath: 'bool', friendlyFire: 'bool', classicStats: 'bool', preset: 'BattlePreset',
    startTier: 'tier', bridgeRestoreTicks: 'uint',
  },
  SimConfig: { seed: 'uint', arena: 'ArenaDef', slots: ['PlayerSlot', 8], rules: 'MatchRules', boss: 'BossDef?' },
  MatchConfig: {
    mode: 'Mode', teamMode: 'TeamMode', arenaId: 'ArenaId', seed: 'uint', slots: ['PlayerSlot', 8],
    roundsToWin: 'uint', campaignId: 'str?', stage: 'uint', rules: 'MatchRules',
  },

  // Runtime state
  PlayerState: {
    id: 'pid', active: 'bool', kind: 'SlotKind', charId: 'CharId', palette: 'uint', team: 'uint',
    assist: 'AssistLevel', alive: 'bool', pos: 'vec3', vel: 'vec3', facing: 'dir2', grounded: 'bool',
    action: 'PlayerAction', actionTicks: 'uint',
    hearts: 'uint', invulnTicks: 'uint', stunTicks: 'uint', overchargeTicks: 'uint',
    carryingId: 'uint?', pumpTicks: 'uint', stats: 'PlayerStats', curse: 'CurseState?',
    perkCharges: 'uint', perkCooldown: 'uint',
    points: 'num', kos: 'uint', ringOuts: 'uint', bonkKos: 'uint', bestChain: 'uint',
  },
  BombState: {
    id: 'uint', ownerId: 'pid?', tier: 'tier', variant: 'BombVariant', phase: 'BombPhase', pos: 'vec3', vel: 'vec3',
    fuseTicks: 'uint', blastRadius: 'num', remote: 'bool', carrierId: 'pid?', hops: 'uint',
  },
  BlastState: {
    id: 'uint', ownerId: 'pid?', tier: 'tier', variant: 'BombVariant', pos: 'vec3', radius: 'num',
    shockwaveRadius: 'num', age: 'uint', chainId: 'uint',
  },
  CrateState: { id: 'uint', pos: 'vec3', alive: 'bool', hp: 'uint' },
  SolidState: {
    id: 'uint', status: 'SolidStatus', stage: 'DamageStage', hp: 'uint', ticks: 'uint', toppleDir: 'Cardinal?',
  },
  PropState: { id: 'uint', kind: 'PropKind', pos: 'vec3', status: 'PropStatus', ticks: 'uint' },
  DebrisState: { id: 'uint', kind: 'DebrisKind', pos: 'vec3', vel: 'vec3', ttl: 'uint', grounded: 'bool' },
  BossState: {
    bossId: 'BossId', pos: 'vec3', vel: 'vec3', facing: 'dir2', hp: 'uint', maxHp: 'uint', stage: 'uint',
    phase: 'BossPhase', phaseTicks: 'uint', attack: 'BossAttack?', targetPos: 'vec3?',
  },
  SimState: {
    tick: 'uint', roundTicksLeft: 'uint', rng: 'uint', nextId: 'uint',
    players: ['PlayerState', 8], bombs: ['BombState'], blasts: ['BlastState'],
    crates: ['CrateState'], pickups: ['PickupState'], solids: ['SolidState'],
    props: ['PropState'], debris: ['DebrisState'],
    chains: ['ChainState'], mutators: ['MutatorState'], nextMutator: 'MutatorState?',
    ring: 'RingState', boss: 'BossState?', aux: 'json',
  },

  // Match view and result
  ObjectiveView: { kind: 'ObjectiveKind', progress: 'uint', target: 'uint', ticksLeft: 'uint?' },
  MatchView: {
    mode: 'Mode', teamMode: 'TeamMode', phase: 'MatchPhase', phaseTicksLeft: 'uint',
    round: 'uint', roundsToWin: 'uint', wins: ['uint', 8],
    roundWinnerId: 'pid?', roundWinnerTeam: 'uint?', matchWinnerId: 'pid?', matchWinnerTeam: 'uint?',
    campaignId: 'str?', stage: 'uint', objective: 'ObjectiveView?',
    medals: ['Medal'], awards: [{ award: 'Award', playerId: 'pid' }],
  },
  MatchResult: {
    mode: 'Mode', campaignId: 'str?', stage: 'uint', cleared: 'bool', winnerTeam: 'uint?', ticks: 'uint',
    medals: ['Medal'], assisted: 'bool', classicStats: 'bool',
    players: [{ playerId: 'pid', charId: 'CharId', hearts: 'uint', stats: 'PlayerStats', points: 'num',
      kos: 'uint', ringOuts: 'uint', bonkKos: 'uint', bestChain: 'uint' }],
  },

  // Lobby
  LobbySeat: {
    kind: 'SlotKind', deviceId: 'str?', charId: 'CharId', palette: 'uint', team: 'uint',
    difficulty: 'Difficulty', assist: 'AssistLevel', ready: 'bool',
  },
  LobbyState: {
    seats: ['LobbySeat', 4], mode: 'Mode', teamMode: 'TeamMode', arenaId: 'ArenaId', campaignId: 'str?',
    stage: 'uint', botFill: 'bool', roundsToWin: 'uint', rules: 'MatchRules', roomCode: 'str?',
  },
  LobbyAction: { type: 'LobbyActionType', seat: 'uint?', value: 'json' },
  UICommand: {
    type: 'UICommandType', config: 'MatchConfig?', key: 'OptionKey?', value: 'num?',
    lobby: 'LobbyAction?', relay: 'str?', room: 'str?', // online: a null room creates one
  },

  // Content
  CharacterStats: {
    move: 'num', bombs: 'uint', pump: 'num', throwForce: 'num', blastDelta: 'num', maxHearts: 'uint',
  },
  AiWeights: {
    aggression: 'num', pumping: 'num', throwing: 'num', greed: 'num', caution: 'num', chains: 'num', ringOuts: 'num',
  },
  CharacterDef: {
    id: 'CharId', name: 'str', archetype: 'str', shape: 'str', color: 'str', stats: 'CharacterStats',
    perk: 'PerkId', ai: 'AiWeights', unlock: 'str?',
  },
  BossDef: {
    id: 'BossId', name: 'str', maxHp: 'uint', stageHp: ['uint', 3], coopHpScale: 'num',
    radius: 'num', height: 'num', speed: 'num',
    exposeRule: 'ExposeRule', exposeTier: ['tier', 3], exposedTicks: ['uint', 3], attackGapTicks: 'uint',
    attacks: [{ kind: 'BossAttack', minStage: 'uint', telegraphTicks: 'uint', activeTicks: 'uint',
      radius: 'num', knockback: 'num' }],
    triggers: [{ stage: 'uint', action: 'StageAction' }],
  },
  StageDef: {
    id: 'str', title: 'str', arenaId: 'ArenaId', objective: 'ObjectiveKind', target: 'uint', clockTicks: 'uint',
    rivals: ['uint', 4], difficulty: 'Difficulty', rules: 'MatchRules', bossId: 'BossId?',
    bossSkill: 'uint',        // attacks unlock this many boss stages earlier
    removedSolids: ['uint'],  // already gone when the stage starts
    parTicks: 'uint', rewards: ['str'],
  },
  CampaignDef: {
    id: 'str', name: 'str', tagline: 'str', twist: 'CampaignTwist', requires: ['str'], bossId: 'BossId',
    stages: ['StageDef'],
  },
  ProfileState: {
    version: 'uint', unlocked: ['str'], stars: 'json', bestTicks: 'json', tokens: 'uint',
    totals: { matches: 'uint', wins: 'uint', kos: 'uint', ringOuts: 'uint', bonkKos: 'uint', bestChain: 'uint',
      bosses: 'uint' },
  },

  // Transport
  NetStatus: {
    phase: 'NetPhase', delayTicks: 'uint', rttMs: 'num', stalledTicks: 'uint', waitingFor: ['uint'], roomCode: 'str?',
  },
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isUint = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const isJson = (v) => v === null || typeof v === 'string' || typeof v === 'boolean' || isNum(v)
  || (Array.isArray(v) ? v.every(isJson) : isObj(v) && Object.values(v).every(isJson));

const BASE = {
  num: isNum, int: Number.isInteger, uint: isUint, json: isJson,
  bool: (v) => typeof v === 'boolean', str: (v) => typeof v === 'string',
  pid: (v) => isUint(v) && v < MAX_SLOTS, tier: (v) => v === 1 || v === 2 || v === 3,
};
const VEC = { vec3: { x: 'num', y: 'num', z: 'num' }, dir2: { x: 'num', z: 'num' } };

/** Appends problems to `errors`. Unknown and missing keys are both errors. */
export function check(value, spec, path, errors) {
  if (Array.isArray(spec)) {
    if (!Array.isArray(value)) errors.push(`${path}: expected array`);
    else {
      if (spec.length > 1 && value.length !== spec[1]) errors.push(`${path}: expected length ${spec[1]}`);
      value.forEach((v, i) => check(v, spec[0], `${path}[${i}]`, errors));
    }
  } else if (typeof spec === 'object') {
    if (!isObj(value)) { errors.push(`${path}: expected object`); return errors; }
    for (const k of Object.keys(spec)) {
      if (!Object.hasOwn(value, k)) errors.push(`${path}.${k}: missing`);
      else check(value[k], spec[k], `${path}.${k}`, errors);
    }
    for (const k of Object.keys(value)) if (!Object.hasOwn(spec, k)) errors.push(`${path}.${k}: unknown key`);
  } else {
    const nullable = spec.endsWith('?');
    const base = nullable ? spec.slice(0, -1) : spec;
    if (nullable && value === null) return errors;
    if (BASE[base]) { if (!BASE[base](value)) errors.push(`${path}: expected ${spec}`); }
    else if (VEC[base]) check(value, VEC[base], path, errors);
    else if (ENUMS[base]) { if (!ENUMS[base].includes(value)) errors.push(`${path}: not a ${base}`); }
    else if (SCHEMAS[base]) check(value, SCHEMAS[base], path, errors);
    else errors.push(`${path}: unknown spec "${spec}"`);
  }
  return errors;
}

const uniqueIds = (list, label) => (new Set(list.map((e) => e.id)).size === list.length ? [] : [`${label}: duplicate ids`]);
const withinCap = (list, cap, label) => (list.length <= cap ? [] : [`${label}: more than ${cap}`]);
const rulesOk = (r) => (r.chaos < CHAOS_SCHEDULE.length ? [] : ['rules.chaos: expected 0-3']);
const roundsOk = (v) => (v.roundsToWin >= 1 && v.roundsToWin <= 5 ? [] : ['roundsToWin: expected 1-5']);
const stageOk = (v) => (v.stage < 16 ? [] : ['stage: expected 0-15']);

/** The SolidStatus that goes with each DamageStage. Cracked and toppled cover is still solid. */
const STATUS_OF_STAGE = deepFreeze({
  intact: 'intact', cracked: 'intact', toppled: 'intact', warning: 'warning', gone: 'gone',
});

/** Every number in a star table, however it is nested, must be a whole number of stars. */
const starsOk = (v) => (typeof v === 'object' && v !== null
  ? Object.values(v).every(starsOk) : Number.isInteger(v) && v >= 0 && v <= 3);

/** Cross-field rules, run only once the shape is valid. */
const RULES = {
  InputFrame: (f) => (len2(f.moveX, f.moveZ) <= 1.0001 ? [] : ['InputFrame: move length > 1']),
  ArenaDef: (a) => {
    const e = [];
    for (const label of ['solids', 'ramps', 'crates', 'hazards', 'props']) {
      e.push(...uniqueIds(a[label], label));
      for (const x of a[label]) if (x.id >= FIRST_RUNTIME_ID) e.push(`${label}: id ${x.id} must be below ${FIRST_RUNTIME_ID}`);
    }
    for (const b of [...a.solids, ...a.ramps, ...a.hazards]) {
      if (!(b.min.x < b.max.x && b.min.y < b.max.y && b.min.z < b.max.z)) e.push(`box ${b.id}: min must be < max`);
    }
    e.push(...withinCap(a.props, MAX_PROPS, 'props'));
    if (a.ringStartRadius <= SUDDEN_DEATH.finalRadius) e.push('ringStartRadius: too small');
    if (a.killY >= a.boundsMin.y) e.push('killY: must be below boundsMin.y');
    return e;
  },
  MatchRules: rulesOk,
  SimConfig: (c) => [...RULES.ArenaDef(c.arena), ...rulesOk(c.rules)],
  MatchConfig: (c) => [...rulesOk(c.rules), ...roundsOk(c), ...stageOk(c)],
  LobbyState: (s) => [...rulesOk(s.rules), ...roundsOk(s), ...stageOk(s)],
  MatchView: (v) => [...roundsOk(v), ...stageOk(v)],
  MatchResult: stageOk,
  UICommand: (c) => (c.config === null ? [] : RULES.MatchConfig(c.config)),
  SolidState: (s) => {
    const e = [];
    if (s.status !== STATUS_OF_STAGE[s.stage]) e.push(`solid ${s.id}: status "${s.status}" does not match stage "${s.stage}"`);
    if (s.stage === 'toppled' && s.toppleDir === null) e.push(`solid ${s.id}: toppled needs a toppleDir`);
    return e;
  },
  SimState: (s) => {
    const e = [];
    for (const label of ['bombs', 'blasts', 'crates', 'pickups', 'solids', 'props', 'debris', 'chains']) {
      e.push(...uniqueIds(s[label], label));
    }
    s.players.forEach((p, i) => {
      if (p.id !== i) e.push(`players[${i}]: id mismatch`);
      if (p.carryingId !== null && !s.bombs.some((b) => b.id === p.carryingId && b.carrierId === i)) {
        e.push(`players[${i}]: carryingId has no matching bomb`);
      }
    });
    for (const b of s.bombs) {
      if (b.carrierId !== null && s.players[b.carrierId].carryingId !== b.id) {
        e.push(`bomb ${b.id}: carrierId has no matching player`);
      }
    }
    for (const x of s.solids) e.push(...RULES.SolidState(x));
    e.push(...withinCap(s.bombs, BOMB_PHYSICS.maxActiveBombs, 'bombs'), ...withinCap(s.blasts, BLAST.maxActive, 'blasts'),
      ...withinCap(s.props, MAX_PROPS, 'props'), ...withinCap(s.debris, DEBRIS.cap, 'debris'));
    for (const x of [...s.bombs, ...s.blasts, ...s.pickups, ...s.props, ...s.debris, ...s.chains]) {
      if (x.id >= s.nextId) e.push(`id ${x.id} >= nextId`);
    }
    return e;
  },
  StageDef: (s) => [...rulesOk(s.rules), ...(s.rivals.every((n) => n <= 4) ? [] : [`stage "${s.id}": more than 4 rivals`])],
  CampaignDef: (c) => {
    const e = [...uniqueIds(c.stages, 'stages'), ...c.stages.flatMap(RULES.StageDef)];
    if (c.stages.length < 3) e.push('stages: a campaign needs at least 3');
    // Earlier stages may feature other bosses. The campaign's own boss appears once, at the end.
    const finals = c.stages.filter((s) => s.objective === 'boss' && s.bossId === c.bossId);
    if (finals.length !== 1 || finals[0] !== c.stages.at(-1)) {
      e.push(`stages: need exactly one "${c.bossId}" boss stage, and it must be the last`);
    }
    return e;
  },
  ProfileState: (p) => (isObj(p.stars) && starsOk(p.stars) ? [] : ['stars: expected an object with values 0-3']),
};

/** @returns {string[]} empty when valid */
export function validate(schemaName, value) {
  if (!SCHEMAS[schemaName]) return [`unknown schema "${schemaName}"`];
  const errors = check(value, schemaName, schemaName, []);
  return errors.length || !RULES[schemaName] ? errors : RULES[schemaName](value);
}

export function assertValid(schemaName, value) {
  const errors = validate(schemaName, value);
  if (errors.length) throw new TypeError(errors.slice(0, 8).join('; '));
  return value;
}

export const createInputFrame = (over = {}) => ({ moveX: 0, moveZ: 0, held: 0, pressed: 0, ...over });

export const createMatchRules = (over = {}) => ({
  roundTicks: 7200, startHearts: 1, chaos: 2, mutators: [...ENUMS.MutatorId],
  suddenDeath: true, friendlyFire: true, classicStats: false, preset: 'none',
  startTier: 1, bridgeRestoreTicks: 0, ...over,
});

/** Characters repeat after the sixth slot, in the other palette so the copies can be told apart. */
const defaultLook = (i) => ({
  charId: ENUMS.CharId[i % ENUMS.CharId.length], palette: Math.floor(i / ENUMS.CharId.length), team: i,
});

/** Pads to MAX_SLOTS with 'off'. `kinds` example: ['human', 'bot', 'bot'] */
export const createSlots = (kinds, difficulty = 'normal') => Array.from(
  { length: Math.max(MAX_SLOTS, kinds.length) },
  (_, i) => ({
    kind: kinds[i] ?? 'off', ...defaultLook(i), difficulty, assist: 'off', startHearts: null, loadout: null,
  }),
);

/** A fresh Battle lobby with four empty seats. */
export const createLobbyState = (over = {}) => ({
  seats: Array.from({ length: MAX_PLAYERS }, (_, i) => ({
    kind: 'off', deviceId: null, ...defaultLook(i), difficulty: 'normal', assist: 'off', ready: false,
  })),
  mode: 'battle', teamMode: 'ffa', arenaId: 'mossgear', campaignId: null, stage: 0, botFill: true,
  roundsToWin: 3, rules: createMatchRules(), roomCode: null, ...over,
});

/** A new player's profile. Starter characters have `unlock: null` and are not listed in `unlocked`. */
export const createProfile = (over = {}) => ({
  version: 1, unlocked: [], stars: {}, bestTicks: {}, tokens: 0,
  totals: { matches: 0, wins: 0, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 0, bosses: 0 },
  ...over,
});

/**
 * Tick-0 state for a config. Every lane can use it as a valid fixture.
 * Applies slot `startHearts` and `loadout` only. Character stats, perk charges, assists and presets belong
 * to the sim. Boss HP is taken from `config.boss` as given, so scale it for co-op before calling this.
 */
export function createInitialState(config) {
  assertValid('SimConfig', config);
  const { arena, rules, slots, boss } = config;
  const v = (p) => ({ x: p.x, y: p.y, z: p.z });
  const spawns = [...arena.spawns, ...arena.rivalSpawns];
  return {
    tick: 0, roundTicksLeft: rules.roundTicks, rng: config.seed >>> 0, nextId: FIRST_RUNTIME_ID,
    players: slots.map((slot, i) => {
      const s = spawns[i];
      const len = len2(s.x, s.z) || 1;
      const active = slot.kind !== 'off';
      return {
        id: i, active, kind: slot.kind, charId: slot.charId, palette: slot.palette, team: slot.team,
        assist: slot.assist, alive: active,
        pos: v(s), vel: { x: 0, y: 0, z: 0 }, facing: { x: -s.x / len, z: -s.z / len }, grounded: true,
        action: 'idle', actionTicks: 0,
        hearts: active ? slot.startHearts ?? rules.startHearts : 0,
        invulnTicks: 0, stunTicks: 0, overchargeTicks: 0,
        carryingId: null, pumpTicks: 0,
        stats: {
          bombs: PLAYER.startBombs, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0,
          ...slot.loadout,
        },
        curse: null, perkCharges: 0, perkCooldown: 0,
        points: 0, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 0,
      };
    }),
    bombs: [], blasts: [],
    crates: arena.crates.map((c) => ({ id: c.id, pos: v(c.pos), alive: true, hp: c.maxHp })),
    pickups: [],
    solids: arena.solids.filter((s) => s.destructible).map((s) => ({
      id: s.id, status: 'intact', stage: 'intact', hp: s.maxHp, ticks: 0, toppleDir: null,
    })),
    props: arena.props.map((p) => ({ id: p.id, kind: p.kind, pos: v(p.pos), status: 'armed', ticks: 0 })),
    debris: [],
    chains: [], mutators: [], nextMutator: null,
    ring: { phase: 'idle', step: 0, radius: arena.ringStartRadius, nextRadius: arena.ringStartRadius, ticksLeft: 0 },
    boss: boss === null ? null : {
      bossId: boss.id,
      pos: { x: 0, y: groundHeightAt(arena, null, 0, 0, Infinity) ?? 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 }, facing: { x: 0, z: 1 },
      hp: boss.maxHp, maxHp: boss.maxHp, stage: 1,
      phase: 'sleep', phaseTicks: 0, attack: null, targetPos: null,
    },
    aux: {},
  };
}

/** Seeded PRNG. Mutates holder.rng (a uint) and returns a number in [0, 1). */
export function rngNext(holder) {
  holder.rng = (holder.rng + 0x6d2b79f5) >>> 0;
  let t = holder.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const canonical = (v) => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${k}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
};

/** FNV-1a over key-sorted JSON. @returns {string} 8 hex characters */
export function hashState(state) {
  const text = canonical(state);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

const inXZ = (b, x, z) => x >= b.min.x && x <= b.max.x && z >= b.min.z && z <= b.max.z;

/** State entry of a solid, or null for permanent solids and for the pristine arena. */
const solidStateOf = (state, id) => (state ? state.solids.find((s) => s.id === id) ?? null : null);

/** True once a destructible solid has fallen. `state` may be null for the pristine arena. */
export const isSolidGone = (state, id) => state !== null && state.solids.some((s) => s.id === id && s.status === 'gone');

/** Current collision box of a solid: null once gone, lying down once toppled. */
export function solidBoxAt(def, solidState) {
  if (!solidState || (solidState.stage !== 'gone' && solidState.stage !== 'toppled')) return def;
  if (solidState.stage === 'gone' || solidState.toppleDir === null) return null;
  const { min, max } = def;
  const length = Math.min(max.y - min.y, COVER.toppledMaxLength);
  const box = {
    min: { x: min.x, y: min.y, z: min.z },
    max: { x: max.x, y: min.y + COVER.toppledHeight, z: max.z },
  };
  const axis = solidState.toppleDir[1];
  if (solidState.toppleDir[0] === '+') { box.min[axis] = max[axis]; box.max[axis] = max[axis] + length; }
  else { box.max[axis] = min[axis]; box.min[axis] = min[axis] - length; }
  return box;
}

/** Boxes of every solid that still exists. Rebuild only after solid_changed; do not call per cell. */
export function liveSolidBoxes(arena, state) {
  const byId = new Map((state ? state.solids : []).map((s) => [s.id, s]));
  return arena.solids.map((def) => solidBoxAt(def, byId.get(def.id) ?? null)).filter((b) => b !== null);
}

/** Signed XZ distance from a point to a box: negative inside. */
export function boxDistanceXZ(box, x, z) {
  const dx = Math.max(box.min.x - x, x - box.max.x);
  const dz = Math.max(box.min.z - z, z - box.max.z);
  if (dx <= 0 && dz <= 0) return Math.max(dx, dz);
  return len2(Math.max(dx, 0), Math.max(dz, 0));
}

/**
 * The one ledge and wall rule. A box blocks a body only if the move brings it closer, so a body that
 * already overlaps (stepped off a ledge, hit by a falling pillar) can always walk out.
 */
export function blocksBody(box, from, to, radius, feetY, height) {
  if (box.max.y <= feetY + PLAYER.stepHeight || box.min.y >= feetY + height) return false;
  const next = boxDistanceXZ(box, to.x, to.z);
  return next < radius && next < boxDistanceXZ(box, from.x, from.z) - 1e-9;
}

export function rampHeightAt(ramp, x, z) {
  const { min, max, rise } = ramp;
  const t = rise[1] === 'x' ? (x - min.x) / (max.x - min.x) : (z - min.z) / (max.z - min.z);
  return min.y + (max.y - min.y) * Math.min(1, Math.max(0, rise[0] === '+' ? t : 1 - t));
}

/** Highest standable surface at (x, z) no higher than fromY + stepHeight, or null over a void. */
export function groundHeightAt(arena, state, x, z, fromY) {
  const limit = fromY + PLAYER.stepHeight;
  let best = null;
  const offer = (y) => { if (y <= limit && (best === null || y > best)) best = y; };
  for (const def of arena.solids) {
    const box = solidBoxAt(def, solidStateOf(state, def.id));
    if (box !== null && inXZ(box, x, z)) offer(box.max.y);
  }
  for (const r of arena.ramps) if (inXZ(r, x, z)) offer(rampHeightAt(r, x, z));
  if (state) {
    for (const c of state.crates) {
      if (c.alive && Math.abs(x - c.pos.x) <= 0.5 && Math.abs(z - c.pos.z) <= 0.5) offer(c.pos.y + 1);
    }
  }
  return best;
}

/** Slab test for the segment a-b against an axis-aligned box. Grazing contact does not count. */
export function segmentHitsBox(a, b, min, max) {
  let t0 = 0;
  let t1 = 1;
  for (const k of ['x', 'y', 'z']) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) {
      if (a[k] <= min[k] || a[k] >= max[k]) return false;
    } else {
      const u = (min[k] - a[k]) / d;
      const w = (max[k] - a[k]) / d;
      t0 = Math.max(t0, Math.min(u, w));
      t1 = Math.min(t1, Math.max(u, w));
    }
  }
  return t1 - t0 > 1e-9;
}

/** The one occlusion rule, shared by blasts and AI. Solids block; ramps and crates do not. */
export const isOccluded = (arena, state, from, to) => arena.solids.some((def) => {
  const box = solidBoxAt(def, solidStateOf(state, def.id));
  return box !== null && segmentHitsBox(from, to, box.min, box.max);
});
