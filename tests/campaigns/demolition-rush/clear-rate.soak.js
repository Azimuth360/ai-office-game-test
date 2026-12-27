// Demolition Rush clear-rate soak. Not part of the office test run.
// Run one stage per process: node --import ./tools/three-loader.mjs \
//   tests/campaigns/demolition-rush/clear-rate.soak.js demo-1
import assert from 'node:assert/strict';

import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { demolitionRush } from '../../../src/campaigns/demolition-rush.js';
import { deepFreeze } from '../../../src/contracts/constants.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createMatch } from '../../../src/modes/match.js';
import { createSim } from '../../../src/sim/index.js';

const STAGE_IDS = demolitionRush.stages.map((stage) => stage.id);
const requested = process.argv[2] ?? process.env.DEMOLITION_STAGE ?? null;
if (!requested || !STAGE_IDS.includes(requested)) {
  console.error(`usage: node clear-rate.soak.js <${STAGE_IDS.join('|')}> (or set DEMOLITION_STAGE)`);
  process.exit(1);
}
const stageIndex = STAGE_IDS.indexOf(requested);
const stage = demolitionRush.stages[stageIndex];
const MAX_UPDATES = 30000;

/**
 * Builds crew bot slots for the requested crew size.
 * @param {number} crew Number of crew members, 1 to 4.
 * @returns {object[]} Eight PlayerSlots with Normal crew bots on team 0.
 */
function crewSlots(crew) {
  const slots = createSlots(Array.from({ length: crew }, () => 'bot'), 'normal');
  for (let seat = 0; seat < crew; seat++) {
    slots[seat].kind = 'bot';
    slots[seat].team = 0;
    slots[seat].difficulty = 'normal';
  }
  return slots;
}

/**
 * Builds the frozen MatchConfig for one soak match.
 * @param {number} crew Number of crew members.
 * @param {number} seed The match seed, 1 to 10.
 * @returns {object} A valid MatchConfig.
 */
function configFor(crew, seed) {
  return deepFreeze({
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: stage.arenaId,
    seed,
    slots: crewSlots(crew),
    roundsToWin: 1,
    campaignId: demolitionRush.id,
    stage: stageIndex,
    rules: createMatchRules(),
  });
}

/**
 * Plays one match until round_end and reports the result and final progress.
 * @param {number} crew Number of crew members.
 * @param {number} seed The match seed.
 * @returns {{cleared: boolean, progress: number, reason: string, updates: number}} Match summary.
 */
function playMatch(crew, seed) {
  const match = createMatch(configFor(crew, seed), {
    createSim,
    createBot,
    createBossBrain,
    getArena,
  });
  let roundEnd = null;
  let progress = 0;
  let updates = 0;
  try {
    while (roundEnd === null && updates < MAX_UPDATES) {
      updates += 1;
      const events = match.update([null, null, null, null]);
      for (const event of events) {
        if (event.type === 'round_end') roundEnd = event;
      }
      const view = match.getView();
      if (view.objective && typeof view.objective.progress === 'number') {
        progress = view.objective.progress;
      }
      if (match.getView().phase === 'matchEnd') break;
    }
    if (roundEnd === null) {
      throw new Error(`${stage.id} crew ${crew} seed ${seed}: no round_end within ${MAX_UPDATES} updates`);
    }
    const finalView = match.getView();
    if (finalView.objective && typeof finalView.objective.progress === 'number') {
      progress = finalView.objective.progress;
    }
    return {
      cleared: roundEnd.winnerTeam === 0,
      progress,
      reason: roundEnd.reason,
      updates,
    };
  } finally {
    match.dispose();
  }
}

/**
 * Returns the median of a non-empty list of numbers.
 * @param {number[]} values The samples.
 * @returns {number} The median.
 */
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Summarizes loss reasons as a readable sorted list.
 * @param {object[]} results Match summaries.
 * @returns {string} Comma-separated reason counts, or "none".
 */
function lossReasons(results) {
  const counts = {};
  for (const result of results) {
    if (result.cleared) continue;
    counts[result.reason] = (counts[result.reason] ?? 0) + 1;
  }
  const parts = Object.entries(counts)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([reason, count]) => `${reason}=${count}`);
  return parts.length > 0 ? parts.join(', ') : 'none';
}

/**
 * Prints the summary line for a group of ten matches.
 * @param {string} label The crew size label.
 * @param {object[]} results The ten match summaries.
 * @returns {void}
 */
function report(label, results) {
  const clears = results.filter((result) => result.cleared).length;
  const points = median(results.map((result) => result.progress));
  console.log(`${label}: clears ${clears}/10, median points ${points}, losses: ${lossReasons(results)}`);
}

console.log(`${stage.id} (${stage.title}, target ${stage.target}, clock ${stage.clockTicks})`);
const allResults = [];
for (let crew = 1; crew <= 4; crew++) {
  const results = [];
  for (let seed = 1; seed <= 10; seed++) results.push(playMatch(crew, seed));
  report(`${stage.id} crew ${crew}`, results);
  allResults.push(...results);
}
const totalClears = allResults.filter((result) => result.cleared).length;
const overallPoints = median(allResults.map((result) => result.progress));
console.log(`${stage.id} overall: clears ${totalClears}/40, median points ${overallPoints}, `
  + `losses: ${lossReasons(allResults)}`);

if (stage.id === 'demo-1') {
  assert.ok(totalClears >= 28, `${stage.id}: ${totalClears}/40 clears is below 70%`);
}
if (stage.id === 'demo-3') {
  assert.ok(totalClears >= 12, `${stage.id}: ${totalClears}/40 clears is below 30%`);
}
