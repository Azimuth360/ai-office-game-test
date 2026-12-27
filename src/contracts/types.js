// FROZEN after Wave 1. Shapes, validators, factories and shared pure queries.
import {
  ENUMS, MAX_PLAYERS, PLAYER, SUDDEN_DEATH, BOSS, CHAOS_SCHEDULE, deepFreeze,
} from './constants.js';

export const SCHEMAS = deepFreeze({
  InputFrame: { moveX: 'num', moveZ: 'num', held: 'uint', pressed: 'uint' },
  BossCommand: { moveX: 'num', moveZ: 'num', attack: 'BossAttack?', targetPos: 'vec3?' },

  SolidDef: { id: 'uint', kind: 'SolidKind', min: 'vec3', max: 'vec3', destructible: 'bool' },
  RampDef: { id: 'uint', min: 'vec3', max: 'vec3', rise: 'RampRise' },
  CrateDef: { id: 'uint', pos: 'vec3', loot: 'PickupKind?' },
  // Active while periodTicks is 0, or (tick % periodTicks) < activeTicks.
  HazardDef: {
    id: 'uint', kind: 'HazardKind', min: 'vec3', max: 'vec3', dir: 'vec3', power: 'num',
    periodTicks: 'uint', activeTicks: 'uint',
  },
  ArenaDef: {
    id: 'ArenaId', name: 'str', boundsMin: 'vec3', boundsMax: 'vec3', killY: 'num',
    ringStartRadius: 'num', spawns: ['vec3', 4], solids: ['SolidDef'], ramps: ['RampDef'],
    crates: ['CrateDef'], hazards: ['HazardDef'],
  },

  PlayerSlot: { kind: 'SlotKind', charId: 'CharId', team: 'uint', difficulty: 'Difficulty' },
  MatchRules: {
    roundTicks: 'uint', startHearts: 'uint', chaos: 'uint', mutators: ['MutatorId'],
    suddenDeath: 'bool', friendlyFire: 'bool',
  },
  SimConfig: {
    seed: 'uint', arena: 'ArenaDef', slots: ['PlayerSlot', 4], rules: 'MatchRules', bossHp: 'uint',
  },
  MatchConfig: {
    mode: 'Mode', arenaId: 'ArenaId', seed: 'uint', slots: ['PlayerSlot', 4],
    roundsToWin: 'uint', stage: 'uint', rules: 'MatchRules',
  },

  PlayerStats: { bombs: 'uint', fire: 'uint', speed: 'uint', kick: 'bool', remote: 'bool', megaCore: 'bool' },
  CurseState: { kind: 'CurseKind', ticksLeft: 'uint' },
  PlayerState: {
    id: 'pid', active: 'bool', charId: 'CharId', team: 'uint', alive: 'bool',
    pos: 'vec3', vel: 'vec3', facing: 'dir2', grounded: 'bool',
    action: 'PlayerAction', actionTicks: 'uint',
    hearts: 'uint', invulnTicks: 'uint', stunTicks: 'uint', overchargeTicks: 'uint',
    carryingId: 'uint?', pumpTicks: 'uint', stats: 'PlayerStats', curse: 'CurseState?',
    points: 'num', kos: 'uint', ringOuts: 'uint', bonkKos: 'uint', bestChain: 'uint',
  },
  BombState: {
    id: 'uint', ownerId: 'pid?', tier: 'tier', phase: 'BombPhase', pos: 'vec3', vel: 'vec3',
    fuseTicks: 'uint', blastRadius: 'num', remote: 'bool', carrierId: 'pid?', hops: 'uint',
  },
  BlastState: {
    id: 'uint', ownerId: 'pid?', tier: 'tier', pos: 'vec3', radius: 'num', age: 'uint', chainId: 'uint',
  },
  CrateState: { id: 'uint', pos: 'vec3', alive: 'bool' },
  PickupState: { id: 'uint', kind: 'PickupKind', pos: 'vec3', age: 'uint' },
  SolidState: { id: 'uint', status: 'SolidStatus', ticks: 'uint' },
  ChainState: { id: 'uint', ownerId: 'pid?', count: 'uint', multiplier: 'num', ticksLeft: 'uint' },
  MutatorState: { id: 'MutatorId', ticksLeft: 'uint' },
  RingState: { phase: 'RingPhase', step: 'uint', radius: 'num', nextRadius: 'num', ticksLeft: 'uint' },
  BossState: {
    pos: 'vec3', vel: 'vec3', facing: 'dir2', hp: 'uint', maxHp: 'uint', stage: 'uint',
    phase: 'BossPhase', phaseTicks: 'uint', attack: 'BossAttack?', targetPos: 'vec3?',
  },
  SimState: {
    tick: 'uint', roundTicksLeft: 'uint', rng: 'uint', nextId: 'uint',
    players: ['PlayerState', 4], bombs: ['BombState'], blasts: ['BlastState'],
    crates: ['CrateState'], pickups: ['PickupState'], solids: ['SolidState'],
    chains: ['ChainState'], mutators: ['MutatorState'], nextMutator: 'MutatorState?',
    ring: 'RingState', boss: 'BossState?', aux: 'json',
  },

  MatchView: {
    mode: 'Mode', phase: 'MatchPhase', phaseTicksLeft: 'uint', round: 'uint', roundsToWin: 'uint',
    wins: ['uint', 4], roundWinnerId: 'pid?', matchWinnerId: 'pid?', stage: 'uint',
    medals: ['Medal'], awards: [{ award: 'Award', playerId: 'pid' }],
  },
  UICommand: { type: 'UICommandType', config: 'MatchConfig?', key: 'OptionKey?', value: 'num?' },
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isUint = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const isJson = (v) => v === null || typeof v === 'string' || typeof v === 'boolean' || isNum(v)
  || (Array.isArray(v) ? v.every(isJson) : isObj(v) && Object.values(v).every(isJson));

const BASE = {
  num: isNum, int: Number.isInteger, uint: isUint, json: isJson,
  bool: (v) => typeof v === 'boolean', str: (v) => typeof v === 'string',
  pid: (v) => isUint(v) && v < MAX_PLAYERS, tier: (v) => v === 1 || v === 2 || v === 3,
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
const rulesOk = (r) => (r.chaos < CHAOS_SCHEDULE.length ? [] : ['rules.chaos: expected 0-3']);

/** Cross-field rules, run only once the shape is valid. */
const RULES = {
  InputFrame: (f) => (Math.hypot(f.moveX, f.moveZ) <= 1.0001 ? [] : ['InputFrame: move length > 1']),
  ArenaDef: (a) => {
    const e = [...uniqueIds(a.solids, 'solids'), ...uniqueIds(a.ramps, 'ramps'),
      ...uniqueIds(a.crates, 'crates'), ...uniqueIds(a.hazards, 'hazards')];
    for (const b of [...a.solids, ...a.ramps, ...a.hazards]) {
      if (!(b.min.x < b.max.x && b.min.y < b.max.y && b.min.z < b.max.z)) e.push(`box ${b.id}: min must be < max`);
    }
    if (a.ringStartRadius <= SUDDEN_DEATH.finalRadius) e.push('ringStartRadius: too small');
    if (a.killY >= a.boundsMin.y) e.push('killY: must be below boundsMin.y');
    return e;
  },
  SimConfig: (c) => [...RULES.ArenaDef(c.arena), ...rulesOk(c.rules)],
  MatchConfig: (c) => rulesOk(c.rules),
  SimState: (s) => {
    const e = [...uniqueIds(s.bombs, 'bombs'), ...uniqueIds(s.blasts, 'blasts'), ...uniqueIds(s.pickups, 'pickups')];
    s.players.forEach((p, i) => {
      if (p.id !== i) e.push(`players[${i}]: id mismatch`);
      if (p.carryingId !== null && !s.bombs.some((b) => b.id === p.carryingId && b.carrierId === i)) {
        e.push(`players[${i}]: carryingId has no matching bomb`);
      }
    });
    for (const x of [...s.bombs, ...s.blasts, ...s.pickups]) if (x.id >= s.nextId) e.push(`id ${x.id} >= nextId`);
    return e;
  },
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
  suddenDeath: true, friendlyFire: true, ...over,
});

/** `kinds` example: ['human', 'bot', 'bot', 'off'] */
export const createSlots = (kinds, difficulty = 'normal') => kinds.map((kind, i) => ({
  kind, charId: ENUMS.CharId[i], team: i, difficulty,
}));

/** Tick-0 state for a config. Every lane can use it as a valid fixture. */
export function createInitialState(config) {
  assertValid('SimConfig', config);
  const { arena, rules, slots } = config;
  const v = (p) => ({ x: p.x, y: p.y, z: p.z });
  return {
    tick: 0, roundTicksLeft: rules.roundTicks, rng: config.seed >>> 0, nextId: 1,
    players: slots.map((slot, i) => {
      const s = arena.spawns[i];
      const len = Math.hypot(s.x, s.z) || 1;
      const active = slot.kind !== 'off';
      return {
        id: i, active, charId: slot.charId, team: slot.team, alive: active,
        pos: v(s), vel: { x: 0, y: 0, z: 0 }, facing: { x: -s.x / len, z: -s.z / len }, grounded: true,
        action: 'idle', actionTicks: 0,
        hearts: active ? rules.startHearts : 0, invulnTicks: 0, stunTicks: 0, overchargeTicks: 0,
        carryingId: null, pumpTicks: 0,
        stats: { bombs: PLAYER.startBombs, fire: 0, speed: 0, kick: false, remote: false, megaCore: false },
        curse: null, points: 0, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 0,
      };
    }),
    bombs: [], blasts: [],
    crates: arena.crates.map((c) => ({ id: c.id, pos: v(c.pos), alive: true })),
    pickups: [],
    solids: arena.solids.filter((s) => s.destructible).map((s) => ({ id: s.id, status: 'intact', ticks: 0 })),
    chains: [], mutators: [], nextMutator: null,
    ring: { phase: 'idle', step: 0, radius: arena.ringStartRadius, nextRadius: arena.ringStartRadius, ticksLeft: 0 },
    boss: config.bossHp === 0 ? null : {
      pos: { x: 0, y: groundHeightAt(arena, null, 0, 0, Infinity) ?? 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 }, facing: { x: 0, z: 1 },
      hp: config.bossHp, maxHp: config.bossHp || BOSS.maxHp, stage: 1,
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

/** True once a destructible solid has fallen. `state` may be null for the pristine arena. */
export const isSolidGone = (state, id) => state !== null && state.solids.some((s) => s.id === id && s.status === 'gone');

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
  for (const s of arena.solids) if (inXZ(s, x, z) && !isSolidGone(state, s.id)) offer(s.max.y);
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
export const isOccluded = (arena, state, from, to) => arena.solids.some(
  (s) => !isSolidGone(state, s.id) && segmentHitsBox(from, to, s.min, s.max),
);
