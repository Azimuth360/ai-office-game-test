// FROZEN after Wave 1. The only channel from simulation to presentation.
import { deepFreeze } from './constants.js';
import { check } from './types.js';

export const EVENT_SCHEMAS = deepFreeze({
  // Emitted by src/sim
  input_consumed: { playerId: 'pid', button: 'uint' },
  footstep: { playerId: 'pid', pos: 'vec3' },
  taunt: { playerId: 'pid' },
  bomb_placed: { bombId: 'uint', ownerId: 'pid?', pos: 'vec3', tier: 'tier' },
  bomb_grabbed: { bombId: 'uint', playerId: 'pid' },
  bomb_pumped: { bombId: 'uint', playerId: 'pid', tier: 'tier' },
  bomb_thrown: { bombId: 'uint', playerId: 'pid', pos: 'vec3', vel: 'vec3' },
  bomb_kicked: { bombId: 'uint', playerId: 'pid', pos: 'vec3' },
  bomb_bounced: { bombId: 'uint', pos: 'vec3', speed: 'num', surface: 'Surface' },
  head_bonk: { bombId: 'uint', playerId: 'pid', byId: 'pid?', pos: 'vec3', hops: 'uint' },
  blast: {
    blastId: 'uint', bombId: 'uint', ownerId: 'pid?', pos: 'vec3', radius: 'num', tier: 'tier',
    chainId: 'uint', chainIndex: 'uint', multiplier: 'num',
  },
  chain_ended: { chainId: 'uint', ownerId: 'pid?', count: 'uint', multiplier: 'num', points: 'num' },
  overcharged: { playerId: 'pid', ticks: 'uint' },
  crate_broken: { crateId: 'uint', pos: 'vec3', byId: 'pid?' },
  pickup_spawned: { pickupId: 'uint', kind: 'PickupKind', pos: 'vec3' },
  pickup_taken: { pickupId: 'uint', kind: 'PickupKind', playerId: 'pid' },
  curse_changed: { playerId: 'pid', fromId: 'pid?', kind: 'CurseKind?' },
  player_launched: { playerId: 'pid', pos: 'vec3', surface: 'Surface' },
  player_stunned: { playerId: 'pid', byId: 'pid?', ticks: 'uint' },
  player_hurt: { playerId: 'pid', byId: 'pid?', cause: 'KoCause', hearts: 'uint', pos: 'vec3' },
  player_ko: { playerId: 'pid', byId: 'pid?', cause: 'KoCause', pos: 'vec3' },
  solid_changed: { solidId: 'uint', status: 'SolidStatus' },
  mutator_warned: { mutatorId: 'MutatorId', ticks: 'uint' },
  mutator_started: { mutatorId: 'MutatorId', ticks: 'uint' },
  mutator_ended: { mutatorId: 'MutatorId' },
  drop_warned: { pos: 'vec3', ticks: 'uint' },
  ring_changed: { phase: 'RingPhase', radius: 'num', nextRadius: 'num', ticks: 'uint' },
  boss_changed: { phase: 'BossPhase', attack: 'BossAttack?', stage: 'uint', targetPos: 'vec3?' },
  boss_hit: { byId: 'pid?', damage: 'uint', hp: 'uint', pos: 'vec3' },
  // Emitted by src/modes
  match_phase: { phase: 'MatchPhase', round: 'uint' },
  round_end: { winnerId: 'pid?', reason: 'RoundEndReason' },
  match_end: { winnerId: 'pid?' },
});

export const EVENT_TYPES = Object.freeze(Object.keys(EVENT_SCHEMAS));
export const MATCH_EVENT_TYPES = Object.freeze(['match_phase', 'round_end', 'match_end']);
export const SIM_EVENT_TYPES = Object.freeze(EVENT_TYPES.filter((t) => !MATCH_EVENT_TYPES.includes(t)));

/** @returns {string[]} empty when valid */
export function validateEvent(event) {
  if (event === null || typeof event !== 'object') return ['event: expected object'];
  if (!Object.hasOwn(EVENT_SCHEMAS, event.type)) return [`event: unknown type "${event.type}"`];
  return check(event, { type: 'str', tick: 'uint', ...EVENT_SCHEMAS[event.type] }, event.type, []);
}

/** Builds and validates an event. Throws TypeError on any mismatch. */
export function makeEvent(type, tick, payload = {}) {
  const event = { ...payload, type, tick };
  const errors = validateEvent(event);
  if (errors.length) throw new TypeError(errors.join('; '));
  return event;
}
