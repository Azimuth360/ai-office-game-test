// Boss AI entry points: the three brains, their rule tables and the danger source.
import { bossSource } from './danger.js';
import { createBossBrain } from './brain.js';

export { ATTACK_TIMINGS, BOSS_RULES, BOSS_ATTACK_HEIGHT, WAX_RANGE } from './table.js';
export { besideBoss, bossSource } from './danger.js';
export { createBossBrain } from './brain.js';

/** Danger sources contributed by boss logic to the bot danger maps. */
export const dangerSources = Object.freeze([bossSource]);
