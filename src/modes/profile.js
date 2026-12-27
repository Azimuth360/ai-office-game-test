// OPUS PACK (C1). Protected: a mistake here destroys player progress. Report a fault, do not edit it.
// Loading, migrating and saving the player's profile, and the pure step that adds a match result to it.
import { ENUMS } from '../contracts/constants.js';
import { assertValid, createProfile, validate } from '../contracts/types.js';

export const PROFILE_STORAGE_KEY = 'fuse-riot.profile';
/** Holds the last saved text that could not be used, exactly as it was. */
export const PROFILE_BACKUP_KEY = 'fuse-riot.profile.backup';
export const PROFILE_VERSION = createProfile().version;

/**
 * MIGRATIONS[n] turns a version n profile into version n + 1. Each step is pure and sets `version` itself.
 * Whoever raises the version in `createProfile` adds a step here and never changes an old one.
 */
export const MIGRATIONS = Object.freeze({});

const MAX_UINT = 0xffffffff;
const add = (a, b) => Math.min(a + b, MAX_UINT); // a total past the limit would make the whole save invalid

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isUint = (v) => Number.isInteger(v) && v >= 0 && v <= MAX_UINT;

/** The contract allows any JSON in `bestTicks` and nested stars. The game needs flat tables keyed by stage id. */
const isUsable = (p) => validate('ProfileState', p).length === 0
  && Object.values(p.stars).every(isUint)
  && isObject(p.bestTicks) && Object.values(p.bestTicks).every(isUint);

/**
 * Brings a parsed save up to `target`, one version at a time.
 * @param {*} raw   parsed JSON of any shape; never changed
 * @returns {object|null} a usable profile, or null if the save is damaged, newer than this game, or has no path
 */
export function migrateProfile(raw, steps = MIGRATIONS, target = PROFILE_VERSION) {
  if (!isObject(raw) || !isUint(raw.version) || raw.version > target) return null;
  let profile = structuredClone(raw);
  try {
    while (profile.version < target) {
      const from = profile.version;
      if (!Object.hasOwn(steps, from)) return null;
      profile = steps[from](profile);
      if (profile.version !== from + 1) return null;
    }
    return isUsable(profile) ? profile : null;
  } catch {
    return null; // a step met a save it could not read
  }
}

/** @returns {object|null} the profile in this text, or null */
function parseProfile(text) {
  try {
    return migrateProfile(JSON.parse(text));
  } catch {
    return null;
  }
}

const hasText = (text) => typeof text === 'string' && text !== '';

/**
 * Reads the saved profile. Never throws. A save that cannot be used is copied to PROFILE_BACKUP_KEY and a new
 * profile is returned; the saved text itself stays until the next `saveProfile`.
 * @param {{getItem: Function, setItem: Function}|null} [storage]
 * @returns {object} a valid ProfileState
 */
export function loadProfile(storage) {
  try {
    const text = storage?.getItem(PROFILE_STORAGE_KEY);
    if (!hasText(text)) return createProfile();
    const profile = parseProfile(text);
    if (profile) return profile;
    storage.setItem(PROFILE_BACKUP_KEY, text);
  } catch {
    // Storage is blocked or full. The game still runs, and saveProfile will not overwrite what it cannot back up.
  }
  return createProfile();
}

/**
 * Writes the profile. Storage faults are ignored, because losing a save must not stop the game. A saved text that
 * cannot be used is only overwritten once it is safe under PROFILE_BACKUP_KEY.
 * @param {{getItem: Function, setItem: Function}|null} storage
 * @param {object} profile   a ProfileState
 * @returns {object} the same profile
 * @throws {TypeError} for an unusable profile, which would read as a damaged save next time
 */
export function saveProfile(storage, profile) {
  assertValid('ProfileState', profile);
  if (profile.version !== PROFILE_VERSION || !isUsable(profile)) {
    throw new TypeError('saveProfile: needs the current version, and flat stars and bestTicks');
  }
  try {
    const old = storage?.getItem(PROFILE_STORAGE_KEY);
    if (hasText(old) && !parseProfile(old)) storage.setItem(PROFILE_BACKUP_KEY, old);
    storage?.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Nothing was overwritten that is not backed up.
  }
  return profile;
}

/**
 * The one star rule: 1 for a clear, 2 with two medals, 3 with four.
 * @param {boolean} cleared
 * @param {string[]} medals   repeated and unknown names do not count
 * @returns {0|1|2|3}
 */
export function starCount(cleared, medals) {
  if (!cleared) return 0;
  const earned = ENUMS.Medal.filter((medal) => medals.includes(medal)).length;
  if (earned >= 4) return 3;
  return earned >= 2 ? 2 : 1;
}

const read = (table, key) => (Object.hasOwn(table, key) ? table[key] : null);

/**
 * Adds one finished match to a profile. Pure: neither argument changes, and equal arguments give equal results.
 * Call it once per result, because every call counts the match again.
 *
 * - `stars` and `bestTicks` are flat tables keyed by StageDef.id. A key exists once the stage was cleared.
 * - Stars never fall and times never rise. Each new star is worth one token.
 * - KOs, ring-outs, bonks and the best chain count the human seats together, not bots and rivals.
 *
 * @param {object} profile   a ProfileState
 * @param {object} result   a MatchResult. Anything else returns the same profile
 * @param {object} context
 * @param {object[]} context.slots   the slots of the MatchConfig. A MatchResult does not say who was human
 * @param {object[]} [context.campaigns]   the CampaignDefs. A stage that is not in them earns only totals
 * @returns {object} a new ProfileState
 */
export function applyResult(profile, result, { slots, campaigns = [] } = {}) {
  if (validate('MatchResult', result).length) return profile;
  if (!Array.isArray(slots)) throw new TypeError('applyResult: needs the slots of the match');

  const humans = slots.flatMap((slot, seat) => (slot.kind === 'human' ? [seat] : []));
  const players = result.players.filter((p) => humans.includes(p.playerId));
  const won = result.mode === 'campaign'
    ? result.cleared
    : humans.some((seat) => slots[seat].team === result.winnerTeam);
  const sum = (key) => players.reduce((total, p) => add(total, p[key]), 0);

  const { totals } = profile;
  const next = {
    ...profile,
    unlocked: [...profile.unlocked],
    stars: { ...profile.stars },
    bestTicks: { ...profile.bestTicks },
    totals: {
      ...totals,
      matches: add(totals.matches, 1),
      wins: add(totals.wins, won ? 1 : 0),
      kos: add(totals.kos, sum('kos')),
      ringOuts: add(totals.ringOuts, sum('ringOuts')),
      bonkKos: add(totals.bonkKos, sum('bonkKos')),
      bestChain: Math.max(totals.bestChain, ...players.map((p) => p.bestChain)),
    },
  };

  const campaign = campaigns.find((c) => c.id === result.campaignId);
  const stage = result.mode === 'campaign' ? campaign?.stages[result.stage] : undefined;
  if (!stage || !result.cleared) return next;

  const before = read(profile.stars, stage.id) ?? 0;
  const stars = Math.max(before, starCount(true, result.medals));
  next.stars[stage.id] = stars;
  next.tokens = add(profile.tokens, stars - before);
  next.bestTicks[stage.id] = Math.min(read(profile.bestTicks, stage.id) ?? MAX_UINT, result.ticks);
  for (const key of stage.rewards) if (!next.unlocked.includes(key)) next.unlocked.push(key);
  if (stage.objective === 'boss') next.totals.bosses = add(totals.bosses, 1);
  return next;
}
