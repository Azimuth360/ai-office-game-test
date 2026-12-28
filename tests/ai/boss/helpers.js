// Shared helpers for boss AI tests: real campaign setups, never a hand-placed boss.
import { campaignRegistry } from '../../../src/campaigns/index.js';
import { createCampaignRun } from '../../../src/modes/campaign-run.js';
import { createSim } from '../../../src/sim/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';

export const BOSS_STAGES = Object.freeze([
  { bossId: 'overwick', campaignId: 'fuse-gauntlet', stageId: 'fuse-4', arenaId: 'nullspire' },
  { bossId: 'kilnmaw', campaignId: 'demolition-rush', stageId: 'demo-4', arenaId: 'cinderkettle' },
  { bossId: 'grandwick', campaignId: 'grandwicks-clockloft', stageId: 'wick-4', arenaId: 'clockloft' },
]);

/** Finds one campaign stage by its id. */
export function stageOf(campaignId, stageId) {
  const campaign = campaignRegistry.find((entry) => entry.id === campaignId);
  if (!campaign) throw new Error(`no campaign ${campaignId}`);
  const index = campaign.stages.findIndex((entry) => entry.id === stageId);
  if (index < 0) throw new Error(`no stage ${stageId}`);
  return { campaign, stage: campaign.stages[index], index };
}

/** Builds the real scaled round setup via createCampaignRun.setupRound. */
export function setupFor({ campaignId, stageId, crew = 4, kind = 'human', difficulty = 'normal', seed = 1 }) {
  const { campaign, stage, index } = stageOf(campaignId, stageId);
  const arena = getArena(stage.arenaId);
  const slots = createSlots(Array.from({ length: crew }, () => kind), difficulty);
  const config = {
    mode: 'campaign', teamMode: 'coop', arenaId: stage.arenaId, seed,
    slots, roundsToWin: 1, campaignId, stage: index, rules: createMatchRules(),
  };
  const run = createCampaignRun(config);
  const base = {
    arena,
    slots: createSlots(Array.from({ length: crew }, () => kind), difficulty),
    rules: createMatchRules(),
    boss: null,
    objective: { kind: stage.objective ?? 'lastStanding', target: stage.target ?? 1, clockTicks: stage.clockTicks ?? 0 },
  };
  const setup = run.setupRound(1, base);
  return { setup, arena, stage, campaign };
}

/** Creates a sim from a real campaign setup. */
export function simFor(options) {
  const made = setupFor(options);
  const { setup } = made;
  const sim = createSim({
    seed: options.seed ?? 1,
    arena: setup.arena,
    slots: setup.slots,
    rules: setup.rules,
    boss: setup.boss,
  });
  return { ...made, sim };
}

/** Neutral human input array for all eight slots. */
export const neutralInputs = () => Array.from({ length: 8 }, () => null);
