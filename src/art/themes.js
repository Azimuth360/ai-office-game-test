// Arena colour themes. Every theme has the same keys so the renderer can swap
// themes without special cases. Values are CSS hex colours.
import { ENUMS } from '../contracts/constants.js';

/** All theme keys, in a fixed order. */
export const THEME_KEYS = Object.freeze([
  'floorA', 'floorB', 'trim', 'fascia', 'keyLight', 'sky', 'ground', 'fog',
]);

/**
 * @typedef {object} Theme
 * @property {string} floorA  first checker floor colour
 * @property {string} floorB  second checker floor colour
 * @property {string} trim    contrasting lip on step edges
 * @property {string} fascia  thick slab skirt and deep shadow colour
 * @property {string} keyLight colour of the single shadow-casting key light
 * @property {string} sky     background and hemisphere sky colour
 * @property {string} ground  hemisphere ground bounce colour
 * @property {string} fog     distance fog colour
 */

/** @type {Record<string, Theme>} */
export const THEMES = Object.freeze({
  graybox: Object.freeze({
    floorA: '#989898', floorB: '#8A8A8A', trim: '#D0D0D0', fascia: '#5A5A5A',
    keyLight: '#FFFFFF', sky: '#C6C6C6', ground: '#696969', fog: '#9C9C9C',
  }),
  mossgear: Object.freeze({
    floorA: '#4FAF5B', floorB: '#449C50', trim: '#C5CEC9', fascia: '#4F5A5E',
    keyLight: '#FFF2D6', sky: '#8ED4FF', ground: '#3D6E48', fog: '#7EC4F2',
  }),
  tidelock: Object.freeze({
    floorA: '#47B8C8', floorB: '#3CA6B5', trim: '#EEF4F7', fascia: '#256673',
    keyLight: '#FFF8EB', sky: '#9CEEFF', ground: '#2D7D8C', fog: '#73D6E6',
  }),
  cinderkettle: Object.freeze({
    floorA: '#4A3E46', floorB: '#3F343C', trim: '#7A6A72', fascia: '#241D22',
    keyLight: '#FFD4B0', sky: '#5E4670', ground: '#FF5E1A', fog: '#342330',
  }),
  nullspire: Object.freeze({
    floorA: '#2E3347', floorB: '#262A3C', trim: '#35E8FF', fascia: '#161A26',
    keyLight: '#C8DCFF', sky: '#495E99', ground: '#1A1E30', fog: '#191F33',
  }),
  clockloft: Object.freeze({
    floorA: '#A6754B', floorB: '#97673F', trim: '#DFB24C', fascia: '#4B2E1E',
    keyLight: '#FFE4A8', sky: '#D8B88C', ground: '#4A3222', fog: '#6E523E',
  }),
  // Dusk scrapyard: rusted plates, brass trim and a low orange sunset.
  wickwell: Object.freeze({
    floorA: '#7B5A45', floorB: '#6C4D3A', trim: '#D8B364', fascia: '#33262B',
    keyLight: '#FFC88C', sky: '#C97A60', ground: '#44303B', fog: '#80545F',
  }),
});

/** Every ArenaId has a theme. */
export const MISSING_THEME_IDS = Object.freeze(ENUMS.ArenaId.filter((id) => !Object.hasOwn(THEMES, id)));

/**
 * Returns the theme for an ArenaId, falling back to the plain graybox theme.
 * @param {string} id
 * @returns {Theme}
 */
export function getTheme(id) {
  return THEMES[id] ?? THEMES.graybox;
}

export const themes = THEMES;
export const themeFor = getTheme;

/**
 * Darkens a hex colour by multiplying each sRGB channel. Used for side faces
 * (22% darker) and the slab skirt.
 * @param {string} hex
 * @param {number} factor  0..1, where 0.78 is 22% darker
 * @returns {string}
 */
export function shadeHex(hex, factor) {
  const text = String(hex).replace('#', '');
  const full = text.length === 3 ? text.split('').map((c) => c + c).join('') : text.padEnd(6, '0');
  const channels = [0, 2, 4].map((i) => {
    const value = Number.parseInt(full.slice(i, i + 2), 16);
    return Math.max(0, Math.min(255, Math.round((Number.isFinite(value) ? value : 0) * factor)));
  });
  return `#${channels.map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}
