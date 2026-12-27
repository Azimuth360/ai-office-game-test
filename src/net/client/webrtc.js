// OPUS PACK (N3). Protected: report a fault, do not edit it.
// Direct links between the peers of one room. They are only a shortcut: the relay carries everything until a link
// works, and again as soon as it stops working. The game never waits for a link.
//
// Which messages go direct. Only those of a running match that the lockstep repairs by itself: `input`, `hash`,
// `drop` and its own `signal`s. They may be lost, doubled or reordered, so the channel is unordered and never
// resends, and a link that breaks loses nothing that matters. hello, lobby, action, start and bye always need the
// relay, because it orders them and checks who may send them.
//
// Setting up. The peer with the lower number makes the offer, so two offers never cross. Offers, answers and
// candidates travel in `signal` messages whose data has the key `rtc`:
//   { rtc: 'offer', id, sdp }  { rtc: 'answer', id, sdp }  { rtc: 'ice', id, candidate }  { rtc: 'close', id, final }
// Every try has its own id, and the ids of one offerer only rise. A signal of an older try is therefore easy to
// recognise, and ignored. `final` says that this browser has no WebRTC, so trying again is pointless.
//
// Next match. The links stay open between matches. Every direct message carries the id of its match, and messages of
// a match that this peer has not begun yet wait for beginMatch().
import { NET, validateNetMessage } from '../../contracts/net.js';

/** Times in milliseconds. */
export const RTC = Object.freeze({
  connectMs: 8000, // a try that has no open channel by then has failed
  pingMs: 400,
  quietPings: 2, // so many pings without any sign of life: use the relay for now
  deadPings: 5, // give the link up
  retryMs: Object.freeze([2000, 5000, 15000]), // waits before the second, third and fourth try. Then the relay stays
  stableMs: 30000, // a link that lived this long gets all its tries back
  maxBuffered: 65536, // bytes waiting in a channel. Above it the relay is faster
  maxEarly: 32, // messages kept per peer for a match that has not begun here
  maxCandidates: 32, // candidates kept per peer until their offer or answer is in place
});

const CHANNEL = Object.freeze({ negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
const REPAIRED = new Set(['input', 'hash', 'drop']);

const isUint = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fits = (text) => text.length <= NET.maxMessageBytes
  && new TextEncoder().encode(text).length <= NET.maxMessageBytes;
const mayGoDirect = (msg) => isObject(msg) && (REPAIRED.has(msg.type)
  || (msg.type === 'signal' && isObject(msg.data) && Object.hasOwn(msg.data, 'lockstep')));
/** The check calls itself for nested data, so deep nesting overflows the stack. As in room.js, that is invalid. */
const isValid = (msg) => {
  try { return validateNetMessage(msg).length === 0; } catch { return false; }
};

/**
 * @typedef {'relay'|'connecting'|'direct'} LinkState   'relay' and 'connecting': there is no working link, so the relay
 *   is in use. 'direct': the link works. Messages still take the relay while it is silent for a moment, or while
 *   another peer that needs them has no link, so only the result of send() says which way a message went
 *
 * @typedef {object} MeshStatus
 * @property {boolean} supported   false: this browser has no RTCPeerConnection, so everything uses the relay
 * @property {number|null} match   the id given to beginMatch
 * @property {number} errors   callbacks that threw. The mesh carries on
 * @property {{peer: number, state: LinkState, rttMs: number|null}[]} peers   rttMs of the direct way, or null
 */

/**
 * The direct links of one peer in one room. Create it when `welcome` arrives and dispose it with the room. It never
 * throws after creation, apart from beginMatch with a bad id.
 *
 * @param {object} options
 * @param {number} options.self   this peer's number from `welcome`
 * @param {(msg: object) => void} options.sendRelay   sends one protocol message to the relay
 * @param {(from: number, msg: object) => void} options.onMessage   a valid message of the running match. `from` is
 *   the peer at the other end of the link. The lockstep still checks who owns which seat
 * @param {(peer: number, state: LinkState) => void} [options.onState]
 * @param {object[]} [options.iceServers]   none by default: only addresses in the same network (or public ones)
 *   work, and no third party is ever contacted
 * @param {Function|null} [options.RTCPeerConnection]   null turns direct links off
 * @param {(run: () => void, ms: number) => any} [options.setTimeout]
 * @param {(timer: any) => void} [options.clearTimeout]
 * @param {() => number} [options.now]   milliseconds
 * @param {() => number} [options.random]   0 up to 1. Only makes the ids of a reloaded page differ
 * @returns {{
 *   addPeer: (peer: number) => void,
 *   removePeer: (peer: number) => void,
 *   receiveSignal: (from: number, msg: object) => boolean,
 *   beginMatch: (id: number) => void,
 *   endMatch: () => void,
 *   send: (msg: object) => boolean,
 *   status: () => MeshStatus,
 *   dispose: () => void,
 * }}
 */
export function createWebRtcMesh({
  self,
  sendRelay,
  onMessage,
  onState = () => {},
  iceServers = [],
  RTCPeerConnection: PeerConnection = globalThis.RTCPeerConnection,
  setTimeout: startTimer = (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: stopTimer = (timer) => globalThis.clearTimeout(timer),
  now = () => globalThis.performance.now(),
  random = Math.random,
}) {
  if (!isUint(self)) throw new TypeError('createWebRtcMesh: self must be a peer number');
  if (typeof sendRelay !== 'function' || typeof onMessage !== 'function') {
    throw new TypeError('createWebRtcMesh: needs sendRelay and onMessage');
  }
  const supported = typeof PeerConnection === 'function';

  /**
   * peer -> link. lastId: the newest try. attempt: the running one, or null. fails: tries that failed in a row.
   * timer: the only one a link has. It waits for the connection, the next ping or the next try.
   */
  const links = new Map();
  let nextId = 1 + Math.floor(random() * 0x40000000);
  let match = null;
  let ended = null; // the match before. Its late messages are thrown away
  let errors = 0;
  let disposed = false;

  const offers = (link) => self < link.peer;

  function call(callback, ...args) {
    try { callback(...args); } catch { errors += 1; }
  }

  /** Always the last step of a change: the callback may remove the peer or dispose everything. */
  function setState(link, state) {
    if (link.state === state) return;
    link.state = state;
    call(onState, link.peer, state);
  }

  function arm(link, run, ms) {
    stopTimer(link.timer);
    link.timer = startTimer(run, ms);
  }

  /** The relay closes a connection for one oversized message, so such a signal is not sent. */
  function tell(link, data) {
    const msg = { type: 'signal', to: link.peer, data };
    if (!fits(JSON.stringify(msg))) return false;
    call(sendRelay, msg);
    return true;
  }

  // --- One try

  /** Ends the running try, if there is one, and releases all it holds. */
  function release(link) {
    stopTimer(link.timer);
    link.timer = null;
    const { attempt } = link;
    if (attempt === null) return;
    link.attempt = null;
    const { pc, channel } = attempt;
    if (channel) {
      channel.onopen = null;
      channel.onclose = null;
      channel.onmessage = null;
    }
    if (pc) {
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      try { pc.close(); } catch { /* already closed */ } // closes the channel too
    }
  }

  /** The try did not work, or its link broke. Back to the relay, and maybe another try later. */
  function fail(link, attempt, { tellPeer = true, final = false } = {}) {
    if (link.attempt !== attempt) return;
    const stable = attempt.openedAt !== null && now() - attempt.openedAt >= RTC.stableMs;
    release(link);
    link.fails = stable ? 1 : link.fails + 1;
    if (offers(link) && !final && link.fails <= RTC.retryMs.length) {
      arm(link, () => connect(link, nextId++), RTC.retryMs[link.fails - 1]);
    }
    if (tellPeer) tell(link, { rtc: 'close', id: attempt.id });
    setState(link, 'relay');
  }

  /** Starts a try: makes an offer, or answers the one given in `offer`. */
  async function connect(link, id, offer = null) {
    release(link);
    const attempt = {
      id, pc: null, channel: null, described: false, answered: false, missed: 0, openedAt: null, rttMs: null,
    };
    const over = () => link.attempt !== attempt;
    link.lastId = id;
    link.attempt = attempt;
    arm(link, () => fail(link, attempt), RTC.connectMs);
    setState(link, 'connecting');
    if (over()) return;
    try {
      const pc = new PeerConnection({ iceServers });
      attempt.pc = pc;
      pc.onicecandidate = ({ candidate }) => {
        if (over() || !candidate?.candidate) return; // an empty one only says that there are no more
        const { sdpMid = null, sdpMLineIndex = null } = candidate;
        tell(link, { rtc: 'ice', id, candidate: { candidate: candidate.candidate, sdpMid, sdpMLineIndex } });
      };
      // 'disconnected' may heal by itself. The pings decide how long to wait for that.
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') fail(link, attempt); };
      pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') fail(link, attempt); };

      const channel = pc.createDataChannel('fuse', CHANNEL); // negotiated: both ends make the same one
      attempt.channel = channel;
      channel.onopen = () => beat(link, attempt);
      channel.onclose = () => fail(link, attempt);
      channel.onmessage = ({ data }) => receive(link, attempt, data);

      // If the try ends during a wait, its connection is closed: the next call fails, and fail() ignores that.
      if (offer !== null) await describe(link, attempt, { type: 'offer', sdp: offer });
      const description = await (offer === null ? pc.createOffer() : pc.createAnswer());
      await pc.setLocalDescription(description);
      if (over()) return;
      const { sdp } = pc.localDescription ?? description;
      if (!tell(link, { rtc: offer === null ? 'offer' : 'answer', id, sdp })) fail(link, attempt);
    } catch {
      fail(link, attempt);
    }
  }

  /** Sets the other side's description, then the candidates that came before it. */
  async function describe(link, attempt, description) {
    await attempt.pc.setRemoteDescription(description);
    attempt.described = true;
    const waiting = link.candidates;
    link.candidates = waiting.filter(({ id }) => id > attempt.id); // those of a newer try go on waiting
    for (const { id, candidate } of waiting) if (id === attempt.id) addCandidate(attempt, candidate);
  }

  /** One useless candidate does not matter. If all of them are, the try runs out of time. */
  function addCandidate(attempt, candidate) {
    try { attempt.pc.addIceCandidate(candidate)?.catch?.(() => {}); } catch { /* the same */ }
  }

  // --- An open channel

  function put(attempt, text) {
    try { attempt.channel.send(text); return true; } catch { return false; } // the pings notice a dead channel
  }

  /** Counts pings, not time: a hidden tab has slow timers, but its messages still arrive and are answered. */
  function beat(link, attempt) {
    if (link.attempt !== attempt) return;
    if (attempt.missed >= RTC.deadPings) { fail(link, attempt); return; }
    attempt.missed += 1;
    put(attempt, JSON.stringify({ ping: now() }));
    arm(link, () => beat(link, attempt), RTC.pingMs);
  }

  /** Everything that comes in here was written by another computer. */
  function receive(link, attempt, data) {
    if (link.attempt !== attempt || typeof data !== 'string' || !fits(data)) return;
    let frame;
    try { frame = JSON.parse(data); } catch { return; }
    if (!isObject(frame)) return;
    attempt.missed = 0;
    if (Number.isFinite(frame.ping)) {
      put(attempt, JSON.stringify({ pong: frame.ping }));
    } else if (Number.isFinite(frame.pong)) {
      attempt.rttMs = Math.max(now() - frame.pong, 0);
      attempt.openedAt ??= now();
      setState(link, 'direct'); // only now is it certain that both directions work
    } else if (isUint(frame.match) && mayGoDirect(frame.msg) && isValid(frame.msg)) {
      if (frame.msg.type === 'signal' && frame.msg.to !== self) return;
      if (frame.match === match) call(onMessage, link.peer, frame.msg);
      else if (frame.match !== ended) keep(link, frame);
    }
  }

  /** A match that has not begun here. Only the newest one counts, and its newest messages. */
  function keep(link, frame) {
    if (link.early.match !== frame.match) link.early = { match: frame.match, list: [] };
    link.early.list.push(frame.msg);
    if (link.early.list.length > RTC.maxEarly) link.early.list.shift();
  }

  function usable(link) {
    const attempt = link?.attempt ?? null;
    return attempt !== null && attempt.openedAt !== null && attempt.missed < RTC.quietPings
      && attempt.channel.readyState === 'open' && attempt.channel.bufferedAmount <= RTC.maxBuffered;
  }

  function endMatch() {
    if (match === null) return;
    ended = match;
    match = null;
  }

  function removePeer(peer) {
    const link = links.get(peer);
    if (!link) return;
    links.delete(peer);
    release(link);
  }

  return {
    /**
     * Call it for every `hello` from another peer, before anything else that peer sends. A second hello from the same
     * number is a new connection, so its link starts over.
     */
    addPeer(peer) {
      if (disposed || !isUint(peer) || peer === self) return;
      removePeer(peer);
      const link = {
        peer, state: 'relay', attempt: null, timer: null, lastId: 0, fails: 0, candidates: [],
        early: { match: null, list: [] },
      };
      links.set(peer, link);
      if (supported && offers(link)) connect(link, nextId++);
    },

    /** Call it for every `bye`. */
    removePeer,

    /**
     * Give it every `signal` that comes from the relay. Old, doubled, damaged and unexpected ones do nothing.
     * @returns {boolean} true if it was meant for the mesh. Pass it on to the room only if false
     */
    receiveSignal(from, msg) {
      const data = msg?.data;
      if (!isObject(data) || !Object.hasOwn(data, 'rtc')) return false;
      const link = links.get(from);
      if (!link || msg.to !== self || !isUint(data.id)) return true;
      const { attempt } = link;
      const current = attempt !== null && attempt.id === data.id;

      if (data.rtc === 'offer' && !offers(link) && data.id > link.lastId && typeof data.sdp === 'string') {
        if (supported) connect(link, data.id, data.sdp);
        else tell(link, { rtc: 'close', id: data.id, final: true });
      } else if (data.rtc === 'answer' && current && offers(link) && !attempt.answered && typeof data.sdp === 'string') {
        attempt.answered = true;
        describe(link, attempt, { type: 'answer', sdp: data.sdp }).catch(() => fail(link, attempt));
      } else if (data.rtc === 'ice' && isObject(data.candidate)) {
        if (current && attempt.described) { addCandidate(attempt, data.candidate); return true; }
        link.candidates.push({ id: data.id, candidate: data.candidate });
        if (link.candidates.length > RTC.maxCandidates) link.candidates.shift();
      } else if (data.rtc === 'close' && current) {
        fail(link, attempt, { tellPeer: false, final: data.final === true });
      }
      return true;
    },

    /**
     * Call it when a match starts, after the room has its lockstep. Messages that came too early are delivered before
     * it returns.
     * @param {number} id   the same on every peer and new for every match: the seed of its MatchConfig
     */
    beginMatch(id) {
      if (!isUint(id)) throw new TypeError('beginMatch: needs the uint that names the match on every peer');
      if (disposed) return;
      endMatch();
      match = id;
      for (const link of [...links.values()]) {
        const { early } = link;
        link.early = { match: null, list: [] };
        if (early.match !== id) continue;
        for (const msg of early.list) if (match === id) call(onMessage, link.peer, msg);
      }
    },

    /** Call it when the room ends its match. The links stay open. */
    endMatch,

    /**
     * Sends a message of the running match straight to the peers that need it: a `signal` to its `to`, all others to
     * everybody. It is all or nothing, so that a message does not travel both ways.
     * @returns {boolean} false: nothing was sent, or a channel broke just now. Send the message through the relay
     */
    send(msg) {
      if (match === null || !mayGoDirect(msg)) return false;
      const to = msg.type === 'signal' ? [links.get(msg.to)] : [...links.values()];
      if (to.length === 0 || !to.every(usable)) return false;
      const text = JSON.stringify({ match, msg });
      return fits(text) && to.every((link) => put(link.attempt, text));
    },

    status: () => ({
      supported,
      match,
      errors,
      peers: [...links.values()].map(({ peer, state, attempt }) => ({ peer, state, rttMs: attempt?.rttMs ?? null })),
    }),

    /** Safe to repeat. Afterwards nothing is sent, received or reported any more. */
    dispose() {
      disposed = true;
      match = null;
      for (const peer of [...links.keys()]) removePeer(peer);
    },
  };
}
