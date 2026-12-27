// OPUS PACK (N3). Protected. Fake browser parts for tests: a clock with timers, and RTCPeerConnection with data
// channels between fakes of one world. As strict as a browser about the order of calls. No real time, no network.
import assert from 'node:assert/strict';

/** Runs everything that waits for a promise. It takes no measurable time and does not depend on any. */
const settle = () => new Promise((done) => { setImmediate(done); });

/**
 * One virtual clock for all peers of a test.
 * @returns {{now: () => number, setTimeout: Function, clearTimeout: Function, count: () => number,
 *   advance: (ms: number) => Promise<void>}}
 */
export function createFakeClock() {
  let time = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => time,
    setTimeout(run, ms) {
      assert.equal(typeof run, 'function');
      assert.ok(Number.isFinite(ms) && ms >= 0);
      seq += 1;
      timers.set(seq, { at: time + ms, run });
      return seq;
    },
    clearTimeout(id) { timers.delete(id); },
    /** Timers that still wait. */
    count: () => timers.size,
    async advance(ms) {
      const target = time + ms;
      await settle();
      for (;;) {
        let next = null;
        for (const [id, timer] of timers) {
          if (timer.at <= target && (next === null || timer.at < next.at)) next = { id, ...timer };
        }
        if (next === null) break;
        timers.delete(next.id);
        time = Math.max(time, next.at);
        next.run();
        await settle();
      }
      time = target;
    },
  };
}

class InvalidState extends Error {}

/**
 * A small network of fake RTCPeerConnections. Two of them connect once both have both descriptions and each has a
 * candidate of the other. `world.net` may change at any time:
 *   latency   milliseconds one way
 *   lose(from, to, text)   true loses this message without telling anyone. from and to are owner names
 *   blocked   true: new connections never get through, as behind a strict router
 * @param {{setTimeout: Function}} clock
 */
export function createRtcWorld(clock) {
  const world = {
    net: { latency: 5, lose: () => false, blocked: false },
    all: [], // every connection that was ever made
    sent: [], // every text that a channel was given: { from, to, text }
    open: () => world.all.filter((pc) => pc.signalingState !== 'closed'),
    /** The open connection of `owner`, for tests that break it from outside. */
    of: (owner, other) => world.open().find((pc) => pc.owner === owner && (other === undefined || pc.remote?.owner === other)),
  };
  const later = (run, ms = world.net.latency) => clock.setTimeout(run, ms);

  class FakeChannel {
    constructor(pc, label, options) {
      Object.assign(this, { pc, label, options, readyState: 'connecting', bufferedAmount: 0 });
      Object.assign(this, { onopen: null, onclose: null, onmessage: null });
    }

    send(text) {
      if (this.readyState !== 'open') throw new InvalidState('channel is not open');
      const { owner, remote } = this.pc;
      const entry = { from: owner, to: remote.owner, text };
      world.sent.push(entry);
      if (world.net.lose(entry.from, entry.to, text)) return;
      later(() => { if (remote.channel?.readyState === 'open') remote.channel.onmessage?.({ data: text }); });
    }

    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      const other = this.pc.remote?.channel;
      if (other && other.readyState === 'open' && !world.net.lose(this.pc.owner, other.pc.owner, 'close')) {
        later(() => {
          if (other.readyState !== 'open') return;
          other.readyState = 'closed';
          other.onclose?.({});
        });
      }
    }
  }

  /** The class to hand to one peer. `owner` names it in world.sent. */
  world.peerConnection = (owner) => class FakePeerConnection {
    constructor(config) {
      Object.assign(this, {
        owner, config, number: world.all.length, remote: null, channel: null, candidates: [], tried: 0,
        signalingState: 'stable', connectionState: 'new', iceConnectionState: 'new',
        localDescription: null, remoteDescription: null,
        onicecandidate: null, onconnectionstatechange: null, oniceconnectionstatechange: null,
      });
      world.all.push(this);
    }

    #alive() { if (this.signalingState === 'closed') throw new InvalidState('connection is closed'); }

    createDataChannel(label, options) {
      this.#alive();
      this.channel = new FakeChannel(this, label, options);
      return this.channel;
    }

    async createOffer() {
      this.#alive();
      assert.ok(this.channel, 'without a channel the offer would be empty');
      return { type: 'offer', sdp: `offer ${this.number}` };
    }

    async createAnswer() {
      this.#alive();
      if (this.signalingState !== 'have-remote-offer') throw new InvalidState('no offer to answer');
      return { type: 'answer', sdp: `answer ${this.number} to ${this.remote.number}` };
    }

    async setLocalDescription(description) {
      this.#alive();
      this.localDescription = { ...description };
      this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
      for (const n of [1, 2]) {
        clock.setTimeout(() => this.onicecandidate?.({
          candidate: { candidate: `candidate ${n} of ${this.number}`, sdpMid: '0', sdpMLineIndex: 0 },
        }), n);
      }
      clock.setTimeout(() => this.onicecandidate?.({ candidate: null }), 3);
      this.#join();
    }

    async setRemoteDescription({ type, sdp }) {
      this.#alive();
      const offer = /^offer (\d+)$/.exec(sdp);
      const answer = /^answer (\d+) to (\d+)$/.exec(sdp);
      if (type === 'offer' && offer && this.signalingState === 'stable') {
        this.remote = world.all[Number(offer[1])];
        this.signalingState = 'have-remote-offer';
      } else if (type === 'answer' && answer && this.signalingState === 'have-local-offer') {
        if (Number(answer[2]) !== this.number) throw new InvalidState('answer to another offer');
        this.remote = world.all[Number(answer[1])];
        this.signalingState = 'stable';
      } else throw new InvalidState(`cannot take ${type} "${sdp}" in ${this.signalingState}`);
      this.remoteDescription = { type, sdp };
      this.#join();
    }

    async addIceCandidate({ candidate, sdpMid = null, sdpMLineIndex = null }) {
      this.#alive();
      this.tried += 1;
      if (sdpMid === null && sdpMLineIndex === null) throw new TypeError('sdpMid and sdpMLineIndex are both null');
      if (!this.remoteDescription) throw new InvalidState('candidate before the description');
      if (candidate !== `candidate 1 of ${this.remote.number}` && candidate !== `candidate 2 of ${this.remote.number}`) {
        throw new InvalidState(`strange candidate "${candidate}"`);
      }
      this.candidates.push(candidate);
      this.#join();
    }

    get complete() {
      return this.signalingState === 'stable' && this.remoteDescription !== null && this.candidates.length > 0;
    }

    #join() {
      const other = this.remote;
      if (world.net.blocked || !this.complete || !other?.complete || other.remote !== this) return;
      for (const pc of [this, other]) {
        later(() => {
          if (pc.signalingState === 'closed' || pc.channel.readyState !== 'connecting') return;
          pc.channel.readyState = 'open';
          pc.setState('connected');
          pc.channel.onopen?.({});
        });
      }
    }

    /** What a browser does by itself, such as 'disconnected' or 'failed'. Old ones report only one of the two. */
    setState(state, names = ['connectionState', 'iceConnectionState']) {
      for (const name of names) {
        this[name] = state;
        this[`on${name.toLowerCase()}change`]?.({});
      }
    }

    close() {
      if (this.signalingState === 'closed') return;
      this.channel?.close();
      this.signalingState = 'closed';
      this.connectionState = 'closed';
    }
  };
  return world;
}
