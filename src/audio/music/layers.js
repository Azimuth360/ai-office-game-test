// Dynamic layers. A layer owns the six stem gains and the lowpass offset of the playing section.
// Layers follow the playing state, never a state that is still waiting for its bar line.
import { deepFreeze } from '../../contracts/constants.js';

/** Stem order used by every layer gain row. */
export const STEM_NAMES = Object.freeze([
  'drums', 'bass', 'chordArp', 'lead', 'accentPerc', 'tensionDrone',
]);

/** How long the battle layers stay up after their last triggering event. */
export const HOLDS = Object.freeze({ combat: 6.0, chain: 3.5 });

/** Time constants of a glide: rising layers arrive faster than falling ones. */
export const GLIDE_UP = 0.12;
export const GLIDE_DOWN = 0.4;

/** The exposed boss upgrade: accent percussion +3 dB, arpeggio up an octave, lead lowpass +900 Hz. */
export const EXPOSED_ACCENT_DB = 3;
export const EXPOSED_ACCENT_GAIN = 10 ** (EXPOSED_ACCENT_DB / 20);
export const EXPOSED_ARP_SEMITONES = 12;
export const EXPOSED_LEAD_LOWPASS = 900;

/**
 * @typedef {object} Layer
 * @property {string} name
 * @property {ReadonlyArray<number>} gains six linear gains, in STEM_NAMES order
 * @property {number} lowpass lowpass offset in Hz, applied to lead and chordArp
 * @property {number} bpmScale multiplier requested for the section tempo
 * @property {number} semitones extra semitones requested for the section key
 */

const row = (name, gains, lowpass, extra = {}) => Object.freeze({
  name,
  gains: Object.freeze(gains),
  lowpass,
  bpmScale: extra.bpmScale ?? 1,
  semitones: extra.semitones ?? 0,
});

/** All layers of the game. */
const layerTable = {
  menu: row('menu', [1, 1, 1, 1, 1, 0], 0),
  stings: row('stings', [1, 1, 1, 1, 1, 0], 0),
  exploration: row('exploration', [0.65, 0.8, 0.7, 0.55, 0.3, 0], -500),
  combat: row('combat', [1, 1, 0.9, 1, 0.75, 0], 0),
  chain: row('chain', [1.05, 1, 1.1, 1.1, 1, 0.25], 800, { bpmScale: 1.03, semitones: 1 }),
  suddenDeath: row('suddenDeath', [1.1, 1.05, 1.05, 1.1, 1, 0.45], 1000),
  boss1: row('boss1', [0.95, 1, 0.7, 1, 0.65, 0.3], 0),
  boss2: row('boss2', [1.05, 1.05, 1, 1.05, 0.9, 0.45], 500),
  boss3: row('boss3', [1.15, 1.1, 1.15, 1.15, 1.1, 0.7], 1200),
};
Object.defineProperty(layerTable, 'bossStage1', { value: layerTable.boss1, enumerable: false });
Object.defineProperty(layerTable, 'bossStage2', { value: layerTable.boss2, enumerable: false });
Object.defineProperty(layerTable, 'bossStage3', { value: layerTable.boss3, enumerable: false });
export const LAYERS = deepFreeze(layerTable);

// Friendly aliases for readers and tests that spell the boss stages out.
export const BOSS_LAYERS = Object.freeze([LAYERS.boss1, LAYERS.boss2, LAYERS.boss3]);
export const BOSS_STAGE_LAYERS = deepFreeze({
  bossStage1: LAYERS.boss1,
  bossStage2: LAYERS.boss2,
  bossStage3: LAYERS.boss3,
});

/**
 * The layer of a state when no battle event hold is active.
 * @param {string} state a MusicState
 * @param {number} [bossStage] 1 to 3
 * @returns {string} a key of LAYERS
 */
export function baseLayerName(state, bossStage = 1) {
  if (state === 'battle') return 'exploration';
  if (state === 'suddenDeath') return 'suddenDeath';
  if (state === 'boss') {
    const stage = Number.isFinite(bossStage) ? Math.max(1, Math.min(3, Math.floor(bossStage))) : 1;
    return `boss${stage}`;
  }
  return 'menu';
}

/**
 * Resolves the active layer from the playing state and the two battle hold deadlines.
 * @param {string} state playing MusicState
 * @param {{ bossStage?: number }|null} [scene]
 * @param {{ combatUntil: number, chainUntil: number }|null} [holds]
 * @param {number} [now] audio clock in seconds
 * @returns {string} a key of LAYERS
 */
export function resolveLayer(state, scene = null, holds = null, now = 0) {
  if (state === 'battle') {
    if (holds && now < holds.chainUntil) return 'chain';
    if (holds && now < holds.combatUntil) return 'combat';
    return 'exploration';
  }
  return baseLayerName(state, scene?.bossStage ?? 1);
}

/**
 * Linear gain targets of a layer, after the optional exposed boost on accentPerc.
 * @param {string} name layer key
 * @param {boolean} [exposed] whether the boss is exposed
 * @returns {number[]} six gains in STEM_NAMES order
 */
export function layerGains(name, exposed = false) {
  const layer = LAYERS[name] ?? LAYERS.menu;
  const gains = [...layer.gains];
  if (exposed) gains[STEM_NAMES.indexOf('accentPerc')] *= EXPOSED_ACCENT_GAIN;
  return gains;
}

export default LAYERS;
