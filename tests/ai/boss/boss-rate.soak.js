// Boss clear-rate soak. Not part of the office test glob.
// Usage: node --import ./tools/three-loader.mjs tests/ai/boss/boss-rate.soak.js <stageId> <crew> [startSeed] [count] [maxUpdates]
import { MAX_SLOTS } from '../../../src/contracts/constants.js';
import { createInputFrame, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createMatch } from '../../../src/modes/index.js';
import { createSim } from '../../../src/sim/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { campaignRegistry } from '../../../src/campaigns/index.js';
import { createBot, createBossBrain } from '../../../src/ai/index.js';

const DEPS = { createSim, createBot, createBossBrain, getArena };
const STAGE_IDS = ['fuse-4', 'demo-4', 'wick-1', 'wick-2', 'wick-4'];
const idle = () => Array.from({ length: MAX_SLOTS }, () => createInputFrame());

function findStage(stageId) {
  for (const campaign of campaignRegistry) {
    const index = campaign.stages.findIndex((stage) => stage.id === stageId);
    if (index >= 0) return { campaign, stage: campaign.stages[index], index };
  }
  return null;
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

const args = process.argv.slice(2);
const stageId = args[0] ?? 'fuse-4';
const crew = Number(args[1] ?? 4);
const startSeed = Number(args[2] ?? 1);
const count = Number(args[3] ?? 40);
const maxUpdates = Number(args[4] ?? 400000);
if (!STAGE_IDS.includes(stageId)) {
  console.error(`unknown stage "${stageId}", expected one of ${STAGE_IDS.join(', ')}`);
  process.exit(2);
}
if (!Number.isInteger(crew) || crew < 1 || crew > 4) {
  console.error('crew must be 1 to 4');
  process.exit(2);
}
const found = findStage(stageId);
if (!found) {
  console.error(`stage not found: ${stageId}`);
  process.exit(2);
}
const { campaign, stage, index } = found;
const slots = createSlots(Array.from({ length: crew }, () => 'bot'), 'normal');
const rows = [];
const started = Date.now();

for (let k = 0; k < count; k++) {
  const seed = startSeed + k;
  const config = {
    mode: 'campaign', teamMode: 'coop', arenaId: stage.arenaId, seed,
    slots, roundsToWin: 1, campaignId: campaign.id, stage: index, rules: createMatchRules(),
  };
  const match = createMatch(config, DEPS);
  let updates = 0;
  let result = null;
  let ended = false;
  let reason = 'unfinished';
  let winnerTeam = null;
  while (!ended && updates < maxUpdates) {
    const events = match.update(idle());
    updates += 1;
    for (const event of events) {
      if (event.type === 'round_end') {
        reason = event.reason ?? reason;
        winnerTeam = event.winnerTeam ?? winnerTeam;
        ended = true;
      }
    }
    result = match.getResult();
    if (result !== null) ended = true;
  }
  const state = match.getState();
  const hearts = state.players
    .filter((player) => player && player.active && player.id < crew)
    .reduce((sum, player) => sum + (player.hearts ?? 0), 0);
  const finalTeam = result && result.winnerTeam !== null ? result.winnerTeam : winnerTeam;
  const cleared = finalTeam === 0;
  const ticks = result ? result.ticks : state.tick;
  rows.push({ seed, cleared, ticks, hearts, reason: cleared ? 'bossDown' : reason });
  console.log(`${stageId} crew${crew} seed ${seed}: ${cleared ? 'CLEAR' : 'LOSS'} ticks=${ticks} hearts=${hearts} reason=${reason}`);
  match.dispose();
  if ((Date.now() - started) > 110000) {
    console.log(`stopping early after ${k + 1} seeds to stay under two minutes; pass a seed range`);
    break;
  }
}

const clears = rows.filter((row) => row.cleared);
const losses = rows.filter((row) => !row.cleared);
console.log('---');
console.log(`${stageId} crew${crew}: ${clears.length}/${rows.length} clears (${(clears.length / rows.length * 100).toFixed(1)}%)`);
console.log(`median clear ticks: ${median(clears.map((row) => row.ticks))}`);
console.log(`median hearts left (clears): ${median(clears.map((row) => row.hearts))}`);
console.log(`median hearts left (all): ${median(rows.map((row) => row.hearts))}`);
for (const loss of losses) {
  console.log(`loss seed ${loss.seed}: ticks=${loss.ticks} hearts=${loss.hearts} reason=${loss.reason}`);
}
