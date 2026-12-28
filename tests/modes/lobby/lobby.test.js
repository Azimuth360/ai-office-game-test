import test from 'node:test';
import assert from 'node:assert/strict';

import { canStart, reduceLobby, toMatchConfig } from '../../../src/modes/index.js';
import { createLobbyState, validate } from '../../../src/contracts/types.js';
import { deepFreeze } from '../../../src/contracts/constants.js';

const STARTERS = ['tuggs', 'pipla', 'mox', 'dob'];

/**
 * Dispatches a lobby action.
 * @param {object} state A LobbyState.
 * @param {object} action A LobbyAction.
 * @returns {object} The next state.
 */
const act = (state, action) => reduceLobby(state, action);

/**
 * Joins a device, defaulting to the first free seat.
 * @param {object} state A LobbyState.
 * @param {string} deviceId The device id.
 * @param {number|null} [seat] The seat, or null for the first free seat.
 * @returns {object} The next state.
 */
const join = (state, deviceId, seat = null) => act(state, { type: 'join', value: deviceId, seat });

/**
 * Asserts that an action is valid, returns a new state and validates.
 * @param {object} state A LobbyState.
 * @param {object} action A LobbyAction.
 * @returns {object} The next state.
 */
function valid(state, action) {
  const next = reduceLobby(state, action);
  assert.notStrictEqual(next, state, `valid action ${action.type} should return a new state`);
  assert.deepEqual(validate('LobbyState', next), [], `valid action ${action.type} keeps a valid state`);
  return next;
}

/**
 * Asserts that an invalid action returns the exact same state object.
 * @param {object} state A LobbyState.
 * @param {object} action A LobbyAction.
 * @returns {void}
 */
function invalid(state, action) {
  assert.strictEqual(reduceLobby(state, action), state,
    `invalid action ${JSON.stringify(action)} should return the same state`);
}

test('every lobby action has a valid and an invalid case; invalid actions return the same object', () => {
  const base = createLobbyState();
  const one = join(base, 'dev-a');
  const two = join(one, 'dev-b');

  // join
  const joined = valid(base, { type: 'join', value: 'dev-a', seat: null });
  assert.equal(joined.seats[0].kind, 'human');
  assert.equal(joined.seats[0].deviceId, 'dev-a');
  assert.equal(joined.seats[0].ready, false);
  const explicit = valid(base, { type: 'join', value: 'dev-c', seat: 2 });
  assert.equal(explicit.seats[2].kind, 'human');
  assert.equal(explicit.seats[2].deviceId, 'dev-c');
  invalid(base, { type: 'join', value: 5 });
  invalid(base, { type: 'join', value: '' });
  invalid(base, { type: 'join', value: 'dev-a', seat: 4 });
  invalid(base, { type: 'join', value: 'dev-a', seat: 1.5 });
  invalid(one, { type: 'join', value: 'dev-a', seat: null });
  invalid(one, { type: 'join', value: 'dev-b', seat: 0 });
  let full = base;
  for (const device of ['d0', 'd1', 'd2', 'd3']) full = join(full, device);
  assert.equal(full.seats.filter((seat) => seat.kind === 'human').length, 4);
  invalid(full, { type: 'join', value: 'overflow', seat: null });

  // leave
  const readyAssist = act(act(one, { type: 'setReady', seat: 0, value: true }),
    { type: 'setAssist', seat: 0, value: 'full' });
  const left = valid(readyAssist, { type: 'leave', seat: 0 });
  assert.equal(left.seats[0].kind, 'off');
  assert.equal(left.seats[0].deviceId, null);
  assert.equal(left.seats[0].ready, false);
  assert.equal(left.seats[0].assist, 'off');
  assert.equal(one.seats[0].kind, 'human', 'input state is not mutated');
  invalid(one, { type: 'leave', seat: 1 });
  invalid(one, { type: 'leave', seat: 4 });
  invalid(one, { type: 'leave', seat: -1 });

  // setChar
  const changedChar = valid(one, { type: 'setChar', seat: 0, value: 'mox' });
  assert.equal(changedChar.seats[0].charId, 'mox');
  invalid(one, { type: 'setChar', seat: 0, value: 'nope' });
  invalid(one, { type: 'setChar', seat: 1, value: 'mox' });
  invalid(one, { type: 'setChar', seat: 4, value: 'mox' });

  // setPalette
  const recoloured = valid(one, { type: 'setPalette', seat: 0, value: 1 });
  assert.equal(recoloured.seats[0].palette, 1);
  invalid(one, { type: 'setPalette', seat: 0, value: 5 });
  invalid(one, { type: 'setPalette', seat: 0, value: -1 });
  invalid(one, { type: 'setPalette', seat: 1, value: 0 });

  // setAssist
  const assisted = valid(one, { type: 'setAssist', seat: 0, value: 'light' });
  assert.equal(assisted.seats[0].assist, 'light');
  invalid(one, { type: 'setAssist', seat: 0, value: 'super' });
  invalid(one, { type: 'setAssist', seat: 1, value: 'light' });

  // setReady
  const ready = valid(one, { type: 'setReady', seat: 0, value: true });
  assert.equal(ready.seats[0].ready, true);
  invalid(one, { type: 'setReady', seat: 0, value: 1 });
  invalid(one, { type: 'setReady', seat: 1, value: true });

  // setTeam only in teams mode on a human seat
  const teamsLobby = valid(two, { type: 'setTeamMode', value: 'teams' });
  const movedTeam = valid(teamsLobby, { type: 'setTeam', seat: 0, value: 1 });
  assert.equal(movedTeam.seats[0].team, 1);
  invalid(two, { type: 'setTeam', seat: 0, value: 1 });
  invalid(teamsLobby, { type: 'setTeam', seat: 0, value: 2 });
  invalid(teamsLobby, { type: 'setTeam', seat: 2, value: 0 });
  invalid(teamsLobby, { type: 'setTeam', seat: 4, value: 0 });

  // setTeamMode
  const ffaLobby = valid(base, { type: 'setTeamMode', value: 'ffa' });
  assert.deepEqual(ffaLobby.seats.map((seat) => seat.team), [0, 1, 2, 3]);
  const teamsMode = valid(base, { type: 'setTeamMode', value: 'teams' });
  assert.deepEqual(teamsMode.seats.map((seat) => seat.team), [0, 1, 0, 1]);
  const coopMode = valid(base, { type: 'setTeamMode', value: 'coop' });
  assert.deepEqual(coopMode.seats.map((seat) => seat.team), [0, 0, 0, 0]);
  invalid(base, { type: 'setTeamMode', value: 'solo' });
  const campaignMode = valid(base, { type: 'setMode', value: 'campaign' });
  valid(campaignMode, { type: 'setTeamMode', value: 'coop' });
  invalid(campaignMode, { type: 'setTeamMode', value: 'ffa' });
  invalid(campaignMode, { type: 'setTeamMode', value: 'teams' });

  // setMode
  const battleTeams = valid(valid(join(base, 'dev-a'), { type: 'setTeamMode', value: 'teams' }),
    { type: 'setBotFill', value: true });
  const toCampaign = valid(battleTeams, { type: 'setMode', value: 'campaign' });
  assert.equal(toCampaign.mode, 'campaign');
  assert.equal(toCampaign.teamMode, 'coop');
  assert.equal(toCampaign.botFill, false);
  assert.deepEqual(toCampaign.seats.map((seat) => seat.team), [0, 0, 0, 0]);
  const backToBattle = valid(toCampaign, { type: 'setMode', value: 'battle' });
  assert.equal(backToBattle.mode, 'battle');
  assert.equal(backToBattle.teamMode, 'ffa');
  assert.equal(backToBattle.botFill, true);
  assert.deepEqual(backToBattle.seats.map((seat) => seat.team), [0, 1, 2, 3]);
  invalid(base, { type: 'setMode', value: 'arcade' });

  // setArena rejects the graybox
  const arena = valid(base, { type: 'setArena', value: 'mossgear' });
  assert.equal(arena.arenaId, 'mossgear');
  invalid(base, { type: 'setArena', value: 'graybox' });
  invalid(base, { type: 'setArena', value: 'nowhere' });

  // setCampaign
  const campaign = valid(base, { type: 'setCampaign', value: 'fuse-gauntlet' });
  assert.equal(campaign.campaignId, 'fuse-gauntlet');
  const clearedCampaign = valid(campaign, { type: 'setCampaign', value: null });
  assert.equal(clearedCampaign.campaignId, null);
  invalid(base, { type: 'setCampaign', value: 7 });

  // setStage
  assert.equal(valid(base, { type: 'setStage', value: 15 }).stage, 15);
  assert.equal(valid(base, { type: 'setStage', value: 0 }).stage, 0);
  invalid(base, { type: 'setStage', value: 16 });
  invalid(base, { type: 'setStage', value: -1 });
  invalid(base, { type: 'setStage', value: 1.5 });

  // setRounds
  assert.equal(valid(base, { type: 'setRounds', value: 5 }).roundsToWin, 5);
  assert.equal(valid(base, { type: 'setRounds', value: 1 }).roundsToWin, 1);
  invalid(base, { type: 'setRounds', value: 0 });
  invalid(base, { type: 'setRounds', value: 6 });
  invalid(base, { type: 'setRounds', value: 2.5 });

  // setBotFill
  assert.equal(valid(base, { type: 'setBotFill', value: false }).botFill, false);
  invalid(base, { type: 'setBotFill', value: 'no' });

  // setDifficulty on one seat and on every seat
  const oneDifficulty = valid(base, { type: 'setDifficulty', seat: 2, value: 'hard' });
  assert.equal(oneDifficulty.seats[2].difficulty, 'hard');
  assert.equal(oneDifficulty.seats[0].difficulty, 'normal');
  const allDifficulty = valid(base, { type: 'setDifficulty', seat: null, value: 'easy' });
  assert.deepEqual(allDifficulty.seats.map((seat) => seat.difficulty), ['easy', 'easy', 'easy', 'easy']);
  invalid(base, { type: 'setDifficulty', seat: 0, value: 'insane' });
  invalid(base, { type: 'setDifficulty', seat: 4, value: 'hard' });

  // setClassicStats
  assert.equal(valid(base, { type: 'setClassicStats', value: true }).rules.classicStats, true);
  invalid(base, { type: 'setClassicStats', value: 1 });

  // setPreset
  assert.equal(valid(base, { type: 'setPreset', value: 'miniMayhem' }).rules.preset, 'miniMayhem');
  invalid(base, { type: 'setPreset', value: 'nope' });

  // setChaos
  assert.equal(valid(base, { type: 'setChaos', value: 3 }).rules.chaos, 3);
  assert.equal(valid(base, { type: 'setChaos', value: 0 }).rules.chaos, 0);
  invalid(base, { type: 'setChaos', value: 4 });
  invalid(base, { type: 'setChaos', value: -1 });
  invalid(base, { type: 'setChaos', value: 1.5 });

  // unknown and malformed actions
  invalid(base, { type: 'teleport', value: 1 });
  assert.strictEqual(reduceLobby(base, null), base);
  assert.strictEqual(reduceLobby(base, {}), base);
  assert.strictEqual(reduceLobby(null, { type: 'join', value: 'dev' }), null);
});

test('joining resolves a free palette, allows duplicates and keeps one seat per device', () => {
  const base = createLobbyState();
  assert.equal(joinedPalette(base), 1);
  const s0 = join(base, 'dev-a');
  assert.equal(s0.seats[0].charId, 'tuggs');
  assert.equal(s0.seats[0].palette, 0);
  const s1 = join(s0, 'dev-b');
  const switched = act(s1, { type: 'setChar', seat: 1, value: 'tuggs' });
  assert.equal(switched.seats[1].charId, 'tuggs');
  assert.equal(switched.seats[1].palette, 1, 'the free palette is chosen');
  const s2 = join(switched, 'dev-c');
  const third = act(s2, { type: 'setChar', seat: 2, value: 'tuggs' });
  assert.equal(third.seats[2].charId, 'tuggs');
  assert.equal(third.seats[2].palette, 0, 'duplicates are allowed when both palettes are used');
  assert.deepEqual(validate('LobbyState', third), []);
  // A device holds one seat, even after leaving its old seat is free.
  invalid(s2, { type: 'join', value: 'dev-a' });
  invalid(s2, { type: 'join', value: 'dev-b', seat: 3 });
  const left = act(s2, { type: 'leave', seat: 1 });
  const rejoined = join(left, 'dev-b');
  assert.equal(rejoined.seats[1].kind, 'human');
  assert.equal(rejoined.seats[1].deviceId, 'dev-b');
});

/**
 * Builds a lobby where an off seat already holds the same character as the first
 * human, so joining it must pick the other palette.
 * @param {object} base A LobbyState.
 * @returns {number} The palette of the second joined seat.
 */
function joinedPalette(base) {
  const seats = base.seats.map((seat, i) => (i === 1
    ? { ...seat, charId: 'tuggs', palette: 0 }
    : { ...seat }));
  const custom = { ...base, seats };
  assert.deepEqual(validate('LobbyState', custom), []);
  const first = join(custom, 'dev-a');
  const second = join(first, 'dev-b');
  return second.seats[1].palette;
}

test('deep-frozen lobby states and actions never throw and never mutate', () => {
  const start = deepFreeze(createLobbyState());
  const snapshot = JSON.stringify(start);
  const steps = [
    { type: 'join', value: 'dev-a', seat: null },
    { type: 'setChar', seat: 0, value: 'mox' },
    { type: 'setPalette', seat: 0, value: 1 },
    { type: 'setAssist', seat: 0, value: 'full' },
    { type: 'setReady', seat: 0, value: true },
    { type: 'setTeamMode', value: 'teams' },
    { type: 'setTeam', seat: 0, value: 1 },
    { type: 'setArena', value: 'tidelock' },
    { type: 'setCampaign', value: 'fuse-gauntlet' },
    { type: 'setStage', value: 3 },
    { type: 'setRounds', value: 4 },
    { type: 'setBotFill', value: true },
    { type: 'setDifficulty', seat: null, value: 'hard' },
    { type: 'setClassicStats', value: true },
    { type: 'setPreset', value: 'chainOverdrive' },
    { type: 'setChaos', value: 1 },
    { type: 'setMode', value: 'campaign' },
    { type: 'setMode', value: 'battle' },
    { type: 'setTeamMode', value: 'coop' },
    { type: 'leave', seat: 0 },
    { type: 'join', value: 'dev-b', seat: null },
  ];
  let state = start;
  for (const raw of steps) {
    const action = Object.freeze({ ...raw });
    const next = reduceLobby(state, action);
    assert.notStrictEqual(next, state);
    state = deepFreeze(next);
  }
  assert.equal(JSON.stringify(start), snapshot, 'deep-frozen input state is untouched');
  assert.deepEqual(validate('LobbyState', state), []);
  const invalidAction = Object.freeze({ type: 'setRounds', value: 99 });
  assert.strictEqual(reduceLobby(state, invalidAction), state);
  const config = toMatchConfig(state, 99);
  assert.deepEqual(validate('MatchConfig', config), []);
  assert.doesNotThrow(() => canStart(state));
});

test('bot fill turns 0-3 empty seats into unique starter bots', () => {
  for (let humans = 1; humans <= 4; humans++) {
    let lobby = createLobbyState();
    for (let i = 0; i < humans; i++) lobby = join(lobby, `dev-${i}`);
    lobby = act(lobby, { type: 'setDifficulty', seat: null, value: 'hard' });
    const config = toMatchConfig(lobby, 100 + humans);
    assert.deepEqual(validate('MatchConfig', config), []);
    assert.equal(config.slots.length, 8);
    for (let i = 4; i < 8; i++) assert.equal(config.slots[i].kind, 'off', 'slots 4-7 are off');
    const used = new Set();
    for (let i = 0; i < humans; i++) {
      assert.equal(config.slots[i].kind, 'human');
      used.add(config.slots[i].charId);
      assert.equal(config.slots[i].team, i, 'FFA human team is the seat index');
      assert.equal(config.slots[i].difficulty, 'hard');
    }
    for (let i = humans; i < 4; i++) {
      const slot = config.slots[i];
      assert.equal(slot.kind, 'bot');
      assert.ok(STARTERS.includes(slot.charId), 'bot uses a starter character');
      assert.ok(!used.has(slot.charId), 'bot starter is unused');
      used.add(slot.charId);
      assert.equal(slot.team, i, 'FFA bot team is its seat');
      assert.equal(slot.difficulty, 'hard');
    }
    assert.equal(used.size, 4, 'all four starters are distinct');
  }

  let noFill = createLobbyState();
  noFill = join(noFill, 'dev-a');
  noFill = join(noFill, 'dev-b');
  noFill = act(noFill, { type: 'setBotFill', value: false });
  const config = toMatchConfig(noFill, 5);
  assert.deepEqual(validate('MatchConfig', config), []);
  assert.deepEqual(config.slots.slice(0, 4).map((slot) => slot.kind), ['human', 'human', 'off', 'off']);

  let lone = createLobbyState();
  lone = join(lone, 'dev-a');
  lone = act(lone, { type: 'setBotFill', value: false });
  assert.throws(() => toMatchConfig(lone, 5), TypeError);
});

test('bot teams follow FFA, teams balance, battle co-op and campaign rules', () => {
  // FFA: bot team is its seat.
  let ffa = createLobbyState();
  ffa = join(ffa, 'dev-a');
  const ffaConfig = toMatchConfig(ffa, 1);
  assert.deepEqual(ffaConfig.slots.slice(0, 4).map((slot) => slot.team), [0, 1, 2, 3]);

  // Teams: each bot joins the smaller team, ties to team 0.
  let teams = createLobbyState();
  teams = join(teams, 'dev-a');
  teams = act(teams, { type: 'setTeamMode', value: 'teams' });
  const teamsConfig = toMatchConfig(teams, 2);
  assert.deepEqual(teamsConfig.slots.slice(0, 4).map((slot) => slot.kind), ['human', 'bot', 'bot', 'bot']);
  assert.deepEqual(teamsConfig.slots.slice(0, 4).map((slot) => slot.team), [0, 1, 0, 1]);
  assert.deepEqual(teamsConfig.slots.slice(0, 4).map((slot) => slot.charId), ['tuggs', 'pipla', 'mox', 'dob']);

  // Battle co-op: humans on 0, bots on 1.
  let coop = createLobbyState();
  coop = join(coop, 'dev-a');
  coop = join(coop, 'dev-b');
  coop = act(coop, { type: 'setTeamMode', value: 'coop' });
  const coopConfig = toMatchConfig(coop, 3);
  assert.equal(coopConfig.mode, 'battle');
  assert.equal(coopConfig.teamMode, 'coop');
  assert.deepEqual(coopConfig.slots.slice(0, 4).map((slot) => slot.kind), ['human', 'human', 'bot', 'bot']);
  assert.deepEqual(coopConfig.slots.slice(0, 4).map((slot) => slot.team), [0, 0, 1, 1]);
  assert.deepEqual(coopConfig.slots.slice(0, 4).map((slot) => slot.charId), ['tuggs', 'pipla', 'mox', 'dob']);

  // Campaign: bots are team 0 and no battle side check applies.
  let campaign = createLobbyState();
  campaign = act(campaign, { type: 'setMode', value: 'campaign' });
  campaign = act(campaign, { type: 'setCampaign', value: 'fuse-gauntlet' });
  campaign = join(campaign, 'dev-a');
  const campaignConfig = toMatchConfig(campaign, 4);
  assert.equal(campaignConfig.mode, 'campaign');
  assert.equal(campaignConfig.teamMode, 'coop');
  assert.equal(campaignConfig.campaignId, 'fuse-gauntlet');
  assert.deepEqual(campaignConfig.slots.slice(0, 4).map((slot) => slot.kind), ['human', 'off', 'off', 'off']);
  const campaignBots = act(campaign, { type: 'setBotFill', value: true });
  const campaignBotConfig = toMatchConfig(campaignBots, 4);
  assert.deepEqual(campaignBotConfig.slots.slice(0, 4).map((slot) => slot.kind), ['human', 'bot', 'bot', 'bot']);
  assert.deepEqual(campaignBotConfig.slots.slice(0, 4).map((slot) => slot.team), [0, 0, 0, 0]);
  assert.deepEqual(campaignBotConfig.slots.slice(0, 4).map((slot) => slot.charId), ['tuggs', 'pipla', 'mox', 'dob']);
});

test('toMatchConfig is valid for battle parties with two sides and campaign co-op', () => {
  for (const teamMode of ['ffa', 'teams', 'coop']) {
    for (let humans = 1; humans <= 4; humans++) {
      let lobby = createLobbyState();
      for (let i = 0; i < humans; i++) lobby = join(lobby, `dev-${i}`);
      lobby = act(lobby, { type: 'setTeamMode', value: teamMode });
      const frozen = deepFreeze(lobby);
      if (teamMode === 'coop' && humans === 4) {
        assert.throws(() => toMatchConfig(frozen, 1000 + humans), TypeError,
          'four-human battle co-op has no opponents');
        continue;
      }
      const config = toMatchConfig(frozen, 1000 + humans);
      assert.deepEqual(validate('MatchConfig', config), [],
        `valid config for ${humans} humans in ${teamMode}`);
      assert.equal(config.mode, 'battle');
      assert.equal(config.teamMode, teamMode);
      assert.equal(config.slots.length, 8);
      for (let i = 4; i < 8; i++) assert.equal(config.slots[i].kind, 'off');
      for (let i = 0; i < humans; i++) assert.equal(config.slots[i].kind, 'human');
      for (let i = humans; i < 4; i++) {
        assert.equal(config.slots[i].kind, humans === 4 ? 'off' : 'bot');
      }
    }
  }
  for (const teamMode of ['ffa', 'teams', 'coop']) {
    for (let humans = 1; humans <= 4; humans++) {
      let lobby = createLobbyState();
      lobby = act(lobby, { type: 'setMode', value: 'campaign' });
      lobby = act(lobby, { type: 'setCampaign', value: 'fuse-gauntlet' });
      for (let i = 0; i < humans; i++) lobby = join(lobby, `dev-${i}`);
      if (teamMode !== 'coop') invalid(lobby, { type: 'setTeamMode', value: teamMode });
      const config = toMatchConfig(deepFreeze(lobby), 2000 + humans);
      assert.deepEqual(validate('MatchConfig', config), []);
      assert.equal(config.mode, 'campaign');
      assert.equal(config.teamMode, 'coop');
      for (let i = 0; i < humans; i++) assert.equal(config.slots[i].kind, 'human');
      for (let i = humans; i < 4; i++) assert.equal(config.slots[i].kind, 'off');
    }
  }
});

test('toMatchConfig throws with no human or fewer than two battle sides', () => {
  const empty = createLobbyState();
  assert.throws(() => toMatchConfig(empty, 1), TypeError);
  const emptyCampaign = act(empty, { type: 'setMode', value: 'campaign' });
  assert.throws(() => toMatchConfig(emptyCampaign, 1), TypeError);

  let loneFfa = join(createLobbyState(), 'dev-a');
  loneFfa = act(loneFfa, { type: 'setBotFill', value: false });
  assert.throws(() => toMatchConfig(loneFfa, 1), TypeError);

  let oneTeam = join(createLobbyState(), 'dev-a');
  oneTeam = act(oneTeam, { type: 'setTeamMode', value: 'teams' });
  oneTeam = act(oneTeam, { type: 'setBotFill', value: false });
  assert.throws(() => toMatchConfig(oneTeam, 1), TypeError);

  let sameTeam = join(join(createLobbyState(), 'dev-a'), 'dev-b');
  sameTeam = act(sameTeam, { type: 'setTeamMode', value: 'teams' });
  sameTeam = act(sameTeam, { type: 'setTeam', seat: 1, value: 0 });
  sameTeam = act(sameTeam, { type: 'setBotFill', value: false });
  assert.throws(() => toMatchConfig(sameTeam, 1), TypeError);

  let coopNoBots = join(join(createLobbyState(), 'dev-a'), 'dev-b');
  coopNoBots = act(coopNoBots, { type: 'setTeamMode', value: 'coop' });
  coopNoBots = act(coopNoBots, { type: 'setBotFill', value: false });
  assert.throws(() => toMatchConfig(coopNoBots, 1), TypeError);

  let fourCoopNoBots = createLobbyState();
  for (let i = 0; i < 4; i++) fourCoopNoBots = join(fourCoopNoBots, `dev-${i}`);
  fourCoopNoBots = act(fourCoopNoBots, { type: 'setTeamMode', value: 'coop' });
  fourCoopNoBots = act(fourCoopNoBots, { type: 'setBotFill', value: false });
  assert.throws(() => toMatchConfig(fourCoopNoBots, 1), TypeError);
});

test('canStart requires a human, all ready and a buildable config', () => {
  let lobby = createLobbyState();
  assert.equal(canStart(lobby), false, 'no humans');
  lobby = join(lobby, 'dev-a');
  assert.equal(canStart(lobby), false, 'human not ready');
  lobby = act(lobby, { type: 'setReady', seat: 0, value: true });
  assert.equal(canStart(lobby), true, 'one ready human with bot fill is startable');
  lobby = join(lobby, 'dev-b');
  assert.equal(canStart(lobby), false, 'second human not ready');
  lobby = act(lobby, { type: 'setReady', seat: 1, value: true });
  assert.equal(canStart(lobby), true);
  const frozen = deepFreeze(lobby);
  assert.equal(canStart(frozen), true);

  let loneNoBots = join(createLobbyState(), 'dev-a');
  loneNoBots = act(loneNoBots, { type: 'setReady', seat: 0, value: true });
  loneNoBots = act(loneNoBots, { type: 'setBotFill', value: false });
  assert.equal(canStart(loneNoBots), false, 'fewer than two sides in battle');

  let campaign = createLobbyState();
  campaign = act(campaign, { type: 'setMode', value: 'campaign' });
  campaign = act(campaign, { type: 'setCampaign', value: 'fuse-gauntlet' });
  campaign = join(campaign, 'dev-a');
  campaign = act(campaign, { type: 'setReady', seat: 0, value: true });
  assert.equal(canStart(campaign), true, 'campaign lobby needs no battle side check');
  const unready = act(campaign, { type: 'setReady', seat: 0, value: false });
  assert.equal(canStart(unready), false);
  assert.equal(canStart(null), false);
});

test('four-human battle co-op has no opponents and cannot start, while campaign co-op still can', () => {
  let battle = createLobbyState();
  battle = act(battle, { type: 'setTeamMode', value: 'coop' });
  for (let i = 0; i < 4; i += 1) {
    battle = join(battle, `dev-${i}`);
    battle = act(battle, { type: 'setReady', seat: i, value: true });
  }
  assert.equal(battle.mode, 'battle');
  assert.equal(battle.teamMode, 'coop');
  assert.equal(canStart(battle), false);
  assert.throws(() => toMatchConfig(battle, 7), TypeError);
  const noBots = act(battle, { type: 'setBotFill', value: false });
  assert.equal(canStart(noBots), false);
  assert.throws(() => toMatchConfig(noBots, 7), TypeError);

  let campaign = createLobbyState();
  campaign = act(campaign, { type: 'setMode', value: 'campaign' });
  campaign = act(campaign, { type: 'setCampaign', value: 'fuse-gauntlet' });
  for (let i = 0; i < 4; i += 1) {
    campaign = join(campaign, `dev-${i}`);
    campaign = act(campaign, { type: 'setReady', seat: i, value: true });
  }
  assert.equal(campaign.mode, 'campaign');
  assert.equal(campaign.teamMode, 'coop');
  assert.equal(canStart(campaign), true);
  const config = toMatchConfig(campaign, 7);
  assert.deepEqual(validate('MatchConfig', config), []);
  assert.equal(config.mode, 'campaign');
  for (let i = 0; i < 4; i += 1) assert.equal(config.slots[i].kind, 'human');
});
