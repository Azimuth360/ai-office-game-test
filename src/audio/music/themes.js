// Theme data for the menu and the seven arenas: tempo, lead root, scale and the sound of each part.
// The tunes themselves are in motifs.js; the recipes that make the sounds are in instruments.js.
import { deepFreeze } from '../../contracts/constants.js';
import { MENU_BAR4_SCALE, SCALES } from './motifs.js';

export { MENU_BAR4_SCALE, SCALES };

/** Arena ids that have their own theme; graybox and any unknown id use mossgear. */
export const ARENA_THEME_KEYS = Object.freeze([
  'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft',
]);

const CINDER_BASS = Object.freeze([40, 40, 41, 40, 43, 40, 41, 38]);
const CINDER_FIFTHS = Object.freeze([
  Object.freeze([52, 59]),
  Object.freeze([53, 60]),
  Object.freeze([50, 57]),
]);
const NULLSPIRE_BASS = Object.freeze([38, 34, 36, 33]);
const NULLSPIRE_ARP = Object.freeze([0, 3, 7, 12, 10, 7, 3, 7]);

/** All playable themes, keyed by theme name (menu and the arena ids). */
const themeTable = {
  menu: {
    id: 'menu',
    bpm: 118,
    root: 60,
    scale: SCALES.menu,
    bar4Scale: MENU_BAR4_SCALE,
    bars: 8,
    motif: 'menu',
    sound: {
      style: 'toybox',
      toybox: true,
      lead: { name: 'celesta', wave: 'sine', instrument: 'celesta', lowpass: 4200, cutoff: 4200 },
      bass: { name: 'bouncy bass', instrument: 'bouncyBass' },
      chordArp: { name: 'toybox', instrument: 'toyboxArp', lowpass: 3600, cutoff: 3600 },
      arp: { name: 'toybox', instrument: 'toyboxArp', lowpass: 3600, cutoff: 3600 },
    },
  },

  mossgear: {
    id: 'mossgear',
    bpm: 136,
    root: 67,
    scale: SCALES.mossgear,
    bars: 8,
    motif: 'mossgear',
    sound: {
      style: 'mossgear',
      lead: { name: 'pulse lead', wave: 'square', instrument: 'pulse', lowpass: 3400, cutoff: 3400 },
      arp: { name: 'marimba arp', instrument: 'marimba', harmonics: [1, 4], lowpass: 3200, cutoff: 3200 },
      chordArp: { name: 'marimba', instrument: 'marimba', harmonics: [1, 4], lowpass: 3200, cutoff: 3200 },
      bass: { name: 'bass', instrument: 'bass' },
      kick: { from: 125, to: 45 },
      snare: 1800,
      woodblock: [920, 1180],
      drums: { kick: { from: 125, to: 45 }, snare: 1800 },
      accentPerc: { woodblock: [920, 1180] },
    },
  },

  tidelock: {
    id: 'tidelock',
    bpm: 132,
    root: 65,
    scale: SCALES.tidelock,
    bars: 8,
    motif: 'tidelock',
    sound: {
      style: 'tidelock',
      lead: { name: 'bell lead', wave: 'sine', instrument: 'bell', harmonics: [1, 2], lowpass: 4200, cutoff: 4200 },
      bass: { name: 'octave bass', instrument: 'octaveBass' },
      arp: { name: '16th triads', instrument: 'triad', lowpass: 1800, cutoff: 1800 },
      chordArp: { name: '16th triads', instrument: 'triad', lowpass: 1800, cutoff: 1800 },
      tom: { from: 180, to: 95 },
      droplet: { from: 680, to: 1360 },
      drums: { tom: { from: 180, to: 95 } },
      accentPerc: { droplet: { from: 680, to: 1360 } },
    },
  },

  cinderkettle: {
    id: 'cinderkettle',
    bpm: 142,
    root: 64,
    scale: SCALES.cinderkettle,
    bars: 8,
    motif: 'cinderkettle',
    sound: {
      style: 'cinderkettle',
      lead: { name: 'saw lead', wave: 'sawtooth', instrument: 'sawLead', lowpass: 2800, cutoff: 2800 },
      bass: {
        name: '8th bass', instrument: 'bass', notes: CINDER_BASS,
        noteNames: ['E2', 'E2', 'F2', 'E2', 'G2', 'E2', 'F2', 'D2'],
      },
      fifths: CINDER_FIFTHS,
      fifthNames: ['E3+B3', 'F3+C4', 'D3+A3'],
      arp: { name: 'fifths', instrument: 'fifth', lowpass: 2400, cutoff: 2400 },
      chordArp: { name: 'fifths', instrument: 'fifth', lowpass: 2400, cutoff: 2400 },
      kick: { from: 110, to: 38 },
      anvil: { hz: 740, ratios: [1, 1.41, 2.13], beats: [2, 4] },
      drums: { kick: { from: 110, to: 38 } },
      accentPerc: { anvil: { hz: 740, ratios: [1, 1.41, 2.13], beats: [2, 4] } },
    },
  },

  nullspire: {
    id: 'nullspire',
    bpm: 138,
    root: 62,
    scale: SCALES.nullspire,
    bars: 8,
    motif: 'nullspire',
    sound: {
      style: 'nullspire',
      lead: { name: 'saw brass', wave: 'sawtooth', instrument: 'sawBrass', lowpass: 2400, cutoff: 2400 },
      bass: {
        name: '8th pedal', instrument: 'pedalBass', notes: NULLSPIRE_BASS,
        noteNames: ['D2', 'Bb1', 'C2', 'A1'],
      },
      arp: {
        name: '16th square arp', instrument: 'squareArp', offsets: NULLSPIRE_ARP,
        semitones: NULLSPIRE_ARP, gain: 0.22, lowpass: 2800, cutoff: 2800,
      },
      chordArp: {
        name: '16th square arp', instrument: 'squareArp', offsets: NULLSPIRE_ARP,
        semitones: NULLSPIRE_ARP, gain: 0.22, lowpass: 2800, cutoff: 2800,
      },
      snareRoll: { intoBars: [4, 8] },
      timpani: { hz: [146.8, 110], frequencies: [146.8, 110] },
      drums: { timpani: [146.8, 110], snareRollInto: [4, 8] },
      accentPerc: {},
    },
  },

  wickwell: {
    id: 'wickwell',
    bpm: 134,
    root: 69,
    scale: SCALES.wickwell,
    bars: 8,
    motif: 'wickwell',
    sound: {
      style: 'wickwell',
      lead: { name: 'plucked rope', wave: 'triangle', instrument: 'pluck', lowpass: 3600, cutoff: 3600 },
      bass: { name: 'bass', instrument: 'bass' },
      arp: { name: 'plucked rope', instrument: 'pluckArp', lowpass: 3000, cutoff: 3000 },
      chordArp: { name: 'plucked rope', instrument: 'pluckArp', lowpass: 3000, cutoff: 3000 },
      barrelDrum: { from: 185, to: 55 },
      drums: { barrelDrum: { from: 185, to: 55 } },
    },
  },

  clockloft: {
    id: 'clockloft',
    bpm: 140,
    root: 60,
    scale: SCALES.clockloft,
    bars: 8,
    motif: 'clockloft',
    sound: {
      style: 'clockloft',
      lead: { name: 'tower bells', wave: 'sine', instrument: 'bell', harmonics: [1, 2], lowpass: 4600, cutoff: 4600 },
      bass: { name: 'clock bass', instrument: 'bass' },
      arp: { name: 'tower bells', instrument: 'towerBell', lowpass: 3600, cutoff: 3600 },
      chordArp: { name: 'tower bells', instrument: 'towerBell', lowpass: 3600, cutoff: 3600 },
      tickingGears: { hz: [1800, 2400], instruments: ['tick', 'tick'] },
      drums: { tickingGears: true },
      accentPerc: { tickingGears: { hz: [1800, 2400] } },
    },
  },
};
// Graybox falls back to mossgear; keep the alias reachable but out of the named theme list.
Object.defineProperty(themeTable, 'graybox', { value: themeTable.mossgear, enumerable: false });
export const THEMES = deepFreeze(themeTable);

/** A neutral sound description for the two stings, so they share the bus helpers. */
export const STING_THEME = deepFreeze({
  id: 'sting',
  root: 60,
  scale: SCALES.menu,
  bars: 6,
  sound: {
    lead: { instrument: 'sting', lowpass: 4200, cutoff: 4200 },
    chordArp: { instrument: 'pad', lowpass: 3200, cutoff: 3200 },
    bass: { instrument: 'bass' },
  },
});

/** The written sting notes, as MIDI note, step (in 16ths) and length (in 16ths). */
export const STING_NOTES = deepFreeze({
  victory: [
    Object.freeze({ midi: 60, step: 0, length: 1 }),
    Object.freeze({ midi: 60, step: 1, length: 1 }),
    Object.freeze({ midi: 64, step: 2, length: 1 }),
    Object.freeze({ midi: 67, step: 3, length: 2 }),
    Object.freeze({ midi: 64, step: 5, length: 1 }),
    Object.freeze({ midi: 67, step: 6, length: 1 }),
    Object.freeze({ midi: 72, step: 7, length: 6 }),
  ],
  defeat: [
    Object.freeze({ midi: 67, step: 0, length: 2 }),
    Object.freeze({ midi: 65, step: 2, length: 2 }),
    Object.freeze({ midi: 63, step: 4, length: 2 }),
    Object.freeze({ midi: 62, step: 6, length: 2 }),
    Object.freeze({ midi: 60, step: 8, length: 5 }),
  ],
});

/** Everything about the two stings: melody, bass bars and the optional calm pad. */
export const STINGS = deepFreeze({
  victory: {
    notes: STING_NOTES.victory,
    bassBars: [0, 1],
    bassNotes: [36, 36, 43, 36],
    pad: { fromBar: 2, bars: 4, midis: [60, 64, 67, 71, 74], db: -6, gain: 10 ** (-6 / 20) },
    stopAtBar: null,
  },
  defeat: {
    notes: STING_NOTES.defeat,
    bassBars: [0, 1],
    bassNotes: [43, 41, 40, 38],
    pad: null,
    stopAtBar: 2,
  },
});

/**
 * Looks up a theme. Graybox and unknown arena ids fall back to mossgear, as the brief asks.
 * @param {string} id theme or arena id
 * @returns {(typeof THEMES)[keyof typeof THEMES]} theme descriptor
 */
export function themeFor(id) {
  if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(THEMES, id)) {
    return THEMES[id];
  }
  return THEMES.mossgear;
}

/**
 * Resolves an arena id to a theme key.
 * @param {string} arenaId arena id
 * @returns {string} one of ARENA_THEME_KEYS
 */
export function arenaThemeKey(arenaId) {
  return typeof arenaId === 'string' && ARENA_THEME_KEYS.includes(arenaId) ? arenaId : 'mossgear';
}

/**
 * Lead lowpass base frequency of a theme descriptor.
 * @param {object|null|undefined} theme theme descriptor
 * @returns {number} Hz
 */
export function leadLowpassOf(theme) {
  const value = theme?.sound?.lead?.lowpass ?? theme?.sound?.lead?.cutoff;
  return Number.isFinite(value) && value > 0 ? value : 3400;
}

/**
 * Chord/arpeggio lowpass base frequency of a theme descriptor.
 * @param {object|null|undefined} theme theme descriptor
 * @returns {number} Hz
 */
export function arpLowpassOf(theme) {
  const value = theme?.sound?.chordArp?.lowpass ?? theme?.sound?.arp?.lowpass
    ?? theme?.sound?.lead?.lowpass ?? theme?.sound?.lead?.cutoff;
  return Number.isFinite(value) && value > 0 ? value : 3000;
}

export default THEMES;
