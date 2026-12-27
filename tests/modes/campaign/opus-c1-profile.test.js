// OPUS PACK (C1). Protected.
import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS, deepFreeze } from '../../../src/contracts/constants.js';
import { createMatchRules, createProfile, createSlots, validate } from '../../../src/contracts/types.js';
import { loadProfile as indexLoad } from '../../../src/modes/index.js';
import {
  MIGRATIONS, PROFILE_BACKUP_KEY, PROFILE_STORAGE_KEY, PROFILE_VERSION, applyResult, loadProfile, migrateProfile,
  saveProfile, starCount,
} from '../../../src/modes/profile.js';
import { isCleared, isUnlocked, nextStage, starsFor } from '../../../src/ui/campaign/progress.js';

const MAX_UINT = 0xffffffff;

function makeStorage(saved = {}) {
  const data = new Map(Object.entries(saved));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}

const stage = (id, over = {}) => ({
  id, title: id, arenaId: 'mossgear', objective: 'lastStanding', target: 1, clockTicks: 0, rivals: [2, 3, 4, 4],
  difficulty: 'normal', rules: createMatchRules(), bossId: null, bossSkill: 0, removedSolids: [], parTicks: 5400,
  rewards: [], ...over,
});

const CAMPAIGN = deepFreeze({
  id: 'trial', name: 'Trial', tagline: '', twist: 'emberCarry', requires: [], bossId: 'overwick',
  stages: [
    stage('trial-1'), stage('trial-2', { rewards: ['char:fenn', 'preset:megaOnly'] }),
    stage('trial-3', { objective: 'boss', bossId: 'overwick', rewards: ['campaign:next'] }),
  ],
});
const LOCKED = deepFreeze({ ...CAMPAIGN, id: 'next', requires: ['campaign:next'] });

const player = (playerId, over = {}) => ({
  playerId, charId: 'tuggs', hearts: 1, points: 0, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 0,
  stats: { bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0 }, ...over,
});

const result = (over = {}) => ({
  mode: 'campaign', campaignId: 'trial', stage: 0, cleared: true, winnerTeam: 0, ticks: 4000, medals: [],
  assisted: false, classicStats: false, players: [player(0)], ...over,
});

const crew = (kinds) => createSlots(kinds).map((slot, id) => ({ ...slot, team: id < 4 ? 0 : 1 }));
const SOLO = crew(['human']);
const apply = (profile, over, slots = SOLO) => applyResult(profile, result(over), { slots, campaigns: [CAMPAIGN] });

test('the fixtures are valid, and the module is the one that src/modes exports', () => {
  assert.deepEqual(validate('CampaignDef', CAMPAIGN), []);
  assert.deepEqual(validate('MatchResult', result()), []);
  assert.equal(indexLoad, loadProfile);
});

test('no storage, an empty one and a blocked one all give a new profile', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  for (const storage of [undefined, null, makeStorage(), makeStorage({ [PROFILE_STORAGE_KEY]: '' }), blocked]) {
    assert.deepEqual(loadProfile(storage), createProfile());
    assert.doesNotThrow(() => saveProfile(storage, createProfile()));
  }
});

test('a profile survives saving and loading, and a good save is never backed up', () => {
  const storage = makeStorage();
  const profile = apply(createProfile(), { stage: 1, medals: ['swift', 'bonk'] });
  assert.equal(saveProfile(storage, deepFreeze(profile)), profile);
  assert.deepEqual(loadProfile(storage), profile);
  saveProfile(storage, apply(profile, {}));
  assert.deepEqual([...storage.data.keys()], [PROFILE_STORAGE_KEY]);
});

test('every kind of bad save falls back to a new profile and keeps the exact text', () => {
  const good = createProfile({ stars: { a: 3 }, tokens: 3 });
  const bad = [
    '{', 'null', '[]', '7', '"text"', '{}', JSON.stringify(good).slice(0, -5),
    ...[
      { version: 0 }, { version: PROFILE_VERSION + 1 }, { version: '1' }, { version: null }, { stars: { a: 4 } }, { stars: { a: { b: 1 } } },
      { stars: [] }, { stars: null }, { bestTicks: null }, { bestTicks: [] }, { bestTicks: { a: 'fast' } }, { bestTicks: { a: -1 } },
      { unlocked: 'char:fenn' }, { unlocked: [1] }, { tokens: -1 }, { totals: {} }, { extra: 1 },
    ].map((over) => JSON.stringify({ ...good, ...over })),
  ];
  for (const text of bad) {
    const storage = makeStorage({ [PROFILE_STORAGE_KEY]: text });
    assert.deepEqual(loadProfile(storage), createProfile(), text);
    assert.equal(storage.data.get(PROFILE_BACKUP_KEY), text);
    assert.equal(storage.data.get(PROFILE_STORAGE_KEY), text, 'loading leaves the save alone');
    saveProfile(storage, good);
    assert.deepEqual(loadProfile(storage), good);
    assert.equal(storage.data.get(PROFILE_BACKUP_KEY), text, 'the backup outlives the next save');
  }
});

test('a bad save that was never backed up is not overwritten', () => {
  const full = makeStorage({ [PROFILE_STORAGE_KEY]: 'precious' });
  const { setItem } = full;
  full.setItem = (key, value) => { if (key === PROFILE_BACKUP_KEY) throw new Error('full'); setItem(key, value); };
  assert.deepEqual(loadProfile(full), createProfile());
  saveProfile(full, createProfile());
  assert.equal(full.data.get(PROFILE_STORAGE_KEY), 'precious');

  const unread = makeStorage({ [PROFILE_STORAGE_KEY]: 'precious' }); // saved without loading first
  saveProfile(unread, createProfile());
  assert.equal(unread.data.get(PROFILE_BACKUP_KEY), 'precious');

  const flaky = makeStorage({ [PROFILE_STORAGE_KEY]: JSON.stringify(createProfile({ tokens: 9 })) });
  const { getItem } = flaky;
  flaky.getItem = () => { throw new Error('busy'); };
  saveProfile(flaky, loadProfile(flaky));
  flaky.getItem = getItem;
  assert.equal(loadProfile(flaky).tokens, 9);
});

test('an unusable profile is refused before it can replace a good save', () => {
  const storage = makeStorage();
  for (const over of [{ tokens: -1 }, { version: PROFILE_VERSION + 1 }, { bestTicks: 5 }, { stars: { a: { b: 1 } } }]) {
    assert.throws(() => saveProfile(storage, { ...createProfile(), ...over }), TypeError);
  }
  assert.equal(storage.data.size, 0);
});

test('migration runs every step once, in order, without changing its input', () => {
  const order = [];
  const steps = {
    1: (p) => { order.push(1); const { coins, ...rest } = p; return { ...rest, version: 2, tokens: coins }; },
    2: (p) => { order.push(2); return { ...p, version: 3, tokens: p.tokens * 2 }; },
  };
  const { tokens: _tokens, ...rest } = createProfile({ stars: { a: 2 } });
  const old = deepFreeze({ ...rest, coins: 4 });
  assert.deepEqual(migrateProfile(old, steps, 3), createProfile({ version: 3, stars: { a: 2 }, tokens: 8 }));
  assert.deepEqual(order, [1, 2]);
  const raw = createProfile();
  migrateProfile(raw, { 1: (p) => { p.stars.a = 1; p.version = 2; return p; } }, 2);
  assert.deepEqual(raw, createProfile(), 'even if a step writes to what it was given');
  assert.deepEqual(migrateProfile({ ...createProfile({ tokens: 8 }), version: 3 }, steps, 3).tokens, 8, 'nothing to do');
});

test('migration refuses gaps, newer saves, steps that fail and steps that lose the shape', () => {
  const v1 = createProfile();
  assert.equal(migrateProfile(v1, {}, 2), null);
  assert.equal(migrateProfile({ ...v1, version: 3 }, {}, 2), null);
  assert.equal(migrateProfile(v1, { 1: () => { throw new Error('unreadable'); } }, 2), null);
  assert.equal(migrateProfile(v1, { 1: () => null }, 2), null);
  assert.equal(migrateProfile(v1, { 1: (p) => p }, 2), null, 'a step that forgets the version must not loop');
  assert.equal(migrateProfile(v1, { 1: (p) => ({ ...p, version: 2, tokens: 'many' }) }, 2), null);
});

test('raising the profile version without a migration step fails here', () => {
  for (let version = 1; version < PROFILE_VERSION; version++) assert.equal(typeof MIGRATIONS[version], 'function');
});

test('stars: 1 for a clear, 2 with two medals, 3 with four', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => starCount(true, ENUMS.Medal.slice(0, n))), [1, 1, 2, 2, 3, 3]);
  assert.equal(starCount(false, ENUMS.Medal), 0);
  assert.equal(starCount(true, ['swift', 'swift', 'nope']), 1);
});

test('a clear saves stars, time, tokens and rewards where the campaign screens look for them', () => {
  const profile = apply(createProfile(), { stage: 1, medals: ['swift', 'bonk'], ticks: 4200 });
  assert.deepEqual(validate('ProfileState', profile), []);
  assert.deepEqual(profile.stars, { 'trial-2': 2 });
  assert.deepEqual(profile.bestTicks, { 'trial-2': 4200 });
  assert.equal(profile.tokens, 2);
  assert.deepEqual(profile.unlocked, ['char:fenn', 'preset:megaOnly']);
  assert.equal(starsFor(profile, CAMPAIGN.stages[1]), 2);

  let run = createProfile();
  assert.equal(nextStage(CAMPAIGN, run), 0);
  assert.equal(isUnlocked(LOCKED, run), false);
  for (const index of [0, 1, 2]) {
    run = apply(run, { stage: index });
    assert.equal(isCleared(CAMPAIGN.stages[index], run), true);
    assert.equal(nextStage(CAMPAIGN, run), index === 2 ? -1 : index + 1);
  }
  assert.equal(isUnlocked(LOCKED, run), true);
  assert.equal(run.totals.bosses, 1);
  assert.equal(run.totals.wins, 3);
});

test('a replay never takes anything away and pays only for new stars', () => {
  const best = apply(createProfile(), { stage: 1, medals: ENUMS.Medal, ticks: 3000 });
  assert.equal(best.tokens, 3);
  const worse = apply(best, { stage: 1, medals: [], ticks: 9000 });
  assert.deepEqual([worse.stars, worse.bestTicks, worse.tokens, worse.unlocked],
    [best.stars, best.bestTicks, best.tokens, best.unlocked]);
  assert.equal(worse.totals.matches, 2);
  const first = apply(createProfile(), { medals: [], ticks: 9000 });
  const better = apply(first, { medals: ['swift', 'chain'], ticks: 3000 });
  assert.deepEqual([better.tokens, better.stars['trial-1'], better.bestTicks['trial-1']], [2, 2, 3000]);
});

test('a lost stage, an unknown stage and an unknown campaign earn only totals', () => {
  for (const over of [{ cleared: false, stage: 2, medals: ENUMS.Medal }, { stage: 9 }, { campaignId: 'gone' }, { campaignId: null }]) {
    const next = apply(createProfile(), { ...over, players: [player(0, { kos: 2 })] });
    const { totals, ...rest } = next;
    const { totals: _totals, ...fresh } = createProfile();
    assert.deepEqual(rest, fresh);
    assert.deepEqual([totals.matches, totals.kos, totals.bosses], [1, 2, 0]);
  }
});

test('totals count the human seats, not bot partners and rivals', () => {
  const players = [0, 1, 2, 4].map((id) => player(id, {
    kos: 10 + id, ringOuts: 20 + id, bonkKos: 30 + id, bestChain: id === 4 ? 9 : 3 + id,
  }));
  const { totals } = apply(createProfile(), { players }, crew(['human', 'bot', 'human', 'off', 'bot']));
  assert.deepEqual(totals, { matches: 1, wins: 1, kos: 22, ringOuts: 42, bonkKos: 62, bestChain: 5, bosses: 0 });
});

test('the best chain is kept', () => {
  const chain = (profile, bestChain) => apply(profile, { players: [player(0, { bestChain })] });
  assert.equal(chain(chain(createProfile(), 6), 4).totals.bestChain, 6);
});

test('a battle is a win when a human was on the winning side', () => {
  const wins = (kinds, winnerTeam, teams) => {
    const slots = createSlots(kinds).map((slot, id) => ({ ...slot, team: teams?.[id] ?? slot.team }));
    const battle = result({ mode: 'battle', campaignId: null, cleared: false, winnerTeam });
    return applyResult(createProfile(), battle, { slots }).totals.wins;
  };
  assert.equal(wins(['human', 'bot'], 0), 1);
  assert.equal(wins(['human', 'bot'], 1), 0, 'the bot won');
  assert.equal(wins(['human', 'bot'], null), 0);
  assert.equal(wins(['bot', 'human', 'bot', 'human'], 1, [0, 0, 1, 1]), 1);
  assert.equal(wins(['human', 'human', 'bot', 'bot'], 1, [0, 0, 1, 1]), 0);
});

test('applyResult is pure and gives equal results for equal arguments', () => {
  const profile = deepFreeze(apply(createProfile(), { stage: 1 }));
  const context = deepFreeze({ slots: crew(['human', 'human']), campaigns: [CAMPAIGN] });
  const finished = deepFreeze(result({ stage: 2, medals: ['swift', 'bonk'], players: [player(0, { kos: 3 }), player(1)] }));
  const a = applyResult(profile, finished, context);
  assert.deepEqual(applyResult(profile, finished, context), a);
  assert.notEqual(a, profile);
  assert.notEqual(a.unlocked, profile.unlocked);
  assert.deepEqual(validate('ProfileState', a), []);
});

test('an invalid result changes nothing, and forgetting the slots is an error', () => {
  const profile = deepFreeze(createProfile());
  for (const bad of [null, {}, result({ ticks: -1 }), result({ medals: ['nope'] })]) {
    assert.equal(applyResult(profile, bad, { slots: SOLO, campaigns: [CAMPAIGN] }), profile);
  }
  assert.throws(() => applyResult(profile, result()), /slots/);
});

test('totals stop at the largest number the save can hold', () => {
  const full = createProfile({
    tokens: MAX_UINT, totals: { matches: MAX_UINT, wins: MAX_UINT, kos: MAX_UINT, ringOuts: 0, bonkKos: 0, bestChain: 0, bosses: 0 },
  });
  const next = apply(full, { players: [player(0, { kos: 5 })] });
  assert.deepEqual(validate('ProfileState', next), []);
  assert.equal(next.totals.kos, MAX_UINT);
});

test('stage ids that look like object members are ordinary keys', () => {
  const odd = { ...CAMPAIGN, stages: ['constructor', 'hasOwnProperty', 'toString'].map((id) => stage(id)) };
  const storage = makeStorage();
  let profile = createProfile();
  for (const index of [0, 1, 2]) {
    profile = applyResult(profile, result({ stage: index }), { slots: SOLO, campaigns: [odd] });
    saveProfile(storage, profile);
  }
  assert.deepEqual(Object.keys(loadProfile(storage).stars), ['constructor', 'hasOwnProperty', 'toString']);
  assert.equal(profile.tokens, 3);
});
