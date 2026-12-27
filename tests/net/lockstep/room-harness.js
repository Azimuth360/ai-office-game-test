// Test harness that wires createRoom instances through the real relay manager and the fake network.
import { CONTRACT_VERSION } from '../../../src/contracts/constants.js';
import { NET } from '../../../src/contracts/net.js';
import { rngNext } from '../../../src/contracts/types.js';
import { createRoomManager } from '../../../tools/relay/rooms.mjs';
import { createFakeNetwork } from './fake-network.js';

const LOSSY = new Set(['input', 'hash', 'drop', 'signal']);
export const FRAME_MS = 1000 / 60;

/**
 * Creates a bed with one fake network, one real relay manager and any number of rooms.
 *
 * Every protocol message a room sends goes through `tools/relay/rooms.mjs`; every relay action is
 * carried to its target room as JSON envelope text over the fake network. Close actions from the
 * relay are recorded in `closed`.
 *
 * @param {object} [options]
 * @param {number} [options.seed] Fake network / relay RNG seed.
 * @param {number} [options.delay] Link delay in ms.
 * @param {number} [options.jitter] Link jitter in ms.
 * @param {number} [options.loss] Link loss chance.
 * @param {boolean|number} [options.reorder] Link reorder chance.
 * @returns {object} The bed.
 */
export function createRoomBed(options = {}) {
  const { seed = 1, delay = 0, jitter = 0, loss = 0, reorder = false } = options;
  const network = createFakeNetwork({ seed, delay, jitter, loss, reorder });
  const rng = { rng: (seed ^ 0x9e3779b1) >>> 0 };
  const relay = createRoomManager({
    now: () => network.now(),
    randomInt: (n) => Math.floor(rngNext(rng) * n),
  });
  const connToPeer = new Map();
  const peerToConn = new Map();
  const rooms = new Map();
  const closed = [];
  let connSeq = 0;
  const rulesHash = options.rulesHash ?? 'rules';
  const contract = options.contract ?? CONTRACT_VERSION;

  /**
   * Schedules one relay text action on the fake network.
   * @param {object} action A relay action with `to` and `text`.
   * @returns {void}
   */
  function relayAction(action) {
    if (Object.hasOwn(action, 'close')) {
      closed.push(action);
      return;
    }
    const wrapper = JSON.parse(action.text);
    const toPeer = connToPeer.get(action.to);
    if (toPeer === undefined) return;
    network.inject(wrapper.from, toPeer, action.text, { lossy: LOSSY.has(wrapper.msg.type) });
  }

  /**
   * Pushes one peer-sent message through the real relay manager.
   * @param {string} connId Relay connection id.
   * @param {object} msg A protocol message.
   * @returns {void}
   */
  function sendFromConn(connId, msg) {
    const actions = relay.receive(connId, JSON.stringify(msg));
    for (const action of actions) relayAction(action);
  }

  /**
   * Connects a newcomer to the relay, creates its room from welcome and delivers stored messages.
   * @param {{seats?: number, room?: string|null, contract?: number, rulesHash?: string}} joinOptions
   * @param {(info: {self: number, room: string, seats: number[], connId: string,
   *   send: (msg: object) => void}) => object} makeRoom Builds the room after welcome.
   * @returns {object|null} The new room, or null when refused.
   */
  function join(joinOptions, makeRoom) {
    const connId = `c${connSeq}`;
    connSeq += 1;
    relay.connect(connId, `addr-${connSeq}`);
    const hello = {
      type: 'hello',
      protocol: NET.protocol,
      contract: joinOptions.contract ?? contract,
      rulesHash: joinOptions.rulesHash ?? rulesHash,
      room: joinOptions.room ?? null,
      seats: joinOptions.seats ?? 1,
    };
    const actions = relay.receive(connId, JSON.stringify(hello));
    let created = null;
    for (const action of actions) {
      if (Object.hasOwn(action, 'close')) {
        closed.push(action);
        continue;
      }
      const wrapper = JSON.parse(action.text);
      if (action.to === connId && wrapper.msg.type === 'welcome' && created === null) {
        const welcome = wrapper.msg;
        connToPeer.set(connId, welcome.peer);
        peerToConn.set(welcome.peer, connId);
        created = makeRoom({
          self: welcome.peer,
          room: welcome.room,
          seats: welcome.seats,
          connId,
          send: (msg) => sendFromConn(connId, msg),
        });
        rooms.set(welcome.peer, created);
        network.connect(welcome.peer, created);
        network.setOwners(created.getOwners());
      }
      const toPeer = connToPeer.get(action.to);
      if (toPeer !== undefined) {
        network.inject(wrapper.from, toPeer, action.text, { lossy: false });
      }
    }
    return created;
  }

  /**
   * Advances the virtual network, delivering relay actions and room messages.
   * @param {number} ms Milliseconds.
   * @returns {number} New virtual time.
   */
  const advance = (ms) => network.advance(ms);

  return {
    network,
    relay,
    rooms,
    closed,
    join,
    advance,
    sendFromConn,
    connToPeer,
    peerToConn,
  };
}

/**
 * Advances the bed and every live room session together at 60 fps.
 * @param {object} options
 * @param {object} options.bed A room bed.
 * @param {Map<number, object>} options.sessions Peer number to `{session}`.
 * @param {number} options.maxMs Virtual milliseconds to simulate.
 * @param {() => boolean} [options.until] Stop as soon as this returns true.
 * @param {(sessions: Map<number, object>, frame: number) => void} [options.afterFrame]
 * @returns {number} Frames run.
 */
export function runRoomSessions({ bed, sessions, maxMs, until = () => false, afterFrame = () => {} }) {
  const target = bed.network.now() + maxMs;
  let frames = 0;
  while (bed.network.now() < target && !until()) {
    const next = Math.min(bed.network.now() + FRAME_MS, target);
    bed.network.advanceTo(next);
    for (const peer of [...sessions.values()]) peer.session.advance(FRAME_MS);
    afterFrame(sessions, frames);
    frames += 1;
  }
  return frames;
}
