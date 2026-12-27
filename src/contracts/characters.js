// FROZEN after CX1 (contracts v2). Numbers change only in CX2 and CX3. Imports only constants.js.
import { CHARACTER_NAMES, deepFreeze } from './constants.js';

/**
 * The six Fizzwicks, keyed by CharId. Each entry is a valid CharacterDef.
 *
 * stats   move, pump and throwForce are multipliers. bombs is added to PLAYER.startBombs.
 *         blastDelta is metres added to a tier's blast radius. maxHearts is this character's heart cap.
 *         Read them through statsFor() in battle-rules.js, which applies Classic Stats.
 * ai      Weights from 0 to 1. Independent, so they need not sum to 1.
 * unlock  null for starters, otherwise the reward key that must be in ProfileState.unlocked.
 */
export const CHARACTER_REGISTRY = deepFreeze({
  tuggs: {
    id: 'tuggs', name: CHARACTER_NAMES.tuggs, archetype: 'bruiser', shape: 'barrel', color: '#1FA6A0',
    stats: { move: 0.95, bombs: 1, pump: 0.95, throwForce: 1.15, blastDelta: 0, maxHearts: 3 },
    perk: 'kettleGuard',
    ai: { aggression: 0.75, pumping: 0.45, throwing: 0.85, greed: 0.45, caution: 0.5, chains: 0.4, ringOuts: 0.7 },
    unlock: null,
  },
  pipla: {
    id: 'pipla', name: CHARACTER_NAMES.pipla, archetype: 'fastPumper', shape: 'cone', color: '#8A5BE0',
    stats: { move: 1.08, bombs: 0, pump: 1.2, throwForce: 0.95, blastDelta: 0, maxHearts: 3 },
    perk: 'lanternFlare',
    ai: { aggression: 0.55, pumping: 0.85, throwing: 0.55, greed: 0.6, caution: 0.65, chains: 0.55, ringOuts: 0.35 },
    unlock: null,
  },
  mox: {
    id: 'mox', name: CHARACTER_NAMES.mox, archetype: 'chainTactician', shape: 'horseshoe', color: '#F2762E',
    stats: { move: 1, bombs: 0, pump: 1, throwForce: 1, blastDelta: 0.15, maxHearts: 3 },
    perk: 'lodestone',
    ai: { aggression: 0.6, pumping: 0.6, throwing: 0.6, greed: 0.5, caution: 0.6, chains: 0.9, ringOuts: 0.45 },
    unlock: null,
  },
  dob: {
    id: 'dob', name: CHARACTER_NAMES.dob, archetype: 'defender', shape: 'umbrella', color: '#E8C23A',
    stats: { move: 0.94, bombs: 0, pump: 1.05, throwForce: 0.9, blastDelta: 0, maxHearts: 3 },
    perk: 'parasolDrift',
    ai: { aggression: 0.35, pumping: 0.55, throwing: 0.4, greed: 0.55, caution: 0.9, chains: 0.45, ringOuts: 0.6 },
    unlock: null,
  },
  fenn: {
    id: 'fenn', name: CHARACTER_NAMES.fenn, archetype: 'speedster', shape: 'bobbin', color: '#E0568A',
    stats: { move: 1.12, bombs: 0, pump: 1.1, throwForce: 1.05, blastDelta: -0.15, maxHearts: 2 },
    perk: 'quickFlick',
    ai: { aggression: 0.65, pumping: 0.3, throwing: 0.7, greed: 0.85, caution: 0.55, chains: 0.5, ringOuts: 0.55 },
    unlock: 'char:fenn',
  },
  gildy: {
    id: 'gildy', name: CHARACTER_NAMES.gildy, archetype: 'heavyDemolition', shape: 'gear', color: '#B08D3C',
    stats: { move: 0.9, bombs: 1, pump: 0.85, throwForce: 1.2, blastDelta: 0.25, maxHearts: 3 },
    perk: 'demolitionCharge',
    ai: { aggression: 0.7, pumping: 0.9, throwing: 0.65, greed: 0.4, caution: 0.45, chains: 0.6, ringOuts: 0.65 },
    unlock: 'char:gildy',
  },
});
