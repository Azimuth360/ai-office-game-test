#!/usr/bin/env node
// R6B soak: runs full 3,600-tick busiest-moment measurements for the arenas
// and seeds named in the environment and prints one Markdown table.
//
//   ARENAS=mossgear,tidelock SEEDS=1,2 TICKS=3600 \
//     node --import ./tools/three-loader.mjs tests/render/perf/busiest.soak.js
//
// R6B_ARENAS / R6B_SEEDS / R6B_TICKS are accepted as well. With no environment
// the script measures every finished arena and the boss case demo-4 with seed 1.
import { listArenas } from '../../../src/arenas/index.js';
import { DEFAULT_TICKS, busiestBossFrames, busiestFrames } from './busiest-lib.js';

/** The campaign stage with Kilnmaw in his third stage, beside the arenas. */
const BOSS_CASE = 'demo-4';

/**
 * Reads one comma- or space-separated environment list.
 * @param {string} name
 * @param {string[]} fallback
 * @returns {string[]}
 */
function readList(name, fallback) {
  const raw = process.env[name];
  if (!raw || !raw.trim()) return fallback;
  return raw.split(/[,\s]+/).map((entry) => entry.trim()).filter(Boolean);
}

/**
 * Reads the arena ids, seeds and tick count from the environment.
 * @returns {{ arenas: string[], seeds: number[], ticks: number }}
 */
export function readSoakOptions() {
  const validArenas = [...listArenas(), BOSS_CASE];
  const arenas = readList('R6B_ARENAS', readList('ARENAS', validArenas));
  for (const arenaId of arenas) {
    if (!validArenas.includes(arenaId)) {
      throw new RangeError(`busiest.soak: unknown finished arena "${arenaId}"`);
    }
  }
  const seedTexts = readList('R6B_SEEDS', readList('SEEDS', ['1']));
  const seeds = seedTexts.map((text) => {
    const value = Number(text);
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`busiest.soak: seed "${text}" is not a non-negative integer`);
    }
    return value >>> 0;
  });
  const tickText = process.env.R6B_TICKS ?? process.env.TICKS;
  const ticks = tickText === undefined || tickText === ''
    ? DEFAULT_TICKS : Number(tickText);
  if (!Number.isInteger(ticks) || ticks < 1) {
    throw new RangeError(`busiest.soak: ticks "${tickText}" is not a positive integer`);
  }
  return { arenas, seeds, ticks };
}

function largestParts(groups, count = 3) {
  return Object.entries(groups)
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, count)
    .map(([name, value]) => `${name} ${value}`)
    .join(', ');
}

function formatRow(row) {
  return `| ${row.arena} | ${row.worstCalls} | ${row.worstShadowCalls} | `
    + `${row.worstTriangles} | ${row.tick} | ${row.parts} |`;
}

/**
 * Formats the soak rows as one Markdown table.
 * @param {object[]} rows
 * @returns {string}
 */
export function formatSoakTable(rows) {
  const lines = [
    '| Arena | Worst calls | Worst shadow calls | Worst triangles | Tick | Three largest parts |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const row of rows) lines.push(formatRow(row));
  return lines.join('\n');
}

function main() {
  const { arenas, seeds, ticks } = readSoakOptions();
  const rows = [];
  for (const arenaId of arenas) {
    for (const seed of seeds) {
      const result = arenaId === BOSS_CASE
        ? busiestBossFrames(seed, { maxTicks: ticks })
        : busiestFrames(arenaId, seed, { maxTicks: ticks });
      const worst = result.worstCalls;
      let worstShadowCalls = 0;
      for (const frame of result.frames) {
        if (frame.shadowCalls > worstShadowCalls) worstShadowCalls = frame.shadowCalls;
      }
      rows.push({
        arena: `${arenaId} (seed ${seed})`,
        worstCalls: worst.totalCalls,
        worstShadowCalls,
        worstTriangles: result.worstTriangles.triangles,
        tick: worst.tick,
        parts: largestParts(worst.groups),
      });
    }
  }
  console.log(formatSoakTable(rows));
}

if (process.argv[1] && process.argv[1].endsWith('busiest.soak.js')) main();
