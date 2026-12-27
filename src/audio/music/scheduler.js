// The music clock. It decides WHEN each 16th note plays and WHICH section it belongs to. It makes no sound itself:
// patterns and instruments hang on onStep and onChange. Times are seconds on the context's clock.
//
// There is no timer in here. The game calls update() every frame, and each call hands out the steps that are due in
// the next 100 ms. Step times are counted from a bar line, not added up, so they do not drift.
import { LEAD_S } from '../voices.js';

export const STEPS_PER_BAR = 16;

/** Steps are handed out this far ahead of the clock. */
export const LOOKAHEAD_SEC = 0.1;

/** The slowest pace at which update() should be called. Every frame is fine and needs no throttle. */
export const SCHEDULER_TICK_MS = 25;

/** A section that does not wait for a bar line starts this long after the update() that sees it. */
export const START_LEAD_SEC = 0.015;

/** States that interrupt at once. All others wait for a bar line. */
export const IMMEDIATE_STATES = Object.freeze(['silent', 'victory', 'defeat']);

/** Tempo and key of each MusicState when request() names none. Semitones are relative to the theme's own key. */
export const STATE_DEFAULTS = Object.freeze({
  silent: Object.freeze({ bpm: 0, semitones: 0 }),
  menu: Object.freeze({ bpm: 118, semitones: 0 }),
  battle: Object.freeze({ bpm: 136, semitones: 0 }),
  suddenDeath: Object.freeze({ bpm: 160, semitones: 2 }),
  boss: Object.freeze({ bpm: 144, semitones: 0 }),
  victory: Object.freeze({ bpm: 136, semitones: 0 }),
  defeat: Object.freeze({ bpm: 104, semitones: 0 }),
});

const BPM_MIN = 40;
const BPM_MAX = 300;
const MAX_SEMITONES = 24;

/**
 * @typedef {object} Section   what is playing; frozen
 * @property {string} state         a MusicState
 * @property {string|null} theme    any name the caller chose, such as an arena id
 * @property {number} bpm
 * @property {number} semitones
 *
 * @typedef {object} Step   one 16th note
 * @property {string} state
 * @property {string|null} theme
 * @property {number} bpm
 * @property {number} semitones
 * @property {number} bar       bars since the section began, from 0; it never wraps, so use bar % loopBars
 * @property {number} step      0 to 15
 * @property {number} time      when it sounds: at least LEAD_S ahead of the clock
 * @property {number} seconds   length of one 16th note
 *
 * @typedef {object} Change
 * @property {Section} from
 * @property {Section} to
 * @property {number} time      the first moment of `to`. Steps of `from` may already be scheduled after it if `to` interrupts
 */

/** @type {Section} */
const SILENT = Object.freeze({ state: 'silent', theme: null, bpm: 0, semitones: 0 });

const within = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

const sameTune = (a, b) => a.state === b.state && a.theme === b.theme;
const sameSection = (a, b) => sameTune(a, b) && a.bpm === b.bpm && a.semitones === b.semitones;

/** @returns {Section|null} null for an unknown state. Bad options fall back to the defaults of the state */
function sectionOf(state, options) {
  if (!Object.hasOwn(STATE_DEFAULTS, state)) return null;
  if (state === 'silent') return SILENT;
  const { theme, bpm, semitones } = options ?? {};
  const defaults = STATE_DEFAULTS[state];
  return Object.freeze({
    state,
    theme: typeof theme === 'string' ? theme : null,
    bpm: within(bpm, BPM_MIN, BPM_MAX) ? bpm : defaults.bpm,
    semitones: within(semitones, -MAX_SEMITONES, MAX_SEMITONES) ? semitones : defaults.semitones,
  });
}

/**
 * Creates the music clock. It starts silent. No method throws, and an error in a callback is caught and counted.
 *
 * @param {{ ctx?: { currentTime: number, state?: string }|null, onStep?: (step: Step) => void,
 *   onChange?: (change: Change) => void }} [options]
 *   ctx: the clock; with null nothing ever plays.
 *   onStep: called once per 16th note, in order. onChange: called before the first step of a new section.
 *   Both may call any method of the scheduler. A request made there is seen by the next bar line or update().
 */
export function createScheduler({ ctx = null, onStep, onChange } = {}) {
  let section = SILENT;
  /** @type {Section|null} */
  let pending = null;
  // Step `position` sounds at anchor + position * stepSec. The anchor is a bar line, and it is bar `anchorBar`.
  let anchor = 0;
  let anchorBar = 0;
  let position = 0;
  let stepSec = 0;
  let skipped = 0;
  let errors = 0;
  let disposed = false;

  const nextTime = () => anchor + position * stepSec;

  // While a context is suspended its clock stands still, and notes started then would burst out on resume.
  const running = () => !ctx.state || ctx.state === 'running' || typeof ctx.startRendering === 'function';

  function call(callback, value) {
    try {
      callback?.(value);
    } catch {
      errors += 1;
    }
  }

  /** Makes `pending` the current section, with a bar line at `time`. That bar gets the number `bar`. */
  function commit(time, bar) {
    const from = section;
    section = pending;
    pending = null;
    anchor = time;
    anchorBar = bar;
    position = 0;
    stepSec = section === SILENT ? 0 : 60 / section.bpm / 4;
    call(onChange, { from, to: section, time });
  }

  /**
   * Asks for a section. Looping states wait for the next bar line. From silence, and for IMMEDIATE_STATES, the next
   * update() starts it. The latest request wins, and asking for what already plays cancels a waiting one, so it is
   * safe to call this every frame. An unknown state is ignored.
   *
   * @param {string} state a MusicState
   * @param {{ theme?: string|null, bpm?: number, semitones?: number }} [options] defaults: STATE_DEFAULTS
   */
  function request(state, options) {
    const wanted = disposed ? null : sectionOf(state, options);
    if (wanted) pending = sameSection(wanted, section) ? null : wanted;
  }

  /** Hands out every step due before now + LOOKAHEAD_SEC. Call it every frame. */
  function update() {
    if (!ctx || !running() || !Number.isFinite(ctx.currentTime)) return;
    const now = ctx.currentTime;
    if (pending && (section === SILENT || IMMEDIATE_STATES.includes(pending.state))) {
      commit(now + START_LEAD_SEC, 0);
    }

    // After a sleeping tab or a long frame, drop what is late and go on where the tune would be by now.
    const late = now + LEAD_S - nextTime();
    if (section !== SILENT && late > 0) {
      const missed = Math.ceil(late / stepSec);
      position += missed;
      skipped += missed;
    }

    while (section !== SILENT && nextTime() < now + LOOKAHEAD_SEC) {
      if (pending && position % STEPS_PER_BAR === 0) {
        // A new tempo or key alone does not send the tune back to its first bar.
        commit(nextTime(), sameTune(section, pending) ? anchorBar + position / STEPS_PER_BAR : 0);
        if (section === SILENT) return;
      }
      const step = {
        ...section,
        bar: anchorBar + Math.floor(position / STEPS_PER_BAR),
        step: position % STEPS_PER_BAR,
        time: nextTime(),
        seconds: stepSec,
      };
      position += 1; // first, so that a throwing callback cannot repeat the step
      call(onStep, step);
    }
  }

  /** The same as request('silent'). To start again, request any other state. */
  function stop() {
    request('silent');
  }

  /**
   * @returns {{ state: string, theme: string|null, bpm: number, semitones: number, playing: boolean,
   *   pending: string|null, skipped: number, errors: number }}
   *   pending: the state that is waiting. skipped: steps dropped because they were late. errors: callbacks that threw
   */
  function getStats() {
    return { ...section, playing: section !== SILENT, pending: pending?.state ?? null, skipped, errors };
  }

  /** Stops for good, without an onChange. Later requests are ignored, so update() has nothing to do. */
  function dispose() {
    disposed = true;
    section = SILENT;
    pending = null;
  }

  return { request, update, stop, getStats, dispose };
}
