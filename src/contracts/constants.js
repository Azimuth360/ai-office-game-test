// FROZEN after Wave 1. Imports nothing. Units: metres and ticks (60 per second).
export const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
};

export const CONTRACT_VERSION = 1;
export const TITLE = 'FUSE RIOT';
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const MAX_PLAYERS = 4;
export const INPUT_BUFFER_TICKS = 6; // 100 ms
export const GRAVITY = 22;

export const BUTTON = deepFreeze({ BOMB: 1, GRAB: 2, PUMP: 4, DETONATE: 8, TAUNT: 16 });

export const ENUMS = deepFreeze({
  ArenaId: ['graybox', 'mossgear', 'tidelock', 'cinderkettle', 'nullspire'],
  CharId: ['tuggs', 'pipla', 'mox', 'dob'],
  SlotKind: ['human', 'bot', 'off'],
  Difficulty: ['easy', 'normal', 'hard'],
  Mode: ['battle', 'gauntlet'],
  PlayerAction: ['idle', 'run', 'place', 'grab', 'pump', 'throw', 'kick', 'stunned', 'ko', 'cheer'],
  BombPhase: ['resting', 'carried', 'airborne', 'sliding'],
  PickupKind: ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'hex'],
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
  RoundEndReason: ['lastStanding', 'draw', 'bossDown', 'teamWiped'],
  Medal: ['swift', 'untouched', 'chain', 'bonk', 'wrecker'],
  Award: ['mvp', 'chainBoss', 'bonkArtist', 'edgeLord'],
  Screen: ['title', 'modeSelect', 'setup', 'hud', 'pause', 'results', 'options'],
  UICommandType: ['start', 'resume', 'restart', 'quit', 'option'],
  OptionKey: ['musicVolume', 'sfxVolume', 'muted', 'reducedMotion'],
  MenuIntent: ['up', 'down', 'left', 'right', 'confirm', 'back', 'pause'],
  MusicState: ['silent', 'menu', 'battle', 'suddenDeath', 'boss', 'victory', 'defeat'],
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

export const CHARACTERS = deepFreeze({
  tuggs: { name: 'Tuggs Kettleby', shape: 'barrel', color: '#1FA6A0' },
  pipla: { name: 'Pipla Lampwick', shape: 'cone', color: '#8A5BE0' },
  mox: { name: 'Mox Ferrous', shape: 'horseshoe', color: '#F2762E' },
  dob: { name: 'Dob Parasol', shape: 'umbrella', color: '#E8C23A' },
});

export const ARENA_NAMES = deepFreeze({
  graybox: 'Graybox', mossgear: 'Mossgear Terrace', tidelock: 'Tidelock Baths',
  cinderkettle: 'Cinderkettle Foundry', nullspire: 'Nullspire Citadel',
});

const box = (id, kind, min, max, destructible = false) => ({
  id, kind, min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] }, destructible,
});
const at = (x, y, z) => ({ x, y, z });

export const GRAYBOX_ARENA = deepFreeze({
  id: 'graybox', name: 'Graybox',
  boundsMin: at(-6.5, -1, -6.5), boundsMax: at(8.5, 6, 6.5),
  killY: -4, ringStartRadius: 9,
  spawns: [at(-5, 0, -5), at(5, 0, 5), at(5, 0, -5), at(-5, 0, 5)],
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
    { id: 1, pos: at(0, 0, -4), loot: 'fireUp' }, { id: 2, pos: at(0, 0, 4), loot: 'bombUp' },
    { id: 3, pos: at(4, 0, 0), loot: 'speedUp' }, { id: 4, pos: at(-5, 0, 0), loot: null },
  ],
  hazards: [],
});
