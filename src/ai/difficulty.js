// Difficulty limits for B1 bots: reaction delay and danger look-ahead.
import { SAFE } from './danger.js';

/**
 * @typedef {object} DifficultyConfig
 * @property {number} reaction   ticks a danger must have been visible before the bot reacts
 * @property {number} lookahead  ticks of danger the bot considers, higher values are ignored
 */

/** @type {Readonly<Record<string, DifficultyConfig>>} */
export const DIFFICULTIES = Object.freeze({
  easy: Object.freeze({ reaction: 30, lookahead: 60 }),
  normal: Object.freeze({ reaction: 15, lookahead: 120 }),
  hard: Object.freeze({ reaction: 6, lookahead: 180 }),
});

/**
 * Config for a difficulty name. Unknown names fall back to normal.
 * @param {string} name
 * @returns {DifficultyConfig}
 */
export function difficultyFor(name) {
  return DIFFICULTIES[name] ?? DIFFICULTIES.normal;
}

/**
 * Wraps a live danger view with this difficulty's look-ahead and reaction delay.
 * The returned view caches answers only until the next observe call.
 * @param {object} danger   from mapsFor
 * @param {object} nav      from mapsFor
 * @param {DifficultyConfig} config
 * @returns {{view: {at: (cell: number) => number, canStep: (a: number, b: number) => boolean}, observe: (state: object) => void}}
 */
export function createObservation(danger, nav, config) {
  const firstSeen = new Int32Array(nav.count).fill(-1);
  const seenStamp = new Uint32Array(nav.count);
  const cached = new Int32Array(nav.count);
  const cacheStamp = new Uint32Array(nav.count);
  let generation = 0;
  let signature = null;
  let tick = 0;

  const solidCode = (stage) => (stage === 'intact' ? 1 : stage === 'cracked' ? 2 : stage === 'warning' ? 3
    : stage === 'toppled' ? 4 : stage === 'gone' ? 5 : 0);

  /** A text digest of everything that can change which cells are deadly. */
  function digest(state) {
    const parts = [];
    const blasts = danger.blasts();
    for (const b of blasts) {
      parts.push(b.id, b.tick, b.radius, b.tier, b.variant === 'mini' ? 1 : 0);
      for (const s of b.spots) parts.push(s.x, s.y, s.z);
    }
    parts.push('|');
    const ring = state.ring;
    if (ring) parts.push(ring.phase, ring.step, ring.radius, ring.nextRadius);
    parts.push('|');
    for (const s of state.solids || []) parts.push(s.id, solidCode(s.stage), s.toppleDir || '-');
    parts.push('|');
    for (const c of state.crates || []) parts.push(c.id, c.alive ? 1 : 0);
    parts.push('|');
    for (const p of state.props || []) parts.push(p.id, p.status);
    return parts.join(',');
  }

  function observe(state) {
    tick = state.tick;
    generation = (generation + 1) >>> 0;
    if (generation === 0) {
      generation = 1;
      cacheStamp.fill(0);
      seenStamp.fill(0);
    }
    const next = digest(state);
    if (next === signature) return;
    signature = next;
    for (let cell = 0; cell < nav.count; cell++) {
      if (!nav.open[cell]) {
        firstSeen[cell] = -1;
        continue;
      }
      const raw = danger.at(cell);
      if (raw === SAFE) {
        firstSeen[cell] = -1;
        seenStamp[cell] = 0;
      } else {
        if (firstSeen[cell] < 0) firstSeen[cell] = tick;
        // A fresh scan has already paid for danger.at(cell); cache its difficulty answer.
        const ready = raw <= config.lookahead && tick - firstSeen[cell] >= config.reaction;
        cached[cell] = ready ? raw : SAFE;
        cacheStamp[cell] = generation;
      }
    }
  }

  const view = {
    at(cell) {
      if (cell < 0 || cell >= nav.count) return SAFE;
      if (cacheStamp[cell] === generation) return cached[cell];
      const raw = danger.at(cell);
      let answer = SAFE;
      if (raw !== SAFE && raw <= config.lookahead) {
        const shown = firstSeen[cell];
        if (shown >= 0 && tick - shown >= config.reaction) answer = raw;
      }
      cached[cell] = answer;
      cacheStamp[cell] = generation;
      return answer;
    },
    canStep(from, to) {
      return danger.canStep(from, to);
    },
  };
  return { view, observe };
}
