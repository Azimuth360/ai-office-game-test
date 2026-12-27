// FROZEN after CX1 (contracts v2). Method lists, module locations and signatures.
import { deepFreeze } from './constants.js';

/**
 * @typedef {object} Sim
 * @property {(inputs: (object|null)[], bossCommand?: object|null) => object[]} step
 *   inputs is indexed by player id, up to MAX_SLOTS entries; null or absent means neutral.
 *   Returns this tick's events in emission order.
 * @property {() => object} getState   live SimState, read-only to callers
 * @property {() => object} snapshot   independent deep copy
 * @property {() => string} hash       hashState(getState())
 *
 * @typedef {object} Renderer
 * @property {(arena: object) => void} loadArena   disposes the previous arena
 * @property {(frame: {prev: object, curr: object, alpha: number, events: object[], dtMs: number}) => void} render
 * @property {(width: number, height: number, dpr: number) => void} resize
 * @property {() => number} getTimeScale   0..1, below 1 only during hitstop
 * @property {() => {geometries: number, textures: number, drawCalls: number, pooledActive: number}} getStats
 * @property {(on: boolean) => void} setReducedMotion
 * @property {() => void} dispose
 *
 * @typedef {object} AudioSystem
 * @property {() => Promise<void>} unlock   call from a user gesture; safe to repeat
 * @property {(events: object[], state: object) => void} handleEvents
 * @property {(state: string) => void} setMusic   a MusicState
 * @property {() => void} update   runs the lookahead scheduler
 * @property {(bus: 'music'|'sfx', value: number) => void} setVolume   0..1
 * @property {(muted: boolean) => void} setMuted
 * @property {(arenaId: string) => void} setArena   an ArenaId
 * @property {(name: string, data?: object) => void} playCue   menu, lobby and network sounds that are not events
 * @property {(on: boolean) => void} setNightMode   quieter peaks for late play
 * @property {() => {voices: number, fuseVoices: number, music: string}} getStats
 * @property {() => void} dispose
 *
 * @typedef {object} InputSource
 * @property {() => (object|null)[]} sample   four InputFrames, one per seat; call once per sim tick.
 *   `pressed` holds new presses only. Each press is reported once; PressBuffer keeps it alive.
 * @property {() => string[]} pollMenu   MenuIntents since the last call
 * @property {() => {deviceId: string, intent: string}[]} pollDevices   MenuIntents since the last call, with their
 *   device, so a lobby knows who pressed
 * @property {() => string[]} listDevices
 * @property {(playerId: number, deviceId: string|null) => void} assign
 * @property {() => void} dispose
 *
 * @typedef {object} InputTransport
 * @property {(tick: number, frames: (object|null)[]) => void} submit   local seats' InputFrames for a tick
 * @property {(tick: number) => (object|null)[]|null} take   four frames, or null while a remote seat is late: stall.
 *   Frames have been through packFrame and unpackFrame, in couch play too.
 * @property {() => object} status   a NetStatus
 * @property {() => void} dispose
 *
 * @typedef {object} PressBuffer   sits after the transport, so every peer applies it to the same data
 * @property {(frames: (object|null)[]) => (object|null)[]} apply   holds each press for INPUT_BUFFER_TICKS ticks
 * @property {(events: object[]) => void} consume   clears presses named by input_consumed
 * @property {() => void} reset
 *
 * @typedef {object} UI
 * @property {(screen: string, data?: object) => void} showScreen
 * @property {() => string} getScreen
 * @property {(state: object, view: object) => void} update
 * @property {(events: object[]) => void} handleEvents
 * @property {(intents: string[]) => void} handleIntents
 * @property {(partial: object) => void} setModel   merges lobby, profile, campaign list and net status
 * @property {() => void} dispose
 *
 * @typedef {object} Match
 * @property {(humanInputs: (object|null)[]) => object[]} update   one tick; steps the sim only in live phases
 * @property {() => object} getState
 * @property {() => object} snapshot
 * @property {() => object} getView   a MatchView
 * @property {() => object} getArena  the ArenaDef of the current round
 * @property {() => object|null} getResult   a MatchResult once the match has ended, null before
 * @property {() => void} dispose
 *
 * @typedef {object} Bot
 * @property {(state: object) => object} think   returns an InputFrame; never mutates state
 *
 * @typedef {object} BossBrain
 * @property {(state: object) => object} think   returns a BossCommand; never mutates state
 */

export const INTERFACES = deepFreeze({
  Sim: ['step', 'getState', 'snapshot', 'hash'],
  Renderer: ['loadArena', 'render', 'resize', 'getTimeScale', 'getStats', 'setReducedMotion', 'dispose'],
  AudioSystem: ['unlock', 'handleEvents', 'setMusic', 'update', 'setVolume', 'setMuted',
    'setArena', 'playCue', 'setNightMode', 'getStats', 'dispose'],
  InputSource: ['sample', 'pollMenu', 'pollDevices', 'listDevices', 'assign', 'dispose'],
  InputTransport: ['submit', 'take', 'status', 'dispose'],
  PressBuffer: ['apply', 'consume', 'reset'],
  UI: ['showScreen', 'getScreen', 'update', 'handleEvents', 'handleIntents', 'setModel', 'dispose'],
  Match: ['update', 'getState', 'snapshot', 'getView', 'getArena', 'getResult', 'dispose'],
  Bot: ['think'],
  BossBrain: ['think'],
});

/** Where each lane must export its factories, and the argument each one takes. */
export const FACTORIES = deepFreeze({
  createSim: { module: 'src/sim/index.js', returns: 'Sim', args: 'SimConfig' },
  createRenderer: { module: 'src/render/index.js', returns: 'Renderer', args: '{canvas, reducedMotion, glFactory?}' },
  createBot: { module: 'src/ai/index.js', returns: 'Bot', args: '{playerId, difficulty, seed, arena}' },
  createBossBrain: { module: 'src/ai/index.js', returns: 'BossBrain', args: '{seed, arena}' },
  createMatch: { module: 'src/modes/index.js', returns: 'Match', args: 'MatchConfig, {createSim, createBot, createBossBrain}' },
  createAudio: { module: 'src/audio/index.js', returns: 'AudioSystem', args: '{contextFactory, storage}' },
  createInput: { module: 'src/input/index.js', returns: 'InputSource', args: '{target, getGamepads, storage}' },
  createLocalTransport: { module: 'src/net/index.js', returns: 'InputTransport', args: '' },
  createPressBuffer: { module: 'src/net/index.js', returns: 'PressBuffer', args: '' },
  createUI: { module: 'src/ui/index.js', returns: 'UI', args: '{root, onCommand, storage}' },
});
// src/arenas/index.js additionally exports getArena(id) => ArenaDef and listArenas() => ArenaId[]
// (the finished playable arenas in ArenaId order, without 'graybox').
// src/campaigns/index.js additionally exports campaignRegistry. It is pure data.

/** Throws if `object` lacks any method of the named interface. Returns the object. */
export function assertImplements(name, object) {
  if (!INTERFACES[name]) throw new TypeError(`unknown interface "${name}"`);
  const missing = INTERFACES[name].filter((m) => typeof object?.[m] !== 'function');
  if (missing.length) throw new TypeError(`${name} is missing: ${missing.join(', ')}`);
  return object;
}
