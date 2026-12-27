// Instrument recipes for the music. Every sound is built from the same voice pool as the rest of audio:
// one call to playNote() is one voice, and a chord is one voice with several tone() calls inside it.
import { LEAD_S, noise, tone } from '../voices.js';

/** Normal notes never ring longer than this; pads, drones and written stings are the exceptions. */
export const MAX_NOTE_SECONDS = 0.4;

/** Bell partials: fundamental and octave. */
export const BELL_HARMONICS = Object.freeze([1, 2]);

/** Marimba partials: fundamental and two octaves up. */
export const MARIMBA_HARMONICS = Object.freeze([1, 4]);

/** Priority by stem: drums 1, bass and lead 2, everything else 3. */
export const PRIORITY_BY_STEM = Object.freeze({
  drums: 1,
  bass: 2,
  chordArp: 3,
  lead: 2,
  accentPerc: 3,
  tensionDrone: 3,
});

/**
 * Equal-tempered frequency of a MIDI note.
 * @param {number} midi MIDI note number
 * @returns {number} Hz
 */
export function midiToHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

const span = (voice, seconds) => {
  const fallback = voice.until - voice.at;
  const value = Number.isFinite(seconds) && seconds > 0 ? seconds : fallback;
  return Math.max(0.001, Math.min(value, fallback));
};

const hzOf = (midi, hz) => (Number.isFinite(hz) ? hz : midiToHz(Number.isFinite(midi) ? midi : 60));

/**
 * @typedef {object} InstrumentOptions
 * @property {number} [midi] MIDI note when the sound is pitched by note
 * @property {number} [hz] frequency in Hz, for fixed-pitch percussion
 * @property {number} [seconds] total length of the sound
 * @property {number[]} [midis] notes of a chord or pad
 * @property {number} [gain] relative inner gain, default 1
 */

/** @type {Record<string, (voice: object, options: InstrumentOptions) => void>} */
export const INSTRUMENTS = {
  kick(voice, { hz = 110, to = hz * 0.36, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    tone(voice, { type: 'sine', from: hz, to, seconds: d, gain, attack: 0.002 });
  },

  snare(voice, { hz = 1800, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    noise(voice, { filter: 'bandpass', from: hz, to: hz, q: 0.75, seconds: d, gain: gain * 0.82, attack: 0.001 });
    tone(voice, { type: 'triangle', from: 190, to: 155, seconds: Math.min(d, 0.06), gain: gain * 0.26, attack: 0.001 });
  },

  tom(voice, { hz = 180, to = 95, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    tone(voice, { type: 'sine', from: hz, to, seconds: d, gain, attack: 0.002 });
    tone(voice, { type: 'triangle', from: hz * 0.6, to: to * 0.7, seconds: Math.min(d, d * 0.65), gain: gain * 0.22, attack: 0.002 });
  },

  woodblock(voice, { hz = 920, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    tone(voice, { type: 'triangle', from: hz, to: hz, seconds: d, gain, attack: 0.0005 });
    tone(voice, { type: 'sine', from: hz * 1.5, to: hz * 1.5, seconds: Math.min(d, d * 0.6), gain: gain * 0.2, attack: 0.0005 });
  },

  anvil(voice, { hz = 740, ratios = [1, 1.41, 2.13], seconds, gain = 1 }) {
    const d = span(voice, seconds);
    for (let i = 0; i < ratios.length; i++) {
      const f = hz * ratios[i];
      tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * (i === 0 ? 0.7 : 0.36), attack: 0.001 });
    }
  },

  timpani(voice, { hz = 110, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    tone(voice, { type: 'sine', from: hz, to: hz, seconds: d, gain: gain * 0.78, attack: 0.004 });
    tone(voice, { type: 'triangle', from: hz, to: hz, seconds: d, gain: gain * 0.3, attack: 0.004 });
  },

  hat(voice, { hz = 7200, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    noise(voice, { filter: 'highpass', from: hz, to: hz, q: 0.8, seconds: d, gain, attack: 0.0005 });
  },

  droplet(voice, { from = 680, to = 1360, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    tone(voice, { type: 'sine', from, to, seconds: d, gain, attack: 0.002 });
  },

  barrelDrum(voice, { from = 185, to = 55, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    tone(voice, { type: 'sine', from, to, seconds: d, gain, attack: 0.002 });
    tone(voice, { type: 'triangle', from: from * 0.5, to: to * 0.8, seconds: Math.min(d, d * 0.5), gain: gain * 0.22, attack: 0.002 });
  },

  tick(voice, { hz = 1900, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    tone(voice, { type: 'square', from: hz, to: hz, seconds: d, gain, attack: 0.0004 });
  },

  stomp(voice, { hz = 96, to = 34, seconds, gain = 1 }) {
    const d = span(voice, seconds);
    tone(voice, { type: 'sine', from: hz, to, seconds: d, gain, attack: 0.003 });
    noise(voice, { filter: 'lowpass', from: 380, to: 140, q: 0.7, seconds: Math.min(d, 0.14), gain: gain * 0.3, attack: 0.002 });
  },

  bell(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    for (let i = 0; i < BELL_HARMONICS.length; i++) {
      const partial = f * BELL_HARMONICS[i];
      tone(voice, {
        type: 'sine', from: partial, to: partial,
        seconds: i === 0 ? d : Math.min(d, d * 0.72),
        gain: gain * (i === 0 ? 0.82 : 0.34), attack: 0.003,
      });
    }
  },

  towerBell(voice, { midi, hz, seconds, gain = 1 }) {
    INSTRUMENTS.bell(voice, { midi, hz, seconds, gain });
  },

  marimba(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    for (let i = 0; i < MARIMBA_HARMONICS.length; i++) {
      const partial = f * MARIMBA_HARMONICS[i];
      tone(voice, {
        type: 'sine', from: partial, to: partial,
        seconds: i === 0 ? d : Math.min(d, d * 0.5),
        gain: gain * (i === 0 ? 0.82 : 0.26), attack: 0.002,
      });
    }
  },

  celesta(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'sine', from: f, to: f, seconds: d, gain: gain * 0.8, attack: 0.003 });
    tone(voice, { type: 'sine', from: f * 2, to: f * 2, seconds: Math.min(d, d * 0.65), gain: gain * 0.3, attack: 0.003 });
  },

  toybox(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * 0.8, attack: 0.002 });
    tone(voice, { type: 'sine', from: f * 2, to: f * 2, seconds: Math.min(d, d * 0.55), gain: gain * 0.25, attack: 0.002 });
  },

  toyboxArp(voice, { midi, hz, seconds, gain = 1 }) {
    INSTRUMENTS.toybox(voice, { midi, hz, seconds, gain });
  },

  pulse(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'square', from: f, to: f, seconds: d, gain, attack: 0.003 });
  },

  sawLead(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'sawtooth', from: f, to: f, seconds: d, gain, attack: 0.003 });
  },

  sawBrass(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'sawtooth', from: f, to: f, seconds: d, gain: gain * 0.78, attack: 0.018 });
    tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * 0.26, attack: 0.02 });
  },

  lowBrass(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'sawtooth', from: f, to: f, seconds: d, gain: gain * 0.8, attack: 0.022 });
    tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * 0.3, attack: 0.02 });
  },

  bass(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * 0.88, attack: 0.004 });
    tone(voice, { type: 'sine', from: f, to: f, seconds: d, gain: gain * 0.28, attack: 0.004 });
  },

  bouncyBass(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'triangle', from: f * 0.94, to: f, seconds: d, gain: gain * 0.86, attack: 0.004 });
    tone(voice, { type: 'sine', from: f, to: f, seconds: d, gain: gain * 0.26, attack: 0.004 });
  },

  octaveBass(voice, { midi, hz, seconds, gain = 1 }) {
    INSTRUMENTS.bass(voice, { midi, hz, seconds, gain });
  },

  pedalBass(voice, { midi, hz, seconds, gain = 1 }) {
    INSTRUMENTS.bass(voice, { midi, hz, seconds, gain });
  },

  pluck(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'triangle', from: f * 1.018, to: f, seconds: d, gain: gain * 0.82, attack: 0.002 });
    tone(voice, { type: 'sine', from: f * 2, to: f * 2, seconds: Math.min(d, d * 0.45), gain: gain * 0.16, attack: 0.002 });
  },

  pluckArp(voice, { midi, hz, seconds, gain = 1 }) {
    INSTRUMENTS.pluck(voice, { midi, hz, seconds, gain });
  },

  squareArp(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'square', from: f, to: f, seconds: d, gain, attack: 0.002 });
  },

  triad(voice, { midis = [], seconds, gain = 1 }) {
    const d = span(voice, seconds);
    for (const midi of midis) {
      const f = midiToHz(midi);
      tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * 0.52, attack: 0.004 });
    }
  },

  fifth(voice, { midis = [], seconds, gain = 1 }) {
    const d = span(voice, seconds);
    for (const midi of midis) {
      const f = midiToHz(midi);
      tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * 0.52, attack: 0.006 });
      tone(voice, { type: 'sawtooth', from: f, to: f, seconds: d, gain: gain * 0.18, attack: 0.008 });
    }
  },

  drone(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'sine', from: f, to: f, seconds: d, gain: gain * 0.72, attack: 0.05 });
    tone(voice, { type: 'triangle', from: f * 1.5, to: f * 1.5, seconds: d, gain: gain * 0.18, attack: 0.06 });
  },

  pad(voice, { midis = [], seconds, gain = 1 }) {
    const d = span(voice, seconds);
    for (const midi of midis) {
      const f = midiToHz(midi);
      tone(voice, { type: 'sine', from: f, to: f, seconds: d, gain: gain * 0.34, attack: 0.16 });
      tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * 0.1, attack: 0.2 });
    }
  },

  sting(voice, { midi, hz, seconds, gain = 1 }) {
    const f = hzOf(midi, hz);
    const d = span(voice, seconds);
    tone(voice, { type: 'triangle', from: f, to: f, seconds: d, gain: gain * 0.8, attack: 0.004 });
    tone(voice, { type: 'sine', from: f, to: f, seconds: d, gain: gain * 0.25, attack: 0.004 });
  },
};

/**
 * Plays one voice on the pool. The delay lines the note up with the scheduler step.
 * @param {ReturnType<typeof import('../voices.js').createVoices>} pool voice pool
 * @param {{ currentTime: number }} ctx audio clock
 * @param {{ time: number }} step scheduler step
 * @param {AudioNode} output stem or other bus node
 * @param {{ name: string, midi?: number, hz?: number, midis?: number[], seconds: number, gain?: number,
 *   priority: number, extra?: object }} note
 * @returns {import('../voices.js').Voice|null}
 */
export function playNote(pool, ctx, step, output, note) {
  const recipe = INSTRUMENTS[note.name];
  if (!recipe || !pool || !ctx) return null;
  const seconds = Math.max(0.005, Number.isFinite(note.seconds) ? note.seconds : 0.05);
  const delay = Math.max(0, step.time - ctx.currentTime - LEAD_S);
  return pool.play({
    priority: note.priority,
    seconds,
    gain: Number.isFinite(note.gain) ? note.gain : 1,
    delay,
    output,
    build(voice) {
      recipe(voice, {
        ...(note.extra ?? {}),
        midi: note.midi,
        hz: note.hz,
        midis: note.midis,
        seconds,
        gain: 1,
      });
    },
  });
}

export default INSTRUMENTS;
