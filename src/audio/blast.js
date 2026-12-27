// The three-layer blast: sub drop, soft-clipped mid punch, noise crack and tail. Spec 09 sections 2.2 F and 2.3 B.
// blastPlan() turns a `blast` event into plain numbers. playBlast() turns those numbers into one voice.
import { CHAIN, deepFreeze } from '../contracts/constants.js';
import { PRIORITY, noise, tone, track } from './voices.js';

/** Index into BLASTS, and the `size` of a fuse: 0 Mini, 1 to 3 for tiers. Works on blast events and BombStates. */
export const sizeOf = ({ variant, tier }) => (variant === 'mini' ? 0 : tier);

// Frequencies in Hz, lengths in ms, gains linear. `late` holds the crack and tail back, so the Mega's sub leads.
export const BLASTS = deepFreeze([
  { priority: PRIORITY.medium, floor: 0, late: 0,
    sub: { from: 130, to: 52, ms: 160, gain: 0.55 },
    mid: { from: 260, to: 110, ms: 90, gain: 0.48, drive: 1.8, lowpass: 2000 },
    crack: { hz: 3200, ms: 25 }, tail: { from: 3400, to: 420, ms: 210, gain: 0.45 },
    duck: { db: -1.5, attack: 8, release: 160 } },
  { priority: PRIORITY.high, floor: 0, late: 0,
    sub: { from: 95, to: 28, ms: 280, gain: 0.8 },
    mid: { from: 190, to: 72, ms: 140, gain: 0.65, drive: 2.6, lowpass: 1700 },
    crack: { hz: 2700, ms: 32 }, tail: { from: 2800, to: 260, ms: 360, gain: 0.62 },
    duck: { db: -3, attack: 6, release: 240 } },
  { priority: PRIORITY.high, floor: 0, late: 0,
    sub: { from: 88, to: 25, ms: 360, gain: 0.92 },
    mid: { from: 160, to: 58, ms: 190, gain: 0.78, drive: 3.4, lowpass: 1450 },
    crack: { hz: 2200, ms: 38 }, tail: { from: 2400, to: 210, ms: 480, gain: 0.75 },
    duck: { db: -4, attack: 5, release: 320 } },
  { priority: PRIORITY.critical, floor: 0.45, late: 12,
    sub: { from: 78, to: 22, ms: 520, gain: 1 },
    mid: { from: 135, to: 44, ms: 260, gain: 0.9, drive: 4.2, lowpass: 1200 },
    crack: { hz: 1800, ms: 45 }, tail: { from: 2100, to: 150, ms: 680, gain: 0.88 },
    duck: { db: -6, attack: 4, release: 450 } },
]);

const MAX_RUNG = 12;
const PING_HZ = 523.25; // C5, climbing to C6
const PING_S = 0.18;

/** Links after the first, 0 to 12. The event's chainIndex counts from 1. */
export const chainRung = (chainIndex) => Math.max(0, Math.min(MAX_RUNG, Math.floor(chainIndex ?? 1) - 1));

/** One semitone per link: 1 for the first link, 2 from the thirteenth on. */
export const chainPitch = (chainIndex) => 2 ** (chainRung(chainIndex) / 12);

/**
 * Everything about one blast's sound, in seconds, Hz and linear gain. Pure.
 * @param {{ variant: string, tier: number, chainIndex: number }} event a `blast` event
 */
export function blastPlan(event) {
  const size = sizeOf(event);
  const base = BLASTS[size];
  if (!base) throw new RangeError(`audio: no blast for tier ${event.tier}`);
  const rung = chainRung(event.chainIndex);
  const pitch = chainPitch(event.chainIndex);
  const lift = Math.sqrt(pitch); // half a semitone per link keeps the punch heavy
  const late = base.late / 1000;
  const { sub, mid, crack, tail, duck } = base;
  const chained = rung > 0;
  const chainDb = rung >= 4 ? -4.5 : -3;
  return {
    size,
    // Combo pings are high priority, so a Mini inside a chain is not lost under a pile of throws and bounces.
    priority: chained ? Math.min(base.priority, PRIORITY.high) : base.priority,
    seconds: Math.max(sub.ms / 1000, late + tail.ms / 1000, chained ? PING_S : 0),
    minDistGain: base.floor,
    pitch,
    // The sub shortens with every link. Without this a long chain is one endless rumble.
    sub: { from: sub.from, to: sub.to, seconds: (sub.ms / 1000) * Math.max(0.55, 1 - 0.04 * rung), gain: sub.gain },
    mid: { from: mid.from * lift, to: mid.to * lift, seconds: mid.ms / 1000, gain: mid.gain, drive: mid.drive,
      lowpass: mid.lowpass },
    crack: { from: crack.hz, delay: late, seconds: crack.ms / 1000, gain: tail.gain },
    tail: { from: tail.from, to: tail.to, delay: late, seconds: tail.ms / 1000, gain: tail.gain },
    ping: chained ? { from: PING_HZ * pitch, seconds: PING_S, gain: Math.min(0.65, 0.3 + rung * 0.03),
      fifth: event.chainIndex >= CHAIN.overchargeAt } : null,
    duck: {
      db: chained ? Math.min(duck.db, chainDb) : duck.db,
      attack: duck.attack / 1000,
      release: Math.max(duck.release, rung >= 4 ? 280 : 0) / 1000,
    },
  };
}

/** Soft clipping: tanh(drive * x), scaled so full input stays at 1. An odd length keeps silence at exactly 0. */
const curves = new Map();
function softClip(drive) {
  let curve = curves.get(drive);
  if (!curve) {
    curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(drive * (i / 512 - 1)) / Math.tanh(drive));
    curves.set(drive, curve);
  }
  return curve;
}

/**
 * Plays a plan as ONE voice, so all layers start together, count once and are stolen together.
 * @param {ReturnType<typeof import('./voices.js').createVoices>} voices
 * @param {ReturnType<typeof blastPlan>} plan
 * @param {{ pan?: number, distGain?: number }} [where] from the spatial maths
 * @returns {import('./voices.js').Voice|null} null when dropped, as with voices.play
 */
export function playBlast(voices, plan, { pan = 0, distGain = 1 } = {}) {
  return voices.play({
    priority: plan.priority,
    seconds: plan.seconds,
    gain: Math.max(plan.minDistGain, distGain),
    pan,
    build(voice) {
      const { sub, mid, crack, tail, ping } = plan;
      tone(voice, sub);

      const clip = track(voice, voice.ctx.createWaveShaper());
      clip.curve = softClip(mid.drive);
      const lowpass = track(voice, voice.ctx.createBiquadFilter());
      lowpass.type = 'lowpass';
      lowpass.frequency.value = mid.lowpass;
      tone(voice, { type: 'triangle', from: mid.from, to: mid.to, seconds: mid.seconds, gain: mid.gain,
        through: [clip, lowpass] });

      noise(voice, crack);
      noise(voice, { filter: 'lowpass', ...tail });

      if (ping) {
        tone(voice, { from: ping.from, seconds: ping.seconds, gain: ping.gain * 0.6 });
        tone(voice, { type: 'triangle', from: ping.from, seconds: ping.seconds, gain: ping.gain * 0.4 });
        if (ping.fifth) tone(voice, { from: ping.from * 1.5, seconds: ping.seconds, gain: ping.gain * 0.4 });
      }
    },
  });
}
