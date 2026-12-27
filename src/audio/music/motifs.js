// Every melody in the game lives here, as plain numbers, so that a person can read them in one place.
// A motif has four lines of eight eighth notes. Values are semitones from the theme root, null is a rest.
// For an eight-bar tune the line is floor(bar / 2) % 4; for a four-bar tune it is bar % 4.
import { deepFreeze } from '../../contracts/constants.js';

/** Pitch-class scales, in semitones from the theme root. All motifs use only these classes (plus octaves). */
const scaleTable = {
  menu: [0, 2, 4, 5, 7, 9, 11],
  mossgear: [0, 2, 4, 5, 7, 9, 11],
  tidelock: [0, 2, 4, 6, 7, 9, 11],
  cinderkettle: [0, 1, 3, 5, 7, 8, 10],
  nullspire: [0, 2, 3, 5, 7, 8, 10, 11],
  wickwell: [0, 2, 3, 5, 7, 9, 10],
  clockloft: [0, 2, 3, 5, 7, 8, 11],
};
// Graybox has no theme of its own: it plays mossgear. The alias is non-enumerable so the named table stays tidy.
Object.defineProperty(scaleTable, 'graybox', { value: scaleTable.mossgear, enumerable: false });
export const SCALES = deepFreeze(scaleTable);

/** The menu lifts its fourth at bar four. */
export const MENU_BAR4_SCALE = deepFreeze([0, 2, 4, 6, 7, 9, 11]);

// The first four arena tunes are the reference motifs of the brief. The rest were written for this game.
const motifTable = {
  menu: [
    [0, 2, 4, 7, 9, 7, 4, 2],
    [4, 5, 7, 9, 11, 9, 7, 5],
    [7, 9, 11, 12, 11, 9, 7, 4],
    [2, 4, 5, 7, 9, 7, 5, 4],
  ],
  mossgear: [
    [0, 4, 7, 12, 11, 7, 4, 2],
    [9, 7, 4, 0, 2, 4, 7, 9],
    [0, 4, 7, 14, 12, 11, 9, 7],
    [5, 7, 9, 11, 12, 11, 9, 7],
  ],
  tidelock: [
    [0, 4, 6, 7, 12, 11, 7, 6],
    [4, 7, 9, 11, 9, 7, 4, 2],
    [0, 6, 7, 11, 14, 12, 11, 7],
    [9, 7, 6, 4, 2, 4, 7, 0],
  ],
  cinderkettle: [
    [0, 1, 0, 5, 7, 5, 1, 0],
    [3, 5, 7, 8, 7, 5, 3, 1],
    [0, 7, 8, 7, 10, 8, 7, 5],
    [8, 7, 5, 3, 1, 0, -2, 0],
  ],
  nullspire: [
    [0, 3, 7, 10, 12, 10, 7, 5],
    [8, 7, 5, 3, 5, 7, 3, 2],
    [0, 7, 12, 15, 14, 12, 10, 7],
    [8, 10, 12, 11, 12, 10, 7, 0],
  ],
  wickwell: [
    [0, 2, 3, 5, 7, 5, 3, 2],
    [5, 7, 9, 10, 12, 10, 9, 7],
    [3, 5, 7, 9, 10, 9, 7, 5],
    [7, 5, 3, 2, 0, 2, 3, 0],
  ],
  clockloft: [
    [0, 3, 7, 8, 11, 8, 7, 3],
    [5, 7, 8, 11, 12, 11, 8, 7],
    [7, 8, 11, 12, 11, 8, 7, 3],
    [3, 5, 7, 8, 7, 5, 3, 0],
  ],
  overwick: [
    [0, 0, 3, 7, 8, 7, 3, 0],
    [5, 3, 0, -2, 0, 3, 5, 7],
    [8, 7, 5, 3, 5, 7, 10, 8],
    [7, 5, 3, 0, 2, 0, 3, 0],
  ],
  kilnmaw: [
    [0, 1, 3, 5, 7, 5, 3, 1],
    [5, 7, 8, 10, 8, 7, 5, 3],
    [7, 5, 3, 1, 0, 1, 3, 5],
    [10, 8, 7, 5, 3, 1, 0, 0],
  ],
  grandwick: [
    [0, 3, 5, 8, 11, 12, 11, 8],
    [7, 8, 11, 12, 11, 8, 7, 5],
    [3, 5, 7, 8, 11, 8, 7, 5],
    [2, 3, 5, 7, 8, 7, 3, 0],
  ],
};
Object.defineProperty(motifTable, 'graybox', { value: motifTable.mossgear, enumerable: false });
export const MOTIFS = deepFreeze(motifTable);

/** Length in bars of each looping tune. Boss stages override this with 8, 8 and 4. */
const barTable = {
  menu: 8,
  mossgear: 8,
  tidelock: 8,
  cinderkettle: 8,
  nullspire: 8,
  wickwell: 8,
  clockloft: 8,
  overwick: 8,
  kilnmaw: 8,
  grandwick: 8,
};
Object.defineProperty(barTable, 'graybox', { value: 8, enumerable: false });
export const MOTIF_BARS = deepFreeze(barTable);

/**
 * Picks the motif line for a bar.
 * @param {number} bar bars since the section began, from 0
 * @param {number} [bars] 8 for the long tune, 4 for the short loop
 * @returns {number} 0 to 3
 */
export function lineForBar(bar, bars = 8) {
  const b = Number.isFinite(bar) && bar >= 0 ? Math.floor(bar) : 0;
  return bars === 4 ? b % 4 : Math.floor(b / 2) % 4;
}

/**
 * Returns the eight eighth-note cells for a bar, or null for an unknown motif.
 * @param {string} theme motif key
 * @param {number} bar bar since the section began
 * @param {number} [bars] 8 or 4
 * @returns {ReadonlyArray<number|null>|null}
 */
export function motifFor(theme, bar, bars = 8) {
  const lines = Object.prototype.hasOwnProperty.call(MOTIFS, theme) ? MOTIFS[theme] : null;
  if (!lines) return null;
  return lines[lineForBar(bar, bars)];
}

export default MOTIFS;
