// Helpers that run the real sim, bots, match and session on the fake network.
import { createSession } from '../../../src/app/session.js';
import { createBot } from '../../../src/ai/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { MAX_PLAYERS, deepFreeze } from '../../../src/contracts/constants.js';
import { NET } from '../../../src/contracts/net.js';
import { createSlots, hashState } from '../../../src/contracts/types.js';
import { createMatch } from '../../../src/modes/index.js';
import { createPressBuffer } from '../../../src/net/index.js';
import { createLockstep } from '../../../src/net/lockstep.js';
import { createSim } from '../../../src/sim/index.js';
import { createFakeNetwork } from './fake-network.js';

export const FRAME_MS = 1000 / 60;

/**
 * A short, valid battle MatchConfig that still uses the real sim and bots.
 * @param {object} [over] Fields to override.
 * @returns {object} A valid MatchConfig.
 */
export function makeRealConfig(over = {}) {
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'graybox',
    seed: 0x51a7c0de,
    slots: createSlots(['human', 'human', 'bot', 'bot']),
    roundsToWin: 1,
    campaignId: null,
    stage: 0,
    rules: {
      roundTicks: 360,
      startHearts: 1,
      chaos: 0,
      mutators: [],
      suddenDeath: true,
      friendlyFire: true,
      classicStats: false,
      preset: 'none',
      startTier: 1,
      bridgeRestoreTicks: 0,
    },
    ...over,
  };
}

/**
 * Builds one peer's real match wrapper and session.
 *
 * `stand[seat]` bots are created at the start on every peer and replace a human seat from its
 * agreed drop tick onward. The owner runs a driver bot for each owned human seat and samples its
 * frame; every other peer receives that frame over the network.
 *
 * @param {object} options
 * @param {number} options.self This peer number.
 * @param {object} options.config A valid MatchConfig.
 * @param {(number|null)[]} options.owners Peer owner of each of the four seats.
 * @param {object} options.transport The lockstep InputTransport.
 * @returns {object} A peer with `match`, `session`, `hashes` and `updates`.
 */
export function createRealPeer({ self, config, owners, transport }) {
  // Bots on the same arena object share one map (mapsFor in src/ai/danger.js). Real peers run on different
  // machines, so each simulated peer gets its own copy. With a shared map, bots of one peer disturb the other's.
  const arena = deepFreeze(structuredClone(getArena(config.arenaId)));
  const inner = createMatch(config, { createSim, createBot, getArena: () => arena });
  const stand = Array.from({ length: MAX_PLAYERS }, (_, seat) => createBot({
    playerId: seat,
    difficulty: 'normal',
    seed: config.seed + seat,
    arena,
  }));
  const drivers = Array.from({ length: MAX_PLAYERS }, (_, seat) => (
    owners[seat] === self
      ? createBot({ playerId: seat, difficulty: 'normal', seed: config.seed + seat, arena })
      : null
  ));
  const hashes = [];
  let updates = 0;

  const match = {
    update(inputs) {
      const t = updates;
      const state = inner.getState();
      const effective = inputs.map((frame, seat) => {
        if (seat >= MAX_PLAYERS || owners[seat] === null) return frame;
        const at = transport.droppedAt(seat);
        return at !== null && t >= at ? stand[seat].think(state) : frame;
      });
      const events = inner.update(effective);
      updates += 1;
      hashes.push(hashState(inner.getState()));
      if ((t + 1) % NET.hashEvery === 0) transport.reportHash(t, hashState(inner.getState()));
      return events;
    },
    snapshot: () => inner.snapshot(),
    getState: () => inner.getState(),
    getView: () => inner.getView(),
    getResult: () => inner.getResult(),
    getArena: () => inner.getArena(),
    dispose: () => inner.dispose(),
  };

  const input = {
    sample() {
      const state = inner.getState();
      return Array.from({ length: MAX_PLAYERS }, (_, seat) => {
        const driver = drivers[seat];
        return driver === null ? null : driver.think(state);
      });
    },
  };

  const session = createSession({
    match, input, transport, pressBuffer: createPressBuffer(),
  });

  return {
    self,
    match,
    inner,
    session,
    transport,
    stand,
    drivers,
    hashes,
    get updates() { return updates; },
  };
}

/**
 * Builds a lockstep world of real-match peers on the fake network.
 *
 * @param {object} options
 * @param {(number|null)[]} options.owners Owners of the four seats.
 * @param {number} options.delayTicks Input delay.
 * @param {object} options.config A valid MatchConfig.
 * @param {number} [options.seed] Fake network seed.
 * @param {number} [options.delay] Link delay in ms.
 * @param {number} [options.jitter] Link jitter in ms.
 * @param {number} [options.loss] Link loss chance.
 * @param {boolean|number} [options.reorder] Link reorder chance.
 * @param {string} [options.roomCode] Room code reported by the lockstep status.
 * @returns {object} A world with `network`, `peers`, `run` and `phase`.
 */
export function createRealMatchWorld({
  owners, delayTicks, config, seed = 1, delay = 0, jitter = 0, loss = 0, reorder = false,
  roomCode = 'BCDFG',
}) {
  const network = createFakeNetwork({ seed, owners, delay, jitter, loss, reorder });
  const selves = [...new Set(owners)].filter((owner) => owner !== null);
  const transports = new Map();
  const peers = new Map();

  for (const self of selves) {
    const transport = createLockstep({
      self,
      owners,
      delayTicks,
      send: (msg) => network.send(self, msg),
      now: () => network.now(),
      roomCode,
    });
    transports.set(self, transport);
    network.connect(self, transport);
  }
  for (const self of selves) {
    const peer = createRealPeer({ self, config, owners, transport: transports.get(self) });
    peers.set(self, peer);
  }

  /**
   * Advances every peer's session together, regardless of whether one already reached matchEnd.
   * @param {number} ms Virtual milliseconds.
   * @param {() => boolean} [until] Stop as soon as this returns true.
   * @param {(peers: Map<number, object>, frame: number) => void} [afterFrame]
   * @param {number} [maxMs]
   * @returns {number} Frames run.
   */
  function run(ms, until = () => false, afterFrame = () => {}, maxMs = ms) {
    const target = network.now() + Math.min(ms, maxMs);
    const list = [...peers.values()];
    let frames = 0;
    while (network.now() < target && !until()) {
      const next = Math.min(network.now() + FRAME_MS, target);
      network.advanceTo(next);
      for (const peer of list) peer.session.advance(FRAME_MS);
      afterFrame(peers, frames);
      frames += 1;
    }
    return frames;
  }

  const phase = (self) => peers.get(self).transport.status().phase;
  return { network, peers, transports, run, phase };
}

/**
 * Finds the shortest shared prefix length of every peer's recorded per-tick hashes.
 * @param {Map<number, object>} peers Peers with `hashes`.
 * @returns {number} Shared tick count.
 */
export function sharedHashCount(peers) {
  return Math.min(...[...peers.values()].map((peer) => peer.hashes.length));
}

/**
 * Asserts every peer recorded the same hash at every shared tick.
 * @param {import('node:assert/strict')} assert Assert module.
 * @param {Map<number, object>} peers Peers to compare.
 * @param {number} [count] Prefix length; defaults to the shortest peer log.
 * @returns {void}
 */
export function assertEqualHashes(assert, peers, count) {
  const list = [...peers.values()];
  const shared = count ?? sharedHashCount(peers);
  assert.ok(shared > 0, 'no ticks ran');
  for (let tick = 0; tick < shared; tick += 1) {
    const expected = list[0].hashes[tick];
    for (const peer of list.slice(1)) {
      assert.equal(peer.hashes[tick], expected, `hash differs at tick ${tick} on peer ${peer.self}`);
    }
  }
}
