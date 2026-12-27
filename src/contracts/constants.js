// FROZEN after CX1 (contracts v2). Imports nothing. Units: metres and ticks (60 per second).
export const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
};

export const CONTRACT_VERSION = 2;
export const TITLE = 'FUSE RIOT';
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const MAX_PLAYERS = 4; // human seats; input frames and lobbies use seats 0-3
export const MAX_SLOTS = 8; // 0-3: party, or everyone in Battle. 4-7: campaign rivals.
export const INPUT_BUFFER_TICKS = 6; // 100 ms
export const GRAVITY = 22;

export const BUTTON = deepFreeze({ BOMB: 1, GRAB: 2, PUMP: 4, DETONATE: 8, TAUNT: 16 });

export const ENUMS = deepFreeze({
  ArenaId: ['graybox', 'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft'],
  CharId: ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy'],
  SlotKind: ['human', 'bot', 'off'],
  Difficulty: ['easy', 'normal', 'hard'],
  Mode: ['battle', 'campaign'],
  PlayerAction: ['idle', 'run', 'place', 'grab', 'pump', 'throw', 'kick', 'launched', 'stunned', 'ko', 'cheer'],
  BombPhase: ['resting', 'carried', 'airborne', 'sliding'],
  PickupKind: ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack', 'hex'],
  CurseKind: ['slowpoke', 'butterfingers', 'leakyFuse'],
  SolidKind: ['floor', 'wall', 'pillar', 'bridge', 'crumble'],
  SolidStatus: ['intact', 'warning', 'gone'],
  RampRise: ['+x', '-x', '+z', '-z'],
  HazardKind: ['conveyor', 'bouncePad', 'lava', 'tide', 'gust'],
  Surface: ['floor', 'wall', 'crate', 'head', 'boss'],
  KoCause: ['blast', 'bonk', 'ringOut', 'hazard', 'ring', 'boss'],
  MutatorId: ['moonBoots', 'popcornRain', 'magnetMayhem', 'greasedFloor',
    'hotPotato', 'tiltQuake', 'twinFuse', 'bigNoggin'],
  RingPhase: ['idle', 'warn', 'shrink', 'final'],
  BossPhase: ['sleep', 'hunt', 'telegraph', 'attack', 'exposed', 'down'],
  BossAttack: ['slam', 'waxSpit', 'spin'],
  MatchPhase: ['intro', 'countdown', 'playing', 'suddenDeath', 'roundEnd', 'matchEnd'],
  RoundEndReason: ['lastStanding', 'draw', 'bossDown', 'teamWiped', 'objective', 'timeUp'],
  Medal: ['swift', 'untouched', 'chain', 'bonk', 'wrecker'],
  Award: ['mvp', 'chainBoss', 'bonkArtist', 'edgeLord'],
  Screen: ['title', 'modeSelect', 'lobby', 'setup', 'campaign', 'online', 'hud', 'pause', 'results', 'options'],
  UICommandType: ['start', 'resume', 'restart', 'quit', 'option', 'lobby', 'online'],
  OptionKey: ['musicVolume', 'sfxVolume', 'muted', 'reducedMotion', 'nightMode'],
  MenuIntent: ['up', 'down', 'left', 'right', 'confirm', 'back', 'pause'],
  MusicState: ['silent', 'menu', 'battle', 'suddenDeath', 'boss', 'victory', 'defeat'],
  TeamMode: ['ffa', 'teams', 'coop'],
  AssistLevel: ['handicap', 'off', 'light', 'full'],
  BombVariant: ['standard', 'mini'],
  CoverClass: ['none', 'light', 'heavy'],
  DamageStage: ['intact', 'cracked', 'warning', 'toppled', 'gone'],
  Cardinal: ['+x', '-x', '+z', '-z'],
  PropKind: ['barrel', 'crystal', 'mine'],
  PropStatus: ['armed', 'primed', 'spent'],
  DebrisKind: ['crateShard', 'stoneChunk', 'bridgePlank', 'propScrap'],
  PerkId: ['kettleGuard', 'lanternFlare', 'lodestone', 'parasolDrift', 'quickFlick', 'demolitionCharge'],
  BattlePreset: ['none', 'miniMayhem', 'megaOnly', 'lowGravThrows', 'glassBridges', 'chainOverdrive',
    'suddenDeathStart', 'barrelParty', 'popPop'],
  BossId: ['overwick', 'kilnmaw', 'grandwick'],
  ExposeRule: ['blastTier', 'afterSlam'],
  StageAction: ['warnBridges', 'spawnBarrels', 'doubleGusts'],
  ObjectiveKind: ['lastStanding', 'demolish', 'survive', 'boss'],
  CampaignTwist: ['emberCarry', 'demolitionClock', 'oneWick'],
  LobbyActionType: ['join', 'leave', 'setChar', 'setPalette', 'setTeam', 'setAssist', 'setReady', 'setMode',
    'setArena', 'setCampaign', 'setStage', 'setTeamMode', 'setRounds', 'setBotFill', 'setDifficulty',
    'setClassicStats', 'setPreset', 'setChaos'],
  NetPhase: ['local', 'connecting', 'lobby', 'playing', 'stalled', 'desync', 'closed'],
});

export const PLAYER = deepFreeze({
  radius: 0.35, height: 1.3, speed: 4.6, speedPerUp: 0.45, maxSpeedUps: 5,
  accel: 60, decel: 50, stepHeight: 0.3, headZone: 0.45, grabReach: 0.9,
  startBombs: 1, maxBombs: 6, maxFireUps: 6, maxHearts: 3, invulnTicks: 90,
  creditTicks: 180, curseTicks: 600,
});

// Arrays are indexed by tier - 1.
export const BOMB = deepFreeze({
  radius: [0.32, 0.5, 0.75], blastRadius: [2.25, 3.25, 4.75], radiusPerFireUp: 0.35,
  pumpTicks: [0, 30, 75], overcookTicks: 120, carrySpeed: [1, 0.85, 0.65],
  fuseTicks: 150, minFuseAfterThrow: 45, throwSpeed: [9, 8, 7], throwUp: [5.5, 5.5, 6],
  restitution: 0.55, kickSpeed: 8, aimAssistDeg: 14,
});

export const BOMB_MINI = deepFreeze({
  radius: 0.21, blastRadius: 1.4, radiusPerFireUp: 0.2, maxBlastRadius: 2.4, fuseTicks: 90,
  throwSpeed: 11.5, throwUp: 6.8, carrySpeed: 1.05, restitution: 0.72, mass: 0.55,
});

// Arrays are indexed by tier - 1.
export const BOMB_PHYSICS = deepFreeze({
  mass: [1, 1.45, 2.2], restitution: [0.55, 0.5, 0.42], maxActiveBombs: 48,
  maxFireScale: 1.4, maxBlastRadius: 8,
});

export const SHOCKWAVE = deepFreeze({
  scale: [1.45, 1.55, 1.65], miniScale: 1.35, speed: [5, 8, 12], miniSpeed: 3,
  minFalloff: 0.2, occludedScale: 0.35, playerUpMin: 3, playerUpScale: 0.35,
  bombUpMin: 4.5, bombUpScale: 0.45, bombMaxSpeed: 16, maxSpeed: 18,
});

export const COVER = deepFreeze({
  crate: { mini: 1, tier: [1, 2, 3] }, light: { mini: 0, tier: [1, 2, 3] }, heavy: { mini: 0, tier: [0, 1, 3] },
  chainTierUpAt: 5, toppleTicks: 30, toppledHeight: 0.6, toppledMaxLength: 3,
});

export const BRIDGE = deepFreeze({
  warnTier: 2, urgentTier: 3, warnTicks: 120, urgentTicks: 30, debrisPerDeck: 4, restoreTicks: 60,
});

export const PROPS = deepFreeze({
  barrel: { radius: 0.4, height: 0.9, blastRadius: 3.25, tier: 2, primeTicks: 5, triggerRadius: 0 },
  crystal: { radius: 0.35, height: 0.8, blastRadius: 2.25, tier: 1, primeTicks: 5, triggerRadius: 0 },
  mine: { radius: 0.35, height: 0.1, blastRadius: 3, tier: 2, primeTicks: 30, triggerRadius: 1.2 },
});
export const MAX_PROPS = 32;

export const DEBRIS = deepFreeze({
  cap: 48, radius: 0.2, ttlTicks: 180, restitution: 0.45, shoveSpeed: 2, crackSpeed: 8, igniteSpeed: 4,
});

export const ASSIST = deepFreeze({
  handicap: { heartsDelta: 0, aimAssistDeg: 0, speed: 0.92, knockback: 1.15, selfDamage: true, ledgeGuard: false },
  off: { heartsDelta: 0, aimAssistDeg: 14, speed: 1, knockback: 1, selfDamage: true, ledgeGuard: false },
  light: { heartsDelta: 1, aimAssistDeg: 24, speed: 1, knockback: 0.8, selfDamage: true, ledgeGuard: false },
  full: { heartsDelta: 2, aimAssistDeg: 35, speed: 1, knockback: 0.6, selfDamage: false, ledgeGuard: true },
});

export const PERKS = deepFreeze({
  kettleGuard: { charges: 1, stunTicks: 20 },
  lanternFlare: { throwScale: 1.25 },
  lodestone: { range: 2.5, accel: 1.5 },
  parasolDrift: { gravityScale: 0.5, maxTicks: 45, cooldownTicks: 360 },
  quickFlick: { releaseWithinTicks: 8, maxMini: 3 },
  demolitionCharge: { fromTier: 2, asTier: 3 },
});

export const ARENA_RULES = deepFreeze({
  minShortSide: 28, maxLongSide: 36, minLevels: 3, minLevelStep: 1.2, minLevelArea: 6,
  minSpawnDist: 18, minRivalDist: 8, spawnClearance: 1.5, minCrates: 12, minHeavy: 1, minBridges: 1,
  minProps: 2, minKillDepth: 3,
});

export const BLAST = deepFreeze({
  expandTicks: 8, ttlTicks: 24, coreFraction: 0.4, maxActive: 32,
});

export const CHAIN = deepFreeze({
  staggerTicks: 5, windowTicks: 45, multiplier: [1, 1, 1.25, 1.5, 2, 2.5, 3],
  radiusPerLink: 0.08, maxRadiusScale: 1.4,
  overchargeAt: 5, overchargeTicks: 240, overchargeSpeed: 1.15,
});

export const BONK = deepFreeze({
  stunTicks: 45, hopUp: 7, speedKeep: 0.85, retargetRange: 6, retargetConeDeg: 60,
  damageFromHop: 2, damageFromTier: 3, sameVictimCooldown: 30, maxHops: 5,
});

export const SCORE = deepFreeze({
  ko: 100, ringOut: 150, bonkKo: 200, chainLink: 25, crate: 5, bossHit: 50,
});

export const SUDDEN_DEATH = deepFreeze({
  startAtRemaining: 2400, steps: 6, warnTicks: 120, shrinkTicks: 180, finalRadius: 2.5,
  collapseTicks: 300, graceTicks: 90, damageEvery: 60, solidWarnTicks: 120,
});

// Shared radius and height defaults. Real HP, stages and timing come from each BossDef.
export const BOSS = deepFreeze({
  maxHp: 12, stageHp: [12, 8, 4], radius: 1.6, height: 3.6, speed: 1.8,
  exposeTier: 2, exposedTicks: 240,
  telegraphTicks: { slam: 60, waxSpit: 45, spin: 50 },
});

export const MUTATOR_WARN_TICKS = 120;
export const MUTATORS = deepFreeze({
  moonBoots: { name: 'Moon Boots', ticks: 720, gravityScale: 0.45 },
  popcornRain: { name: 'Popcorn Rain', ticks: 600, everyTicks: 45, dropHeight: 9, telegraphTicks: 60 },
  magnetMayhem: { name: 'Magnet Mayhem', ticks: 600, accel: 3 },
  greasedFloor: { name: 'Greased Floor', ticks: 600, tractionScale: 0.2 },
  hotPotato: { name: 'Hot Potato', ticks: 600, fuseScale: 0.5 },
  tiltQuake: { name: 'Tilt Quake', ticks: 600, accel: 2.5, turnTicks: 120 },
  twinFuse: { name: 'Twin Fuse', ticks: 600, offset: 2 },
  bigNoggin: { name: 'Big Noggin Hour', ticks: 720, headScale: 1.8 },
});

// Indexed by chaos level 0-3.
export const CHAOS_SCHEDULE = deepFreeze([
  { first: 0, every: 0, slots: 0 },
  { first: 1200, every: 2100, slots: 1 },
  { first: 1200, every: 1500, slots: 1 },
  { first: 600, every: 900, slots: 2 },
]);

// Everything else about a character is in characters.js.
export const CHARACTER_NAMES = deepFreeze({
  tuggs: 'Tuggs Kettleby', pipla: 'Pipla Lampwick', mox: 'Mox Ferrous', dob: 'Dob Parasol',
  fenn: 'Fenn Spindle', gildy: 'Gildy Cogsworth',
});

export const ARENA_NAMES = deepFreeze({
  graybox: 'Graybox', mossgear: 'Mossgear Terrace', tidelock: 'Tidelock Baths',
  cinderkettle: 'Cinderkettle Foundry', nullspire: 'Nullspire Citadel',
  wickwell: 'Wickwell Yard', clockloft: 'Clockloft Belfry',
});

const box = (id, kind, min, max, destructible = false) => ({
  id, kind, min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] }, destructible,
  coverClass: 'none', maxHp: destructible ? 1 : 0, toppleable: false,
});
const at = (x, y, z) => ({ x, y, z });

export const GRAYBOX_ARENA = deepFreeze({
  id: 'graybox', name: 'Graybox',
  boundsMin: at(-6.5, -1, -6.5), boundsMax: at(8.5, 6, 6.5),
  killY: -4, ringStartRadius: 9,
  spawns: [at(-5, 0, -5), at(5, 0, 5), at(5, 0, -5), at(-5, 0, 5)],
  rivalSpawns: [at(-2, 0, -5), at(2, 0, 5), at(5, 0, -2), at(-5, 0, 2)],
  solids: [
    box(1, 'floor', [-6.5, -1, -6.5], [6.5, 0, 6.5]),
    box(2, 'floor', [-1.5, 0, -1.5], [1.5, 1, 1.5]),
    box(3, 'pillar', [-3.5, 0, -3.5], [-2.5, 1.5, -2.5]),
    box(4, 'pillar', [2.5, 0, -3.5], [3.5, 1.5, -2.5]),
    box(5, 'pillar', [-3.5, 0, 2.5], [-2.5, 1.5, 3.5]),
    box(6, 'pillar', [2.5, 0, 2.5], [3.5, 1.5, 3.5]),
    box(7, 'crumble', [6.5, -0.5, -1], [8.5, 0, 1], true),
  ],
  ramps: [{ id: 1, min: at(-3.5, 0, -1), max: at(-1.5, 1, 1), rise: '+x' }],
  crates: [
    { id: 1, pos: at(0, 0, -4), loot: 'fireUp', maxHp: 1 }, { id: 2, pos: at(0, 0, 4), loot: 'bombUp', maxHp: 1 },
    { id: 3, pos: at(4, 0, 0), loot: 'speedUp', maxHp: 1 }, { id: 4, pos: at(-5, 0, 0), loot: null, maxHp: 1 },
  ],
  hazards: [],
  props: [],
});
