// Pure profile progress queries for the campaign screens. No DOM and no imports.

/** @param {*} value candidate object */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @param {*} value candidate stars table */
function starsTable(profile) {
  if (!isPlainObject(profile)) return null;
  return isPlainObject(profile.stars) ? profile.stars : null;
}

/**
 * Reads the flat star key for one stage. Missing or malformed entries read as zero.
 *
 * @param {object|null} profile ProfileState-shaped object
 * @param {object|null} stage StageDef-shaped object
 * @returns {number} 0-3 stars
 */
export function starsFor(profile, stage) {
  if (!isPlainObject(stage) || typeof stage.id !== 'string') return 0;
  const table = starsTable(profile);
  if (!table) return 0;
  if (!Object.prototype.hasOwnProperty.call(table, stage.id)) return 0;
  const value = table[stage.id];
  return Number.isInteger(value) && value >= 0 && value <= 3 ? value : 0;
}

/**
 * True when the stage's star key exists in the profile, even when the value is 0.
 *
 * @param {object|null} stage StageDef-shaped object
 * @param {object|null} profile ProfileState-shaped object
 * @returns {boolean} whether the stage has been cleared
 */
export function isCleared(stage, profile) {
  if (!isPlainObject(stage) || typeof stage.id !== 'string') return false;
  const table = starsTable(profile);
  if (!table) return false;
  return Object.prototype.hasOwnProperty.call(table, stage.id);
}

/**
 * True when every unlock key required by a campaign is present in the profile.
 *
 * @param {object|null} campaign CampaignDef-shaped object
 * @param {object|null} profile ProfileState-shaped object
 * @returns {boolean} whether the campaign is unlocked
 */
export function isUnlocked(campaign, profile) {
  const requires = isPlainObject(campaign) && Array.isArray(campaign.requires)
    ? campaign.requires
    : [];
  const unlocked = isPlainObject(profile) && Array.isArray(profile.unlocked)
    ? profile.unlocked
    : [];
  return requires.every((key) => unlocked.includes(key));
}

/**
 * Returns the raw stage array for a campaign, or [] when the campaign is missing.
 *
 * @param {object|null} campaign CampaignDef-shaped object
 * @returns {object[]} stage list
 */
function stageList(campaign) {
  return isPlainObject(campaign) && Array.isArray(campaign.stages) ? campaign.stages : [];
}

/**
 * Finds the 0-based index of the first open stage without a clear.
 * Stage 0 is always open; stage i opens once stage i - 1 has a clear.
 * Returns -1 when every stage is cleared or the campaign has no stages.
 *
 * @param {object|null} campaign CampaignDef-shaped object
 * @param {object|null} profile ProfileState-shaped object
 * @returns {number} stage index, or -1
 */
export function nextStage(campaign, profile) {
  const stages = stageList(campaign);
  for (let index = 0; index < stages.length; index += 1) {
    const stage = stages[index];
    if (!isPlainObject(stage)) continue;
    const open = index === 0 || isCleared(stages[index - 1], profile);
    if (open && !isCleared(stage, profile)) return index;
  }
  return -1;
}

/**
 * Totals a campaign's earned stars, possible stars and cleared stages.
 * `earned` and `possible` are enumerable; the aliases are non-enumerable convenience reads.
 *
 * @param {object|null} campaign CampaignDef-shaped object
 * @param {object|null} profile ProfileState-shaped object
 * @returns {{earned: number, possible: number}} star totals
 */
export function totals(campaign, profile) {
  const stages = stageList(campaign);
  let earned = 0;
  let cleared = 0;
  for (const stage of stages) {
    if (!isPlainObject(stage)) continue;
    earned += starsFor(profile, stage);
    if (isCleared(stage, profile)) cleared += 1;
  }
  const possible = stages.length * 3;
  const result = { earned, possible };
  Object.defineProperties(result, {
    stars: { value: earned, enumerable: false },
    maxStars: { value: possible, enumerable: false },
    total: { value: possible, enumerable: false },
    cleared: { value: cleared, enumerable: false },
    stageCount: { value: stages.length, enumerable: false },
  });
  return result;
}
