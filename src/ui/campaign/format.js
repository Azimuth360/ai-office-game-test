// Pure display-word helpers shared by the campaign screen and HUD objective panel.

const KIND_WORDS = Object.freeze({
  char: 'character',
  character: 'character',
  arena: 'arena',
  preset: 'preset',
  palette: 'colours',
  campaign: 'campaign',
});

const ATTACK_NAMES = Object.freeze({
  slam: 'Slam',
  waxSpit: 'Wax Spit',
  spin: 'Spin',
});

/**
 * Formats ticks (60 per second) as m:ss.
 *
 * @param {number} ticks tick count
 * @returns {string} m:ss
 */
export function formatTime(ticks) {
  const safe = Math.max(0, Math.floor(Number(ticks) || 0));
  const totalSeconds = Math.floor(safe / 60);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Turns an id-style word into title words: `megaOnly` -> `Mega Only`.
 *
 * @param {*} value identifier fragment
 * @returns {string} readable words, or '' when empty
 */
export function humanizeName(value) {
  if (typeof value !== 'string') return '';
  const spaced = value.trim()
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (spaced === '') return '';
  return spaced.split(' ').map((word) => (
    word.length > 0 ? `${word[0].toUpperCase()}${word.slice(1)}` : word
  )).join(' ');
}

/**
 * Friendly boss name from a boss id, e.g. `overwick` -> `Overwick`.
 *
 * @param {*} bossId boss id
 * @returns {string} boss name, or '' when missing
 */
export function bossName(bossId) {
  return humanizeName(bossId);
}

/**
 * Friendly attack name from a BossAttack id.
 *
 * @param {*} attack attack id
 * @returns {string} attack name, or '' when missing
 */
export function attackName(attack) {
  if (typeof attack !== 'string' || attack === '') return '';
  return ATTACK_NAMES[attack] ?? humanizeName(attack);
}

/**
 * Builds the goal sentence for an objective.
 *
 * @param {*} kind ObjectiveKind
 * @param {{target?: number, clockTicks?: number, bossId?: string|null}} [options] stage or view data
 * @returns {string} goal in words
 */
export function objectiveGoal(kind, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const rawTarget = Number(opts.target);
  const target = Number.isFinite(rawTarget) && rawTarget > 0 ? Math.floor(rawTarget) : 0;
  const rawClock = Number(opts.clockTicks);
  const clockTicks = Number.isFinite(rawClock) && rawClock > 0 ? rawClock : 0;
  switch (kind) {
    case 'lastStanding':
      return 'Last crew standing';
    case 'demolish':
      return `Break ${target} points of structures`;
    case 'survive': {
      const seconds = target > 0 ? target : Math.round(clockTicks / 60);
      return `Survive ${seconds} seconds`;
    }
    case 'boss': {
      const name = bossName(opts.bossId);
      return name ? `Defeat ${name}` : 'Defeat the boss';
    }
    default:
      return typeof kind === 'string' && kind !== '' ? humanizeName(kind) : 'Objective';
  }
}

/**
 * Returns filled and empty star shapes for a 0-3 star count.
 *
 * @param {*} value star count
 * @returns {string} three star shapes
 */
export function starShapes(value) {
  const stars = Number.isInteger(value) && value >= 0 && value <= 3 ? value : 0;
  return '\u2605'.repeat(stars) + '\u2606'.repeat(3 - stars);
}

/**
 * Returns the spoken star count, e.g. `2 of 3 stars`.
 *
 * @param {*} value star count
 * @returns {string} star count words
 */
export function starWords(value) {
  const stars = Number.isInteger(value) && value >= 0 && value <= 3 ? value : 0;
  return `${stars} of 3 stars`;
}

/**
 * Splits an unlock key into its kind and name parts.
 *
 * @param {*} key unlock key such as `char:fenn`
 * @returns {{kind: string, name: string}|null} parts, or null for non-strings
 */
export function splitUnlockKey(key) {
  if (typeof key !== 'string') return null;
  const colon = key.indexOf(':');
  if (colon < 0) return { kind: '', name: key };
  return { kind: key.slice(0, colon), name: key.slice(colon + 1) };
}

/**
 * Turns an unlock key into one readable line without ever echoing the raw key.
 * Known kinds give `New character: Fenn`; unknown kinds still show the name part.
 *
 * @param {*} key unlock key such as `arena:wickwell`
 * @returns {string} readable unlock line, or '' for an unusable key
 */
export function unlockLine(key) {
  const parts = splitUnlockKey(key);
  if (!parts) return '';
  const name = humanizeName(parts.name);
  const kind = parts.kind.toLowerCase();
  const kindWord = KIND_WORDS[kind];
  if (kindWord) {
    return name ? `New ${kindWord}: ${name}` : `New ${kindWord}`;
  }
  const rawName = parts.name.trim();
  const wordName = name || humanizeName(parts.kind) || 'reward';
  const fallback = rawName && rawName !== wordName ? `${wordName} (${rawName})` : wordName;
  return `New unlock: ${fallback}`;
}

/**
 * Short reward wording for stage rows, e.g. `character: Fenn`.
 *
 * @param {*} key unlock key
 * @returns {string} readable reward line
 */
export function rewardWords(key) {
  const parts = splitUnlockKey(key);
  if (!parts) return '';
  const name = humanizeName(parts.name);
  const kind = parts.kind.toLowerCase();
  const kindWord = KIND_WORDS[kind];
  if (kindWord) return name ? `${kindWord}: ${name}` : kindWord;
  const fallback = name || humanizeName(parts.kind) || 'reward';
  return fallback;
}
