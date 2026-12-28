// Version 2 art manifest. The shipped manifest lists the twenty-seven .glb files
// under assets/v2/. Entries are plain data and validated before any file is
// fetched; a bad manifest fails every asset without fetching anything.
import { deepFreeze, ENUMS } from '../../contracts/constants.js';

/** Largest allowed .glb file size in bytes. */
export const MAX_GLB_BYTES = 8388608;

/** The shipped manifest. It is deeply frozen and holds twenty-seven assets. */
export const V2_MANIFEST = deepFreeze({
  version: 1,
  assets: [
    {
      id: 'bomb.tier1',
      file: 'bomb-tier1.web.glb',
      bytes: 193528,
      sha256: '6320f05eafc5412547b2751ad9c894915c8eae73c56c79bca9d00323b5da692d',
      group: 'core',
    },
    {
      id: 'bomb.tier2',
      file: 'bomb-tier2.web.glb',
      bytes: 298064,
      sha256: 'e200ef31fa143d3446dfab7db68154fe57d3c6ead1cf7b551b5665771bc7a999',
      group: 'core',
    },
    {
      id: 'bomb.tier3',
      file: 'bomb-tier3.web.glb',
      bytes: 324088,
      sha256: 'ae3ebee13fc6e930a6c8dc750191644327c4db22a239842a91a21de5fffa67bc',
      group: 'core',
    },
    {
      id: 'crate',
      file: 'crate.web.glb',
      bytes: 1103348,
      sha256: '3942f30cfecd8e3faf6136bae820cef272a989963497a3aeef96929b3407541b',
      group: 'core',
    },
    {
      id: 'tuggs',
      file: 'tuggs.web.glb',
      bytes: 1450024,
      sha256: '87dfb5ce722a37d9448447e8e1521583e21970367c71005108a416d1f0403413',
      group: 'core',
    },
    {
      id: 'mossgear.floor',
      file: 'mossgear-floor.web.glb',
      bytes: 1497560,
      sha256: '40fa31a967171a7b5d84bcb5ee076aa6b766a0237eb593b15b752b96d8d56e70',
      group: 'mossgear',
    },
    {
      id: 'mossgear.wall',
      file: 'mossgear-wall.web.glb',
      bytes: 1569912,
      sha256: 'd48ac52fbae3ce15380d328b91dbbf7d2d1b2185998043057030db22a7462f71',
      group: 'mossgear',
    },
    {
      id: 'mossgear.pillar',
      file: 'mossgear-pillar.web.glb',
      bytes: 1280312,
      sha256: '85b9adbd92cb512a426198cdf8e5350bb69391429b55fa0d4a288edfd852e699',
      group: 'mossgear',
    },
    {
      id: 'pipla',
      file: 'pipla.web.glb',
      bytes: 1373112,
      sha256: '641d702697fba1b5179b49ce7d138d4d42bd05cc2ec8345bbd6035d4bc9080ce',
      group: 'core',
    },
    {
      id: 'mox',
      file: 'mox.web.glb',
      bytes: 1349004,
      sha256: 'dca644e1357173a050cdff2d1f7d0545032d8493f3672596df9e224b326727e4',
      group: 'core',
    },
    {
      id: 'dob',
      file: 'dob.web.glb',
      bytes: 1192420,
      sha256: '33c50e41d3b47a67f5bac5ff0ca95be284784a5cf2d8ecd1f05a427bdf759b2d',
      group: 'core',
    },
    {
      id: 'fenn',
      file: 'fenn.web.glb',
      bytes: 1097776,
      sha256: '3408a874de0ea89d0bfb0e0d1d53741d9c1251d724c7fb2d9e2337cd70dc112e',
      group: 'core',
    },
    {
      id: 'gildy',
      file: 'gildy.web.glb',
      bytes: 1646960,
      sha256: 'd419dba4275a118c8544ef4ac200f0249688195afe408aaa2316b81777ce98c5',
      group: 'core',
    },
    {
      id: 'overwick',
      file: 'overwick.web.glb',
      bytes: 4723776,
      sha256: '4e7bd71ba07c26fc20bed122e0924e2121c521c3c186bb7b24bd6827a3382ea7',
      group: 'core',
    },
    {
      id: 'grandwick',
      file: 'grandwick.web.glb',
      bytes: 6196116,
      sha256: '6f089c587f132d16e71634109fd86eac3be3b4eeabdb234eae56aec1712cd537',
      group: 'core',
    },
    {
      id: 'tidelock.kit',
      file: 'tidelock-kit.web.glb',
      bytes: 1152972,
      sha256: 'c99f9c92beaa87d931e94bb8e1f075cdc2c2eb3d905a6842594aa083c111848c',
      group: 'tidelock',
    },
    {
      id: 'tidelock.backdrop',
      file: 'tidelock-backdrop.web.glb',
      bytes: 1049252,
      sha256: '15b71a0c80bc3cf3e4599b68e503c96f8189613537d0115a5c34a4f0c726d1f4',
      group: 'tidelock',
    },
    {
      id: 'cinderkettle.kit',
      file: 'cinderkettle-kit.web.glb',
      bytes: 1378248,
      sha256: 'ea9bce178230ea96ba3f62148ac38eec876af1298c3cd425fead0b57da3e8d87',
      group: 'cinderkettle',
    },
    {
      id: 'cinderkettle.backdrop',
      file: 'cinderkettle-backdrop.web.glb',
      bytes: 1050828,
      sha256: '7a1d16fa42999bfa1c5d287a0dc4a7e9f89992d0a44a789678af17f731e0e8dc',
      group: 'cinderkettle',
    },
    {
      id: 'nullspire.kit',
      file: 'nullspire-kit.web.glb',
      bytes: 1070888,
      sha256: 'd2e2761466bda18b4b2cb77992a2478575e8ec105b376d09f42021febbca2164',
      group: 'nullspire',
    },
    {
      id: 'nullspire.backdrop',
      file: 'nullspire-backdrop.web.glb',
      bytes: 977032,
      sha256: 'fa8625426c7c59d3ee9bcbce55e541a8ffb5cd994d1889fa486cc3b17911bb34',
      group: 'nullspire',
    },
    {
      id: 'wickwell.kit',
      file: 'wickwell-kit.web.glb',
      bytes: 1182440,
      sha256: '642336bf10fc1a002bb03adfbe04ce49adcfc248a4397e2a48c6cabb766b1580',
      group: 'wickwell',
    },
    {
      id: 'wickwell.backdrop',
      file: 'wickwell-backdrop.web.glb',
      bytes: 1195060,
      sha256: '9f8baa81433e77b589062a5563de70f79ddae77edfe80a1c11e8419e53465738',
      group: 'wickwell',
    },
    {
      id: 'clockloft.kit',
      file: 'clockloft-kit.web.glb',
      bytes: 1730708,
      sha256: '4ad7a639e6b2f0832bbb697924304484830aedd116a301e05eb0398955f6c63f',
      group: 'clockloft',
    },
    {
      id: 'clockloft.backdrop',
      file: 'clockloft-backdrop.web.glb',
      bytes: 1237376,
      sha256: '026f33b8cc020feeadd6f1ecfadcd1de013bce8cca376445ad5030b975752855',
      group: 'clockloft',
    },
    {
      id: 'kilnmaw',
      file: 'kilnmaw.web.glb',
      bytes: 6173008,
      sha256: '92b3ab9de440fbeb470f629a2f21481a9e1b312231785202ca83ec73529890f8',
      group: 'core',
    },
    {
      id: 'props',
      file: 'props.web.glb',
      bytes: 602040,
      sha256: 'd6999ff1c2dca057f78283303896a6e4d8b49b58acf1b8de76ff7412db68901f',
      group: 'core',
    },
  ],
});

const ID_PATTERN = /^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/;
const FILE_PATTERN = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.glb$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const ENTRY_KEYS = Object.freeze(['id', 'file', 'bytes', 'sha256', 'group']);
const MANIFEST_KEYS = Object.freeze(['version', 'assets']);

/**
 * Checks one manifest entry and returns its problems.
 * @param {unknown} entry
 * @param {string} label
 * @returns {string[]}
 */
function validateEntry(entry, label) {
  const problems = [];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return [`${label} must be an object`];
  }
  for (const key of ENTRY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(entry, key)) {
      problems.push(`${label}.${key} is missing`);
    }
  }
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.includes(key)) problems.push(`${label} has unknown key "${key}"`);
  }
  if (typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id)) {
    problems.push(`${label}.id must use lower-case letters, digits, underscores and dots`);
  }
  const file = entry.file;
  if (typeof file !== 'string' || !FILE_PATTERN.test(file)) {
    problems.push(`${label}.file must be a relative path ending in .glb`);
  } else {
    if (file.startsWith('/')) problems.push(`${label}.file must not start with "/"`);
    if (file.includes('..')) problems.push(`${label}.file must not contain ".."`);
    if (file.includes(':')) problems.push(`${label}.file must not contain ":"`);
    if (file.includes('?')) problems.push(`${label}.file must not contain "?"`);
    if (file.split('/').some((segment) => segment === '')) {
      problems.push(`${label}.file must not contain an empty path segment`);
    }
  }
  const bytes = entry.bytes;
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > MAX_GLB_BYTES) {
    problems.push(`${label}.bytes must be a whole number from 1 to ${MAX_GLB_BYTES}`);
  }
  if (typeof entry.sha256 !== 'string' || !SHA256_PATTERN.test(entry.sha256)) {
    problems.push(`${label}.sha256 must be 64 lower-case hex characters`);
  }
  if (typeof entry.group !== 'string'
    || (entry.group !== 'core' && !ENUMS.ArenaId.includes(entry.group))) {
    problems.push(`${label}.group must be "core" or an ArenaId`);
  }
  return problems;
}

/**
 * Validates a Version 2 art manifest. Returns a new list of problems; an empty
 * list means the manifest is valid.
 * @param {unknown} manifest
 * @returns {string[]}
 */
export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest must be an object'];
  }
  const problems = [];
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_KEYS.includes(key)) problems.push(`manifest has unknown key "${key}"`);
  }
  if (manifest.version !== 1) problems.push('manifest.version must be 1');
  if (!Array.isArray(manifest.assets)) {
    problems.push('manifest.assets must be an array');
    return problems;
  }
  const ids = new Set();
  const files = new Set();
  manifest.assets.forEach((entry, index) => {
    const label = `assets[${index}]`;
    problems.push(...validateEntry(entry, label));
    if (entry && typeof entry === 'object') {
      if (typeof entry.id === 'string') {
        if (ids.has(entry.id)) problems.push(`${label}.id is a duplicate id "${entry.id}"`);
        ids.add(entry.id);
      }
      if (typeof entry.file === 'string') {
        if (files.has(entry.file)) problems.push(`${label}.file is a duplicate file "${entry.file}"`);
        files.add(entry.file);
      }
    }
  });
  return problems;
}
