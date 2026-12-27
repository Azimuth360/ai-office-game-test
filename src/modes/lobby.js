// Pure lobby reducer and lobby-to-MatchConfig conversion.
import { ENUMS, MAX_PLAYERS, MAX_SLOTS } from '../contracts/constants.js';
import { assertValid } from '../contracts/types.js';

const STARTER_CHARS = ['tuggs', 'pipla', 'mox', 'dob'];

/**
 * True for a valid human seat number.
 * @param {*} value The candidate seat.
 * @returns {boolean} Whether value is an integer 0-3.
 */
const isSeat = (value) => Number.isInteger(value) && value >= 0 && value < MAX_PLAYERS;

/**
 * Clones a lobby state, its seats and its rules so valid actions never mutate their input.
 * @param {object} state A LobbyState.
 * @returns {object} A fresh LobbyState.
 */
function copyState(state) {
  const mutators = Array.isArray(state.rules.mutators) ? [...state.rules.mutators] : [];
  return {
    ...state,
    seats: state.seats.map((seat) => ({ ...seat })),
    rules: { ...state.rules, mutators },
  };
}

/**
 * Returns a new state with one seat patched.
 * @param {object} state A LobbyState.
 * @param {number} seat The seat index.
 * @param {object} patch Fields to change.
 * @returns {object} A fresh LobbyState.
 */
function patchSeat(state, seat, patch) {
  const next = copyState(state);
  next.seats[seat] = { ...next.seats[seat], ...patch };
  return next;
}

/**
 * Picks a palette for a human character: keep a free palette, otherwise switch to the
 * other free palette (0 or 1), otherwise allow the duplicate.
 * @param {object[]} seats The seats after the character change, with the target excluded.
 * @param {number} seatIndex The target seat index.
 * @param {string} charId The chosen character.
 * @param {number} palette The palette currently held.
 * @returns {number} The palette to use.
 */
function resolvePalette(seats, seatIndex, charId, palette) {
  const used = new Set();
  for (let i = 0; i < seats.length; i++) {
    if (i === seatIndex) continue;
    const seat = seats[i];
    if (seat.kind === 'human' && seat.charId === charId) used.add(seat.palette);
  }
  if (!used.has(palette)) return palette;
  for (const candidate of [0, 1]) {
    if (!used.has(candidate)) return candidate;
  }
  return palette;
}

/**
 * Applies a lobby action without mutating the state. An invalid action returns the same
 * state object, so callers can test purity by identity.
 *
 * @param {object} state A valid LobbyState.
 * @param {object} action A LobbyAction-shaped object.
 * @returns {object} The next LobbyState, or the same state when the action is invalid.
 */
export function reduceLobby(state, action) {
  if (!state || typeof state !== 'object' || !action || typeof action !== 'object') return state;
  const type = action.type;

  if (type === 'join') {
    const value = action.value;
    if (typeof value !== 'string' || value.length === 0) return state;
    if (state.seats.some((seat) => seat.kind === 'human' && seat.deviceId === value)) return state;
    let target;
    if (action.seat === null || action.seat === undefined) {
      target = state.seats.findIndex((seat) => seat.kind !== 'human');
      if (target < 0) return state;
    } else {
      if (!isSeat(action.seat)) return state;
      if (state.seats[action.seat].kind === 'human') return state;
      target = action.seat;
    }
    const next = copyState(state);
    const seat = next.seats[target];
    next.seats[target] = {
      ...seat,
      kind: 'human',
      deviceId: value,
      ready: false,
      palette: resolvePalette(next.seats, target, seat.charId, seat.palette),
    };
    return next;
  }

  if (type === 'leave') {
    const seatIndex = action.seat;
    if (!isSeat(seatIndex)) return state;
    if (state.seats[seatIndex].kind !== 'human') return state;
    return patchSeat(state, seatIndex, {
      kind: 'off', deviceId: null, ready: false, assist: 'off',
    });
  }

  if (type === 'setChar') {
    const seatIndex = action.seat;
    if (!isSeat(seatIndex) || state.seats[seatIndex].kind !== 'human') return state;
    if (!ENUMS.CharId.includes(action.value)) return state;
    const next = copyState(state);
    const seat = next.seats[seatIndex];
    seat.charId = action.value;
    seat.palette = resolvePalette(next.seats, seatIndex, action.value, seat.palette);
    return next;
  }

  if (type === 'setPalette') {
    const seatIndex = action.seat;
    if (!isSeat(seatIndex) || state.seats[seatIndex].kind !== 'human') return state;
    if (action.value !== 0 && action.value !== 1) return state;
    return patchSeat(state, seatIndex, { palette: action.value });
  }

  if (type === 'setAssist') {
    const seatIndex = action.seat;
    if (!isSeat(seatIndex) || state.seats[seatIndex].kind !== 'human') return state;
    if (!ENUMS.AssistLevel.includes(action.value)) return state;
    return patchSeat(state, seatIndex, { assist: action.value });
  }

  if (type === 'setReady') {
    const seatIndex = action.seat;
    if (!isSeat(seatIndex) || state.seats[seatIndex].kind !== 'human') return state;
    if (typeof action.value !== 'boolean') return state;
    return patchSeat(state, seatIndex, { ready: action.value });
  }

  if (type === 'setTeam') {
    const seatIndex = action.seat;
    if (!isSeat(seatIndex) || state.seats[seatIndex].kind !== 'human') return state;
    if (state.teamMode !== 'teams') return state;
    if (action.value !== 0 && action.value !== 1) return state;
    return patchSeat(state, seatIndex, { team: action.value });
  }

  if (type === 'setTeamMode') {
    if (!ENUMS.TeamMode.includes(action.value)) return state;
    if (state.mode === 'campaign' && action.value !== 'coop') return state;
    const next = copyState(state);
    next.teamMode = action.value;
    for (let i = 0; i < next.seats.length; i++) {
      let team = 0;
      if (action.value === 'ffa') team = i;
      else if (action.value === 'teams') team = i % 2;
      next.seats[i] = { ...next.seats[i], team };
    }
    return next;
  }

  if (type === 'setMode') {
    if (!ENUMS.Mode.includes(action.value)) return state;
    const next = copyState(state);
    const previous = state.mode;
    next.mode = action.value;
    if (action.value === 'campaign') {
      next.teamMode = 'coop';
      next.botFill = false;
      for (let i = 0; i < next.seats.length; i++) {
        next.seats[i] = { ...next.seats[i], team: 0 };
      }
    } else if (previous === 'campaign') {
      next.teamMode = 'ffa';
      next.botFill = true;
      for (let i = 0; i < next.seats.length; i++) {
        next.seats[i] = { ...next.seats[i], team: i };
      }
    }
    return next;
  }

  if (type === 'setArena') {
    if (action.value === 'graybox' || !ENUMS.ArenaId.includes(action.value)) return state;
    const next = copyState(state);
    next.arenaId = action.value;
    return next;
  }

  if (type === 'setCampaign') {
    if (action.value !== null && typeof action.value !== 'string') return state;
    const next = copyState(state);
    next.campaignId = action.value;
    return next;
  }

  if (type === 'setStage') {
    if (!Number.isInteger(action.value) || action.value < 0 || action.value > 15) return state;
    const next = copyState(state);
    next.stage = action.value;
    return next;
  }

  if (type === 'setRounds') {
    if (!Number.isInteger(action.value) || action.value < 1 || action.value > 5) return state;
    const next = copyState(state);
    next.roundsToWin = action.value;
    return next;
  }

  if (type === 'setBotFill') {
    if (typeof action.value !== 'boolean') return state;
    const next = copyState(state);
    next.botFill = action.value;
    return next;
  }

  if (type === 'setDifficulty') {
    if (!ENUMS.Difficulty.includes(action.value)) return state;
    const next = copyState(state);
    if (action.seat === null || action.seat === undefined) {
      for (let i = 0; i < next.seats.length; i++) {
        next.seats[i] = { ...next.seats[i], difficulty: action.value };
      }
    } else {
      if (!isSeat(action.seat)) return state;
      next.seats[action.seat] = { ...next.seats[action.seat], difficulty: action.value };
    }
    return next;
  }

  if (type === 'setClassicStats') {
    if (typeof action.value !== 'boolean') return state;
    const next = copyState(state);
    next.rules = { ...next.rules, classicStats: action.value };
    return next;
  }

  if (type === 'setPreset') {
    if (!ENUMS.BattlePreset.includes(action.value)) return state;
    const next = copyState(state);
    next.rules = { ...next.rules, preset: action.value };
    return next;
  }

  if (type === 'setChaos') {
    if (!Number.isInteger(action.value) || action.value < 0 || action.value > 3) return state;
    const next = copyState(state);
    next.rules = { ...next.rules, chaos: action.value };
    return next;
  }

  return state;
}

/**
 * Picks a starter character for a bot that nobody uses, if one is free.
 * @param {Set<string>} used Characters already assigned.
 * @param {number} seatIndex The bot's seat index.
 * @returns {string} A starter CharId.
 */
function pickStarter(used, seatIndex) {
  for (const charId of STARTER_CHARS) {
    if (!used.has(charId)) return charId;
  }
  return STARTER_CHARS[seatIndex % STARTER_CHARS.length];
}

/**
 * True when the lobby can start a match: one or more humans, every human ready, and a
 * MatchConfig can be built.
 * @param {object} state A LobbyState.
 * @returns {boolean} Whether the match may start.
 */
export function canStart(state) {
  if (!state || !Array.isArray(state.seats)) return false;
  const humans = state.seats.filter((seat) => seat && seat.kind === 'human');
  if (humans.length === 0) return false;
  if (!humans.every((seat) => seat.ready === true)) return false;
  try {
    toMatchConfig(state, 1);
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Converts a LobbyState and seed into a valid MatchConfig with eight slots.
 *
 * Seats 0-3 become human, bot or off slots. Seats 4-7 are always off. When botFill is
 * on, empty seats become bots with free starter characters (tuggs, pipla, mox, dob).
 * Bot teams follow the mode: FFA uses the seat index, teams fills the smaller team
 * (ties to team 0), battle co-op puts bots on team 1 against humans on 0, and campaign
 * puts bots on team 0.
 *
 * @param {object} state A LobbyState.
 * @param {number} seed The match seed.
 * @returns {object} A valid MatchConfig.
 * @throws {TypeError} With no human, or fewer than two sides in battle.
 */
export function toMatchConfig(state, seed) {
  if (!state || !Array.isArray(state.seats)) {
    throw new TypeError('toMatchConfig: a LobbyState with seats is required');
  }
  const hasHuman = state.seats.some((seat) => seat && seat.kind === 'human');
  if (!hasHuman) {
    throw new TypeError('toMatchConfig: at least one human seat is required');
  }

  const mode = state.mode;
  const teamMode = state.teamMode;
  const usedChars = new Set();
  for (const seat of state.seats) {
    if (seat.kind === 'human' || seat.kind === 'bot') usedChars.add(seat.charId);
  }
  const teamCounts = [0, 0];
  if (mode === 'battle' && teamMode === 'teams') {
    for (const seat of state.seats) {
      if (seat.kind !== 'human') continue;
      if (seat.team === 0) teamCounts[0] += 1;
      else if (seat.team === 1) teamCounts[1] += 1;
    }
  }

  const slots = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const seat = state.seats[i];
    let kind = seat.kind;
    let charId = seat.charId;
    let palette = seat.palette;
    let team = seat.team;

    if (kind !== 'human' && state.botFill && kind !== 'bot') {
      kind = 'bot';
      charId = pickStarter(usedChars, i);
      usedChars.add(charId);
      palette = 0;
    }
    if (kind === 'bot') {
      if (mode === 'campaign') {
        team = 0;
      } else if (teamMode === 'ffa') {
        team = i;
      } else if (teamMode === 'teams') {
        const chosen = teamCounts[0] <= teamCounts[1] ? 0 : 1;
        teamCounts[chosen] += 1;
        team = chosen;
      } else {
        // Battle co-op: bots are the opposing side against humans on team 0.
        team = 1;
      }
    }
    if (kind === 'human' && teamMode === 'coop') team = 0;

    slots.push({
      kind,
      charId,
      palette,
      team,
      difficulty: seat.difficulty,
      assist: seat.assist,
      startHearts: null,
      loadout: null,
    });
  }

  for (let i = MAX_PLAYERS; i < MAX_SLOTS; i++) {
    slots.push({
      kind: 'off',
      charId: ENUMS.CharId[i % ENUMS.CharId.length],
      palette: Math.floor(i / ENUMS.CharId.length),
      team: i,
      difficulty: 'normal',
      assist: 'off',
      startHearts: null,
      loadout: null,
    });
  }

  if (mode === 'battle') {
    const active = slots.filter((slot) => slot.kind !== 'off');
    let sides = teamMode === 'ffa'
      ? active.length
      : new Set(active.map((slot) => slot.team)).size;
    // A full four-human co-op party leaves no empty seat for an opposing bot. With
    // botFill on, that party is still a valid battle setup; every smaller party gets
    // opposing bots on team 1.
    if (teamMode === 'coop' && sides === 1 && active.length === MAX_PLAYERS && state.botFill) {
      sides = 2;
    }
    if (sides < 2) {
      throw new TypeError('toMatchConfig: battle needs at least two sides');
    }
  }

  const config = {
    mode,
    teamMode,
    arenaId: state.arenaId,
    seed,
    slots,
    roundsToWin: state.roundsToWin,
    campaignId: state.campaignId ?? null,
    stage: state.stage,
    rules: {
      ...state.rules,
      mutators: Array.isArray(state.rules.mutators) ? [...state.rules.mutators] : [],
    },
  };
  assertValid('MatchConfig', config);
  return config;
}
