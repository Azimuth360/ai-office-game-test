// Option defaults, normalisation and persistence helpers shared by the UI shell.

import { ENUMS } from '../contracts/constants.js';

export const OPTIONS_STORAGE_KEY = 'fuse-riot.options';
export const OPTION_KEYS = ENUMS.OptionKey;
export const VOLUME_KEYS = Object.freeze(['musicVolume', 'sfxVolume']);
export const BOOLEAN_OPTION_KEYS = Object.freeze(['muted', 'reducedMotion', 'nightMode']);

/** Defaults used when storage is missing, corrupt or silent. Booleans are 0 or 1. */
export const DEFAULT_OPTIONS = Object.freeze({
  musicVolume: 0.7,
  sfxVolume: 0.8,
  muted: 0,
  reducedMotion: 0,
  nightMode: 0,
});

const isVolumeKey = (key) => key === 'musicVolume' || key === 'sfxVolume';

/**
 * Clamps a volume to 0..1 and snaps it to 0.1 steps.
 *
 * @param {unknown} value candidate number
 * @returns {number|null} normalised 0..1 value, or null when not a finite number
 */
export function normalizeVolume(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 10) / 10;
}

/**
 * Normalises one option value for its key. Volumes are 0..1 in 0.1 steps;
 * muted, reducedMotion and nightMode are 0 or 1.
 *
 * @param {string} key option key
 * @param {unknown} value candidate value
 * @returns {number|undefined} normalised number, or undefined for an invalid key/value
 */
export function normalizeOptionValue(key, value) {
  if (!ENUMS.OptionKey.includes(key)) return undefined;
  if (isVolumeKey(key)) {
    const volume = normalizeVolume(value);
    return volume === null ? undefined : volume;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value >= 0.5 ? 1 : 0;
  return undefined;
}

/**
 * Merges any stored/partial option object over the defaults.
 *
 * @param {unknown} input partial or stored options
 * @returns {{musicVolume: number, sfxVolume: number, muted: number, reducedMotion: number, nightMode: number}}
 *   complete normalised options
 */
export function normalizeOptions(input) {
  const out = { ...DEFAULT_OPTIONS };
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const key of ENUMS.OptionKey) {
      if (!Object.hasOwn(input, key)) continue;
      const value = normalizeOptionValue(key, input[key]);
      if (value !== undefined) out[key] = value;
    }
  }
  return out;
}

/**
 * Reads saved options. Missing, throwing or corrupt storage yields defaults.
 *
 * @param {{getItem?: (key: string) => string|null}|null|undefined} storage optional storage
 * @returns {{values: object, saved: object}} complete values and the valid saved subset
 */
export function readOptions(storage) {
  const saved = {};
  let raw = null;
  try {
    if (storage && typeof storage.getItem === 'function') {
      const text = storage.getItem(OPTIONS_STORAGE_KEY);
      if (typeof text === 'string' && text.length > 0) raw = JSON.parse(text);
      else if (text && typeof text === 'object') raw = text;
    }
  } catch {
    raw = null;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const key of ENUMS.OptionKey) {
      if (!Object.hasOwn(raw, key)) continue;
      const value = normalizeOptionValue(key, raw[key]);
      if (value !== undefined) saved[key] = value;
    }
  }
  return { values: { ...DEFAULT_OPTIONS, ...saved }, saved };
}

/**
 * Persists the saved subset. Storage is optional and a throwing storage is ignored.
 *
 * @param {{setItem?: (key: string, value: string) => void}|null|undefined} storage storage
 * @param {object} saved saved option subset
 * @returns {void}
 */
export function writeOptions(storage, saved) {
  try {
    if (storage && typeof storage.setItem === 'function') {
      storage.setItem(OPTIONS_STORAGE_KEY, JSON.stringify(saved));
    }
  } catch {
    // A missing or broken storage never breaks the options screen.
  }
}
