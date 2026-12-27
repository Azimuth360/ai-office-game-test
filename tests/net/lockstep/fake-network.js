// Fake bad network for lockstep and room tests. No sockets: one virtual clock, JSON text envelopes.
import assert from 'node:assert/strict';

import { NET, validateNetMessage } from '../../../src/contracts/net.js';
import { rngNext } from '../../../src/contracts/types.js';
import { RELAY_LIMITS } from '../../../tools/relay/rooms.mjs';

const LOSSY_TYPES = new Set(['input', 'hash', 'drop', 'signal']);
const RELIABLE_TYPES = new Set(['hello', 'lobby', 'action', 'start', 'bye']);

/** UTF-8 byte length, counting lone surrogates as three bytes (same rule as the relay). */
function utf8Bytes(text) {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { n += 4; i += 1; } else n += 3;
    } else n += 3;
  }
  return n;
}

/**
 * Normalizes a link profile. `delay` accepts the `latency` alias too.
 * @param {object} raw The profile fields.
 * @returns {{delay: number, jitter: number, loss: number, reorder: number, reorderDelay: number}}
 */
function normalizeProfile(raw = {}) {
  const delay = raw.delay ?? raw.latency ?? raw.latencyMs ?? 0;
  const reorder = raw.reorder === true ? 0.5 : (raw.reorder === false ? 0 : (raw.reorder ?? 0));
  return {
    delay: Math.max(0, Number(delay) || 0),
    jitter: Math.max(0, Number(raw.jitter ?? raw.jitterMs ?? 0) || 0),
    loss: Math.min(1, Math.max(0, Number(raw.loss ?? 0) || 0)),
    reorder: Math.min(1, Math.max(0, Number(reorder) || 0)),
    reorderDelay: Math.max(0, Number(raw.reorderDelay ?? raw.reorderMs ?? 25) || 0),
  };
}

/**
 * Creates a fake network following the relay's rules.
 *
 * Peers send protocol messages through `send(from, msg)`. The network checks what the relay would close
 * a connection for and fails the test, then carries a JSON envelope `{"from":n,"msg":{...}}` to each
 * receiver: `signal` only to its `to`, everything else to every peer except the sender.
 *
 * Only `input`, `hash`, `drop` and `signal` can be lost, jittered or reordered. `hello`, `lobby`,
 * `action`, `start` and `bye` travel in order, like a TCP relay.
 *
 * @param {object} [options]
 * @param {number} [options.seed] RNG seed for jitter, loss and reordering.
 * @param {number} [options.delay] Default one-way delay in ms.
 * @param {number} [options.jitter] Default extra delay spread in ms.
 * @param {number} [options.loss] Default loss chance 0..1.
 * @param {boolean|number} [options.reorder] Default reorder chance (true means 0.5).
 * @param {number} [options.reorderDelay] Extra delay in ms for reordered messages.
 * @param {(number|null)[]} [options.owners] The peer that plays each seat, or null.
 * @param {number} [options.host] Host peer number, 0 by default.
 * @returns {object} The fake network.
 */
export function createFakeNetwork(options = {}) {
  const rng = { rng: (options.seed ?? 1) >>> 0 };
  let time = options.time ?? 0;
  let seq = 0;
  let owners = Array.isArray(options.owners) ? [...options.owners] : null;
  const host = options.host ?? 0;
  const defaultProfile = normalizeProfile(options);
  const linkOverrides = new Map();
  const reliableAt = new Map();
  const heldLinks = new Set();
  const peers = new Map();
  let queue = [];

  /** @param {number} from @param {number} to @returns {string} */
  const linkKey = (from, to) => `${from}->${to}`;

  /** @param {number} from @param {number} to @returns {object} */
  const profileOf = (from, to) => {
    const override = linkOverrides.get(linkKey(from, to));
    return override ? { ...defaultProfile, ...override } : defaultProfile;
  };

  /**
   * Registers a peer receiver. An object may expose `receiveText(text)` or `receive(from, msg)`;
   * a function is called as `(from, msg, text)`.
   * @param {number} id Peer number.
   * @param {object|Function} receiver The peer or callback.
   * @param {object} [opts]
   * @param {boolean} [opts.joined] Whether this peer already passed the relay's hello step.
   * @returns {void}
   */
  function connect(id, receiver, opts = {}) {
    peers.set(id, {
      id,
      receiver,
      online: opts.online !== false,
      joined: opts.joined !== false,
      cut: false,
      tokens: RELAY_LIMITS.burst,
      lastRefill: time,
    });
  }

  /**
   * Removes a peer from the network without telling the others.
   * @param {number} id Peer number.
   * @returns {void}
   */
  function cutOff(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peer.cut = true;
    peer.online = false;
    queue = queue.filter((entry) => entry.from !== id && entry.to !== id);
  }

  /**
   * Restores a cut peer (mostly useful for manual diagnostics).
   * @param {number} id Peer number.
   * @returns {void}
   */
  function restore(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peer.cut = false;
    peer.online = true;
  }

  /**
   * Overrides the default profile used by links without an explicit setting.
   * @param {object} profile Profile fields.
   * @returns {void}
   */
  function setDefaultProfile(profile) {
    Object.assign(defaultProfile, normalizeProfile({ ...defaultProfile, ...profile }));
  }

  /**
   * Sets one directed link's profile, merging it over the default profile.
   * @param {number} from Sender peer number.
   * @param {number} to Receiver peer number.
   * @param {object} profile Profile fields.
   * @returns {void}
   */
  function setLink(from, to, profile) {
    const key = linkKey(from, to);
    const base = { ...profileOf(from, to), ...profile };
    linkOverrides.set(key, normalizeProfile(base));
  }

  /**
   * Replaces all current link overrides with one profile.
   * @param {object} profile Profile fields.
   * @returns {void}
   */
  function setAllLinks(profile) {
    linkOverrides.clear();
    for (const peer of peers.values()) {
      for (const other of peers.values()) {
        if (peer.id !== other.id) linkOverrides.set(linkKey(peer.id, other.id), normalizeProfile(profile));
      }
    }
  }

  /**
   * Replaces the seat ownership table used for `input` permission checks.
   * @param {(number|null)[]} nextOwners Four peer numbers or nulls.
   * @returns {void}
   */
  function setOwners(nextOwners) {
    owners = Array.isArray(nextOwners) ? [...nextOwners] : null;
  }

  /** @param {object} msg @param {number} from */
  function checkPeerSend(from, msg) {
    const peer = peers.get(from);
    assert.ok(peer, `fake network: unknown sender ${from}`);
    assert.equal(validateNetMessage(msg).length, 0, `fake network: relay would close ${from} for ${JSON.stringify(msg).slice(0, 120)}`);
    const raw = JSON.stringify(msg);
    assert.ok(raw.length <= NET.maxMessageBytes && utf8Bytes(raw) <= NET.maxMessageBytes,
      `fake network: relay would close ${from} for a message over ${NET.maxMessageBytes} bytes`);
    if (!peer.joined) {
      assert.equal(msg.type, 'hello', `fake network: relay closes ${from} for "${msg.type}" before hello`);
    } else {
      assert.ok(msg.type !== 'hello' && msg.type !== 'welcome' && msg.type !== 'refused',
        `fake network: relay closes ${from} for "${msg.type}" after hello`);
    }
    if (msg.type === 'lobby' || msg.type === 'start' || msg.type === 'drop') {
      assert.equal(from, host, `fake network: relay closes peer ${from} for "${msg.type}" (host only)`);
    }
    if (msg.type === 'input') {
      assert.ok(owners !== null && owners[msg.seat] === from,
        `fake network: relay closes peer ${from} for writing input to seat ${msg.seat}`);
    }
    assert.ok(RELIABLE_TYPES.has(msg.type) || LOSSY_TYPES.has(msg.type), `fake network: unhandled type "${msg.type}"`);
  }

  /**
   * Schedules one already-validated envelope text on a link.
   * @param {number} from Envelope source (may be -1 for relay messages).
   * @param {number} to Destination peer.
   * @param {string} text JSON envelope text.
   * @param {boolean} lossy Whether loss, jitter and reorder apply.
   * @returns {void}
   */
  function scheduleText(from, to, text, lossy) {
    if (to === from) return;
    const profile = profileOf(from, to);
    let delay = profile.delay;
    if (lossy) {
      if (profile.loss > 0 && rngNext(rng) < profile.loss) return;
      delay += profile.jitter * rngNext(rng);
      const key = linkKey(from, to);
      if (heldLinks.has(key)) {
        heldLinks.delete(key);
      } else if (profile.reorder > 0 && rngNext(rng) < profile.reorder) {
        heldLinks.add(key);
        delay += profile.reorderDelay > 0 ? profile.reorderDelay : 20;
      }
    } else {
      const key = linkKey(from, to);
      const earliest = (reliableAt.get(key) ?? -Infinity);
      const due = Math.max(time + delay, earliest);
      reliableAt.set(key, due);
      queue.push({ at: due, seq: seq++, from, to, text });
      return;
    }
    queue.push({ at: time + delay, seq: seq++, from, to, text });
  }

  /**
   * Injects raw envelope text as if the relay produced it. Used by room/relay tests for
   * welcome and stored hello messages, which a peer never sends about itself.
   * @param {number} from Envelope `from` field (peer number or -1).
   * @param {number} to Destination peer.
   * @param {string} text JSON envelope text.
   * @param {{lossy?: boolean}} [opts]
   * @returns {void}
   */
  function inject(from, to, text, opts = {}) {
    scheduleText(from, to, text, opts.lossy === true);
  }

  /**
   * Sends a protocol message as a peer, checking relay permissions and broadcasting it.
   * @param {number} from Sender peer.
   * @param {object} msg A valid net message.
   * @returns {void}
   */
  function send(from, msg) {
    const peer = peers.get(from);
    if (peer && (peer.cut || !peer.online)) return; // a severed connection is silent
    if (peer) {
      const elapsed = Math.max(0, time - peer.lastRefill);
      peer.tokens = Math.min(
        RELAY_LIMITS.burst,
        peer.tokens + (elapsed * RELAY_LIMITS.messagesPerSecond) / 1000,
      );
      peer.lastRefill = time;
      assert.ok(peer.tokens >= 1, `fake network: relay closes ${from} for sending too fast`);
      peer.tokens -= 1;
    }
    checkPeerSend(from, msg);
    const text = JSON.stringify({ from, msg });
    const lossy = LOSSY_TYPES.has(msg.type);
    for (const other of peers.values()) {
      if (other.id === from) continue;
      if (msg.type === 'signal' && msg.to !== other.id) continue;
      scheduleText(from, other.id, text, lossy);
    }
    if (msg.type === 'bye') {
      peer.online = false;
      peer.joined = false;
    }
  }

  /**
   * Delivers one queued envelope to its receiver.
   * @param {{from: number, to: number, text: string}} entry The queued message.
   * @returns {void}
   */
  function deliver(entry) {
    const peer = peers.get(entry.to);
    if (!peer || peer.cut || !peer.online) return;
    const parsed = JSON.parse(entry.text);
    const receiver = peer.receiver;
    if (typeof receiver === 'function') receiver(parsed.from, parsed.msg, entry.text);
    else if (typeof receiver.receiveText === 'function') receiver.receiveText(entry.text);
    else if (typeof receiver.receive === 'function') receiver.receive(parsed.from, parsed.msg);
    else assert.fail(`fake network: peer ${entry.to} has no receiver`);
  }

  /**
   * Advances the virtual clock and delivers every message due up to the new time, in arrival order.
   * @param {number} ms Milliseconds to advance.
   * @returns {number} The new virtual time.
   */
  function advance(ms) {
    assert.ok(Number.isFinite(ms) && ms >= 0, 'fake network: advance needs a non-negative duration');
    const target = time + ms;
    let guard = 0;
    for (;;) {
      let pick = -1;
      for (let i = 0; i < queue.length; i += 1) {
        const entry = queue[i];
        if (entry.at > target) continue;
        if (pick < 0 || entry.at < queue[pick].at
          || (entry.at === queue[pick].at && entry.seq < queue[pick].seq)) pick = i;
      }
      if (pick < 0) break;
      const [entry] = queue.splice(pick, 1);
      time = Math.max(time, entry.at);
      deliver(entry);
      guard += 1;
      assert.ok(guard < 1000000, 'fake network: delivery loop did not settle');
    }
    time = target;
    return time;
  }

  /** @returns {number} The current virtual time. */
  const now = () => time;
  /** @returns {number} The new virtual time after advancing to it. */
  const advanceTo = (target) => advance(Math.max(0, target - time));
  /** @returns {number} Number of queued messages. */
  const pending = () => queue.length;

  return {
    now,
    get time() { return time; },
    connect,
    cutOff,
    restore,
    send,
    inject,
    advance,
    advanceTo,
    pending,
    setLink,
    setAllLinks,
    setDefaultProfile,
    setOwners,
    profileOf,
    get peerIds() { return [...peers.keys()]; },
  };
}
