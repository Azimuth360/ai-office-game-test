// Version 2 art manifest. The manifest ships empty so both art modes draw the
// procedural picture built by the views. Entries are plain data and validated
// before any file is fetched.
import { deepFreeze, ENUMS } from '../../contracts/constants.js';

/** Largest allowed .glb file size in bytes. */
export const MAX_GLB_BYTES = 8388608;

/** The shipped manifest. It is deeply frozen and holds no assets yet. */
export const V2_MANIFEST = deepFreeze({ version: 1, assets: [] });

const ID_PATTERN = /^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/;
const FILE_PATTERN = /^[A-Za-z0-9_/-]+\.glb$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const ENTRY_KEYS = Object.freeze(['id', 'file', 'bytes', 'sha256', 'group']);
const MANIFEST_KEYS = Object.freeze(['version', 'assets']);

/**
 * Checks one manifest entry and returns its problems.
 * @param {unknown} entry
 * @param {string} label
 * @returns {string[]}
 */
function validateEntry(entry, label) {
  const problems = [];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return [`${label} must be an object`];
  }
  for (const key of ENTRY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(entry, key)) {
      problems.push(`${label}.${key} is missing`);
    }
  }
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.includes(key)) problems.push(`${label} has unknown key "${key}"`);
  }
  if (!ID_PATTERN.test(entry.id ?? '')) {
    problems.push(`${label}.id must use lower-case letters, digits, underscores and dots`);
  }
  const file = entry.file;
  if (typeof file !== 'string' || !FILE_PATTERN.test(file)) {
    problems.push(`${label}.file must be a relative path ending in .glb`);
  } else {
    if (file.startsWith('/')) problems.push(`${label}.file must not start with "/"`);
    if (file.includes('..')) problems.push(`${label}.file must not contain ".."`);
    if (file.includes(':')) problems.push(`${label}.file must not contain ":"`);
    if (file.includes('?')) problems.push(`${label}.file must not contain "?"`);
    if (file.split('/').some((segment) => segment === '')) {
      problems.push(`${label}.file must not contain an empty path segment`);
    }
  }
  const bytes = entry.bytes;
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > MAX_GLB_BYTES) {
    problems.push(`${label}.bytes must be a whole number from 1 to ${MAX_GLB_BYTES}`);
  }
  if (typeof entry.sha256 !== 'string' || !SHA256_PATTERN.test(entry.sha256)) {
    problems.push(`${label}.sha256 must be 64 lower-case hex characters`);
  }
  if (typeof entry.group !== 'string'
    || (entry.group !== 'core' && !ENUMS.ArenaId.includes(entry.group))) {
    problems.push(`${label}.group must be "core" or an ArenaId`);
  }
  return problems;
}

/**
 * Validates a Version 2 art manifest. Returns a new list of problems; an empty
 * list means the manifest is valid.
 * @param {unknown} manifest
 * @returns {string[]}
 */
export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest must be an object'];
  }
  const problems = [];
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_KEYS.includes(key)) problems.push(`manifest has unknown key "${key}"`);
  }
  if (manifest.version !== 1) problems.push('manifest.version must be 1');
  if (!Array.isArray(manifest.assets)) {
    problems.push('manifest.assets must be an array');
    return problems;
  }
  const ids = new Set();
  const files = new Set();
  manifest.assets.forEach((entry, index) => {
    const label = `assets[${index}]`;
    problems.push(...validateEntry(entry, label));
    if (entry && typeof entry === 'object') {
      if (typeof entry.id === 'string') {
        if (ids.has(entry.id)) problems.push(`${label}.id is a duplicate id "${entry.id}"`);
        ids.add(entry.id);
      }
      if (typeof entry.file === 'string') {
        if (files.has(entry.file)) problems.push(`${label}.file is a duplicate file "${entry.file}"`);
        files.add(entry.file);
      }
    }
  });
  return problems;
}
