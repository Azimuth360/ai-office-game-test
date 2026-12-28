#!/usr/bin/env node
// CARD V2-6b release soak: 100 complete matches with the Version 2 renderer attached.
//
//   node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs [options]
//
// Every match is played with the same deterministic plan as the Version 1 soak.
// The renderer only observes the match; its lines and hashes must stay equal to V1.
// Importing this module runs nothing. The tool writes no files.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createBot, createBossBrain } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { ENUMS } from '../../src/contracts/constants.js';
import {
  createInputFrame, createMatchRules, createSlots, hashState,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { createRenderer } from '../../src/render/index.js';
import { createSim } from '../../src/sim/index.js';
import { loadRealAssets } from '../render/assets/helpers.js';
import { countTotalCalls } from '../render/helpers/draw-calls.js';
import { createFakeGlFactory } from '../render/helpers/fake-gl.js';
import { matchSeed } from './report-lib.mjs';

/** Number of matches in the complete release soak. */
const SOAK_MATCHES = 100;
/** The longest a match may run before its missing result is an error. */
const MAX_UPDATES = 72000;
/** Highest allowed total draw call count in the renderer scene. */
const MAX_TOTAL_CALLS = 250;
/** Updates between draw-call samples. */
const CALL_SAMPLE_EVERY = 30;

/** SHA-256 of the 100 Version 1 lines, each ended by a newline. */
export const V1_DIGEST = '56b2756e5c93cf4fd986abd5aab1e79be591970af8f59ddc9edda528d2a70844';

/** The seven release cases: six arenas from listArenas() and the demo-4 campaign stage. */
export const CASES = Object.freeze([...listArenas(), 'demo-4']);

const MATCH_DEPS = Object.freeze({ createSim, createBot, createBossBrain, getArena });

/** Command line usage text. */
const USAGE = `Usage: node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs [options]

Plays the 100-match release soak with a renderer attached and compares its hashes to V1.

  --renderer MODE    v2 (default), v1 or none
  --shard i/n        run shard i of n matches, interleaved by match number
  --check FILE...    read saved parts, check 1-100 exactly once and print the digest
  --help, -h         show this text

A wrong argument prints this usage to stderr and exits with 2.`;

/**
 * Builds the deterministic plan entry for one 0-based match index.
 * @param {number} index 0-based match index.
 * @returns {object} A fresh plan entry with matchNumber, case, seed and config.
 */
function makeJob(index) {
  const matchNumber = index + 1;
  const caseId = CASES[index % CASES.length];
  const seed = matchSeed(matchNumber);
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], ['easy', 'normal', 'hard'][index % 3]);
  for (let seat = 0; seat < 4; seat++) {
    slots[seat].charId = ENUMS.CharId[(index + seat) % ENUMS.CharId.length];
  }
  let config;
  if (caseId === 'demo-4') {
    config = {
      mode: 'campaign',
      teamMode: 'coop',
      arenaId: 'cinderkettle',
      seed,
      slots,
      roundsToWin: 1,
      campaignId: 'demolition-rush',
      stage: 3,
      rules: createMatchRules(),
    };
  } else {
    config = {
      mode: 'battle',
      teamMode: 'ffa',
      arenaId: caseId,
      seed,
      slots,
      roundsToWin: 1,
      campaignId: null,
      stage: 0,
      rules: createMatchRules({ chaos: index % 4 }),
    };
  }
  return { matchNumber, case: caseId, seed, config };
}

/**
 * Builds the soak plan. Every call returns fresh objects, so one job can be played
 * without changing another or a later plan.
 * @param {number} [count] Number of matches (default 100).
 * @returns {object[]} Plan entries for match numbers 1 to count.
 */
export function planSoak(count = SOAK_MATCHES) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`planSoak: count must be a whole number above 0, got ${count}`);
  }
  const plan = [];
  for (let index = 0; index < count; index++) plan.push(makeJob(index));
  return plan;
}

/**
 * Hashes an ordered list of soak lines. Each line gets exactly one trailing newline.
 * @param {string[]} lines Soak lines without trailing newlines.
 * @returns {string} Lowercase SHA-256 hex digest.
 */
export function digestOf(lines) {
  if (!Array.isArray(lines)) throw new TypeError('digestOf: lines must be an array');
  const hash = createHash('sha256');
  for (const line of lines) {
    if (typeof line !== 'string') throw new TypeError('digestOf: every line must be a string');
    hash.update(`${line}\n`);
  }
  return hash.digest('hex');
}

/**
 * Parses the command line. Throws on any wrong or missing argument.
 * @param {string[]} argv Arguments after the script path.
 * @returns {{renderer: string, shard: object|null, check: string[]|null, help: boolean}} Options.
 */
export function parseSoakArgs(argv) {
  const options = { renderer: 'v2', shard: null, check: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (name === '--help' || name === '-h') { options.help = true; continue; }
    if (name === '--renderer') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new Error('--renderer needs a value');
      if (!['v2', 'v1', 'none'].includes(value)) {
        throw new Error(`--renderer must be v2, v1 or none, got "${value}"`);
      }
      options.renderer = value;
      continue;
    }
    if (name === '--shard') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new Error('--shard needs a value');
      const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
      if (!match) throw new Error(`--shard needs i/n, got "${value}"`);
      const index = Number(match[1]);
      const count = Number(match[2]);
      if (index > count) throw new Error(`--shard index must not exceed count, got "${value}"`);
      options.shard = { index, count };
      continue;
    }
    if (name === '--check') {
      const files = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) files.push(argv[++i]);
      if (files.length === 0) throw new Error('--check needs at least one saved part file');
      options.check = files;
      continue;
    }
    throw new Error(`unknown option "${name}"`);
  }
  if (!options.help && options.check !== null && options.shard !== null) {
    throw new Error('--check and --shard cannot be used together');
  }
  return options;
}

/**
 * Merges saved part texts or lines, sorts by match number and refuses missing,
 * duplicate, malformed or foreign match numbers. A complete size is 100.
 * @param {(string|string[])[]} parts Saved part file texts, lines or arrays of lines.
 * @returns {string[]} The 100 lines sorted by match number, without trailing newlines.
 */
export function mergeSoakLines(parts) {
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new TypeError('mergeSoakLines: at least one part is required');
  }
  const byNumber = new Map();
  const texts = [];
  for (const part of parts) {
    if (Array.isArray(part)) {
      for (const line of part) {
        if (typeof line !== 'string') throw new TypeError('mergeSoakLines: lines must be strings');
        texts.push(line);
      }
    } else if (typeof part === 'string') {
      texts.push(...part.split(/\r?\n/));
    } else {
      throw new TypeError('mergeSoakLines: parts must be strings or arrays of lines');
    }
  }
  for (const raw of texts) {
    const line = raw.trim();
    if (line === '') continue;
    const fields = line.split(' ');
    if (fields.length !== 5) throw new Error(`mergeSoakLines: malformed line "${line}"`);
    const [numberText, caseId, seedText, updatesText, hash] = fields;
    if (!/^[1-9]\d*$/.test(numberText) || !/^\d+$/.test(seedText)
      || !/^[1-9]\d*$/.test(updatesText) || !/^[0-9a-f]{8}$/.test(hash)) {
      throw new Error(`mergeSoakLines: malformed line "${line}"`);
    }
    const number = Number(numberText);
    if (number < 1 || number > SOAK_MATCHES) {
      throw new Error(`mergeSoakLines: foreign match number ${number}`);
    }
    if (!CASES.includes(caseId)) {
      throw new Error(`mergeSoakLines: unknown case "${caseId}" in line ${number}`);
    }
    const seed = Number(seedText);
    const updates = Number(updatesText);
    if (seed !== matchSeed(number) || updates < 1 || updates > MAX_UPDATES) {
      throw new Error(`mergeSoakLines: invalid numbers in line ${number}`);
    }
    if (byNumber.has(number)) {
      throw new Error(`mergeSoakLines: duplicate match number ${number}`);
    }
    byNumber.set(number, `${number} ${caseId} ${seed} ${updates} ${hash}`);
  }
  const lines = [];
  for (let number = 1; number <= SOAK_MATCHES; number++) {
    if (!byNumber.has(number)) throw new Error(`mergeSoakLines: missing match number ${number}`);
    lines.push(byNumber.get(number));
  }
  return lines;
}

/**
 * Plays one real soak match, optionally attaching a renderer that only observes it.
 * @param {object} job A plan entry from planSoak.
 * @param {{ renderer?: object|null, onFrame?: Function|null }} [options] Observer options.
 * @returns {string} The line "n case seed updates hash".
 */
export function playSoakMatch(job, { renderer = null, onFrame = null } = {}) {
  if (!job || typeof job !== 'object') throw new TypeError('playSoakMatch: job is required');
  if (typeof job.case !== 'string' || !CASES.includes(job.case)) {
    throw new TypeError(`playSoakMatch: unknown case "${String(job.case)}"`);
  }
  const match = createMatch(job.config, MATCH_DEPS);
  const idle = Array.from({ length: 8 }, () => createInputFrame());
  let updates = 0;
  let result = null;
  let prev = null;
  let loadedArena = null;
  try {
    while (updates < MAX_UPDATES) {
      const events = match.update(idle);
      updates += 1;
      if (renderer !== null) {
        const curr = match.snapshot();
        const arena = match.getArena();
        if (arena !== loadedArena) {
          renderer.loadArena(arena);
          loadedArena = arena;
          prev = curr;
        }
        renderer.render({ prev, curr, alpha: 1, events, dtMs: 1000 / 60 });
        prev = curr;
      }
      let calls = null;
      if (renderer !== null && updates % CALL_SAMPLE_EVERY === 0) {
        calls = countTotalCalls(renderer.scene);
        if (calls > MAX_TOTAL_CALLS) {
          throw new Error(`match ${job.matchNumber} (${job.case}): ${calls} total draw calls exceed ${MAX_TOTAL_CALLS}`);
        }
      }
      if (typeof onFrame === 'function') {
        onFrame({
          matchNumber: job.matchNumber, case: job.case, update: updates, events, calls,
        });
      }
      result = match.getResult();
      if (result !== null) break;
    }
    if (result === null) {
      throw new Error(`match ${job.matchNumber} (${job.case}) had no result after ${MAX_UPDATES} updates`);
    }
    const hash = hashState(match.getState());
    return `${job.matchNumber} ${job.case} ${job.seed} ${updates} ${hash}`;
  } finally {
    match.dispose();
  }
}

/**
 * Builds the one renderer used by all matches of a run.
 * @param {string} mode Renderer mode: v2, v1 or none.
 * @returns {Promise<object|null>} The renderer, or null for none.
 */
async function createRunRenderer(mode) {
  if (mode === 'none') return null;
  const glFactory = createFakeGlFactory().factory;
  if (mode === 'v1') {
    const renderer = createRenderer({ glFactory });
    renderer.resize(1280, 720, 1);
    return renderer;
  }
  const assets = await loadRealAssets();
  const renderer = createRenderer({ glFactory, assets });
  renderer.resize(1280, 720, 1);
  return renderer;
}

/**
 * Refuses a V2 run that fell back to V1 art. Missing assets fall back per asset without an
 * error, and the hashes would still match, so the soak has to look for itself.
 * @param {object} renderer Renderer that has just drawn a match.
 * @returns {void}
 */
export function requireV2Art(renderer) {
  const status = renderer.assets?.status() ?? null;
  if (status === null || status.state !== 'ready') {
    throw new Error(`V2 assets are not ready: ${status?.loaded ?? 0} of ${status?.total ?? 0} loaded`);
  }
  if (!renderer.arenaRoot?.userData.arenaArt) throw new Error('the arena was drawn without V2 art');
}

/**
 * Disposes a renderer and verifies that its tracker counts are 0/0/0.
 * @param {object|null} renderer Renderer to dispose.
 * @returns {void}
 */
function disposeRunRenderer(renderer) {
  if (renderer === null) return;
  renderer.dispose();
  const counts = renderer.tracker.counts();
  if (counts.geometries !== 0 || counts.materials !== 0 || counts.textures !== 0) {
    throw new Error(`renderer tracker after dispose: ${counts.geometries}/${counts.materials}/${counts.textures}`);
  }
}

/**
 * Runs the command line tool and returns its exit code.
 * @returns {Promise<number>} 0 on success, 1 on soak/check mismatch, 2 on wrong arguments.
 */
async function main() {
  const started = performance.now();
  let options;
  try {
    options = parseSoakArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`art-soak: ${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  if (options.check !== null) {
    try {
      const parts = options.check.map((file) => readFileSync(file, 'utf8'));
      const lines = mergeSoakLines(parts);
      const digest = digestOf(lines);
      process.stdout.write(`${digest}\n`);
      const matches = digest === V1_DIGEST;
      console.error(`[art-soak] check ${lines.length} matches: digest ${matches ? 'matches' : 'does not match'} V1`);
      return matches ? 0 : 1;
    } catch (error) {
      console.error(`art-soak: ${error.message}`);
      return 1;
    }
  }

  let renderer = null;
  try {
    renderer = await createRunRenderer(options.renderer);
    const plan = planSoak(SOAK_MATCHES);
    const jobs = options.shard === null
      ? plan
      : plan.filter((job) => ((job.matchNumber - 1) % options.shard.count) === (options.shard.index - 1));
    console.error(`[art-soak] playing ${jobs.length} matches with renderer ${options.renderer}`);
    const highestCalls = new Map(CASES.map((caseId) => [caseId, 0]));
    const lines = [];
    for (const job of jobs) {
      const line = playSoakMatch(job, {
        renderer,
        onFrame: (frame) => {
          if (frame.calls !== null && frame.calls > (highestCalls.get(job.case) ?? 0)) {
            highestCalls.set(job.case, frame.calls);
          }
        },
      });
      if (options.renderer === 'v2') requireV2Art(renderer);
      lines.push(line);
      process.stdout.write(`${line}\n`);
      console.error(`[art-soak] ${lines.length}/${jobs.length} match ${job.matchNumber} ${job.case}`);
    }
    disposeRunRenderer(renderer);
    renderer = null;
    for (const caseId of CASES) {
      const value = options.renderer === 'none' ? 'n/a' : String(highestCalls.get(caseId) ?? 0);
      console.error(`[art-soak] highest calls ${caseId}: ${value}`);
    }
    console.error(`[art-soak] wall time ${((performance.now() - started) / 1000).toFixed(1)} s`);
    if (options.shard !== null) return 0;
    const digest = digestOf(lines);
    const matches = digest === V1_DIGEST;
    console.error(`[art-soak] digest ${digest} ${matches ? 'matches' : 'does not match'} V1`);
    return matches ? 0 : 1;
  } catch (error) {
    if (renderer !== null) {
      try { disposeRunRenderer(renderer); } catch (_disposeError) { /* report the run error */ }
    }
    console.error(`art-soak: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(`art-soak: ${error.message}`);
    process.exitCode = 1;
  });
}
