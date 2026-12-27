// FROZEN after Wave 1. Method lists, module locations and signatures.
import { deepFreeze } from './constants.js';

/**
 * @typedef {object} Sim
 * @property {(inputs: (object|null)[], bossCommand?: object|null) => object[]} step
 *   inputs has length 4; null means neutral. Returns this tick's events in emission order.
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
 * @property {() => {voices: number, fuseVoices: number, music: string}} getStats
 * @property {() => void} dispose
 *
 * @typedef {object} InputSource
 * @property {() => (object|null)[]} sample   four InputFrames; call once per sim tick
 * @property {(events: object[]) => void} handleEvents   clears presses named by input_consumed
 * @property {() => string[]} pollMenu   MenuIntents since the last call
 * @property {() => string[]} listDevices
 * @property {(playerId: number, deviceId: string|null) => void} assign
 * @property {() => void} dispose
 *
 * @typedef {object} UI
 * @property {(screen: string, data?: object) => void} showScreen
 * @property {() => string} getScreen
 * @property {(state: object, view: object) => void} update
 * @property {(events: object[]) => void} handleEvents
 * @property {(intents: string[]) => void} handleIntents
 * @property {() => void} dispose
 *
 * @typedef {object} Match
 * @property {(humanInputs: (object|null)[]) => object[]} update   one tick; steps the sim only in live phases
 * @property {() => object} getState
 * @property {() => object} snapshot
 * @property {() => object} getView   a MatchView
 * @property {() => object} getArena  the ArenaDef of the current round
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
  AudioSystem: ['unlock', 'handleEvents', 'setMusic', 'update', 'setVolume', 'setMuted', 'getStats', 'dispose'],
  InputSource: ['sample', 'handleEvents', 'pollMenu', 'listDevices', 'assign', 'dispose'],
  UI: ['showScreen', 'getScreen', 'update', 'handleEvents', 'handleIntents', 'dispose'],
  Match: ['update', 'getState', 'snapshot', 'getView', 'getArena', 'dispose'],
  Bot: ['think'],
  BossBrain: ['think'],
});

/** Where each lane must export its factories, and the argument each one takes. */
export const FACTORIES = deepFreeze({
  createSim: { module: 'src/sim/index.js', returns: 'Sim', args: 'SimConfig' },
  createRenderer: { module: 'src/render/index.js', returns: 'Renderer', args: '{canvas, reducedMotion, glFactory?}' },
  createBot: { module: 'src/ai/index.js', returns: 'Bot', args: '{playerId, difficulty, seed, arena}' },
  createBossBrain: { module: 'src/ai/index.js', returns: 'BossBrain', args: '{seed, arena}' },
  createMatch: { module: 'src/modes/index.js', returns: 'Match', args: 'MatchConfig, {createSim}' },
  createAudio: { module: 'src/audio/index.js', returns: 'AudioSystem', args: '{contextFactory, storage}' },
  createInput: { module: 'src/input/index.js', returns: 'InputSource', args: '{target, getGamepads, storage}' },
  createUI: { module: 'src/ui/index.js', returns: 'UI', args: '{root, onCommand, storage}' },
});
// src/arenas/index.js additionally exports getArena(id) => ArenaDef and listArenas() => ArenaId[]
// (the four playable arenas in Gauntlet order, without 'graybox').

/** Throws if `object` lacks any method of the named interface. Returns the object. */
export function assertImplements(name, object) {
  if (!INTERFACES[name]) throw new TypeError(`unknown interface "${name}"`);
  const missing = INTERFACES[name].filter((m) => typeof object?.[m] !== 'function');
  if (missing.length) throw new TypeError(`${name} is missing: ${missing.join(', ')}`);
  return object;
}
