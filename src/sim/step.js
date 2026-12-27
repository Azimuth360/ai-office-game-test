// OPUS PACK (S1). Protected: later sim cards fill in their own files and never edit this one.
// The fixed tick order (spec 10 section 2.1) and the fixed order of every hook.
//
// Rules for the modules called from here:
// - Everything runs in ascending id order. State lists only ever grow at the end, so list order is id order.
// - Only `src/sim/index.js` imports this file. Other modules reach it through `ctx`.
// - Nothing on `ctx` outlives a tick except `state`, and `world`, which is a cache of it. Memory between ticks goes
//   in `state.aux.<module name>` as plain JSON, created by that module's `init`.
// - Bombs leave `state.bombs` only in phases 8 and 13. To set one off earlier, give it `fuseTicks = 0`.
import { BLAST } from '../contracts/constants.js';
import { len2 } from '../contracts/dmath.js';
import { makeEvent } from '../contracts/events.js';
import { rngNext } from '../contracts/types.js';
import * as blasts from './blasts.js';
import * as bombs from './bombs.js';
import { createWorld } from './collision.js';
import * as ko from './ko.js';
import * as movement from './movement.js';
import * as assist from './systems/assist.js';
import * as bonk from './systems/bonk.js';
import * as boss from './systems/boss.js';
import * as bridges from './systems/bridges.js';
import * as chains from './systems/chains.js';
import * as cover from './systems/cover.js';
import * as curses from './systems/curses.js';
import * as debris from './systems/debris.js';
import * as hazards from './systems/hazards.js';
import * as hold from './systems/hold.js';
import * as mutators from './systems/mutators.js';
import * as perks from './systems/perks.js';
import * as pickups from './systems/pickups.js';
import * as presets from './systems/presets.js';
import * as props from './systems/props.js';
import * as ring from './systems/ring.js';
import * as shockwave from './systems/shockwave.js';

/**
 * @typedef {object} Hit   an attempt to take hearts, passed to `ko.hurt` and the `beforeHurt` hook
 * @property {number} amount   hearts, at least 1
 * @property {string} cause   a KoCause
 * @property {number|null} byId   who gets the credit
 * @property {number|null} blastId
 * @property {number|null} chainId   for the score multiplier
 *
 * @typedef {object} Detonation   a bomb or prop whose time is up
 * @property {number} id
 * @property {'bomb'|'prop'} source
 * @property {number|null} ownerId
 * @property {{x: number, y: number, z: number}} pos   the blast centre
 * @property {1|2|3} tier
 * @property {string} variant   a BombVariant
 * @property {number} radius   blast radius before chain scaling
 *
 * @typedef {object} Ctx
 * @property {object} config   the SimConfig
 * @property {object} arena   config.arena
 * @property {object} rules   config.rules
 * @property {object} state   the live SimState
 * @property {object} world   collision cache for moveBody
 * @property {object[]} inputs   this tick's InputFrames by player id; neutral while a player is stunned or down
 * @property {object|null} bossCommand
 * @property {number} firstNewId   ids from here up were created this tick
 * @property {object[]} events
 * @property {(type: string, payload?: object) => void} emit   adds an event; vectors in the payload are copied
 * @property {() => number} newId
 * @property {() => number} random   0 to 1, from state.rng. The only source of chance.
 * @property {(player: object, button: number) => boolean} pressed   looks at a press without using it
 * @property {(player: object, button: number) => boolean} consume   uses a press; true at most once per press.
 *   Call it only when the action really happens, so an early press stays buffered.
 * @property {() => object[]} standing   players that can act or be hurt: active, alive, hearts above 0
 * @property {(body: object) => object[]} blockers   solid things that are not arena, for moveBody
 * @property {(player: object, action: string) => void} setAction   restarts actionTicks when the action changes
 * @property {object} hooks   see createHooks
 */

const MODULES = {
  assist, blasts, bombs, bonk, boss, bridges, chains, cover, curses, debris, hazards, hold, ko, movement, mutators,
  perks, pickups, presets, props, ring, shockwave,
};

/** Every function this file calls. `createContext` refuses to run if one is missing. */
export const REQUIRED_EXPORTS = Object.freeze({
  assist: ['init', 'beforeHurt'],
  blasts: ['detonate', 'hurtPlayers'],
  bombs: ['act', 'move', 'tickFuses', 'due', 'onDetonated', 'blockers', 'cleanup'],
  bonk: ['init', 'touch'],
  boss: ['init', 'hit', 'tick', 'blockers'],
  bridges: ['init', 'tick', 'hit'],
  chains: ['init', 'tick', 'ignite'],
  cover: ['init', 'tick', 'hit'],
  curses: ['init', 'tick', 'onKo'],
  debris: ['init', 'tick'],
  hazards: ['init', 'tick'],
  hold: ['init', 'act', 'afterMove', 'onStun', 'onKo'],
  ko: ['init', 'resolve'],
  movement: ['move'],
  mutators: ['init', 'tick', 'forces', 'onPlace'],
  perks: ['init', 'tick', 'act', 'forces', 'beforeHurt', 'onThrow', 'onPump', 'onLaunch', 'onBlast'],
  pickups: ['init', 'tick', 'onCrateBroken'],
  presets: ['init', 'tick'],
  props: ['init', 'tick', 'due', 'onDetonated', 'ignite', 'blockers'],
  ring: ['init', 'tick'],
  shockwave: ['init', 'apply'],
});

/** Presets and assists come first because they change what later modules start from. */
const INIT_ORDER = [
  presets, assist, perks, mutators, chains, hold, bonk, shockwave, cover, bridges, props, debris, hazards, pickups,
  curses, boss, ring, ko,
];

const neutral = () => ({ moveX: 0, moveZ: 0, held: 0, pressed: 0 });
const isStanding = (p) => p.active && p.alive && p.hearts > 0;
const byId = (a, b) => a.id - b.id;

/** A private copy of a frame, cleaned so that a bad peer or bot cannot put a non-finite number in the state. */
function cleanFrame(frame) {
  if (!frame) return neutral();
  const x = Number.isFinite(frame.moveX) ? frame.moveX : 0;
  const z = Number.isFinite(frame.moveZ) ? frame.moveZ : 0;
  const scale = Math.max(1, len2(x, z));
  return { moveX: x / scale, moveZ: z / scale, held: frame.held >>> 0, pressed: frame.pressed >>> 0 };
}

const copyValue = (v) => (v !== null && typeof v === 'object' ? { ...v } : v);

/**
 * The hook points. A module announces something by calling `ctx.hooks.<name>`, and the modules listed here answer
 * in this order. They are the way one card reacts to another card's file without editing it.
 */
function createHooks(ctx) {
  return {
    /**
     * From `ko.hurt`, before hearts are lost and after friendly fire and invulnerability are checked.
     * @returns {number} hearts to lose. An assist goes first, so it never wastes a perk charge.
     */
    beforeHurt(player, hit) {
      let amount = hit.amount;
      for (const system of [assist, perks]) {
        if (amount > 0) amount = system.beforeHurt(ctx, player, { ...hit, amount });
      }
      return amount;
    },
    /** From `ko.stun`, once stunTicks is set. */
    onStun(player) { hold.onStun(ctx, player); },
    /** From `ko.resolve`, once the player is out. */
    onKo(player) { hold.onKo(ctx, player); curses.onKo(ctx, player); },
    /** After a bomb is put down by a player. Not for the copies a listener makes. */
    onPlace(player, bomb) { mutators.onPlace(ctx, player, bomb); },
    /** When a pump raises a bomb's tier. */
    onPump(player, bomb) { perks.onPump(ctx, player, bomb); },
    /** After a throw sets `bomb.vel`, before `bomb_thrown`. Listeners may change `bomb.vel`. */
    onThrow(player, bomb) { perks.onThrow(ctx, player, bomb); },
    /** After knockback or a bounce pad lifts a player. */
    onLaunch(player) { perks.onLaunch(ctx, player); },
    /** Called below for each new blast, before it affects anything. */
    onBlast(blast) { perks.onBlast(ctx, blast); },
    /** When a crate's hp reaches 0, for loot. */
    onCrateBroken(crate, byPlayerId) { pickups.onCrateBroken(ctx, crate, byPlayerId); },
  };
}

/**
 * Everything the modules share. One per sim.
 * @param {object} config   a SimConfig
 * @param {object} state   from createInitialState(config)
 * @returns {Ctx}
 */
export function createContext(config, state) {
  for (const [name, functions] of Object.entries(REQUIRED_EXPORTS)) {
    const missing = functions.filter((f) => typeof MODULES[name][f] !== 'function');
    if (missing.length) throw new TypeError(`src/sim ${name}.js must export: ${missing.join(', ')}`);
  }
  const ctx = {
    config, arena: config.arena, rules: config.rules, state, world: createWorld(config.arena),
    inputs: state.players.map(neutral), bossCommand: null, firstNewId: state.nextId, events: [],
    emit(type, payload = {}) {
      const copy = Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, copyValue(v)]));
      ctx.events.push(makeEvent(type, state.tick, copy));
    },
    newId: () => state.nextId++,
    random: () => rngNext(state),
    pressed: (player, button) => (ctx.inputs[player.id].pressed & button) !== 0,
    consume(player, button) {
      if (!ctx.pressed(player, button)) return false;
      ctx.inputs[player.id].pressed &= ~button;
      ctx.emit('input_consumed', { playerId: player.id, button });
      return true;
    },
    standing: () => state.players.filter(isStanding),
    blockers: (body) => [...bombs.blockers(ctx, body), ...props.blockers(ctx, body), ...boss.blockers(ctx, body)],
    setAction(player, action) {
      if (player.action !== action) { player.action = action; player.actionTicks = 0; }
    },
  };
  ctx.hooks = createHooks(ctx);
  return ctx;
}

/** Call once after createContext, before the first tick. Events raised here belong to no tick and are dropped. */
export function initRound(ctx) {
  for (const module of INIT_ORDER) module.init(ctx);
  ctx.events = [];
}

/** Counters with no other owner. One set to N during tick T reads N - 1 in tick T + 1 and 0 in tick T + N. */
function tickCounters(state) {
  if (state.roundTicksLeft > 0) state.roundTicksLeft -= 1;
  for (const p of state.players) {
    if (!p.active) continue;
    p.actionTicks += 1;
    for (const key of ['invulnTicks', 'stunTicks', 'overchargeTicks', 'perkCooldown']) if (p[key] > 0) p[key] -= 1;
  }
  for (const blast of state.blasts) blast.age += 1;
  state.blasts = state.blasts.filter((blast) => blast.age < BLAST.ttlTicks);
}

/** Phase 8. Lower ids go first. Anything over the cap keeps a fuse of 0 and tries again next tick. */
function detonateDue(ctx) {
  const fresh = [];
  for (const due of [...bombs.due(ctx), ...props.due(ctx)].sort(byId)) {
    if (ctx.state.blasts.length >= BLAST.maxActive) break;
    const blast = blasts.detonate(ctx, due);
    ctx.state.blasts.push(blast);
    (due.source === 'prop' ? props : bombs).onDetonated(ctx, due.id, blast);
    fresh.push(blast);
  }
  return fresh;
}

/**
 * Phase 9 for one new blast. Occlusion is read from the state, so bodies are resolved before the cover that may
 * be protecting them breaks.
 */
function resolveBlast(ctx, blast) {
  ctx.hooks.onBlast(blast);
  blasts.hurtPlayers(ctx, blast); // a) hearts, inside blast.radius
  shockwave.apply(ctx, blast); //    b) knockback, and launches loose bombs and debris in the outer ring
  chains.ignite(ctx, blast); //      c) lights bombs inside blast.radius
  props.ignite(ctx, blast); //          and props
  cover.hit(ctx, blast); //          d) crates, cover and pillars, with their debris
  bridges.hit(ctx, blast); //           and bridges
  boss.hit(ctx, blast); //           e) boss exposure and damage. Its stage change waits for phase 11.
}

/**
 * Advances exactly one tick.
 * @param {Ctx} ctx
 * @param {(object|null)[]} [inputs]   InputFrames by player id, up to eight; null or absent is neutral
 * @param {object|null} [bossCommand]
 * @returns {object[]} this tick's events in order
 */
export function stepTick(ctx, inputs = [], bossCommand = null) {
  const { state } = ctx;
  state.tick += 1;
  ctx.events = [];
  ctx.firstNewId = state.nextId;
  ctx.bossCommand = bossCommand;

  // 1. Timers, schedules and collapses
  tickCounters(state);
  presets.tick(ctx);
  mutators.tick(ctx);
  perks.tick(ctx);
  chains.tick(ctx);
  cover.tick(ctx);
  bridges.tick(ctx);

  // 2. Inputs and actions. A stunned player's presses are not used, so the press buffer still holds them.
  ctx.inputs = state.players.map((p) => (isStanding(p) && p.stunTicks === 0 ? cleanFrame(inputs?.[p.id]) : neutral()));
  for (const player of ctx.standing()) {
    perks.act(ctx, player, ctx.inputs[player.id]);
    hold.act(ctx, player, ctx.inputs[player.id]); // grab, pump, throw. Goes first: BOMB throws while carrying,
    bombs.act(ctx, player, ctx.inputs[player.id]); // and otherwise places. Also remote detonation.
  }

  // 3. Player movement
  for (const player of ctx.standing()) {
    const from = { ...player.pos };
    const moved = movement.move(ctx, player, ctx.inputs[player.id]);
    hold.afterMove(ctx, player, from, moved); // carried bomb follows, kicks, bomb hops
  }

  // 4. Hazards and other forces. They change velocity, and phases 3, 5 and 6 turn it into movement.
  hazards.tick(ctx);
  mutators.forces(ctx);
  perks.forces(ctx);

  // 5. Bombs. A copy of the list, so a bomb created here first moves next tick.
  for (const bomb of [...state.bombs]) {
    if (bomb.phase === 'carried') continue;
    const from = { ...bomb.pos };
    bombs.move(ctx, bomb);
    bonk.touch(ctx, bomb, from);
  }

  // 6. Debris
  debris.tick(ctx);

  // 7. Fuses
  bombs.tickFuses(ctx);
  props.tick(ctx);

  // 8 and 9. Detonations, then each new blast once. Every blast exists before the first one is resolved.
  for (const blast of detonateDue(ctx)) resolveBlast(ctx, blast);

  // 10. Pickups and curses
  pickups.tick(ctx);
  curses.tick(ctx);

  // 11. Boss
  boss.tick(ctx, bossCommand);

  // 12. Ring
  ring.tick(ctx);

  // 13. KOs, ring-outs and cleanup. Hearts lost at any point above are settled here together, so ties are fair.
  ko.resolve(ctx);
  bombs.cleanup(ctx);

  return ctx.events;
}
