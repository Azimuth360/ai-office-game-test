// Public entry point for the headless match, round rules and lobby logic.
import { createMatch } from './match.js';
import { decideRound } from './teams.js';
import { reduceLobby, canStart, toMatchConfig } from './lobby.js';

export { createMatch, decideRound, reduceLobby, canStart, toMatchConfig };
export { createCampaignRun } from './campaign-run.js';
export { createObjective } from './objectives.js';
export { loadProfile, saveProfile, applyResult } from './profile.js';
