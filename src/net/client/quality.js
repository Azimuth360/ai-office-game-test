/**
 * Connection quality for one online room: relay round trips, per-peer medians and the input delay
 * picked before a match. Everything is injected so tests can use a virtual clock and fake sockets.
 */
import { TICK_RATE } from '../../contracts/constants.js';
import { NET } from '../../contracts/net.js';

/** Milliseconds between two rounds of pings. */
export const PING_INTERVAL_MS = 500;

/** How many round trips each peer keeps. */
export const RTT_SAMPLES = 8;

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * Median of a list of numbers. Even counts average the two middle values.
 * @param {number[]} values Numbers to sort.
 * @returns {number|null} The median, or null for an empty list.
 */
export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Chooses the input delay in ticks from the per-peer median round trips.
 *
 * No measurement gives the internet default. Otherwise the worst and second worst medians set the
 * delay, clamped to the LAN minimum and the contract maximum.
 *
 * @param {number[]} rtts Per-peer median round trips in milliseconds.
 * @returns {number} Delay in ticks, 3 to 12.
 */
export function pickDelay(rtts) {
  const values = Array.isArray(rtts)
    ? rtts.filter((value) => isFiniteNumber(value) && value >= 0)
    : [];
  if (values.length === 0) return NET.delayTicks.internet;
  const sorted = values.sort((a, b) => b - a);
  const worst = sorted[0];
  const second = sorted.length > 1 ? sorted[1] : 0;
  const raw = Math.ceil(((worst + second) / 2 + 10) / (1000 / TICK_RATE)) + 1;
  return Math.min(NET.delayTicks.max, Math.max(NET.delayTicks.lan, raw));
}

/** Alias used by the room authority. */
export const chooseDelay = pickDelay;

/**
 * Creates the round-trip tracker of one room.
 *
 * Pings travel through the relay, even while direct links carry a match: the delay has to survive a
 * fallback in mid-match. A peer is added on `hello` and removed on `bye`.
 *
 * @param {object} options
 * @param {(msg: object) => void} options.send Sends one protocol message through the relay.
 * @param {() => number} options.now Injected milliseconds clock.
 * @param {(run: () => void, ms: number) => any} [options.setTimeout] Timer source.
 * @param {(timer: any) => void} [options.clearTimeout] Timer canceller.
 * @returns {{
 *   addPeer: (peer: number) => void,
 *   removePeer: (peer: number) => void,
 *   receiveSignal: (from: number, msg: object) => boolean,
 *   medians: () => number[],
 *   rttMs: () => number,
 *   start: () => void,
 *   stop: () => void,
 *   dispose: () => void,
 * }}
 */
export function createQuality({
  send,
  now,
  setTimeout: startTimer = (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: stopTimer = (timer) => globalThis.clearTimeout(timer),
} = {}) {
  /** @type {Map<number, {pending: number[], rtts: number[]}>} */
  const peers = new Map();
  let timer = null;
  let running = true;
  let disposed = false;

  /**
   * Arms the next ping round.
   * @returns {void}
   */
  function schedule() {
    if (disposed || !running || timer !== null) return;
    timer = startTimer(() => {
      timer = null;
      if (disposed || !running) return;
      pingAll();
      schedule();
    }, PING_INTERVAL_MS);
  }

  /**
   * Sends one ping to every known peer.
   * @returns {void}
   */
  function pingAll() {
    const time = now();
    for (const peer of [...peers.keys()]) {
      const entry = peers.get(peer);
      if (!entry) continue;
      entry.pending.push(time);
      try {
        send({ type: 'signal', to: peer, data: { ping: time } });
      } catch {
        entry.pending.pop();
      }
    }
  }

  /**
   * Registers a peer seen in a `hello`.
   * @param {number} peer Peer number.
   * @returns {void}
   */
  function addPeer(peer) {
    if (disposed || !Number.isInteger(peer) || peer < 0) return;
    peers.set(peer, { pending: [], rtts: [] });
  }

  /**
   * Removes a peer seen in a `bye`.
   * @param {number} peer Peer number.
   * @returns {void}
   */
  function removePeer(peer) {
    peers.delete(peer);
  }

  /**
   * Handles a relay signal if it is a ping or a pong.
   * @param {number} from Peer that sent the signal.
   * @param {object} msg A validated signal message.
   * @returns {boolean} True when the signal was a ping or a pong.
   */
  function receiveSignal(from, msg) {
    if (disposed || msg === null || typeof msg !== 'object' || msg.type !== 'signal') return false;
    const data = msg.data;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return false;

    let handled = false;
    if (Object.hasOwn(data, 'ping') && isFiniteNumber(data.ping)) {
      handled = true;
      if (Number.isInteger(from) && from >= 0) {
        try {
          send({ type: 'signal', to: from, data: { pong: data.ping } });
        } catch {
          // The relay socket may have closed between the receive and the answer.
        }
      }
    }
    if (Object.hasOwn(data, 'pong') && isFiniteNumber(data.pong)) {
      handled = true;
      const entry = peers.get(from);
      if (entry) {
        const index = entry.pending.indexOf(data.pong);
        if (index !== -1) {
          entry.pending.splice(index, 1);
          entry.rtts.push(Math.max(now() - data.pong, 0));
          if (entry.rtts.length > RTT_SAMPLES) entry.rtts.shift();
        }
      }
    }
    return handled;
  }

  /**
   * Per-peer medians of the last eight round trips. Peers without a pong yet are left out.
   * @returns {number[]} Median round trip per measured peer.
   */
  function medians() {
    const out = [];
    for (const entry of peers.values()) {
      if (entry.rtts.length === 0) continue;
      const value = median(entry.rtts);
      if (value !== null) out.push(value);
    }
    return out;
  }

  /**
   * Worst per-peer median, or zero before any pong arrived.
   * @returns {number} Milliseconds.
   */
  function rttMs() {
    const values = medians();
    return values.length === 0 ? 0 : Math.max(...values);
  }

  /** Starts or resumes the ping timer. */
  function start() {
    if (disposed) return;
    running = true;
    schedule();
  }

  /** Stops the ping timer without forgetting the peers. */
  function stop() {
    running = false;
    if (timer !== null) {
      stopTimer(timer);
      timer = null;
    }
  }

  /** Stops and forgets everything. Safe to repeat. */
  function dispose() {
    disposed = true;
    stop();
    peers.clear();
  }

  schedule();

  return {
    addPeer,
    removePeer,
    receiveSignal,
    medians,
    rttMs,
    start,
    stop,
    dispose,
  };
}
