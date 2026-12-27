// Input replay recorder and player for battle matches. No DOM; the replay is plain JSON.
import { MAX_PLAYERS } from '../contracts/constants.js';
import { packFrame, unpackFrame } from '../contracts/net.js';
import { hashState, validate } from '../contracts/types.js';
import { createMatch } from '../modes/index.js';
import { createSim } from '../sim/index.js';
import { createBot, createBossBrain } from '../ai/index.js';
import { getArena } from '../arenas/index.js';

export const REPLAY_VERSION = 1;
const NULL_SEAT = -1;
const MAX_UINT32 = 0xffffffff;

/**
 * Deep-copies JSON-like values so a replay config never shares references with the caller.
 *
 * @param {*} value value to copy
 * @returns {*} a fresh copy
 */
function cloneJson(value) {
  if (Array.isArray(value)) return value.map(cloneJson);
  if (value !== null && typeof value === 'object') {
    const copy = {};
    for (const key of Object.keys(value)) copy[key] = cloneJson(value[key]);
    return copy;
  }
  return value;
}

/**
 * Packs one seat's InputFrame into a uint32, or -1 when the seat is null or absent.
 *
 * @param {object|null|undefined} frame an InputFrame or null
 * @returns {number} packed frame or -1
 */
function packSeat(frame) {
  if (frame === null || frame === undefined || typeof frame !== 'object') return NULL_SEAT;
  return packFrame(frame);
}

/**
 * Creates a run-length replay recorder. Each run is [seat0, seat1, seat2, seat3, count]
 * using packFrame numbers, with -1 for a null seat.
 *
 * @param {object} config valid MatchConfig for the match being recorded
 * @returns {{
 *   record: (frames: (object|null)[]) => void,
 *   finish: (match: object) => object,
 *   get: (match?: object|null) => object,
 * }} recorder
 */
export function createRecorder(config) {
  const configCopy = cloneJson(config);
  /** @type {number[][]} */
  const runs = [];
  let ticks = 0;
  let finished = false;
  let endHash = null;

  return {
    /**
     * Records one tick's human inputs (the frames passed to match.update after transport and press buffer).
     *
     * @param {(object|null)[]} frames up to four InputFrames or nulls
     * @returns {void}
     */
    record(frames) {
      if (finished) return;
      const list = Array.isArray(frames) ? frames : [];
      const packed = [
        packSeat(list[0]),
        packSeat(list[1]),
        packSeat(list[2]),
        packSeat(list[3]),
      ];
      const last = runs.length > 0 ? runs[runs.length - 1] : null;
      if (last !== null && last[0] === packed[0] && last[1] === packed[1]
        && last[2] === packed[2] && last[3] === packed[3]) {
        last[4] += 1;
      } else {
        runs.push([packed[0], packed[1], packed[2], packed[3], 1]);
      }
      ticks += 1;
    },

    /**
     * Ends the recording with the match's current state hash.
     *
     * @param {object} match a Match whose getState() is read
     * @returns {object} the finished replay JSON object
     */
    finish(match) {
      if (match && typeof match.getState === 'function') {
        endHash = hashState(match.getState());
      }
      finished = true;
      return buildReplay(match);
    },

    /**
     * Returns the replay JSON object. In a running match pass the match so the hash reflects
     * the state at this moment; after finish(match) the stored final hash is used.
     *
     * @param {object|null} [match] current match while running
     * @returns {{version: number, config: object, ticks: number, runs: number[][], hash: string|null}}
     */
    get(match = null) {
      return buildReplay(match);
    },
  };

  /**
   * Builds a fresh plain JSON replay object.
   *
   * @param {object|null} match match to hash while running
   * @returns {{version: number, config: object, ticks: number, runs: number[][], hash: string|null}}
   */
  function buildReplay(match) {
    let hash = endHash;
    if (hash === null && match && typeof match.getState === 'function') {
      hash = hashState(match.getState());
    }
    return {
      version: REPLAY_VERSION,
      config: cloneJson(configCopy),
      ticks,
      runs: runs.map((run) => run.slice()),
      hash,
    };
  }
}

/**
 * Validates a replay object and throws a clear TypeError on a wrong version or broken shape.
 *
 * @param {*} replay candidate replay object
 * @returns {void}
 */
export function assertReplayShape(replay) {
  if (replay === null || typeof replay !== 'object' || Array.isArray(replay)) {
    throw new TypeError('playReplay: replay must be an object');
  }
  if (replay.version !== REPLAY_VERSION) {
    throw new TypeError(
      `playReplay: unsupported replay version ${String(replay.version)} (expected ${REPLAY_VERSION})`,
    );
  }
  if (replay.config === null || typeof replay.config !== 'object' || Array.isArray(replay.config)) {
    throw new TypeError('playReplay: replay.config must be an object');
  }
  const configErrors = validate('MatchConfig', replay.config);
  if (configErrors.length > 0) {
    throw new TypeError(`playReplay: invalid replay.config: ${configErrors[0]}`);
  }
  if (!Number.isInteger(replay.ticks) || replay.ticks < 0) {
    throw new TypeError('playReplay: replay.ticks must be a non-negative integer');
  }
  if (!Array.isArray(replay.runs)) {
    throw new TypeError('playReplay: replay.runs must be an array');
  }
  if (typeof replay.hash !== 'string') {
    throw new TypeError('playReplay: replay.hash must be a string');
  }
  let covered = 0;
  for (let index = 0; index < replay.runs.length; index += 1) {
    const run = replay.runs[index];
    if (!Array.isArray(run) || run.length !== 5) {
      throw new TypeError(`playReplay: replay.runs[${index}] must be [s0, s1, s2, s3, count]`);
    }
    for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
      const value = run[seat];
      if (!Number.isInteger(value)
        || (value !== NULL_SEAT && (value < 0 || value > MAX_UINT32))) {
        throw new TypeError(`playReplay: replay.runs[${index}][${seat}] is not a packed frame or -1`);
      }
    }
    const count = run[4];
    if (!Number.isInteger(count) || count <= 0) {
      throw new TypeError(`playReplay: replay.runs[${index}][4] must be a positive integer`);
    }
    covered += count;
  }
  if (covered !== replay.ticks) {
    throw new TypeError(
      `playReplay: runs cover ${covered} ticks but replay.ticks is ${replay.ticks}`,
    );
  }
}

/**
 * Replays a recorded match from tick zero and returns its final hash, tick count and result.
 *
 * @param {object} replay plain JSON replay object from createRecorder
 * @param {{
 *   createSim?: Function,
 *   createBot?: Function,
 *   createBossBrain?: Function,
 *   getArena?: Function,
 *   createMatch?: Function,
 * }} [deps] match factories; missing ones default to the real lanes
 * @returns {{hash: string, ticks: number, result: object|null}} playback result
 */
export function playReplay(replay, deps = {}) {
  assertReplayShape(replay);
  const options = deps && typeof deps === 'object' ? deps : {};
  const buildMatch = typeof options.createMatch === 'function' ? options.createMatch : createMatch;
  const match = buildMatch(cloneJson(replay.config), {
    createSim: typeof options.createSim === 'function' ? options.createSim : createSim,
    createBot: typeof options.createBot === 'function' ? options.createBot : createBot,
    createBossBrain: typeof options.createBossBrain === 'function'
      ? options.createBossBrain : createBossBrain,
    getArena: typeof options.getArena === 'function' ? options.getArena : getArena,
  });
  try {
    let fed = 0;
    for (const run of replay.runs) {
      const templates = [];
      for (let seat = 0; seat < MAX_PLAYERS; seat += 1) {
        templates.push(run[seat] === NULL_SEAT ? null : unpackFrame(run[seat]));
      }
      for (let repeat = 0; repeat < run[4]; repeat += 1) {
        const frames = templates.map((frame) => (frame === null ? null : { ...frame }));
        match.update(frames);
        fed += 1;
      }
    }
    const hash = hashState(match.getState());
    const result = typeof match.getResult === 'function' ? match.getResult() : null;
    return { hash, ticks: fed, result };
  } finally {
    if (typeof match.dispose === 'function') match.dispose();
  }
}

export default { createRecorder, playReplay, assertReplayShape, REPLAY_VERSION };
