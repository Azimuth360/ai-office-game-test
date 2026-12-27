// FUSE RIOT audio engine and SFX. Built on the voice pool in voices.js and the blast in blast.js.
// No audio files are used: every sound is a short recipe of oscillators, filtered noise and envelopes.
import { BOMB, BOMB_MINI, ENUMS, TICK_RATE, deepFreeze } from '../contracts/constants.js';
import { EVENT_TYPES, MATCH_EVENT_TYPES } from '../contracts/events.js';
import {
  PRIORITY, createVoices, envelope, glide, noise, noiseSource, run, tone, track,
} from './voices.js';
import { blastPlan, playBlast, sizeOf } from './blast.js';
import { createMusic } from './music/index.js';

const MS = 0.001;
const FUSE_IDLE_S = 0.25;
const FUSE_STALL_S = 0.12;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clamp01 = (v) => clamp(v, 0, 1);
const semitones = (n) => Math.pow(2, n / 12);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const pos3 = (p) => Boolean(p) && finite(p.x) && finite(p.y) && finite(p.z);
const speedOf = (v) => (v ? Math.sqrt((v.x || 0) * (v.x || 0) + (v.y || 0) * (v.y || 0) + (v.z || 0) * (v.z || 0)) : 0);

// ---------------------------------------------------------------------------
// Mix graph numbers
// ---------------------------------------------------------------------------

/** Persisted audio settings key. */
export const AUDIO_STORAGE_KEY = 'fuse-riot.audio';

/** Bus mix and dynamics numbers. */
export const MIX = deepFreeze({
  sfx: 0.85,
  ui: 0.9,
  music: 0.55,
  compressor: { threshold: -12, knee: 6, ratio: 6, attack: 0.003, release: 0.08 },
  night: { threshold: -24, master: 0.7, ratio: 18, lift: 5 },
  // Same gain as sfx. The warn bus skips the compressor and its makeup gain, so recipe gains set the level.
  warn: 0.85,
  warnDuck: { sfx: -5, music: -8 },
  master: 1,
  muteRamp: 0.015,
});

/** Loudness classes, from loudest to quietest, with each class peak in dB relative to the top class. */
export const LEVELS = deepFreeze({
  blastMega: 0,
  warning: -3,
  blast: -4,
  action: -9,
  detail: -16,
});

/**
 * Output level of a steady SFX input after the compressor curve (without knee or makeup gain),
 * the night lift and master. Used by tests and balancing tools.
 * @param {number} db input level in dB
 * @param {boolean} on night mode
 * @returns {number} output level in dB
 */
export function nightLevel(db, on) {
  if (!finite(db)) return db;
  const lift = on ? MIX.night.lift : 0;
  const threshold = on ? MIX.night.threshold : MIX.compressor.threshold;
  const ratio = on ? MIX.night.ratio : MIX.compressor.ratio;
  const master = on ? MIX.night.master : MIX.master;
  const input = db + lift;
  const compressed = input <= threshold ? input : threshold + (input - threshold) / ratio;
  return compressed + 20 * Math.log10(master);
}

const NIGHT_LIFT_GAIN = Math.pow(10, MIX.night.lift / 20);

const DEFAULT_SETTINGS = Object.freeze({ musicVolume: 0.7, sfxVolume: 0.8, muted: false });

// Arena half widths in metres. The audio lane may import only contracts, so the numbers live here.
export const ARENA_HALF_WIDTHS = deepFreeze({
  graybox: 7.5,
  mossgear: 16.5,
  tidelock: 17.5,
  cinderkettle: 18.5,
  nullspire: 16.5,
  wickwell: 15,
  clockloft: 16,
});
const DEFAULT_HALF_WIDTH = 16;

/** Distance (metres) at which the listener is at full gain, and where it reaches the far floor. */
export const SPACE = deepFreeze({ near: 6, far: 38, farGain: 0.18, panAmount: 0.85, floor: 0.45 });

/** Events that intentionally make no sound. solid_changed duplicates the specific cover and bridge events. */
export const SILENT_EVENTS = deepFreeze(['input_consumed', 'solid_changed']);
const SILENT_SET = new Set(SILENT_EVENTS);

/** Names of event types that have a sound recipe. */
export const EVENT_SOUND_LIST = Object.freeze(EVENT_TYPES.filter((type) => !SILENT_SET.has(type)));

/**
 * Events that carry a gameplay warning and therefore play on the warning bus.
 * Kept in one place so recipes only describe the sound, not its routing.
 * @param {{type?: string, phase?: string, kind?: string}|null|undefined} event
 * @returns {boolean}
 */
export function isWarning(event) {
  if (!event || typeof event !== 'object') return false;
  switch (event.type) {
    case 'bridge_warned':
    case 'drop_warned':
    case 'mutator_warned':
      return true;
    case 'boss_changed':
      return event.phase === 'telegraph';
    case 'ring_changed':
      return event.phase === 'warn' || event.phase === 'final';
    case 'prop_primed':
      return event.kind === 'mine';
    default:
      return false;
  }
}

/** Sound class of each non-blast event type. */
const EVENT_CLASS = Object.freeze({
  footstep: 'detail',
  taunt: 'action',
  bomb_placed: 'action',
  bomb_grabbed: 'detail',
  bomb_pumped: 'action',
  bomb_thrown: 'action',
  bomb_kicked: 'action',
  bomb_bounced: 'detail',
  head_bonk: 'action',
  bomb_launched: 'action',
  player_knocked: 'action',
  chain_ended: 'action',
  overcharged: 'action',
  crate_cracked: 'detail',
  cover_cracked: 'action',
  cover_shattered: 'action',
  pillar_toppled: 'action',
  bridge_warned: 'warning',
  bridge_collapsed: 'action',
  bridge_restored: 'action',
  prop_primed: 'warning',
  prop_detonated: 'action',
  debris_hit: 'detail',
  perk_triggered: 'action',
  crate_broken: 'action',
  pickup_spawned: 'detail',
  pickup_taken: 'action',
  curse_changed: 'action',
  player_launched: 'action',
  player_stunned: 'action',
  player_hurt: 'action',
  player_ko: 'action',
  mutator_warned: 'warning',
  mutator_started: 'action',
  mutator_ended: 'action',
  drop_warned: 'warning',
  ring_changed: 'warning',
  boss_changed: 'warning',
  boss_hit: 'action',
  match_phase: 'action',
  round_end: 'action',
  match_end: 'action',
  objective_progress: 'detail',
  stage_cleared: 'action',
  seat_changed: 'detail',
});

/** @param {{variant?: string, tier?: number}|number} event */
function blastLevel(event) {
  if (typeof event === 'number') return event === 3 ? 'blastMega' : 'blast';
  if (!event || typeof event !== 'object') return 'blast';
  return sizeOf(event) === 3 ? 'blastMega' : 'blast';
}
blastLevel.toString = () => 'blast';

/**
 * Class of every event type in EVENT_SOUND_LIST. A blast's class is a small
 * resolver because Tier 3 is the only blastMega.
 */
export const EVENT_LEVEL = deepFreeze(Object.fromEntries(
  EVENT_SOUND_LIST.map((type) => [type, type === 'blast' ? blastLevel : (EVENT_CLASS[type] ?? 'action')]),
));

/**
 * One lookup table over EVENT_TYPES. Silent entries are null.
 * Once createAudio has been called, mapped entries are the live recipe functions.
 */
function dormantEvent() {}
export let EVENT_MAP = Object.freeze(Object.fromEntries(
  EVENT_TYPES.map((type) => [type, SILENT_SET.has(type) ? null : dormantEvent]),
));

/**
 * Distance attenuation: 1 up to 6 m, then straight down to 0.18 at 38 m.
 * @param {number} distance metres
 * @returns {number} linear gain
 */
export function distGainAt(distance) {
  if (!finite(distance) || distance <= SPACE.near) return 1;
  if (distance >= SPACE.far) return SPACE.farGain;
  const t = (distance - SPACE.near) / (SPACE.far - SPACE.near);
  return 1 + (SPACE.farGain - 1) * t;
}

/**
 * Pan from world X only, as a fraction of the arena half width.
 * @param {{x: number}} pos source position
 * @param {{x: number}} listener listener position
 * @param {number} halfWidth arena half width in metres
 * @returns {number} -0.85 to 0.85
 */
export function panAt(pos, listener, halfWidth = DEFAULT_HALF_WIDTH) {
  if (!pos3(pos) || !pos3(listener)) return 0;
  const width = finite(halfWidth) && halfWidth > 0 ? halfWidth : DEFAULT_HALF_WIDTH;
  const dx = pos.x - listener.x;
  return clamp(dx / width, -1, 1) * SPACE.panAmount;
}

/** Middle of the living, active players. */
export function listenerOf(state) {
  const players = Array.isArray(state?.players) ? state.players : [];
  let x = 0;
  let y = 0;
  let z = 0;
  let count = 0;
  for (const player of players) {
    if (!player || player.alive === false || player.active === false) continue;
    if (!pos3(player.pos)) continue;
    x += player.pos.x;
    y += player.pos.y;
    z += player.pos.z;
    count += 1;
  }
  return count > 0 ? { x: x / count, y: y / count, z: z / count } : { x: 0, y: 0, z: 0 };
}

function distanceBetween(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// ---------------------------------------------------------------------------
// Recipe tables. Four values, where present, mean Mini, Tier 1, Tier 2, Tier 3.
// Frequencies in Hz, lengths in ms, gains linear.
// ---------------------------------------------------------------------------

export const PLACE = deepFreeze({
  from: [340, 220, 165, 115],
  to: [160, 95, 68, 42],
  ms: [55, 75, 105, 150],
  gain: [0.71, 0.94, 1.16, 1.39],
  clickFrom: 2600,
  clickTo: 1800,
  clickGain: 0.27,
});

export const PUMP = deepFreeze({
  from: [240, 320, 480],
  to: [360, 540, 880],
  ms: 140,
  gain: [0.95, 1.05, 1.15],
  bell: [1318, 1975],
  bellGain: [0.22, 0.16],
});

export const GRAB = deepFreeze({
  from: 310,
  to: 620,
  ms: 70,
  gain: 0.45,
  mini: 1.25,
  tier3: 0.72,
});

export const THROW = deepFreeze({
  from: [2400, 1600, 1100, 720],
  to: [900, 520, 340, 190],
  ms: [110, 145, 185, 240],
  gain: [0.95, 1.1, 1.25, 1.4],
  q: 1.15,
});

export const KICK = deepFreeze({
  from: [240, 180, 145, 110],
  to: [90, 55, 44, 32],
  ms: 65,
  gain: [0.85, 0.95, 1.05, 1.15],
  hiss: 1500,
  hissMs: 20,
  hissGain: 0.2,
});

export const BOUNCE = deepFreeze({
  from: [360, 210, 150, 105],
  to: [175, 85, 58, 34],
  ms: [50, 75, 105, 145],
  gain: [0.82, 0.95, 1.1, 1.25],
  speedScale: 12,
  cooldown: 0.045,
  microBelow: 2,
  wallClick: 1900,
  crateKnock: 420,
});

export const HEAD_BONK = deepFreeze({
  from: 220,
  mid: 520,
  to: 310,
  ms: 160,
  gain: 1.25,
  semitonesPerHop: 2,
});

export const FUSE = deepFreeze({
  hz: [6800, 5400, 4600, 3800],
  gain: [0.14, 0.18, 0.22, 0.26],
  rise: 0.45,
  crackleTicks: 48,
  q: 1.4,
  crackleQ: 5,
});

const FUSE_CRACKLE = Object.freeze({
  rateFrom: 9, rateTo: 26, depthFrom: 0.2, depthTo: 0.45, level: 0.5,
});

export const COVER = deepFreeze({
  crackSnaps: 2,
  crackHz: 2200,
  shatterBursts: 4,
  shatterHz: [2600, 2200, 1800, 1400],
  shatterFrom: 110,
  shatterTo: 38,
});

export const BRIDGE = deepFreeze({
  warnHz: [1760, 2349],
  groanFrom: 78,
  groanTo: 62,
  warnTimes: 3,
  warnEveryMs: 650,
  warnSpanMs: 2000,
  collapseSnap: 1400,
  collapseKnocks: [240, 195, 150, 115],
  collapseNoiseFrom: 900,
  collapseNoiseTo: 140,
  scrapeFrom: 420,
  scrapeTo: 180,
  thudFrom: 95,
  thudTo: 35,
});

export const RING = deepFreeze({
  horn: [700, 1400],
  hornThrough: 1900,
  warnBlasts: 2,
  finalBlasts: 3,
  blastMs: 380,
  everyMs: 500,
  shrinkFrom: 1500,
  shrinkTo: 2100,
});

export const PROP = deepFreeze({
  barrel: { drumFrom: 185, drumTo: 55, seconds: 0.28 },
  crystal: { hz: [1568, 2093, 2637, 3136], seconds: 0.38, gain: 0.2 },
  mine: { beep: 1400, beepSeconds: 0.08, popFrom: 420, popTo: 120, popSeconds: 0.14, seconds: 0.26 },
});

const PICKUP_HZ = deepFreeze({
  bombUp: 660, fireUp: 740, speedUp: 880, heart: 520, kick: 600,
  remote: 1000, megaCore: 392, miniPack: 1100, hex: 300,
});

const PERK_HZ = deepFreeze({
  kettleGuard: [520, 660],
  lanternFlare: [880, 1320],
  lodestone: [440, 660],
  parasolDrift: [700, 980],
  quickFlick: [1200, 1600],
  demolitionCharge: [180, 120],
});

const SURFACE_HZ = deepFreeze({ floor: 900, wall: 1200, crate: 700, head: 1400, boss: 500 });

// ---------------------------------------------------------------------------
// Small sound-building helpers. Every node is tracked and connected to voice.input.
// ---------------------------------------------------------------------------

function sweep2(voice, {
  type = 'triangle', from, mid, to, delay = 0, seconds = 0.16, midAt = 0.45, gain, attack = 0.004,
}) {
  const at = voice.at + delay;
  const osc = track(voice, voice.ctx.createOscillator());
  osc.type = type;
  const f = osc.frequency;
  f.value = from;
  f.setValueAtTime(from, at);
  f.exponentialRampToValueAtTime(mid, at + seconds * midAt);
  f.exponentialRampToValueAtTime(to, at + seconds);
  const decay = track(voice, voice.ctx.createGain());
  envelope(decay.gain, at, seconds, gain, attack);
  run(voice, osc, at, at + seconds);
  osc.connect(decay);
  decay.connect(voice.input);
  return osc;
}

function hornBlast(voice, delay, seconds, gainScale = 1) {
  const lp1 = track(voice, voice.ctx.createBiquadFilter());
  lp1.type = 'lowpass';
  lp1.frequency.value = RING.hornThrough;
  tone(voice, {
    type: 'sawtooth', from: RING.horn[0], to: RING.horn[0], delay, seconds,
    gain: 0.8 * gainScale, attack: 0.003, through: [lp1],
  });
  const lp2 = track(voice, voice.ctx.createBiquadFilter());
  lp2.type = 'lowpass';
  lp2.frequency.value = RING.hornThrough;
  tone(voice, {
    type: 'sawtooth', from: RING.horn[1], to: RING.horn[1], delay, seconds,
    gain: 0.45 * gainScale, attack: 0.003, through: [lp2],
  });
}

function crack(voice, totalSeconds, loud = 1) {
  const snap = Math.min(0.035, totalSeconds * 0.45);
  for (let i = 0; i < COVER.crackSnaps; i++) {
    noise(voice, {
      filter: 'bandpass', from: COVER.crackHz, to: COVER.crackHz, q: 2.2,
      delay: i * 0.035, seconds: snap, gain: 0.34 * loud, attack: 0.001,
    });
  }
}

function shatter(voice, totalSeconds, lowFrom, lowTo) {
  const bursts = COVER.shatterBursts;
  const gap = Math.min(0.045, totalSeconds / (bursts + 3));
  for (let i = 0; i < bursts; i++) {
    noise(voice, {
      filter: 'bandpass', from: COVER.shatterHz[i] || COVER.shatterHz.at(-1),
      to: (COVER.shatterHz[i] || COVER.shatterHz.at(-1)) * 0.65, q: 1.4,
      delay: i * gap, seconds: Math.min(0.07, Math.max(0.025, totalSeconds - i * gap)),
      gain: 0.3, attack: 0.001,
    });
  }
  tone(voice, {
    type: 'sine', from: lowFrom, to: lowTo, seconds: totalSeconds,
    gain: 0.62, attack: 0.003,
  });
}

function characterSound(voice, charId, mode) {
  const hurt = mode === 'hurt';
  const taunt = mode === 'taunt';
  const ko = mode === 'ko';
  const total = hurt ? 0.18 : taunt ? 0.32 : 0.48;
  switch (charId) {
    case 'tuggs': {
      // Lid pop and a breath of steam.
      tone(voice, {
        type: 'sine', from: ko ? 230 : taunt ? 200 : 210, to: ko ? 80 : hurt ? 110 : 90,
        seconds: hurt ? 0.06 : 0.09, gain: hurt ? 0.98 : 0.55, attack: 0.001,
      });
      noise(voice, {
        filter: 'highpass', from: 3600, to: 2200, q: 0.7, delay: 0.02,
        seconds: total - 0.02, gain: hurt ? 0.32 : taunt ? 0.24 : 0.28, attack: 0.01,
      });
      if (taunt) {
        tone(voice, { type: 'triangle', from: 160, to: 90, delay: 0.13, seconds: 0.08, gain: 0.4, attack: 0.002 });
      }
      break;
    }
    case 'pipla': {
      // Glassy warble: bright sine tones that slide against one another.
      if (taunt) {
        tone(voice, { type: 'sine', from: 1047, to: 1319, seconds: 0.12, gain: 0.47, attack: 0.003 });
        tone(voice, { type: 'sine', from: 1319, to: 1568, delay: 0.09, seconds: 0.14, gain: 0.44, attack: 0.003 });
        tone(voice, { type: 'sine', from: 1568, to: 1245, delay: 0.18, seconds: 0.14, gain: 0.38, attack: 0.003 });
      } else if (ko) {
        tone(voice, { type: 'sine', from: 1568, to: 784, seconds: 0.22, gain: 0.38, attack: 0.004 });
        tone(voice, { type: 'sine', from: 2093, to: 1047, delay: 0.08, seconds: 0.25, gain: 0.28, attack: 0.004 });
        tone(voice, { type: 'triangle', from: 1245, to: 622, delay: 0.18, seconds: 0.26, gain: 0.22, attack: 0.004 });
      } else {
        const hurtScale = hurt ? 1.69 : 1;
        tone(voice, { type: 'sine', from: 1200, to: 1500, seconds: 0.09, gain: 0.34 * hurtScale, attack: 0.002 });
        tone(voice, { type: 'sine', from: 1600, to: 1100, delay: 0.04, seconds: 0.11, gain: 0.28 * hurtScale, attack: 0.002 });
        tone(voice, { type: 'triangle', from: 900, to: 1300, delay: 0.06, seconds: 0.1, gain: 0.15 * hurtScale, attack: 0.002 });
      }
      break;
    }
    case 'mox': {
      // Zap buzz: a low saw through a filter plus electrical crackle.
      const buzz = ko ? 0.3 : taunt ? 0.24 : 0.14;
      const lp = track(voice, voice.ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = 2200;
      tone(voice, {
        type: 'sawtooth', from: ko ? 160 : taunt ? 130 : 180, to: ko ? 45 : taunt ? 70 : 80,
        seconds: buzz, gain: hurt ? 0.9 : taunt ? 0.67 : 0.45, attack: 0.002, through: [lp],
      });
      noise(voice, {
        filter: 'bandpass', from: 2600, to: 1200, q: 2, seconds: Math.min(0.12, total),
        gain: hurt ? 0.4 : taunt ? 0.3 : 0.2, attack: 0.001,
      });
      if (taunt) {
        tone(voice, { type: 'square', from: 420, to: 180, delay: 0.12, seconds: 0.12, gain: 0.33, attack: 0.002 });
      }
      break;
    }
    case 'dob': {
      // Soft fwump, mostly low body with a slow attack.
      const dur = ko ? 0.34 : taunt ? 0.2 : 0.14;
      tone(voice, { type: 'sine', from: 130, to: 48, seconds: dur,
        gain: hurt ? 1.3 : taunt ? 0.79 : 0.55, attack: 0.025 });
      if (taunt) {
        tone(voice, { type: 'sine', from: 100, to: 42, delay: 0.16, seconds: 0.14, gain: 0.51, attack: 0.02 });
      }
      if (ko) {
        tone(voice, { type: 'sine', from: 90, to: 30, delay: 0.2, seconds: 0.26, gain: 0.4, attack: 0.03 });
      }
      break;
    }
    case 'fenn': {
      // Plucked spring: quick pitch bends with a second ring.
      if (ko) {
        sweep2(voice, { from: 520, mid: 760, to: 220, seconds: 0.2, gain: 0.4 });
        sweep2(voice, { from: 620, mid: 420, to: 160, delay: 0.16, seconds: 0.26, gain: 0.3 });
      } else if (taunt) {
        sweep2(voice, { from: 330, mid: 660, to: 420, seconds: 0.14, gain: 0.735 });
        sweep2(voice, { from: 440, mid: 880, to: 520, delay: 0.11, seconds: 0.18, gain: 0.56 });
      } else {
        sweep2(voice, { from: 320, mid: 640, to: 310, seconds: 0.15, gain: hurt ? 1.3 : 0.45 });
      }
      break;
    }
    case 'gildy':
    default: {
      // Clock tick-tock.
      const base = ko ? 1400 : taunt ? 2400 : 2200;
      const tick = (delay, hz, gain) => tone(voice, {
        type: 'square', from: hz, to: hz, delay, seconds: 0.018, gain, attack: 0.0005,
      });
      tick(0, base, hurt ? 0.72 : 0.3);
      tick(ko ? 0.16 : 0.07, base * 0.72, hurt ? 0.58 : 0.24);
      if (taunt) {
        tick(0.14, base, 0.26);
        tick(0.21, base * 0.72, 0.2);
      }
      if (ko) {
        tick(0.28, base * 0.55, 0.22);
        tick(0.38, base * 0.42, 0.16);
      }
      break;
    }
  }
}

function fuseHz(size, ticks) {
  const idx = clamp(Math.floor(finite(size) ? size : 0), 0, FUSE.hz.length - 1);
  const base = FUSE.hz[idx];
  const maxTicks = idx === 0 ? BOMB_MINI.fuseTicks : BOMB.fuseTicks;
  const remaining = finite(ticks) ? ticks : maxTicks;
  const progress = clamp01(1 - remaining / maxTicks);
  // The pitch rises 45% over the fuse; the last 48 ticks also open the filter's resonance.
  return base * (1 + FUSE.rise * progress);
}

function fuseQ(ticks) {
  if (!finite(ticks) || ticks > FUSE.crackleTicks) return FUSE.q;
  return FUSE.q + FUSE.crackleQ * clamp01(1 - ticks / FUSE.crackleTicks);
}

function fuseCrackleProgress(ticks) {
  const remaining = finite(ticks) ? ticks : FUSE.crackleTicks;
  return clamp01(1 - remaining / FUSE.crackleTicks);
}

function fuseCrackleRate(ticks) {
  const t = fuseCrackleProgress(ticks);
  return FUSE_CRACKLE.rateFrom + (FUSE_CRACKLE.rateTo - FUSE_CRACKLE.rateFrom) * t;
}

function fuseCrackleDepth(ticks) {
  if (!finite(ticks) || ticks > FUSE.crackleTicks) return 0;
  const t = fuseCrackleProgress(ticks);
  return FUSE_CRACKLE.depthFrom + (FUSE_CRACKLE.depthTo - FUSE_CRACKLE.depthFrom) * t;
}

function connectModulation(source, param, fallback) {
  try {
    source.connect(param);
  } catch {
    // Minimal test contexts model nodes but not AudioParam inputs; keep the modulation graph connected.
    try {
      source.connect(fallback);
    } catch {
      // ignore
    }
  }
}

function buildFuse(voice, fuse) {
  const filter = track(voice, voice.ctx.createBiquadFilter());
  filter.type = 'bandpass';
  filter.frequency.value = fuseHz(fuse.size, fuse.ticks);
  filter.Q.value = fuseQ(fuse.ticks);
  const crackleGain = track(voice, voice.ctx.createGain());
  crackleGain.gain.value = FUSE_CRACKLE.level;
  noiseSource(voice).connect(filter);
  filter.connect(crackleGain);
  crackleGain.connect(voice.input);

  const lfo = voice.ctx.createOscillator();
  lfo.type = 'square';
  lfo.frequency.value = fuseCrackleRate(fuse.ticks);
  run(voice, lfo);
  const lfoGain = track(voice, voice.ctx.createGain());
  lfoGain.gain.value = fuseCrackleDepth(fuse.ticks);
  lfo.connect(lfoGain);
  connectModulation(lfoGain, crackleGain.gain, crackleGain);

  return (item, when) => {
    glide(filter.frequency, fuseHz(item.size, item.ticks), when);
    glide(filter.Q, fuseQ(item.ticks), when);
    glide(lfo.frequency, fuseCrackleRate(item.ticks), when);
    glide(lfoGain.gain, fuseCrackleDepth(item.ticks), when);
  };
}

function sizeIndex(value) {
  if (!finite(value)) return 1;
  return clamp(Math.floor(value), 0, 3);
}

// ---------------------------------------------------------------------------
// Recipes: event handlers. Each handler picks priority, length and spatial placement.
// ---------------------------------------------------------------------------

/**
 * Creates the AudioSystem.
 * @param {{contextFactory?: () => (BaseAudioContext|null|Promise<BaseAudioContext|null>), storage?: Storage|null}} [options]
 * @returns {import('../contracts/interfaces.js').AudioSystem}
 */
export function createAudio(options = {}) {
  const { contextFactory, storage } = options ?? {};
  const settings = loadSettings(storage);
  let disposed = false;
  let musicState = 'silent';
  let lastState = null;
  let currentListener = { x: 0, y: 0, z: 0 };
  let arenaId = 'graybox';
  let lastRound = null;
  let lastSyncState = null;
  let lastSyncTick;
  let lastFuseKey = null;
  let lastHandleEventsAt = null;
  let fusesStale = false;
  let lastTickSeen;
  let lastTickChangeAt = null;
  let tickStalled = false;
  let suppressedFuseKey = null;
  let realCtx = null;
  let graph = null;
  let music = null;
  let factoryPromise = null;
  const closedContexts = new WeakSet();
  const silentStart = Date.now() / 1000;
  const silentNow = () => (lastState && finite(lastState.tick)
    ? lastState.tick / TICK_RATE
    : Date.now() / 1000 - silentStart);
  let voices = createVoices({ now: silentNow });
  const lastBounce = new Map();

  // Music ducking: overlapping ducks take the deepest level, never the sum.
  const musicDuck = { items: [], target: 1, release: 0.1 };
  const sfxDuck = { items: [], target: 1, release: 0.1 };
  const lastWarnAt = new Map();
  const warnVoices = new Set();

  function currentTime() {
    if (realCtx) return realCtx.currentTime;
    if (lastState && finite(lastState.tick)) return lastState.tick / TICK_RATE;
    return silentNow();
  }

  function halfWidth() {
    return ARENA_HALF_WIDTHS[arenaId] ?? DEFAULT_HALF_WIDTH;
  }

  function eventSize(event, state) {
    if (event && (event.variant !== undefined || event.tier !== undefined)) {
      return sizeIndex(sizeOf(event));
    }
    if (event && Number.isInteger(event.bombId) && Array.isArray(state?.bombs)) {
      const bomb = state.bombs.find((item) => item && item.id === event.bombId);
      if (bomb) return sizeIndex(sizeOf(bomb));
    }
    return 1;
  }

  function eventPos(event, state) {
    if (pos3(event?.pos)) return event.pos;
    if (pos3(event?.targetPos)) return event.targetPos;
    if (!event || !state) return null;
    if (Number.isInteger(event.playerId) && pos3(state.players?.[event.playerId]?.pos)) {
      return state.players[event.playerId].pos;
    }
    if (Number.isInteger(event.bombId) && Array.isArray(state.bombs)) {
      const bomb = state.bombs.find((item) => item && item.id === event.bombId);
      if (pos3(bomb?.pos)) return bomb.pos;
    }
    if (Number.isInteger(event.propId) && Array.isArray(state.props)) {
      const prop = state.props.find((item) => item && item.id === event.propId);
      if (pos3(prop?.pos)) return prop.pos;
    }
    if (Number.isInteger(event.ownerId) && pos3(state.players?.[event.ownerId]?.pos)) {
      return state.players[event.ownerId].pos;
    }
    if (Number.isInteger(event.byId) && pos3(state.players?.[event.byId]?.pos)) {
      return state.players[event.byId].pos;
    }
    if (pos3(state.boss?.pos)) return state.boss.pos;
    return null;
  }

  function floorFor(event, state) {
    if (!event) return 0;
    if (event.type === 'bridge_collapsed' || event.type === 'bridge_warned') return SPACE.floor;
    if (event.type === 'boss_changed') return SPACE.floor;
    if (event.type === 'ring_changed' && (event.phase === 'warn' || event.phase === 'final')) return SPACE.floor;
    if (event.type === 'drop_warned') return SPACE.floor;
    return eventSize(event, state) === 3 ? SPACE.floor : 0;
  }

  function spatial(event, state) {
    const pos = eventPos(event, state);
    if (!pos) return { pan: 0, distGain: 1, distance: 0 };
    const distance = distanceBetween(pos, currentListener);
    const dist = Math.max(distGainAt(distance), floorFor(event, state));
    return { pan: panAt(pos, currentListener, halfWidth()), distGain: dist, distance };
  }

  function playSfx(event, { priority, seconds, build }) {
    if (disposed) return null;
    const warning = isWarning(event);
    const onWarnBus = warning && Boolean(graph?.warn);
    if (onWarnBus) {
      const now = currentTime();
      const previous = lastWarnAt.get(event.type);
      if (previous !== undefined && now - previous < 0.06 - 1e-9) return null;
      for (const voice of warnVoices) {
        if (!voice || !(voice.until > now)) warnVoices.delete(voice);
      }
      if (warnVoices.size >= 3) return null;
    }
    const where = spatial(event, lastState);
    const spec = {
      priority: warning ? PRIORITY.critical : priority,
      seconds,
      gain: where.distGain,
      pan: where.pan,
      build: (voice) => build(voice, event, lastState),
    };
    if (onWarnBus) spec.output = graph.warn;
    const voice = voices.play(spec);
    if (onWarnBus && voice) {
      const now = currentTime();
      warnVoices.add(voice);
      lastWarnAt.set(event.type, now);
      // Popcorn Rain warns about a drop every 45 ticks. Ducking for each one would make the whole mix pump.
      if (event.type !== 'drop_warned') {
        addDuck({ db: MIX.warnDuck.sfx, attack: 0.01, release: 0.18 }, seconds, sfxDuck);
        addDuck({ db: MIX.warnDuck.music, attack: 0.01, release: 0.18 }, seconds, musicDuck);
      }
    }
    return voice;
  }

  function playUi({ priority, seconds, build }) {
    if (disposed) return null;
    const spec = {
      priority,
      seconds,
      gain: 1,
      pan: 0,
      build: (voice) => build(voice),
    };
    if (graph?.ui) spec.output = graph.ui;
    return voices.play(spec);
  }

  function playerChar(event, state) {
    const id = event?.playerId;
    const charId = state?.players?.[id]?.charId;
    return ENUMS.CharId.includes(charId) ? charId : 'tuggs';
  }

  function addDuck(duck, holdSeconds, channel = musicDuck) {
    if (!graph || disposed || !duck || !finite(duck.db)) return;
    const now = realCtx.currentTime;
    const level = Math.pow(10, duck.db / 20);
    const until = now + Math.max(0.06, finite(holdSeconds) ? holdSeconds : 0.06);
    channel.items.push({
      level,
      until,
      attack: Math.max(0.0005, finite(duck.attack) ? duck.attack : 0.005),
      release: Math.max(0.0005, finite(duck.release) ? duck.release : 0.1),
    });
    scheduleDuck(now, channel);
  }

  function scheduleDuck(now, channel = musicDuck) {
    if (!graph) return;
    const param = channel === sfxDuck ? graph.sfxDuck.gain : graph.duck.gain;
    let releaseFor = channel.release;
    const remaining = [];
    for (const item of channel.items) {
      if (item.until + item.release <= now) continue;
      if (item.until <= now) releaseFor = Math.max(releaseFor, item.release);
      remaining.push(item);
    }
    channel.items = remaining;
    let deepest = null;
    for (const item of channel.items) {
      if (item.until > now && (!deepest || item.level < deepest.level)) deepest = item;
    }
    const desired = deepest ? deepest.level : 1;
    if (desired < channel.target - 1e-9) {
      glide(param, desired, now, Math.max(0.0005, deepest.attack / 7));
      channel.target = desired;
      channel.release = deepest.release;
    } else if (desired > channel.target + 1e-9) {
      const allDone = channel.items.every((item) => item.until + item.release <= now);
      if (allDone) param.value = desired;
      else glide(param, desired, now, Math.max(0.0005, releaseFor / 7));
      channel.target = desired;
    }
  }

  function scheduleDucks(now) {
    scheduleDuck(now, musicDuck);
    scheduleDuck(now, sfxDuck);
  }

  function resetForRound() {
    voices.reset();
    lastBounce.clear();
    lastWarnAt.clear();
    warnVoices.clear();
    for (const channel of [musicDuck, sfxDuck]) {
      channel.items = [];
      channel.target = 1;
      channel.release = 0.1;
    }
    if (graph) {
      try {
        graph.duck.gain.value = 1;
        graph.sfxDuck.gain.value = 1;
      } catch {
        // A reset must never break the round.
      }
    }
  }

  function syncFuses(state) {
    if (disposed) return;
    const effective = state ?? lastState;
    if (!effective) {
      voices.setFuses([], buildFuse);
      lastSyncState = null;
      lastSyncTick = undefined;
      lastFuseKey = fuseKeyOf(null);
      return;
    }
    if (effective !== lastState || !lastState) lastState = effective;
    if (suppressedFuseKey !== null) {
      if (fuseKeyOf(effective) === suppressedFuseKey) {
        lastSyncState = effective;
        lastSyncTick = effective.tick;
        lastFuseKey = suppressedFuseKey;
        return;
      }
      suppressedFuseKey = null;
    }
    lastSyncState = effective;
    lastSyncTick = effective.tick;
    lastFuseKey = fuseKeyOf(effective);
    const listener = listenerOf(effective);
    const width = halfWidth();
    const wanted = [];
    const bombs = Array.isArray(effective.bombs) ? effective.bombs : [];
    for (const bomb of bombs) {
      if (!bomb || bomb.phase === 'carried') continue;
      const ticks = finite(bomb.fuseTicks) ? bomb.fuseTicks : 0;
      if (ticks <= 0) continue;
      const size = sizeIndex(sizeOf(bomb));
      const pos = pos3(bomb.pos) ? bomb.pos : null;
      const distance = pos ? distanceBetween(pos, listener) : 0;
      const spatialGain = Math.max(distGainAt(distance), size === 3 ? SPACE.floor : 0);
      wanted.push({
        id: bomb.id,
        ticks,
        size,
        distance,
        gain: FUSE.gain[size] * spatialGain,
        pan: pos ? panAt(pos, listener, width) : 0,
      });
    }
    voices.setFuses(wanted, buildFuse);
  }

  function fuseKeyOf(state) {
    const bombs = Array.isArray(state?.bombs) ? state.bombs : [];
    let key = '';
    for (const bomb of bombs) {
      if (!bomb || bomb.phase === 'carried') continue;
      if (!(finite(bomb.fuseTicks) && bomb.fuseTicks > 0)) continue;
      const p = pos3(bomb.pos) ? bomb.pos : null;
      key += `${bomb.id}:${bomb.fuseTicks}:${bomb.variant}:${bomb.tier}:${p ? `${p.x},${p.y},${p.z}` : ''};`;
    }
    return key;
  }

  /**
   * Tracks tick time. A held tick is a hitstop at first, then an online stall once it lasts long enough;
   * the fuse loops fade out and stay out until the tick moves again.
   * @param {object|null} state
   * @param {number} now audio seconds
   */
  function noteTick(state, now) {
    if (!state || !finite(state.tick)) return;
    if (state.tick !== lastTickSeen) {
      lastTickSeen = state.tick;
      lastTickChangeAt = now;
      tickStalled = false;
      return;
    }
    if (!tickStalled && lastTickChangeAt !== null && now - lastTickChangeAt >= FUSE_STALL_S) {
      tickStalled = true;
      if (!disposed) {
        try {
          voices.setFuses([], buildFuse);
        } catch {
          // A stall must never break the game loop.
        }
        lastSyncState = state;
        lastSyncTick = state.tick;
        lastFuseKey = fuseKeyOf(state);
      }
    }
  }

  // ---- Event map. Every EVENT_TYPES entry is either in sounds or in SILENT_EVENTS. ----

  function handleBlast(event) {
    const plan = blastPlan(event);
    const where = spatial(event, lastState);
    const distGain = Math.max(where.distGain, plan.minDistGain, floorFor(event, lastState));
    playBlast(voices, plan, { pan: where.pan, distGain });
    // The music ducks even when the voice lost the pool or the context is suspended.
    addDuck(plan.duck, plan.seconds);
  }

  /** @type {Record<string, (event: object) => void>} */
  const sounds = {
    footstep(event) {
      playSfx(event, {
        priority: PRIORITY.micro,
        seconds: 0.07,
        build(voice) {
          noise(voice, { filter: 'lowpass', from: 520, to: 180, q: 0.8, seconds: 0.06, gain: 0.55, attack: 0.001 });
        },
      });
    },

    taunt(event) {
      const charId = playerChar(event, lastState);
      playSfx(event, {
        priority: PRIORITY.low,
        seconds: 0.32,
        build(voice) {
          characterSound(voice, charId, 'taunt');
        },
      });
    },

    bomb_placed(event) {
      const size = eventSize(event, lastState);
      const seconds = PLACE.ms[size] * MS;
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds,
        build(voice) {
          tone(voice, {
            type: 'sine', from: PLACE.from[size], to: PLACE.to[size],
            seconds, gain: PLACE.gain[size], attack: 0.002,
          });
          noise(voice, {
            filter: 'bandpass', from: PLACE.clickFrom, to: PLACE.clickTo, q: 0.8,
            seconds: Math.min(0.014, seconds), gain: PLACE.clickGain, attack: 0.0005,
          });
        },
      });
    },

    bomb_grabbed(event) {
      const size = eventSize(event, lastState);
      const pitch = size === 0 ? GRAB.mini : size === 3 ? GRAB.tier3 : 1;
      const seconds = GRAB.ms * MS;
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds,
        build(voice) {
          tone(voice, {
            type: 'triangle', from: GRAB.from * pitch, to: GRAB.to * pitch,
            seconds, gain: GRAB.gain, attack: 0.002,
          });
        },
      });
    },

    bomb_pumped(event) {
      const tier = clamp(Number.isInteger(event.tier) ? event.tier : 1, 1, 3);
      const idx = tier - 1;
      const seconds = PUMP.ms * MS;
      playSfx(event, {
        priority: PRIORITY.low,
        seconds,
        build(voice) {
          tone(voice, {
            type: 'triangle', from: PUMP.from[idx], to: PUMP.to[idx],
            seconds, gain: PUMP.gain[idx], attack: 0.002,
          });
          if (tier === 3) {
            for (let i = 0; i < PUMP.bell.length; i++) {
              tone(voice, {
                type: 'sine', from: PUMP.bell[i], to: PUMP.bell[i],
                seconds: Math.min(0.12, seconds), gain: PUMP.bellGain[i], attack: 0.002,
              });
            }
          }
        },
      });
    },

    bomb_thrown(event) {
      const size = eventSize(event, lastState);
      const seconds = THROW.ms[size] * MS;
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds,
        build(voice) {
          noise(voice, {
            filter: 'bandpass', from: THROW.from[size], to: THROW.to[size], q: THROW.q,
            seconds, gain: THROW.gain[size], attack: 0.004,
          });
        },
      });
    },

    bomb_kicked(event) {
      const size = eventSize(event, lastState);
      const seconds = KICK.ms * MS;
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds,
        build(voice) {
          tone(voice, {
            type: 'sine', from: KICK.from[size], to: KICK.to[size],
            seconds, gain: KICK.gain[size], attack: 0.002,
          });
          noise(voice, {
            filter: 'highpass', from: KICK.hiss, to: KICK.hiss, q: 0.7,
            seconds: KICK.hissMs * MS, gain: KICK.hissGain, attack: 0.001,
          });
        },
      });
    },

    bomb_bounced(event) {
      const size = eventSize(event, lastState);
      const speed = finite(event.speed) ? event.speed : 0;
      const key = event.bombId ?? -1;
      const now = currentTime();
      const previous = lastBounce.get(key);
      if (previous !== undefined && now - previous < BOUNCE.cooldown - 1e-9) return;
      lastBounce.set(key, now);
      const seconds = BOUNCE.ms[size] * MS;
      const gain = BOUNCE.gain[size] * Math.max(0, speed / BOUNCE.speedScale);
      playSfx(event, {
        priority: speed < BOUNCE.microBelow ? PRIORITY.micro : PRIORITY.low,
        seconds,
        build(voice) {
          tone(voice, {
            type: 'sine', from: BOUNCE.from[size], to: BOUNCE.to[size],
            seconds, gain, attack: 0.001,
          });
          if (event.surface === 'wall') {
            noise(voice, {
              filter: 'bandpass', from: BOUNCE.wallClick, to: BOUNCE.wallClick, q: 2.4,
              seconds: Math.min(0.018, seconds), gain: 0.2, attack: 0.0005,
            });
          } else if (event.surface === 'crate') {
            tone(voice, {
              type: 'triangle', from: BOUNCE.crateKnock, to: BOUNCE.crateKnock * 0.62,
              seconds: Math.min(0.04, seconds), gain: 0.22, attack: 0.001,
            });
          }
        },
      });
    },

    head_bonk(event) {
      const hops = finite(event.hops) ? event.hops : 0;
      const pitch = semitones(HEAD_BONK.semitonesPerHop * hops);
      const seconds = HEAD_BONK.ms * MS;
      playSfx(event, {
        priority: PRIORITY.high,
        seconds,
        build(voice) {
          sweep2(voice, {
            type: 'triangle', from: HEAD_BONK.from * pitch, mid: HEAD_BONK.mid * pitch,
            to: HEAD_BONK.to * pitch, seconds, gain: HEAD_BONK.gain, attack: 0.004,
          });
        },
      });
    },

    blast: handleBlast,

    bomb_launched(event) {
      const speed = speedOf(event.vel);
      const scale = clamp(0.45 + speed / 24, 0.4, 1.25);
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds: 0.18,
        build(voice) {
          noise(voice, {
            filter: 'bandpass', from: 320, to: 1450, q: 1.1,
            seconds: 0.18, gain: 0.82 * scale, attack: 0.003,
          });
          tone(voice, {
            type: 'sine', from: 150, to: 70, seconds: 0.08, gain: 0.86 * scale, attack: 0.002,
          });
        },
      });
    },

    player_knocked(event) {
      const speed = speedOf(event.vel);
      const scale = clamp(0.55 + speed / 20, 0.5, 1.2);
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.16,
        build(voice) {
          noise(voice, {
            filter: 'bandpass', from: 520, to: 1600, q: 1,
            seconds: 0.12, gain: 0.68 * scale, attack: 0.003,
          });
          tone(voice, {
            type: 'sine', from: 150, to: 55, delay: 0.02, seconds: 0.1,
            gain: 0.95 * scale, attack: 0.002,
          });
        },
      });
    },

    chain_ended(event) {
      if (!(finite(event.count) && event.count >= 3)) return;
      const notes = event.count >= 5 ? [392, 493.88, 587.33, 783.99] : [392, 493.88, 587.33];
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.32,
        build(voice) {
          for (const hz of notes) {
            tone(voice, { type: 'sine', from: hz, to: hz, seconds: 0.32, gain: 0.23, attack: 0.006 });
            tone(voice, { type: 'triangle', from: hz, to: hz, seconds: 0.32, gain: 0.1, attack: 0.006 });
          }
        },
      });
    },

    overcharged(event) {
      const notes = [660, 880, 1320];
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.34,
        build(voice) {
          notes.forEach((hz, i) => {
            tone(voice, {
              type: 'triangle', from: hz, to: hz * 1.03, delay: i * 0.07,
              seconds: 0.18, gain: 0.42, attack: 0.003,
            });
          });
        },
      });
    },

    crate_cracked(event) {
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds: 0.09,
        build(voice) {
          crack(voice, 0.09, 0.88);
        },
      });
    },

    cover_cracked(event) {
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds: 0.1,
        build(voice) {
          crack(voice, 0.1, 1.9);
        },
      });
    },

    cover_shattered(event) {
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.34,
        build(voice) {
          shatter(voice, 0.34, COVER.shatterFrom, COVER.shatterTo);
        },
      });
    },

    pillar_toppled(event) {
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.42,
        build(voice) {
          noise(voice, {
            filter: 'bandpass', from: BRIDGE.scrapeFrom, to: BRIDGE.scrapeTo, q: 1.2,
            seconds: 0.22, gain: 0.42, attack: 0.01,
          });
          tone(voice, {
            type: 'sine', from: BRIDGE.thudFrom, to: BRIDGE.thudTo, delay: 0.2,
            seconds: 0.2, gain: 0.68, attack: 0.003,
          });
        },
      });
    },

    bridge_warned(event) {
      playSfx(event, {
        priority: PRIORITY.critical,
        seconds: BRIDGE.warnSpanMs * MS,
        build(voice) {
          for (let i = 0; i < BRIDGE.warnTimes; i++) {
            const delay = i * BRIDGE.warnEveryMs * MS;
            tone(voice, {
              type: 'sawtooth', from: BRIDGE.groanFrom, to: BRIDGE.groanTo, delay,
              seconds: 0.42, gain: 0.64, attack: 0.01,
            });
            tone(voice, {
              type: 'sine', from: BRIDGE.warnHz[0], to: BRIDGE.warnHz[0], delay: delay + 0.02,
              seconds: 0.18, gain: 0.3, attack: 0.003,
            });
            tone(voice, {
              type: 'sine', from: BRIDGE.warnHz[1], to: BRIDGE.warnHz[1], delay: delay + 0.12,
              seconds: 0.18, gain: 0.22, attack: 0.003,
            });
          }
        },
      });
    },

    bridge_collapsed(event) {
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.85,
        build(voice) {
          noise(voice, {
            filter: 'bandpass', from: BRIDGE.collapseSnap, to: BRIDGE.collapseSnap, q: 3,
            seconds: 0.04, gain: 0.28, attack: 0.0005,
          });
          const delays = [0.06, 0.15, 0.25, 0.37];
          BRIDGE.collapseKnocks.forEach((hz, i) => {
            tone(voice, {
              type: 'triangle', from: hz, to: hz * 0.82, delay: delays[i],
              seconds: 0.09, gain: 0.2, attack: 0.002,
            });
          });
          noise(voice, {
            filter: 'lowpass', from: BRIDGE.collapseNoiseFrom, to: BRIDGE.collapseNoiseTo, q: 0.8,
            delay: 0.02, seconds: 0.55, gain: 0.31, attack: 0.01,
          });
        },
      });
    },

    bridge_restored(event) {
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds: 0.4,
        build(voice) {
          tone(voice, { type: 'triangle', from: 300, to: 720, seconds: 0.3, gain: 0.5, attack: 0.01 });
          noise(voice, {
            filter: 'bandpass', from: 600, to: 1500, q: 1,
            seconds: 0.25, gain: 0.22, attack: 0.01,
          });
        },
      });
    },

    prop_primed(event) {
      const kind = event.kind;
      if (kind === 'barrel') {
        playSfx(event, {
          priority: PRIORITY.medium,
          seconds: 0.16,
          build(voice) {
            tone(voice, { type: 'triangle', from: 170, to: 110, seconds: 0.12, gain: 1.2, attack: 0.002 });
            noise(voice, {
              filter: 'bandpass', from: 3000, to: 1800, q: 1,
              seconds: 0.1, gain: 0.5, attack: 0.002,
            });
          },
        });
      } else if (kind === 'crystal') {
        playSfx(event, {
          priority: PRIORITY.medium,
          seconds: 0.2,
          build(voice) {
            tone(voice, { type: 'sine', from: 1568, to: 1568, seconds: 0.18, gain: 0.45, attack: 0.003 });
            tone(voice, { type: 'sine', from: 2093, to: 2093, seconds: 0.18, gain: 0.31, attack: 0.003 });
          },
        });
      } else {
        playSfx(event, {
          priority: PRIORITY.high,
          seconds: 0.18,
          build(voice) {
            tone(voice, { type: 'square', from: 1400, to: 1400, seconds: 0.06, gain: 0.59, attack: 0.001 });
            tone(voice, {
              type: 'square', from: 1400, to: 1400, delay: 0.09, seconds: 0.06, gain: 0.52, attack: 0.001,
            });
          },
        });
      }
    },

    prop_detonated(event) {
      if (event.kind === 'barrel') {
        playSfx(event, {
          priority: PRIORITY.high,
          seconds: PROP.barrel.seconds,
          build(voice) {
            tone(voice, {
              type: 'triangle', from: PROP.barrel.drumFrom, to: PROP.barrel.drumTo,
              seconds: 0.24, gain: 0.9, attack: 0.002,
            });
          },
        });
      } else if (event.kind === 'crystal') {
        playSfx(event, {
          priority: PRIORITY.high,
          seconds: PROP.crystal.seconds,
          build(voice) {
            for (const hz of PROP.crystal.hz) {
              tone(voice, {
                type: 'sine', from: hz, to: hz, seconds: PROP.crystal.seconds,
                gain: PROP.crystal.gain, attack: 0.004,
              });
            }
          },
        });
      } else {
        playSfx(event, {
          priority: PRIORITY.high,
          seconds: PROP.mine.seconds,
          build(voice) {
            tone(voice, {
              type: 'square', from: PROP.mine.beep, to: PROP.mine.beep,
              seconds: PROP.mine.beepSeconds, gain: 0.3, attack: 0.001,
            });
            noise(voice, {
              filter: 'bandpass', from: PROP.mine.popFrom, to: PROP.mine.popTo, q: 1.3,
              delay: 0.1, seconds: PROP.mine.popSeconds, gain: 0.45, attack: 0.002,
            });
            tone(voice, {
              type: 'triangle', from: PROP.mine.popFrom, to: PROP.mine.popTo,
              delay: 0.1, seconds: PROP.mine.popSeconds, gain: 0.35, attack: 0.002,
            });
          },
        });
      }
    },

    debris_hit(event) {
      const speed = finite(event.speed) ? event.speed : 0;
      const gain = clamp(0.25 + speed * 0.06, 0.41, 0.8);
      playSfx(event, {
        priority: PRIORITY.micro,
        seconds: 0.05,
        build(voice) {
          noise(voice, {
            filter: 'bandpass', from: 1800, to: 700, q: 2,
            seconds: 0.045, gain, attack: 0.001,
          });
        },
      });
    },

    perk_triggered(event) {
      const pair = PERK_HZ[event.perkId] || [520, 660];
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.24,
        build(voice) {
          tone(voice, {
            type: 'triangle', from: pair[0], to: pair[0], seconds: 0.12, gain: 0.67, attack: 0.003,
          });
          tone(voice, {
            type: 'triangle', from: pair[1], to: pair[1], delay: 0.08,
            seconds: 0.14, gain: 0.58, attack: 0.003,
          });
        },
      });
    },

    crate_broken(event) {
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.32,
        build(voice) {
          shatter(voice, 0.3, COVER.shatterFrom, COVER.shatterTo);
        },
      });
    },

    pickup_spawned(event) {
      const hz = PICKUP_HZ[event.kind] || 660;
      playSfx(event, {
        priority: PRIORITY.low,
        seconds: 0.16,
        build(voice) {
          tone(voice, {
            type: 'sine', from: hz * 0.75, to: hz * 1.25, seconds: 0.14, gain: 0.4, attack: 0.004,
          });
          tone(voice, {
            type: 'triangle', from: hz, to: hz, seconds: 0.14, gain: 0.18, attack: 0.004,
          });
        },
      });
    },

    pickup_taken(event) {
      const hz = PICKUP_HZ[event.kind] || 660;
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds: 0.22,
        build(voice) {
          tone(voice, { type: 'sine', from: hz, to: hz * 1.5, seconds: 0.12, gain: 0.48, attack: 0.003 });
          tone(voice, {
            type: 'sine', from: hz * 1.5, to: hz * 1.5, delay: 0.07,
            seconds: 0.14, gain: 0.41, attack: 0.003,
          });
        },
      });
    },

    curse_changed(event) {
      const active = event.kind !== null && event.kind !== undefined;
      playSfx(event, {
        priority: active ? PRIORITY.high : PRIORITY.medium,
        seconds: active ? 0.34 : 0.28,
        build(voice) {
          if (active) {
            tone(voice, {
              type: 'sawtooth', from: 220, to: 90, seconds: 0.3, gain: 0.5, attack: 0.02,
            });
            tone(voice, {
              type: 'triangle', from: 233, to: 95, seconds: 0.3, gain: 0.28, attack: 0.02,
            });
          } else {
            tone(voice, { type: 'sine', from: 330, to: 660, seconds: 0.24, gain: 0.42, attack: 0.005 });
            tone(voice, {
              type: 'triangle', from: 660, to: 990, delay: 0.06, seconds: 0.2, gain: 0.28, attack: 0.005,
            });
          }
        },
      });
    },

    player_launched(event) {
      const base = SURFACE_HZ[event.surface] || 900;
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.2,
        build(voice) {
          noise(voice, {
            filter: 'bandpass', from: base * 0.6, to: base * 2, q: 1,
            seconds: 0.18, gain: 0.66, attack: 0.004,
          });
          tone(voice, {
            type: 'sine', from: base * 0.22, to: base * 0.1, seconds: 0.1, gain: 0.66, attack: 0.002,
          });
        },
      });
    },

    player_stunned(event) {
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds: 0.36,
        build(voice) {
          tone(voice, { type: 'triangle', from: 620, to: 420, seconds: 0.16, gain: 0.69, attack: 0.004 });
          tone(voice, {
            type: 'triangle', from: 440, to: 520, delay: 0.17, seconds: 0.18, gain: 0.61, attack: 0.004,
          });
        },
      });
    },

    player_hurt(event) {
      const charId = playerChar(event, lastState);
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.18,
        build(voice) {
          characterSound(voice, charId, 'hurt');
        },
      });
    },

    player_ko(event) {
      const charId = playerChar(event, lastState);
      playSfx(event, {
        priority: PRIORITY.critical,
        seconds: 0.48,
        build(voice) {
          characterSound(voice, charId, 'ko');
          tone(voice, { type: 'sine', from: 120, to: 48, seconds: 0.35, gain: 0.32, attack: 0.004 });
        },
      });
    },

    mutator_warned(event) {
      const base = 620 + ((event.mutatorId?.length || 0) % 5) * 30;
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.5,
        build(voice) {
          for (let i = 0; i < 3; i++) {
            tone(voice, {
              type: 'square', from: i === 2 ? base * 1.33 : base, to: i === 2 ? base * 1.33 : base,
              delay: i * 0.16, seconds: 0.1, gain: 0.6, attack: 0.002,
            });
          }
        },
      });
    },

    mutator_started(event) {
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.5,
        build(voice) {
          [330, 440, 660].forEach((hz, i) => {
            tone(voice, {
              type: 'triangle', from: hz, to: hz, delay: i * 0.06, seconds: 0.3, gain: 0.34, attack: 0.01,
            });
          });
          noise(voice, {
            filter: 'bandpass', from: 500, to: 2500, q: 1,
            seconds: 0.3, gain: 0.31, attack: 0.02,
          });
        },
      });
    },

    mutator_ended(event) {
      playSfx(event, {
        priority: PRIORITY.medium,
        seconds: 0.4,
        build(voice) {
          tone(voice, { type: 'triangle', from: 660, to: 330, seconds: 0.15, gain: 0.42, attack: 0.004 });
          tone(voice, {
            type: 'triangle', from: 440, to: 220, delay: 0.12, seconds: 0.2, gain: 0.38, attack: 0.004,
          });
        },
      });
    },

    drop_warned(event) {
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.4,
        build(voice) {
          tone(voice, { type: 'sine', from: 1800, to: 480, seconds: 0.32, gain: 0.59, attack: 0.004 });
          tone(voice, {
            type: 'triangle', from: 1320, to: 360, delay: 0.04, seconds: 0.28, gain: 0.28, attack: 0.004,
          });
        },
      });
    },

    ring_changed(event) {
      const phase = event.phase;
      if (phase === 'warn' || phase === 'final') {
        const blasts = phase === 'final' ? RING.finalBlasts : RING.warnBlasts;
        const seconds = (blasts - 1) * RING.everyMs * MS + RING.blastMs * MS + 0.02;
        playSfx(event, {
          priority: PRIORITY.critical,
          seconds,
          build(voice) {
            for (let i = 0; i < blasts; i++) {
              hornBlast(voice, i * RING.everyMs * MS, RING.blastMs * MS, i === 0 ? 1 : 0.9);
            }
          },
        });
      } else if (phase === 'shrink') {
        playSfx(event, {
          priority: PRIORITY.high,
          seconds: 0.4,
          build(voice) {
            tone(voice, {
              type: 'sine', from: RING.shrinkFrom, to: RING.shrinkTo,
              seconds: 0.35, gain: 0.38, attack: 0.004,
            });
          },
        });
      }
    },

    boss_changed(event) {
      const phase = event.phase;
      if (phase === 'telegraph') {
        playSfx(event, {
          priority: PRIORITY.critical,
          seconds: 1.0,
          build(voice) {
            const attack = event.attack;
            if (attack === 'waxSpit') {
              for (let i = 0; i < 3; i++) {
                noise(voice, {
                  filter: 'bandpass', from: 2400, to: 600, q: 1.4,
                  delay: i * 0.26, seconds: 0.2, gain: 1.3, attack: 0.01,
                });
              }
            } else if (attack === 'spin') {
              for (let i = 0; i < 3; i++) {
                tone(voice, {
                  type: 'sine', from: 520 + i * 140, to: 700 + i * 140,
                  delay: i * 0.24, seconds: 0.22, gain: 0.59, attack: 0.01,
                });
              }
            } else {
              for (let i = 0; i < 3; i++) {
                tone(voice, {
                  type: 'sawtooth', from: 110, to: 70, delay: i * 0.26,
                  seconds: 0.24, gain: 0.55, attack: 0.01,
                });
                tone(voice, {
                  type: 'triangle', from: 330, to: 220, delay: i * 0.26,
                  seconds: 0.2, gain: 0.27, attack: 0.01,
                });
              }
            }
          },
        });
      } else if (phase === 'attack') {
        playSfx(event, {
          priority: PRIORITY.high,
          seconds: 0.6,
          build(voice) {
            if (event.attack === 'waxSpit') {
              noise(voice, {
                filter: 'bandpass', from: 2800, to: 400, q: 1.2,
                seconds: 0.45, gain: 0.96, attack: 0.005,
              });
            } else {
              tone(voice, {
                type: 'sine', from: 160, to: 40, seconds: 0.32, gain: 0.68, attack: 0.003,
              });
              noise(voice, {
                filter: 'bandpass', from: 2200, to: 800, q: 1.3,
                seconds: 0.07, gain: 0.35, attack: 0.001,
              });
            }
          },
        });
      } else if (phase === 'hunt') {
        playSfx(event, {
          priority: PRIORITY.medium,
          seconds: 0.36,
          build(voice) {
            tone(voice, { type: 'sawtooth', from: 92, to: 68, seconds: 0.3, gain: 0.4, attack: 0.02 });
            noise(voice, {
              filter: 'lowpass', from: 420, to: 220, q: 0.7,
              seconds: 0.26, gain: 0.3, attack: 0.02,
            });
          },
        });
      } else if (phase === 'exposed') {
        playSfx(event, {
          priority: PRIORITY.high,
          seconds: 0.42,
          build(voice) {
            [880, 1320, 1760].forEach((hz, i) => {
              tone(voice, {
                type: 'sine', from: hz, to: hz * 1.05, delay: i * 0.06,
                seconds: 0.24, gain: 0.28, attack: 0.004,
              });
            });
          },
        });
      } else if (phase === 'down') {
        playSfx(event, {
          priority: PRIORITY.high,
          seconds: 0.8,
          build(voice) {
            [660, 440, 220].forEach((hz, i) => {
              tone(voice, {
                type: 'triangle', from: hz, to: hz, delay: i * 0.12,
                seconds: 0.5, gain: 0.38, attack: 0.01,
              });
            });
          },
        });
      } else if (phase === 'sleep') {
        playSfx(event, {
          priority: PRIORITY.low,
          seconds: 0.36,
          build(voice) {
            tone(voice, { type: 'sine', from: 84, to: 52, seconds: 0.3, gain: 0.3, attack: 0.03 });
          },
        });
      }
    },

    boss_hit(event) {
      playSfx(event, {
        priority: PRIORITY.high,
        seconds: 0.22,
        build(voice) {
          tone(voice, { type: 'sine', from: 240, to: 60, seconds: 0.18, gain: 0.85, attack: 0.002 });
          noise(voice, {
            filter: 'bandpass', from: 2200, to: 900, q: 1.4,
            seconds: 0.05, gain: 0.46, attack: 0.001,
          });
        },
      });
    },

    match_phase(event) {
      const phase = event.phase;
      if (phase === 'intro') {
        playUi({
          priority: PRIORITY.medium,
          seconds: 0.3,
          build(voice) {
            tone(voice, { type: 'triangle', from: 220, to: 330, seconds: 0.25, gain: 0.6, attack: 0.01 });
          },
        });
      } else if (phase === 'countdown') {
        playUi({
          priority: PRIORITY.high,
          seconds: 0.15,
          build(voice) {
            tone(voice, { type: 'square', from: 660, to: 660, seconds: 0.12, gain: 0.75, attack: 0.002 });
          },
        });
      } else if (phase === 'playing') {
        playUi({
          priority: PRIORITY.high,
          seconds: 0.36,
          build(voice) {
            [440, 660, 880].forEach((hz, i) => {
              tone(voice, {
                type: 'triangle', from: hz, to: hz, delay: i * 0.06,
                seconds: 0.2, gain: 0.43, attack: 0.003,
              });
            });
          },
        });
      } else if (phase === 'suddenDeath') {
        playUi({
          priority: PRIORITY.critical,
          seconds: 0.55,
          build(voice) {
            for (let i = 0; i < 3; i++) {
              tone(voice, {
                type: 'square', from: i % 2 === 0 ? 880 : 1175, to: i % 2 === 0 ? 880 : 1175,
                delay: i * 0.16, seconds: 0.13, gain: 0.43, attack: 0.002,
              });
            }
          },
        });
      }
    },

    round_end(event) {
      playUi({
        priority: PRIORITY.high,
        seconds: 0.5,
        build(voice) {
          const notes = event.reason === 'draw' ? [440, 415] : [523.25, 659.25];
          notes.forEach((hz, i) => {
            tone(voice, {
              type: 'triangle', from: hz, to: hz, delay: i * 0.12,
              seconds: 0.3, gain: 0.36, attack: 0.004,
            });
          });
        },
      });
    },

    match_end(event) {
      playUi({
        priority: PRIORITY.critical,
        seconds: 0.8,
        build(voice) {
          [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => {
            tone(voice, {
              type: 'triangle', from: hz, to: hz, delay: i * 0.1,
              seconds: 0.4, gain: 0.33, attack: 0.005,
            });
          });
        },
      });
    },

    objective_progress(event) {
      playUi({
        priority: PRIORITY.low,
        seconds: 0.12,
        build(voice) {
          tone(voice, { type: 'sine', from: 880, to: 1100, seconds: 0.1, gain: 0.55, attack: 0.002 });
        },
      });
    },

    stage_cleared(event) {
      playUi({
        priority: PRIORITY.high,
        seconds: 0.8,
        build(voice) {
          [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((hz, i) => {
            tone(voice, {
              type: 'triangle', from: hz, to: hz, delay: i * 0.1,
              seconds: 0.3, gain: 0.22, attack: 0.004,
            });
          });
        },
      });
    },

    seat_changed(event) {
      playUi({
        priority: PRIORITY.low,
        seconds: 0.16,
        build(voice) {
          if (event.kind === 'off') {
            tone(voice, { type: 'sine', from: 520, to: 330, seconds: 0.14, gain: 0.52, attack: 0.003 });
          } else if (event.kind === 'bot') {
            tone(voice, { type: 'triangle', from: 440, to: 440, seconds: 0.12, gain: 0.56, attack: 0.003 });
          } else {
            tone(voice, { type: 'sine', from: 660, to: 880, seconds: 0.14, gain: 0.58, attack: 0.003 });
          }
        },
      });
    },
  };

  // Publish the live table for callers that inspect the event map.
  const eventMap = Object.freeze(Object.fromEntries(
    EVENT_TYPES.map((type) => [type, sounds[type] ?? null]),
  ));
  EVENT_MAP = eventMap;

  // ---- Cues: menu, lobby and network sounds that are not sim events. ----

  const CUE_NAMES = {
    move: 'move',
    menumove: 'move',
    uimove: 'move',
    confirm: 'confirm',
    ok: 'confirm',
    select: 'confirm',
    uiconfirm: 'confirm',
    back: 'back',
    cancel: 'back',
    uiback: 'back',
    join: 'join',
    playerjoin: 'join',
    lobbyjoin: 'join',
    uijoin: 'join',
    unlock: 'unlock',
    unlocked: 'unlock',
    uiunlock: 'unlock',
    stageclear: 'stageClear',
    stagecleared: 'stageClear',
    stageclearsting: 'stageClear',
    uistageclear: 'stageClear',
    waiting: 'waiting',
    wait: 'waiting',
    uiwaiting: 'waiting',
    reconnecting: 'reconnecting',
    reconnect: 'reconnecting',
    connecting: 'reconnecting',
    uireconnecting: 'reconnecting',
    reconnected: 'reconnected',
    uireconnected: 'reconnected',
    playerjoined: 'playerJoined',
    playerleft: 'playerLeft',
  };

  function cueKey(name) {
    if (typeof name !== 'string') return null;
    const key = name.toLowerCase().replace(/[\s_-]+/g, '');
    return CUE_NAMES[key] ?? null;
  }

  const CUES = {
    move(voice) {
      tone(voice, { type: 'sine', from: 520, to: 600, seconds: 0.045, gain: 0.18, attack: 0.002 });
    },
    confirm(voice) {
      tone(voice, { type: 'triangle', from: 660, to: 660, seconds: 0.08, gain: 0.24, attack: 0.003 });
      tone(voice, { type: 'triangle', from: 880, to: 880, delay: 0.06, seconds: 0.1, gain: 0.22, attack: 0.003 });
    },
    back(voice) {
      tone(voice, { type: 'triangle', from: 520, to: 390, seconds: 0.13, gain: 0.2, attack: 0.003 });
    },
    join(voice) {
      [440, 554.37, 659.25].forEach((hz, i) => {
        tone(voice, { type: 'triangle', from: hz, to: hz, delay: i * 0.05, seconds: 0.14, gain: 0.2, attack: 0.003 });
      });
    },
    unlock(voice) {
      [659.25, 783.99, 987.77, 1318.5].forEach((hz, i) => {
        tone(voice, { type: 'sine', from: hz, to: hz, delay: i * 0.09, seconds: 0.28, gain: 0.2, attack: 0.004 });
      });
    },
    stageClear(voice) {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((hz, i) => {
        tone(voice, { type: 'triangle', from: hz, to: hz, delay: i * 0.1, seconds: 0.3, gain: 0.22, attack: 0.004 });
      });
    },
    waiting(voice) {
      // Two soft low notes. The app repeats this every two seconds, so it stays well under confirm.
      tone(voice, { type: 'sine', from: 220, to: 220, seconds: 0.18, gain: 0.1, attack: 0.012 });
      tone(voice, { type: 'sine', from: 174.61, to: 174.61, delay: 0.2, seconds: 0.2, gain: 0.085, attack: 0.012 });
    },
    reconnecting(voice) {
      // A short falling note followed by a rising answer.
      tone(voice, { type: 'triangle', from: 520, to: 392, seconds: 0.14, gain: 0.13, attack: 0.004 });
      tone(voice, { type: 'triangle', from: 392, to: 587.33, delay: 0.16, seconds: 0.16, gain: 0.13, attack: 0.004 });
    },
    reconnected(voice) {
      // A rising three-note answer to reconnecting.
      [523.25, 659.25, 783.99].forEach((hz, i) => {
        tone(voice, { type: 'triangle', from: hz, to: hz, delay: i * 0.07, seconds: 0.16, gain: 0.13, attack: 0.004 });
      });
    },
    playerJoined(voice) {
      // Short and bright, unlike the three-note join fanfare.
      [880, 1318.5].forEach((hz, i) => {
        tone(voice, { type: 'sine', from: hz, to: hz, delay: i * 0.05, seconds: 0.1, gain: 0.16, attack: 0.003 });
      });
    },
    playerLeft(voice) {
      // The playerJoined notes falling, at a softer level.
      [1318.5, 880].forEach((hz, i) => {
        tone(voice, { type: 'sine', from: hz, to: hz, delay: i * 0.05, seconds: 0.1, gain: 0.11, attack: 0.003 });
      });
    },
  };

  const CUE_SECONDS = {
    move: 0.06,
    confirm: 0.18,
    back: 0.14,
    join: 0.26,
    unlock: 0.58,
    stageClear: 0.8,
    waiting: 0.42,
    reconnecting: 0.34,
    reconnected: 0.34,
    playerJoined: 0.17,
    playerLeft: 0.17,
  };

  const CUE_PRIORITY = {
    move: PRIORITY.low,
    confirm: PRIORITY.high,
    back: PRIORITY.medium,
    join: PRIORITY.high,
    unlock: PRIORITY.critical,
    stageClear: PRIORITY.high,
    waiting: PRIORITY.low,
    reconnecting: PRIORITY.medium,
    reconnected: PRIORITY.high,
    playerJoined: PRIORITY.high,
    playerLeft: PRIORITY.medium,
  };

  // ---- Mix graph and unlock ----

  function buildGraph(ctx) {
    const sfx = ctx.createGain();
    const ui = ctx.createGain();
    const musicGain = ctx.createGain();
    const duck = ctx.createGain();
    const sfxDuck = ctx.createGain();
    const warn = ctx.createGain();
    const compressor = ctx.createDynamicsCompressor();
    const master = ctx.createGain();

    sfx.gain.value = MIX.sfx * settings.sfxVolume * (settings.night ? NIGHT_LIFT_GAIN : 1);
    ui.gain.value = MIX.ui * settings.sfxVolume;
    musicGain.gain.value = MIX.music * settings.musicVolume;
    duck.gain.value = 1;
    sfxDuck.gain.value = 1;
    warn.gain.value = MIX.warn * settings.sfxVolume;
    compressor.threshold.value = settings.night ? MIX.night.threshold : MIX.compressor.threshold;
    compressor.knee.value = MIX.compressor.knee;
    compressor.ratio.value = settings.night ? MIX.night.ratio : MIX.compressor.ratio;
    compressor.attack.value = MIX.compressor.attack;
    compressor.release.value = MIX.compressor.release;
    master.gain.value = settings.muted ? 0 : settings.night ? MIX.night.master : MIX.master;

    // The warning duck sits after the compressor. In front of it the ratio would undo most of the 5 dB,
    // and here it also leaves headroom for the warnings that skip the compressor.
    sfx.connect(compressor);
    ui.connect(compressor);
    musicGain.connect(duck);
    duck.connect(compressor);
    warn.connect(master);
    compressor.connect(sfxDuck);
    sfxDuck.connect(master);
    master.connect(ctx.destination);

    return { sfx, ui, music: musicGain, duck, sfxDuck, warn, compressor, master };
  }

  function disconnectGraph(target) {
    if (!target) return;
    for (const node of [target.sfx, target.ui, target.music, target.duck, target.sfxDuck, target.warn,
      target.compressor, target.master]) {
      try {
        node?.disconnect();
      } catch {
        // ignore cleanup errors
      }
    }
  }

  function closeContext(ctx) {
    if (!ctx || (typeof ctx !== 'object' && typeof ctx !== 'function')) return;
    if (closedContexts.has(ctx)) return;
    closedContexts.add(ctx);
    if (typeof ctx.close !== 'function') return;
    try {
      const closed = ctx.close();
      if (closed && typeof closed.catch === 'function') closed.catch(() => {});
    } catch {
      // Closing is best effort; a disposed context must not throw.
    }
  }

  function resumeIfNeeded(ctx) {
    if (!ctx || ctx.state === 'running' || typeof ctx.resume !== 'function') return null;
    try {
      return ctx.resume();
    } catch {
      // A refused resume is left to the pool, which starts nothing while suspended.
      return null;
    }
  }

  async function unlock() {
    if (disposed) return;
    let ctx = realCtx;
    let resumed = null;
    if (ctx) {
      resumed = resumeIfNeeded(ctx);
    } else {
      let raw = null;
      if (factoryPromise) {
        try {
          raw = await factoryPromise;
        } catch {
          raw = null;
        }
        if (disposed) {
          closeContext(raw);
          return;
        }
      } else {
        try {
          raw = typeof contextFactory === 'function' ? contextFactory() : contextFactory;
          if (raw && typeof raw.then === 'function') {
            const pending = Promise.resolve(raw);
            factoryPromise = pending;
            try {
              raw = await pending;
            } finally {
              if (factoryPromise === pending) factoryPromise = null;
            }
          }
        } catch {
          raw = null;
        }
        if (disposed) {
          closeContext(raw);
          return;
        }
      }
      if (!raw || typeof raw.createGain !== 'function') return;
      ctx = raw;
      if (realCtx) {
        ctx = realCtx;
        resumed = resumeIfNeeded(ctx);
      } else {
        // Ask for the gesture before yielding, then build and swap without waiting for it.
        resumed = resumeIfNeeded(ctx);
        if (disposed) {
          closeContext(ctx);
          return;
        }
        try {
          const nextGraph = buildGraph(ctx);
          const nextVoices = createVoices({ ctx, output: nextGraph.sfx });
          let nextMusic = null;
          try {
            nextMusic = createMusic({ ctx, output: nextGraph.music });
          } catch {
            nextMusic = null;
          }
          const oldVoices = voices;
          realCtx = ctx;
          graph = nextGraph;
          music = nextMusic;
          voices = nextVoices;
          try {
            oldVoices.dispose();
          } catch {
            // ignore
          }
          try {
            music?.setState?.(musicState);
          } catch {
            // ignore
          }
          try {
            if (lastState && !fusesStale) syncFuses(lastState);
          } catch {
            // ignore
          }
        } catch {
          // Building the graph failed: keep the silent pool.
          realCtx = null;
          graph = null;
          music = null;
        }
      }
    }
    if (resumed && typeof resumed.then === 'function') {
      try {
        await resumed;
      } catch {
        // A rejected resume is swallowed; the pool remains silent until it runs.
      }
      if (disposed) {
        closeContext(ctx);
        return;
      }
    }
  }

  function handleEvents(events, state) {
    if (disposed) return;
    lastHandleEventsAt = currentTime();
    fusesStale = false;
    try {
      if (state && typeof state === 'object') {
        lastState = state;
        currentListener = listenerOf(state);
      } else if (lastState) {
        currentListener = listenerOf(lastState);
      }
      noteTick(state && typeof state === 'object' ? state : lastState, currentTime());
      const list = Array.isArray(events) ? events : [];
      let resetRound = false;
      for (const event of list) {
        if (event && event.type === 'match_phase'
          && (event.phase === 'intro' || event.phase === 'countdown')) {
          if (event.round === undefined || lastRound === null || event.round !== lastRound) {
            resetForRound();
            resetRound = true;
            if (event.round !== undefined) lastRound = event.round;
          }
        }
      }
      for (const event of list) {
        if (!event || typeof event.type !== 'string') continue;
        if (SILENT_SET.has(event.type)) continue;
        const handler = sounds[event.type];
        if (!handler) continue;
        try {
          handler(event);
        } catch {
          // One bad recipe must not stop the rest of the frame or the game.
        }
      }
      if (resetRound) {
        const effective = state && typeof state === 'object' ? state : lastState;
        suppressedFuseKey = fuseKeyOf(effective);
        lastSyncState = effective;
        lastSyncTick = effective?.tick;
        lastFuseKey = fuseKeyOf(effective);
      } else if (!tickStalled) {
        try {
          syncFuses(state && typeof state === 'object' ? state : lastState);
        } catch {
          // Broken state or fuse specs never break the call.
        }
      }
      voices.update();
      if (graph) {
        try {
          scheduleDucks(realCtx.currentTime);
        } catch {
          // ignore duck errors
        }
      }
    } catch {
      // Audio must never throw into the game loop.
    }
  }

  function update() {
    if (disposed) return;
    try {
      voices.update();
      const now = currentTime();
      if (!fusesStale && lastState) noteTick(lastState, now);
      if (!fusesStale && lastHandleEventsAt !== null
        && now - lastHandleEventsAt >= FUSE_IDLE_S) {
        fusesStale = true;
        voices.setFuses([], buildFuse);
        lastSyncState = lastState;
        lastSyncTick = lastState?.tick;
        lastFuseKey = fuseKeyOf(lastState);
      }
    } catch {
      // ignore
    }
    if (!fusesStale && !tickStalled && lastState && (lastState !== lastSyncState || lastState.tick !== lastSyncTick
      || fuseKeyOf(lastState) !== lastFuseKey)) {
      try {
        syncFuses(lastState);
      } catch {
        // A broken bomb never breaks the update.
      }
    }
    if (graph) {
      try {
        scheduleDucks(realCtx.currentTime);
      } catch {
        // ignore
      }
    }
    try {
      music?.update?.();
    } catch {
      // ignore
    }
  }

  function setVolume(bus, value) {
    if (bus !== 'music' && bus !== 'sfx') return;
    if (!finite(value)) return;
    const volume = clamp01(value);
    if (bus === 'music') {
      settings.musicVolume = volume;
      if (graph) graph.music.gain.value = MIX.music * volume;
    } else {
      settings.sfxVolume = volume;
      if (graph) {
        graph.sfx.gain.value = MIX.sfx * volume * (settings.night ? NIGHT_LIFT_GAIN : 1);
        graph.ui.gain.value = MIX.ui * volume;
        graph.warn.gain.value = MIX.warn * volume;
      }
    }
    saveSettings(storage, settings);
  }

  function setMuted(muted) {
    settings.muted = Boolean(muted);
    saveSettings(storage, settings);
    if (!graph) return;
    const target = settings.muted ? 0 : settings.night ? MIX.night.master : MIX.master;
    const param = graph.master.gain;
    const now = realCtx.currentTime;
    try {
      const current = finite(param.value) ? param.value : target;
      if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
      param.setValueAtTime(current, now);
      param.linearRampToValueAtTime(target, now + MIX.muteRamp);
    } catch {
      try {
        param.value = target;
      } catch {
        // ignore
      }
    }
  }

  function setNightMode(on) {
    settings.night = Boolean(on);
    if (!graph) return;
    try {
      graph.sfx.gain.value = MIX.sfx * settings.sfxVolume * (settings.night ? NIGHT_LIFT_GAIN : 1);
      graph.ui.gain.value = MIX.ui * settings.sfxVolume;
      graph.music.gain.value = MIX.music * settings.musicVolume;
      graph.warn.gain.value = MIX.warn * settings.sfxVolume;
      graph.compressor.threshold.value = settings.night ? MIX.night.threshold : MIX.compressor.threshold;
      graph.compressor.ratio.value = settings.night ? MIX.night.ratio : MIX.compressor.ratio;
      graph.master.gain.value = settings.muted ? 0 : settings.night ? MIX.night.master : MIX.master;
    } catch {
      // ignore
    }
  }

  function setArena(id) {
    if (typeof id === 'string' && id.length > 0) arenaId = id;
  }

  function setMusic(state) {
    if (typeof state !== 'string' || !ENUMS.MusicState.includes(state)) return;
    musicState = state;
    try {
      music?.setState?.(state);
    } catch {
      // ignore
    }
  }

  function playCue(name, data) {
    if (disposed) return;
    const key = cueKey(name);
    if (!key) return;
    const build = CUES[key];
    if (!build) return;
    playUi({
      priority: CUE_PRIORITY[key],
      seconds: CUE_SECONDS[key],
      build: (voice) => build(voice, data),
    });
  }

  function getStats() {
    const stats = voices.stats();
    return { voices: stats.voices, fuseVoices: stats.fuseVoices, music: musicState };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      voices.dispose();
    } catch {
      // ignore
    }
    try {
      music?.dispose?.();
    } catch {
      // ignore
    }
    music = null;
    disconnectGraph(graph);
    graph = null;
    for (const channel of [musicDuck, sfxDuck]) {
      channel.items = [];
      channel.target = 1;
      channel.release = 0.1;
    }
    lastWarnAt.clear();
    warnVoices.clear();
    lastState = null;
    const ctx = realCtx;
    realCtx = null;
    closeContext(ctx);
  }

  return {
    unlock, handleEvents, setMusic, update, setVolume, setMuted,
    setArena, playCue, setNightMode, getStats, dispose,
  };
}

// ---------------------------------------------------------------------------
// Settings persistence
// ---------------------------------------------------------------------------

function parseSettings(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  const music = finite(raw.musicVolume) ? raw.musicVolume : finite(raw.music) ? raw.music : null;
  const sfx = finite(raw.sfxVolume) ? raw.sfxVolume : finite(raw.sfx) ? raw.sfx : null;
  if (music !== null) out.musicVolume = clamp01(music);
  if (sfx !== null) out.sfxVolume = clamp01(sfx);
  if (typeof raw.muted === 'boolean') out.muted = raw.muted;
  else if (raw.muted === 0 || raw.muted === 1) out.muted = raw.muted === 1;
  return Object.keys(out).length ? out : null;
}

function loadSettings(storage) {
  let saved = null;
  try {
    if (storage && typeof storage.getItem === 'function') {
      const text = storage.getItem(AUDIO_STORAGE_KEY);
      if (typeof text === 'string' && text.length > 0) saved = parseSettings(JSON.parse(text));
      else if (text && typeof text === 'object') saved = parseSettings(text);
      if (!saved) {
        // Older builds and the options screen use this key; honour it when present.
        const optionsText = storage.getItem('fuse-riot.options');
        if (typeof optionsText === 'string' && optionsText.length > 0) {
          saved = parseSettings(JSON.parse(optionsText));
        } else if (optionsText && typeof optionsText === 'object') {
          saved = parseSettings(optionsText);
        }
      }
    }
  } catch {
    saved = null;
  }
  return { ...DEFAULT_SETTINGS, ...(saved || {}) };
}

function saveSettings(storage, settings) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return;
    storage.setItem(AUDIO_STORAGE_KEY, JSON.stringify({
      version: 1,
      musicVolume: settings.musicVolume,
      sfxVolume: settings.sfxVolume,
      muted: settings.muted,
    }));
    // Keep the shared options record (used by the UI options screen) in step as well.
    let options = {};
    try {
      const text = typeof storage.getItem === 'function' ? storage.getItem('fuse-riot.options') : null;
      if (typeof text === 'string' && text.length > 0) {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) options = { ...parsed };
      } else if (text && typeof text === 'object' && !Array.isArray(text)) {
        options = { ...text };
      }
    } catch {
      options = {};
    }
    options.musicVolume = settings.musicVolume;
    options.sfxVolume = settings.sfxVolume;
    options.muted = settings.muted ? 1 : 0;
    storage.setItem('fuse-riot.options', JSON.stringify(options));
  } catch {
    // A missing or throwing storage never breaks audio.
  }
}

// Keep the public tables frozen and discoverable from one place.
export const RECIPES = deepFreeze({
  PLACE, PUMP, GRAB, THROW, KICK, BOUNCE, HEAD_BONK, FUSE, COVER, BRIDGE, RING, PROP,
  PICKUP_HZ, PERK_HZ, SURFACE_HZ,
});

export { EVENT_TYPES, MATCH_EVENT_TYPES };
