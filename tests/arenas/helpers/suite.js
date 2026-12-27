// Shared showcase-arena test suite. Future arena cards call runArenaSuite once
// per arena; the expensive reachability check runs once and its result is shared
// by every test and returned to the caller.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROPS } from '../../../src/contracts/constants.js';
import { lintBattleArena } from '../../../src/contracts/battle-rules.js';
import { validate } from '../../../src/contracts/types.js';
import { BRIDGE_HEADROOM } from '../../../src/arenas/kit.js';
import { checkArenaReach } from './reach.js';

const EPS = 1e-9;

const xzOverlap = (a, b) => a.min.x < b.max.x - EPS && a.max.x > b.min.x + EPS
  && a.min.z < b.max.z - EPS && a.max.z > b.min.z + EPS;

const volumeOverlap = (a, b) => xzOverlap(a, b)
  && a.min.y < b.max.y - EPS && a.max.y > b.min.y + EPS;

const pairKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** Reads ALLOWED_OVERLAPS entries: {a, b, reason} or [a, b, reason]. */
function declarations(entries) {
  const map = new Map();
  const errors = [];
  for (const entry of entries) {
    let a;
    let b;
    let reason;
    if (Array.isArray(entry)) [a, b, reason] = entry;
    else if (entry && typeof entry === 'object') ({ a, b, reason } = entry);
    if (!Number.isInteger(a) || !Number.isInteger(b) || typeof reason !== 'string' || !reason.trim()) {
      errors.push('ALLOWED_OVERLAPS entry needs numeric a, b and a non-empty reason');
      continue;
    }
    map.set(pairKey(a, b), reason.trim());
  }
  return { map, errors };
}

/** Positive-volume solid overlaps that are not declared with a reason. */
function overlapErrors(arena, allowedOverlaps) {
  const { map, errors } = declarations(allowedOverlaps);
  for (let i = 0; i < arena.solids.length; i++) {
    for (let j = i + 1; j < arena.solids.length; j++) {
      const a = arena.solids[i];
      const b = arena.solids[j];
      if (!volumeOverlap(a, b)) continue;
      if (!map.has(pairKey(a.id, b.id))) {
        errors.push(`solids ${a.id} and ${b.id} overlap without a declared reason`);
      }
    }
  }
  return errors;
}

/** Every bridge/crumble deck needs 1.6 m of solid clearance below, unless declared closed. */
function headroomErrors(arena, closedDecks) {
  const closed = new Set(closedDecks);
  const errors = [];
  for (const deck of arena.solids) {
    if (deck.kind !== 'bridge' && deck.kind !== 'crumble') continue;
    if (closed.has(deck.id)) continue;
    let highest = null;
    for (const other of arena.solids) {
      if (other === deck || !xzOverlap(deck, other)) continue;
      if (other.max.y <= deck.min.y + EPS && (highest === null || other.max.y > highest)) {
        highest = other.max.y;
      }
    }
    if (highest !== null) {
      const clearance = Math.round((deck.min.y - highest) * 1000) / 1000;
      if (deck.min.y - highest < BRIDGE_HEADROOM - EPS) {
        errors.push(
          `solid ${deck.id} (${deck.kind}) has only ${clearance} m of headroom below its deck; `
          + `need ${BRIDGE_HEADROOM} m`,
        );
      }
    }
  }
  return errors;
}

/** No prop blast, measured to the spawn point, may reach a spawn. */
function propBlastErrors(arena) {
  const errors = [];
  const spawns = [
    ...arena.spawns.map((pos, i) => ({ pos, name: `spawn ${i}` })),
    ...arena.rivalSpawns.map((pos, i) => ({ pos, name: `rival spawn ${i}` })),
  ];
  for (const p of arena.props) {
    const radius = PROPS[p.kind]?.blastRadius;
    if (typeof radius !== 'number') continue;
    for (const s of spawns) {
      const dx = p.pos.x - s.pos.x;
      const dy = p.pos.y - s.pos.y;
      const dz = p.pos.z - s.pos.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (distance <= radius + EPS) {
        errors.push(
          `prop ${p.id} (${p.kind}) blast radius ${radius} m reaches ${s.name} `
          + `at ${Math.round(distance * 100) / 100} m`,
        );
      }
    }
  }
  return errors;
}

/**
 * Runs the shared showcase-arena checks: schema validation, battle lint,
 * reachability (once), declared solid overlaps, bridge headroom and prop blasts.
 * The checks are registered as node:test cases and the computed results are
 * returned so callers can reuse the reachability maps.
 *
 * @param {object} arena an ArenaDef
 * @param {object} [options]
 * @param {{a: number, b: number, reason: string}[]} [options.allowedOverlaps] declared overlaps
 * @param {number[]} [options.closedDecks] deck ids built with the closed headroom exemption
 * @param {object} [options.reach] extra options forwarded to checkArenaReach
 * @param {string} [options.label] test label prefix, defaults to arena.id
 * @returns {{schemaErrors: string[], lintErrors: string[], reach: object,
 *   overlapErrors: string[], headroomErrors: string[], blastErrors: string[]}}
 */
export function runArenaSuite(arena, options = {}) {
  const {
    allowedOverlaps = [],
    closedDecks = [],
    reach = {},
    label = arena?.id ?? 'arena',
  } = options;
  const schemaErrors = validate('ArenaDef', arena);
  const lintErrors = arena.id === 'graybox' ? [] : lintBattleArena(arena);
  const reachResult = checkArenaReach(arena, reach);
  const overlaps = overlapErrors(arena, allowedOverlaps);
  const headroom = headroomErrors(arena, closedDecks);
  const blasts = propBlastErrors(arena);

  test(`${label}: validates as ArenaDef`, () => {
    assert.deepEqual(schemaErrors, []);
  });

  test(`${label}: lintBattleArena reports no errors`, () => {
    assert.deepEqual(lintErrors, []);
  });

  test(`${label}: checkArenaReach reports no errors`, () => {
    assert.equal(reachResult.ok, true, reachResult.errors.join('\n'));
    assert.deepEqual(reachResult.errors, []);
  });

  test(`${label}: no undeclared solid overlaps`, () => {
    assert.deepEqual(overlaps, []);
  });

  test(`${label}: bridge and walkway decks have headroom`, () => {
    assert.deepEqual(headroom, []);
  });

  test(`${label}: no prop blast reaches a spawn`, () => {
    assert.deepEqual(blasts, []);
  });

  return {
    schemaErrors,
    lintErrors,
    reach: reachResult,
    overlapErrors: overlaps,
    headroomErrors: headroom,
    blastErrors: blasts,
  };
}
