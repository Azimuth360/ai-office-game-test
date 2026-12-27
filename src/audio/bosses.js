// Boss themes: three stages for each of the three bosses. Stage tempos rise, and the last stage
// moves up two semitones while shrinking from eight bars to four.
import { deepFreeze } from '../contracts/constants.js';
import { SCALES } from './music/motifs.js';

const stageList = (bpms, bars, semitones) => Object.freeze(bpms.map((bpm, index) => Object.freeze({
  stage: index + 1,
  bpm,
  bars: bars[index],
  semitones: semitones[index],
})));

const ANVIL = Object.freeze({ hz: 740, ratios: Object.freeze([1, 1.41, 2.13]), beats: Object.freeze([2, 4]) });

/** The three boss themes, each with its three stage tempo/bar/key rows and its sound palette. */
export const BOSS_THEMES = deepFreeze({
  overwick: {
    id: 'overwick',
    motif: 'overwick',
    root: 62,
    scale: SCALES.nullspire,
    scaleName: 'nullspire',
    bpm: [144, 150, 158],
    bpms: [144, 150, 158],
    bars: [8, 8, 4],
    semitones: [0, 0, 2],
    stages: stageList([144, 150, 158], [8, 8, 4], [0, 0, 2]),
    feel: 'slow march',
    sound: {
      style: 'slow march',
      feel: 'slow march',
      slowMarch: true,
      lowBrass: true,
      lead: { name: 'low brass', wave: 'sawtooth', instrument: 'lowBrass', lowpass: 1500, cutoff: 1500 },
      bass: { name: 'low brass bass', instrument: 'lowBrass' },
      arp: { name: 'low brass fifths', instrument: 'fifth', lowpass: 1300, cutoff: 1300 },
      chordArp: { name: 'low brass fifths', instrument: 'fifth', lowpass: 1300, cutoff: 1300 },
      timpani: [73.4, 110],
      timpaniHz: [73.4, 110],
      drums: { timpani: [73.4, 110], march: true },
      accentPerc: { timpani: [73.4, 110] },
    },
  },

  kilnmaw: {
    id: 'kilnmaw',
    motif: 'kilnmaw',
    root: 64,
    scale: SCALES.cinderkettle,
    scaleName: 'cinderkettle',
    bpm: [132, 140, 150],
    bpms: [132, 140, 150],
    bars: [8, 8, 4],
    semitones: [0, 0, 2],
    stages: stageList([132, 140, 150], [8, 8, 4], [0, 0, 2]),
    feel: 'stomps',
    sound: {
      style: 'kilnmaw',
      feel: 'stomps',
      stomps: true,
      lead: { name: 'saw lead', wave: 'sawtooth', instrument: 'sawLead', lowpass: 2700, cutoff: 2700 },
      bass: { name: 'bass', instrument: 'bass' },
      arp: { name: 'fifths', instrument: 'fifth', lowpass: 2200, cutoff: 2200 },
      chordArp: { name: 'fifths', instrument: 'fifth', lowpass: 2200, cutoff: 2200 },
      anvil: ANVIL,
      drums: { stomp: true, kick: { from: 100, to: 38 } },
      accentPerc: { anvil: ANVIL },
    },
  },

  grandwick: {
    id: 'grandwick',
    motif: 'grandwick',
    root: 60,
    scale: SCALES.clockloft,
    scaleName: 'clockloft',
    bpm: [148, 154, 162],
    bpms: [148, 154, 162],
    bars: [8, 8, 4],
    semitones: [0, 0, 2],
    stages: stageList([148, 154, 162], [8, 8, 4], [0, 0, 2]),
    feel: 'racing clock',
    sound: {
      style: 'racing clock',
      feel: 'racing clock',
      racingClock: true,
      bells: { harmonics: [1, 2] },
      lead: { name: 'bells', wave: 'sine', instrument: 'bell', harmonics: [1, 2], lowpass: 4600, cutoff: 4600 },
      bass: { name: 'clock bass', instrument: 'bass' },
      arp: { name: 'tower bells', instrument: 'towerBell', lowpass: 3600, cutoff: 3600 },
      chordArp: { name: 'tower bells', instrument: 'towerBell', lowpass: 3600, cutoff: 3600 },
      tickingGears: { hz: [1800, 2400] },
      drums: { kick: { from: 120, to: 45 }, tickingGears: true },
      accentPerc: { tickingGears: { hz: [1800, 2400] } },
    },
  },
});

/**
 * Returns the theme for a boss, or null for an unknown id.
 * @param {string} bossId a BossId
 * @returns {object|null} boss theme descriptor, or null
 */
export function bossThemeFor(bossId) {
  return typeof bossId === 'string' && Object.prototype.hasOwnProperty.call(BOSS_THEMES, bossId)
    ? BOSS_THEMES[bossId]
    : null;
}

/**
 * Merges a boss theme with one of its stages into a single playing descriptor.
 * @param {string} bossId a BossId
 * @param {number} stage 1 to 3
 * @returns {object|null} stage descriptor, or null for an unknown boss id
 */
export function bossStageTheme(bossId, stage) {
  const theme = bossThemeFor(bossId);
  if (!theme) return null;
  const index = Number.isFinite(stage) ? Math.max(1, Math.min(3, Math.floor(stage))) - 1 : 0;
  const row = theme.stages[index];
  return deepFreeze({
    id: `${bossId}:${row.stage}`,
    bossId,
    stage: row.stage,
    motif: theme.motif,
    root: theme.root,
    scale: theme.scale,
    scaleName: theme.scaleName,
    bpm: row.bpm,
    bars: row.bars,
    semitones: row.semitones,
    feel: theme.feel,
    sound: theme.sound,
  });
}

export default BOSS_THEMES;
