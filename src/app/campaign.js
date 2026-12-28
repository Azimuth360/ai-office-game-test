// Campaign wiring helpers: coming-soon stages, carried slots and the profile store.
// Pure apart from the injected storage: no DOM and no clock or randomness.
import { campaignRegistry } from '../campaigns/index.js';
import { applyResult, loadProfile, saveProfile, starCount } from '../modes/profile.js';
import { carrySlots } from '../modes/campaign-run.js';

/**
 * Switch that keeps boss stages shut when false. It is true now because the boss brains
 * are ready; set it back to false to mark every boss stage "coming soon" again.
 */
export const BOSSES_READY = true;

/** @param {*} value candidate object */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Returns the ids of every boss stage that cannot be played yet.
 *
 * @param {object[]} [campaigns] CampaignDefs in menu order
 * @param {boolean} [ready] true once the boss brains are ready
 * @returns {string[]} boss stage ids, or [] when ready
 */
export function comingSoonStages(campaigns = campaignRegistry, ready = BOSSES_READY) {
  if (ready) return [];
  const list = Array.isArray(campaigns) ? campaigns : [];
  const ids = [];
  for (const campaign of list) {
    if (!isObject(campaign)) continue;
    const stages = Array.isArray(campaign.stages) ? campaign.stages : [];
    for (const stage of stages) {
      if (!isObject(stage) || stage.objective !== 'boss') continue;
      if (typeof stage.id === 'string' && stage.id !== '' && !ids.includes(stage.id)) {
        ids.push(stage.id);
      }
    }
  }
  return ids;
}

/**
 * Finds one campaign by id.
 *
 * @param {object[]} campaigns CampaignDefs
 * @param {string} campaignId campaign id
 * @returns {object|null} the CampaignDef, or null
 */
export function findCampaign(campaigns, campaignId) {
  if (!Array.isArray(campaigns) || typeof campaignId !== 'string') return null;
  return campaigns.find((campaign) => isObject(campaign) && campaign.id === campaignId) ?? null;
}

/**
 * Finds one stage by campaign id and 0-based stage index.
 *
 * @param {object[]} campaigns CampaignDefs
 * @param {string} campaignId campaign id
 * @param {number} stageIndex 0-based stage index
 * @returns {object|null} the StageDef, or null
 */
export function findStage(campaigns, campaignId, stageIndex) {
  const campaign = findCampaign(campaigns, campaignId);
  if (!campaign || !Array.isArray(campaign.stages)) return null;
  if (!Number.isInteger(stageIndex) || stageIndex < 0) return null;
  const stage = campaign.stages[stageIndex];
  return isObject(stage) ? stage : null;
}

/**
 * True when a stage is a boss stage that cannot be started yet.
 *
 * @param {object[]} campaigns CampaignDefs
 * @param {string} campaignId campaign id
 * @param {number} stageIndex 0-based stage index
 * @param {boolean} [ready] true once the boss brains are ready
 * @returns {boolean} whether battle should refuse the stage start
 */
export function isComingSoonStage(
  campaigns,
  campaignId,
  stageIndex,
  ready = BOSSES_READY,
) {
  if (ready) return false;
  const stage = findStage(campaigns, campaignId, stageIndex);
  return Boolean(stage && stage.objective === 'boss');
}

/**
 * Returns the reward keys that are locked right now: `arena:<id>` and `preset:<id>`
 * rewards that a reachable stage can grant and the profile does not hold yet.
 *
 * Reachability is a least fixed point: a stage can be reached when the campaign's
 * requirements are unlocked or earned at another reachable stage and no stage up to it
 * (inclusive) is coming soon. Rewards of unreachable stages stay open, so nobody is
 * locked out of an arena or preset that cannot be earned. Cyclic requirements never
 * hang; a cycle with no entry point cannot be reached.
 *
 * @param {object[]} campaigns CampaignDefs in menu order
 * @param {object|null} profile ProfileState, or a damaged/missing value
 * @param {string[]} [comingSoon] coming-soon stage ids
 * @returns {string[]} locked reward keys in campaign, stage and reward order
 */
export function lockedKeys(campaigns, profile, comingSoon = comingSoonStages(campaigns)) {
  const list = Array.isArray(campaigns) ? campaigns : [];
  const soon = new Set(
    Array.isArray(comingSoon)
      ? comingSoon.filter((id) => typeof id === 'string' && id !== '')
      : [],
  );
  const unlocked = new Set();
  if (isObject(profile) && Array.isArray(profile.unlocked)
    && profile.unlocked.every((key) => typeof key === 'string')) {
    for (const key of profile.unlocked) {
      if (typeof key === 'string' && key !== '') unlocked.add(key);
    }
  }

  const earned = new Set(unlocked);
  const reachableRewards = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const campaign of list) {
      if (!isObject(campaign)) continue;
      const requires = Array.isArray(campaign.requires) ? campaign.requires : [];
      if (!requires.every((key) => typeof key === 'string' && earned.has(key))) continue;
      const stages = Array.isArray(campaign.stages) ? campaign.stages : [];
      let blocked = false;
      for (const stage of stages) {
        if (!isObject(stage)) continue;
        if (typeof stage.id === 'string' && soon.has(stage.id)) blocked = true;
        if (blocked) continue;
        const rewards = Array.isArray(stage.rewards) ? stage.rewards : [];
        for (const key of rewards) {
          if (typeof key !== 'string' || key === '') continue;
          reachableRewards.add(key);
          if (!earned.has(key)) {
            earned.add(key);
            changed = true;
          }
        }
      }
    }
  }

  const locked = [];
  const seen = new Set();
  for (const campaign of list) {
    if (!isObject(campaign)) continue;
    const stages = Array.isArray(campaign.stages) ? campaign.stages : [];
    for (const stage of stages) {
      if (!isObject(stage)) continue;
      const rewards = Array.isArray(stage.rewards) ? stage.rewards : [];
      for (const key of rewards) {
        if (typeof key !== 'string') continue;
        if (!key.startsWith('arena:') && !key.startsWith('preset:')) continue;
        if (seen.has(key)) continue;
        seen.add(key);
        if (reachableRewards.has(key) && !unlocked.has(key)) locked.push(key);
      }
    }
  }
  return locked;
}

/**
 * Builds the MatchConfig for one campaign stage start: one round to clear and the
 * carry-over slots from the previous stage's newest cleared result.
 *
 * @param {object} config a valid campaign MatchConfig from the lobby
 * @param {{campaigns?: object[], previous?: object|null}} [options] campaign list and previous result
 * @returns {object} a fresh MatchConfig with roundsToWin 1 and carried slots
 */
export function prepareCampaignStart(config, { campaigns = campaignRegistry, previous = null } = {}) {
  if (!isObject(config)) return config;
  const campaign = findCampaign(campaigns, config.campaignId);
  const slots = carrySlots(campaign, config.stage, config.slots, previous);
  return { ...config, slots, roundsToWin: 1 };
}

/**
 * Creates the profile store used by the battle app. Loads the profile once, keeps the
 * newest cleared result of every campaign stage in memory for this session, applies each
 * finished match once and saves it when storage permits.
 *
 * @param {{getItem: Function, setItem: Function}|null} [storage] profile storage or null
 * @param {{campaigns?: object[]}} [options] CampaignDefs used for unlock rewards
 * @returns {{
 *   getProfile: () => object,
 *   getCleared: (campaignId: string, stage: number) => object|null,
 *   previousCleared: (campaignId: string, stage: number) => object|null,
 *   finishMatch: (result: object, slots: object[], options?: {debug?: boolean}) => {
 *     profile: object, stars: number, unlocked: string[],
 *   },
 * }} profile store
 */
export function createProfileStore(storage = null, { campaigns = campaignRegistry } = {}) {
  const list = Array.isArray(campaigns) ? campaigns : [];
  let profile = loadProfile(storage);
  /** @type {Map<string, object>} newest cleared result by campaign id and stage */
  const cleared = new Map();
  const keyOf = (campaignId, stage) => `${campaignId}:${stage}`;

  /** @param {string} campaignId campaign id @param {number} stage 0-based stage index */
  function getCleared(campaignId, stage) {
    if (typeof campaignId !== 'string' || !Number.isInteger(stage) || stage < 0) return null;
    return cleared.get(keyOf(campaignId, stage)) ?? null;
  }

  return {
    getProfile: () => profile,

    getCleared,

    /**
     * Returns the newest cleared result of the stage immediately before `stage`.
     *
     * @param {string} campaignId campaign id
     * @param {number} stage 0-based target stage index
     * @returns {object|null} previous stage's cleared result, or null
     */
    previousCleared(campaignId, stage) {
      if (!Number.isInteger(stage) || stage <= 0) return null;
      return getCleared(campaignId, stage - 1);
    },

    /**
     * Applies one finished match result to the profile, once. A debug match changes
     * nothing. Storage faults never throw.
     *
     * @param {object} result a MatchResult
     * @param {object[]} slots the slots of the match config
     * @param {{debug?: boolean}} [options] debug skips profile changes and saving
     * @returns {{profile: object, stars: number, unlocked: string[]}} outcome for the screen
     */
    finishMatch(result, slots, { debug = false } = {}) {
      const base = profile;
      const clearedRun = Boolean(result && result.cleared === true);
      const medals = result && Array.isArray(result.medals) ? result.medals : [];
      const stars = starCount(clearedRun, medals);
      if (debug) return { profile: base, stars, unlocked: [] };

      let next = base;
      try {
        next = applyResult(base, result, { slots, campaigns: list });
        saveProfile(storage, next);
      } catch {
        next = base;
      }
      profile = next;

      const unlocked = [];
      if (next !== base && Array.isArray(next.unlocked) && Array.isArray(base.unlocked)) {
        const before = new Set(base.unlocked);
        for (const key of next.unlocked) if (!before.has(key)) unlocked.push(key);
      }
      if (result && result.cleared === true && typeof result.campaignId === 'string'
        && Number.isInteger(result.stage)) {
        cleared.set(keyOf(result.campaignId, result.stage), result);
      }
      return { profile: next, stars, unlocked };
    },
  };
}

export default createProfileStore;
