// Profile persistence hook. This is a documented stub for M1; C1 implements safe saves.
import { createProfile } from '../contracts/types.js';

/**
 * Loads a profile. This M1 stub ignores storage and returns a fresh ProfileState.
 * C1 replaces it with safe loading, fallback on corrupt data and versioned migration.
 * @param {object} storage Optional storage adapter.
 * @returns {object} A valid ProfileState.
 */
export function loadProfile(storage) {
  return createProfile();
}

/**
 * Saves a profile. This M1 stub is a no-op that returns the profile it was given.
 * C1 replaces it with versioned storage writes and corrupt-save backup handling.
 * @param {object} storage Optional storage adapter.
 * @param {object} profile A ProfileState.
 * @returns {object} The same profile.
 */
export function saveProfile(storage, profile) {
  return profile;
}

/**
 * Applies a finished match result to a profile. This M1 stub is pure and returns the
 * profile unchanged; C1 replaces it with totals, unlock keys, stars and best ticks.
 * @param {object} profile A ProfileState.
 * @param {object} result A MatchResult.
 * @returns {object} The profile, unchanged by this stub.
 */
export function applyResult(profile, result) {
  return profile;
}
