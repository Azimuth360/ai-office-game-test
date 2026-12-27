// OPUS PACK (N1). Protected: nearly correct still desyncs. Report a fault, do not edit it.
// The online InputTransport. Peers exchange inputs, never state, and every peer simulates everything.
//
// Resending needs no acknowledgements. `createSession` submits tick + delay before it takes `tick`, so a peer's
// frame for tick L proves that it has every seat's frames up to L - delay - 1. Each input message therefore
// carries all frames the slowest peer might lack, at most 2 * delay + 2 of them, and the next message repairs a
// lost one.
//
// Dropping a seat. A peer may already have simulated frames of the lost seat that the host never got, so the host
// cannot just name a tick. It asks every other peer to stop listening to that seat and to report what it holds
// ('hold' and 'held'). The tick after the last frame anyone holds is the drop tick. The host announces it ('drop')
// and hands out the frames before it ('fill'). Reports travel in `signal` messages, because the relay closes a
// connection that sends `drop` without being the host, or `input` for a seat it does not own.
import { MAX_PLAYERS, TICK_RATE } from '../contracts/constants.js';
import { NET, packFrame, unpackFrame, validateNetMessage } from '../contracts/net.js';
import { assertValid, createInputFrame, validate } from '../contracts/types.js';

/** The relay gives the peer that created the room this number, and only lets that peer send `drop`. */
export const HOST_PEER = 0;

const RESEND_MS = 100;
const MAX_STEP_MS = 250; // a longer gap between two takes was a hidden tab or a sleeping computer, not a silent peer
const MAX_FRAMES = 64; // per message
const HASHES_KEPT = 4;

const isUint = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const isFrameList = (list) => Array.isArray(list) && list.length <= MAX_FRAMES
  && list.every((n) => isUint(n) && validate('InputFrame', unpackFrame(n)).length === 0);

/**
 * One match between two to four peers. Create a new one for every match, when `start` arrives.
 *
 * Besides the InputTransport methods:
 * - `receive(from, msg)` takes `input`, `hash`, `drop`, `signal` and `bye`, and ignores everything invalid. `from`
 *   must come from the connection, never from the message.
 * - `reportHash(tick, hash)` after the match has run transport tick `tick`, when (tick + 1) % NET.hashEvery is 0.
 * - `droppedAt(seat)` gives the tick from which every peer must play the seat with the same bot, or null. It is
 *   always known before that tick is taken. `take` returns neutral frames for the seat from then on.
 *
 * 'desync' and 'closed' are final: `take` then returns null forever. Keep calling `take` while it returns null,
 * because it also resends, measures silence and tells the others about a desync.
 *
 * @param {object} options
 * @param {number} options.self   this peer's number
 * @param {(number|null)[]} options.owners   the peer that plays each of the four seats; null for a bot or empty seat
 * @param {number} options.delayTicks   the same on every peer, 1 to NET.delayTicks.max
 * @param {(msg: object) => void} options.send   sends to every other peer; may lose or reorder messages. A `signal`
 *   needs to reach only the peer in its `to`
 * @param {() => number} options.now   milliseconds
 * @param {string|null} [options.roomCode]
 * @param {() => number} [options.getRttMs]   for `status` only
 * @returns {import('../contracts/interfaces.js').InputTransport & {
 *   receive: (from: number, msg: object) => void,
 *   reportHash: (tick: number, hash: string) => void,
 *   droppedAt: (seat: number) => number|null,
 * }}
 */
export function createLockstep(options) {
  if (options === undefined) {
    throw new TypeError('createLockstep: needs options (the online client that has them is not implemented until card N1/N3)');
  }
  const { self, owners, delayTicks, send, now, roomCode = null, getRttMs = () => 0 } = options;
  if (!Array.isArray(owners) || owners.length !== MAX_PLAYERS || !owners.every((o) => o === null || isUint(o))) {
    throw new TypeError(`createLockstep: owners needs ${MAX_PLAYERS} peer numbers or nulls`);
  }
  if (!owners.includes(self) || !owners.includes(HOST_PEER)) {
    throw new TypeError('createLockstep: this peer and the host must each own a seat');
  }
  if (!Number.isInteger(delayTicks) || delayTicks < 1 || delayTicks > NET.delayTicks.max) {
    throw new RangeError(`createLockstep: delayTicks must be 1 to ${NET.delayTicks.max}`);
  }
  if (typeof send !== 'function' || typeof now !== 'function') {
    throw new TypeError('createLockstep: needs send and now');
  }

  const isHost = self === HOST_PEER;
  const others = [...new Set(owners)].filter((peer) => peer !== null && peer !== self).sort((a, b) => a - b);

  /**
   * frames: tick -> packed frame. have: every tick up to here has arrived. frozen: its owner is no longer heard.
   * dropAt: the agreed tick, once known. reported: host only, the peers that have answered 'hold'.
   */
  const seats = owners.map((owner, id) => ({
    id, owner, frames: new Map(), have: -1, frozen: false, frozenAt: 0, dropAt: null, reported: new Set(),
  })).filter((seat) => seat.owner !== null);
  const seatOf = (id) => seats.find((seat) => seat.id === id);
  const seatsOf = (peer) => seats.filter((seat) => seat.owner === peer);
  const mySeats = seatsOf(self);

  let lastSubmitted = -1;
  let lastTaken = -1;
  let forgotten = -1; // frames up to here are deleted
  let clock = 0; // milliseconds spent running, see MAX_STEP_MS
  let lastNow = null;
  let lastResend = 0;
  let stalledSince = null; // clock time, or null
  let end = null; // 'desync' or 'closed'
  const heardAt = new Map(others.map((peer) => [peer, 0]));
  const strays = new Set(); // dropped peers that still talk. The host tells them again
  const myHashes = new Map(); // tick -> hash
  const theirHashes = new Map(others.map((peer) => [peer, new Map()]));

  /** Peers still in the match. One leaves it when the last of its seats has a drop tick. */
  const present = () => others.filter((peer) => seatsOf(peer).some((seat) => seat.dropAt === null));
  const covers = (seat, tick) => tick <= seat.have || (seat.dropAt !== null && tick >= seat.dropAt);
  const missing = () => seats.filter((seat) => !covers(seat, lastTaken + 1));
  /** The last tick this peer has certainly taken. It has everybody's frames up to there. */
  const taken = (peer) => Math.max(...seatsOf(peer).map((seat) => seat.have)) - delayTicks - 1;
  /** Everybody present has the frames up to here. */
  const settled = () => Math.min(lastTaken, ...present().map(taken));

  /**
   * Stores the frames that come next, up to `limit`. The first frame for a tick stays: an owner cannot change its
   * mind. An honest list never starts after a gap, because it starts at a tick this peer is known to have.
   */
  function store(seat, firstTick, list, limit) {
    list.forEach((n, i) => {
      if (firstTick + i !== seat.have + 1 || firstTick + i > limit) return;
      seat.have += 1;
      seat.frames.set(seat.have, n);
    });
  }

  /** The seat's frames after `tick`, up to the first gap. */
  function framesAfter(seat, tick) {
    const firstTick = Math.max(tick, forgotten) + 1;
    const frames = [];
    for (let t = firstTick; t <= seat.have; t++) frames.push(seat.frames.get(t));
    return { firstTick, frames };
  }

  const signal = (to, data) => send({ type: 'signal', to, data });

  function sendInputs() {
    if (present().length === 0) return;
    for (const seat of mySeats) send({ type: 'input', seat: seat.id, ...framesAfter(seat, settled()) });
  }

  function sendLastHash() {
    if (myHashes.size === 0) return;
    const tick = Math.max(...myHashes.keys());
    send({ type: 'hash', tick, hash: myHashes.get(tick) });
  }

  // --- Dropping a seat: the host's side

  function freeze(seat) {
    if (seat.frozen) return;
    seat.frozen = true;
    seat.frozenAt = clock;
  }

  const freezePeer = (peer) => seatsOf(peer).forEach(freeze);

  /** Peers that must report. One that is itself being dropped does not count: nobody plays on with it. */
  const reporters = () => present().filter((peer) => !seatsOf(peer).some((seat) => seat.frozen));
  const silentReporters = (seat) => reporters().filter((peer) => !seat.reported.has(peer));

  /** Names the drop tick of every frozen seat with all reports in. They were stored on arrival, so `have` covers them. */
  function decideDrops() {
    for (const seat of seats) {
      if (!seat.frozen || seat.dropAt !== null || silentReporters(seat).length > 0) continue;
      seat.dropAt = seat.have + 1;
      send({ type: 'drop', seat: seat.id, atTick: seat.dropAt });
    }
  }

  /** Finds the peers to give up on. */
  function watch() {
    for (const peer of present()) {
      if (clock - heardAt.get(peer) >= NET.dropAfterMs) freezePeer(peer); // silent
    }
    // Alive, but not getting anywhere. Twice the time, because it may itself be waiting for a silent peer.
    if (stalledSince !== null && clock - stalledSince >= 2 * NET.dropAfterMs) {
      for (const seat of missing()) freezePeer(seat.owner);
    }
    for (const seat of seats) { // asked for a report, and never answered
      if (!seat.frozen || seat.dropAt !== null || clock - seat.frozenAt < NET.dropAfterMs) continue;
      silentReporters(seat).forEach(freezePeer);
    }
    decideDrops();
  }

  /** Repeats whatever a peer still needs, until its frames show that it has passed the drop tick. */
  function sendDrops() {
    for (const seat of seats) {
      if (!seat.frozen) continue;
      if (seat.dropAt === null) {
        for (const peer of silentReporters(seat)) signal(peer, { lockstep: 'hold', seat: seat.id });
        continue;
      }
      const behind = present().filter((peer) => taken(peer) < seat.dropAt);
      if (behind.length > 0 || strays.has(seat.owner)) send({ type: 'drop', seat: seat.id, atTick: seat.dropAt });
      for (const peer of behind) signal(peer, { lockstep: 'fill', seat: seat.id, ...framesAfter(seat, taken(peer)) });
    }
    strays.clear();
  }

  // --- Dropping a seat: everybody else's side

  function onDrop(seat, atTick) {
    if (seat.dropAt !== null || atTick > lastSubmitted + 2 * delayTicks + 3) return; // known, or from an old match
    if (seat.owner === self) { end = 'closed'; return; }
    if (atTick <= lastTaken) { end = 'desync'; return; } // only if the host broke the protocol
    freeze(seat);
    seat.dropAt = atTick;
    seat.have = Math.min(seat.have, atTick - 1);
  }

  function onSignal(from, { to, data }) {
    if (to !== self || data === null || typeof data !== 'object') return;
    const seat = seatOf(data.seat);
    if (!seat || seat.owner === self || seat.owner === HOST_PEER) return;
    if (data.lockstep === 'hold' && from === HOST_PEER) {
      freeze(seat);
      signal(HOST_PEER, { lockstep: 'held', seat: seat.id, ...framesAfter(seat, settled()) });
      return;
    }
    if (!isUint(data.firstTick) || !isFrameList(data.frames)) return;
    if (data.lockstep === 'held' && isHost && seat.frozen && seat.dropAt === null) {
      store(seat, data.firstTick, data.frames, lastSubmitted + delayTicks + 1);
      seat.reported.add(from);
      decideDrops();
    } else if (data.lockstep === 'fill' && from === HOST_PEER && seat.dropAt !== null) {
      store(seat, data.firstTick, data.frames, seat.dropAt - 1);
    }
  }

  // --- Hashes

  function compare(tick) {
    if (end !== null || !myHashes.has(tick)) return;
    for (const hashes of theirHashes.values()) {
      if (hashes.has(tick) && hashes.get(tick) !== myHashes.get(tick)) end = 'desync';
    }
  }

  const forgetOld = (hashes, tick) => {
    for (const old of [...hashes.keys()]) if (old <= tick - HASHES_KEPT * NET.hashEvery) hashes.delete(old);
  };

  return {
    /** Every tick from 0 on, once, in order. Only this peer's own seats are read. */
    submit(tick, frames) {
      if (end !== null) return;
      if (tick !== lastSubmitted + 1) throw new RangeError(`lockstep: tick ${tick} submitted after ${lastSubmitted}`);
      if (!Array.isArray(frames) || frames.length > MAX_PLAYERS) {
        throw new TypeError(`lockstep: expected up to ${MAX_PLAYERS} frames`);
      }
      // All are checked before one is stored, so a throw leaves the seats in step.
      const packed = mySeats.map((seat) => packFrame(assertValid('InputFrame', frames[seat.id] ?? createInputFrame())));
      mySeats.forEach((seat, i) => store(seat, tick, [packed[i]], tick));
      lastSubmitted = tick;
      sendInputs();
    },

    /** Every tick from 0 on, in order. After null, ask for the same tick again. */
    take(tick) {
      if (end === 'closed') return null;
      if (tick !== lastTaken + 1) throw new RangeError(`lockstep: tick ${tick} taken after ${lastTaken}`);
      const time = now();
      clock += Math.min(Math.max(time - (lastNow ?? time), 0), MAX_STEP_MS);
      lastNow = time;

      if (end === null) {
        if (isHost) watch();
        else if (clock - heardAt.get(HOST_PEER) >= NET.dropAfterMs) { end = 'closed'; return null; }
      }
      const ready = end === null && missing().length === 0;
      if (!ready && stalledSince === null) stalledSince = clock;
      if (clock - lastResend >= RESEND_MS) {
        lastResend = clock;
        if (!ready && end === null) sendInputs();
        sendLastHash();
        if (isHost) sendDrops();
      }
      if (!ready) return null;

      stalledSince = null;
      const out = owners.map((_, id) => {
        const seat = seatOf(id);
        return seat && tick <= seat.have ? unpackFrame(seat.frames.get(tick)) : createInputFrame();
      });
      lastTaken = tick;
      forgotten = Math.max(forgotten, settled());
      for (const seat of seats) for (const old of [...seat.frames.keys()]) if (old <= forgotten) seat.frames.delete(old);
      return out;
    },

    receive(from, msg) {
      if (end === 'closed' || !others.includes(from) || validateNetMessage(msg).length > 0) return;
      if (!present().includes(from)) { strays.add(from); return; }

      if (msg.type === 'input') {
        heardAt.set(from, clock); // Only a running match sends these. A hidden tab still answers a 'hold'
        const seat = seatOf(msg.seat);
        if (!seat || seat.owner !== from || seat.frozen || !isFrameList(msg.frames)) return;
        store(seat, msg.firstTick, msg.frames, lastSubmitted + delayTicks + 1); // the same
      } else if (msg.type === 'hash') {
        if (msg.tick > lastSubmitted) return; // nobody honest is further ahead
        const hashes = theirHashes.get(from);
        hashes.set(msg.tick, msg.hash);
        forgetOld(hashes, lastSubmitted);
        compare(msg.tick);
      } else if (end !== null) {
        // After a desync only the hashes still matter.
      } else if (msg.type === 'drop') {
        const seat = seatOf(msg.seat);
        if (from === HOST_PEER && seat && seat.owner !== HOST_PEER) onDrop(seat, msg.atTick);
      } else if (msg.type === 'signal') {
        onSignal(from, msg);
      } else if (msg.type === 'bye') {
        if (isHost) { freezePeer(from); decideDrops(); } else if (from === HOST_PEER) end = 'closed';
      }
    },

    reportHash(tick, hash) {
      if (end !== null) return;
      if (tick !== lastTaken || (tick + 1) % NET.hashEvery !== 0) throw new RangeError(`lockstep: no hash is due at ${tick}`);
      myHashes.set(tick, hash);
      forgetOld(myHashes, tick);
      sendLastHash();
      compare(tick);
    },

    droppedAt: (id) => seatOf(id)?.dropAt ?? null,

    status() {
      const stalled = end === null && stalledSince !== null;
      return {
        phase: end ?? (stalled ? 'stalled' : 'playing'),
        delayTicks,
        rttMs: getRttMs(),
        stalledTicks: stalled ? Math.floor(((clock - stalledSince) * TICK_RATE) / 1000) : 0,
        waitingFor: stalled ? missing().map((seat) => seat.id) : [],
        roomCode,
      };
    },

    /** Safe to repeat. It sends no `bye`: ending a match is not leaving the room. */
    dispose() {
      end = 'closed';
      for (const seat of seats) seat.frames.clear();
    },
  };
}
