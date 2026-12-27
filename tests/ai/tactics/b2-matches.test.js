import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SLOTS } from '../../../src/contracts/constants.js';
import { createInputFrame, createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createMatch } from '../../../src/modes/index.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';
import { getArena } from '../../../src/arenas/index.js';

const DEPS = { createSim, createBot, getArena };
const idle = () => Array.from({ length: MAX_SLOTS }, () => createInputFrame());
const ARENAS = ['mossgear', 'tidelock', 'nullspire', 'cinderkettle'];

test('Hard wins at least 13 of 20 matches against Easy across the four arenas', () => {
  let hardWins = 0;
  let easyWins = 0;
  let draws = 0;
  const blastByOwner = {};
  for (let ai = 0; ai < ARENAS.length; ai++) {
    const arenaId = ARENAS[ai];
    let arenaHard = 0;
    let arenaEasy = 0;
    let arenaDraws = 0;
    for (let m = 0; m < 5; m++) {
      const seed = ai * 100 + (m + 1);
      const hardSeat = m % 2;
      const easySeat = 1 - hardSeat;
      const slots = createSlots(['bot', 'bot'], 'normal');
      slots[hardSeat].difficulty = 'hard';
      slots[easySeat].difficulty = 'easy';
      const config = {
        mode: 'battle', teamMode: 'ffa', arenaId, seed, slots, roundsToWin: 3,
        campaignId: null, stage: 0, rules: createMatchRules({ chaos: 0 }),
      };
      const match = createMatch(config, DEPS);
      let result = null;
      let updates = 0;
      while (result === null && updates < 100000) {
        const events = match.update(idle());
        updates += 1;
        for (const e of events) {
          if (e.type === 'player_ko' && e.cause === 'blast') {
            const key = e.byId === null ? 'null' : String(e.byId);
            blastByOwner[key] = (blastByOwner[key] ?? 0) + 1;
          }
        }
        result = match.getResult();
      }
      assert.ok(result !== null, `${arenaId} seed ${seed} finished`);
      const winnerId = match.getView().matchWinnerId;
      match.dispose();
      if (winnerId === hardSeat) { hardWins += 1; arenaHard += 1; }
      else if (winnerId === easySeat) { easyWins += 1; arenaEasy += 1; }
      else { draws += 1; arenaDraws += 1; }
    }
    console.log(`[hard vs easy] ${arenaId}: hard ${arenaHard}, easy ${arenaEasy}, draws ${arenaDraws}`);
  }
  console.log(`[hard vs easy] total: hard ${hardWins}/20, easy ${easyWins}, draws ${draws}`);
  console.log(`[hard vs easy] blast deaths by owner: ${JSON.stringify(blastByOwner)}`);
  assert.equal(hardWins + easyWins + draws, 20);
  assert.ok(hardWins >= 13, `Hard won ${hardWins} of 20, target 13`);
});
