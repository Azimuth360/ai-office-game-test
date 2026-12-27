// Soak test for wick-3 of Grandwick's Clockloft on the real sim. Not run by the office.
// Select hearts with SOAK_HEARTS or --hearts=N (default 3), and crew size with
// SOAK_CREW or --crew=N (default all of 1, 2, 3 and 4). N=0 or "all" means all crews.
import assert from 'node:assert/strict';

import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { TICK_RATE } from '../../../src/contracts/constants.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { grandwicksClockloft } from '../../../src/campaigns/grandwicks-clockloft.js';
import { getArena } from '../../../src/arenas/index.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { createMatch } from '../../../src/modes/match.js';
import { createSim } from '../../../src/sim/index.js';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const ALL_CREWS = [1, 2, 3, 4];

/**
 * Reads an option from environment variables or --flag=value arguments.
 * @param {string[]} envNames Environment variable names, in priority order.
 * @param {string} flag The CLI flag name without dashes.
 * @returns {string|null} The raw value, or null when unset.
 */
function readOption(envNames, flag) {
  for (const name of envNames) {
    const value = process.env[name];
    if (value !== undefined && value !== '') return value;
  }
  const args = process.argv.slice(2);
  const prefix = `--${flag}=`;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
    if (arg === `--${flag}` && index + 1 < args.length) return args[index + 1];
  }
  return null;
}

/**
 * Parses the hearts selector.
 * @returns {number} 3 or 1.
 */
function readHearts() {
  const raw = readOption(['SOAK_HEARTS', 'HEARTS'], 'hearts');
  if (raw === null) return 3;
  const hearts = Number.parseInt(raw, 10);
  if (hearts !== 1 && hearts !== 3) {
    throw new RangeError(`soak: hearts must be 1 or 3, got "${raw}"`);
  }
  return hearts;
}

/**
 * Parses the crew selector.
 * @returns {number[]} The selected crew sizes.
 */
function readCrews() {
  const raw = readOption(['SOAK_CREW', 'CREW'], 'crew');
  if (raw === null || raw === 'all' || raw === '0') return ALL_CREWS;
  const crew = Number.parseInt(raw, 10);
  if (!ALL_CREWS.includes(crew)) {
    throw new RangeError(`soak: crew must be 1, 2, 3, 4 or all, got "${raw}"`);
  }
  return [crew];
}

/**
 * Runs one wick-3 match on the real sim until round_end.
 * @param {number} crew The crew size.
 * @param {number} hearts Starting hearts for every crew bot.
 * @param {number} seed The match seed.
 * @returns {{cleared: boolean, seconds: number, ticks: number}} The round outcome.
 */
function runMatch(crew, hearts, seed) {
  const slots = createSlots(Array.from({ length: crew }, () => 'bot'), 'hard');
  for (let seat = 0; seat < crew; seat++) {
    slots[seat].team = 0;
    slots[seat].startHearts = hearts;
  }
  const config = {
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: 'clockloft',
    seed,
    slots,
    roundsToWin: 1,
    campaignId: grandwicksClockloft.id,
    stage: 2,
    rules: createMatchRules(),
  };
  const match = createMatch(config, {
    createSim,
    createBot,
    createBossBrain,
    getArena,
    createCampaignRun: (configArg) => createCampaignRun(configArg, {
      campaigns: [grandwicksClockloft],
    }),
  });
  let end = null;
  let updates = 0;
  while (end === null && updates < 7000) {
    updates += 1;
    const events = match.update([null, null, null, null]);
    for (const event of events) {
      if (event.type === 'round_end') {
        end = event;
        break;
      }
    }
  }
  assert.ok(end, `crew ${crew} hearts ${hearts} seed ${seed}: round_end not reached`);
  const outcome = {
    cleared: end.winnerTeam === 0,
    seconds: end.tick / TICK_RATE,
    ticks: end.tick,
  };
  match.dispose();
  return outcome;
}

/**
 * Runs the selected soak and prints clears and seconds survived per crew size.
 * @returns {number} The process exit code.
 */
function main() {
  const hearts = readHearts();
  const crews = readCrews();
  let totalClears = 0;
  let totalMatches = 0;

  for (const crew of crews) {
    const outcomes = [];
    for (const seed of SEEDS) {
      outcomes.push(runMatch(crew, hearts, seed));
    }
    const clears = outcomes.filter((outcome) => outcome.cleared).length;
    const seconds = outcomes.map((outcome) => outcome.seconds.toFixed(2));
    totalClears += clears;
    totalMatches += outcomes.length;
    console.log(
      `hearts=${hearts} crew=${crew} clears=${clears}/${outcomes.length} `
      + `seconds=[${seconds.join(', ')}]`,
    );
  }

  const pct = totalMatches > 0 ? Math.round((totalClears / totalMatches) * 1000) / 10 : 0;
  console.log(`hearts=${hearts} total clears=${totalClears}/${totalMatches} (${pct}%)`);
  if (hearts === 3 && totalMatches === ALL_CREWS.length * SEEDS.length) {
    const needed = Math.ceil(totalMatches * 0.7);
    console.log(`hearts=3 band: need at least ${needed}/${totalMatches} clears`);
    assert.ok(totalClears >= needed,
      `wick-3 3-heart soak cleared ${totalClears}/${totalMatches}, below the 70% band`);
  }
  return 0;
}

process.exitCode = main();
