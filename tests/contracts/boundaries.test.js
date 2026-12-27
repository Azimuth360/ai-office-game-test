import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(ROOT, 'src');
const TESTS = path.join(ROOT, 'tests');
const BLUEPRINT = path.join(ROOT, 'docs', 'BLUEPRINT.md');
const HAS_BLUEPRINT = existsSync(BLUEPRINT);

// Section 4 module boundary map: each directory lists the module categories it may import.
// Categories are src directory names, plus "three" for the vendored renderer build.
const TABLE = {
  contracts: ['contracts'],
  sim: ['contracts', 'sim'],
  art: ['contracts', 'art', 'render', 'three'],
  render: ['contracts', 'art', 'render', 'three'],
  arenas: ['contracts', 'arenas'],
  ai: ['contracts', 'ai', 'arenas'],
  modes: ['contracts', 'modes', 'ai', 'arenas', 'campaigns'],
  campaigns: ['contracts', 'campaigns'],
  net: ['contracts', 'net'],
  audio: ['contracts', 'audio'],
  input: ['contracts', 'input'],
  ui: ['contracts', 'ui'],
  boot: ['contracts', 'boot', 'three'],
  app: ['*'],
  main: ['*'],
};

const LANE_DIRS = ['sim', 'ai', 'arenas', 'modes', 'campaigns', 'net', 'audio', 'input', 'ui'];
const PURITY_DIRS = ['contracts', 'sim', 'ai', 'arenas', 'campaigns', 'modes', 'net'];
const BANNED_MATH = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'hypot', 'pow', 'exp', 'log', 'cbrt'];
const BANNED_APIS = [
  ['Math.random', /\bMath\s*\.\s*random\b/],
  ['Date.now', /\bDate\s*\.\s*now\b/],
  ['performance.now', /\bperformance\s*\.\s*now\b/],
  ['setTimeout', /\bsetTimeout\b/],
  ['setInterval', /\bsetInterval\b/],
  ...BANNED_MATH.map((name) => [`Math.${name}`, new RegExp(`\\bMath\\s*\\.\\s*${name}\\b`)]),
  ['** operator', /\*\*/],
  ['document.', /\bdocument\s*\./],
  ['window.', /\bwindow\s*\./],
];
const AUX_PATTERN = /[.]aux\b/;

/** Lists source files under a directory, returning [] for a missing directory. */
function listSourceFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.(?:js|mjs)$/.test(entry)) out.push(full);
  }
  return out.sort();
}

/** Removes line and block comments while leaving string/template contents intact. */
function stripComments(source) {
  let out = '';
  let state = 'code';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; out += '  '; i++; }
      else if (ch === '/' && next === '*') { state = 'block'; out += '  '; i++; }
      else {
        if (ch === "'") state = 'single';
        else if (ch === '"') state = 'double';
        else if (ch === '`') state = 'template';
        out += ch;
      }
    } else if (state === 'line') {
      if (ch === '\n') { state = 'code'; out += ch; } else out += ' ';
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; out += '  '; i++; }
      else out += ch === '\n' ? '\n' : ' ';
    } else if (state === 'single' || state === 'double' || state === 'template') {
      out += ch;
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (ch === '\\') { if (i + 1 < source.length) { out += source[i + 1]; i++; } }
      else if (ch === quote) state = 'code';
    }
  }
  return out;
}

/**
 * Masks comments and quoted strings with spaces, leaving code visible, while template
 * contents (including ${...} expressions) stay visible.
 */
function stripCommentsAndStrings(source) {
  let out = '';
  let state = 'code';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; out += '  '; i++; }
      else if (ch === '/' && next === '*') { state = 'block'; out += '  '; i++; }
      else if (ch === "'") { state = 'single'; out += ' '; }
      else if (ch === '"') { state = 'double'; out += ' '; }
      else if (ch === '`') { state = 'template'; out += ch; }
      else out += ch;
    } else if (state === 'line') {
      if (ch === '\n') { state = 'code'; out += ch; } else out += ' ';
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; out += '  '; i++; }
      else out += ch === '\n' ? '\n' : ' ';
    } else if (state === 'template') {
      out += ch;
      if (ch === '\\') {
        if (i + 1 < source.length) { out += source[i + 1]; i++; }
      } else if (ch === '`') state = 'code';
    } else {
      const quote = state === 'single' ? "'" : '"';
      if (ch === '\\') {
        out += ' ';
        if (i + 1 < source.length) {
          out += source[i + 1] === '\n' ? '\n' : ' ';
          i++;
        }
      } else if (ch === quote) {
        state = 'code';
        out += ' ';
      } else {
        out += ch === '\n' ? '\n' : ' ';
      }
    }
  }
  return out;
}

/** Extracts static, re-export and dynamic import specifiers from JS source. */
function importSpecifiers(source) {
  const code = stripComments(source);
  const specs = [];
  const patterns = [
    /\bimport\s*(?:(?:[A-Za-z_$][\w$]*\s*,\s*)?(?:\{[^}]*\}|\*\s*as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*))\s*from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bexport\s*(?:\*|\{[^}]*\})\s*(?:as\s+[A-Za-z_$][\w$]*\s*)?from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*\(\s*`([^`]+)`\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(code)) !== null) specs.push(match[1]);
  }
  return [...new Set(specs)];
}

/** Classifies a specifier found in `file` into a section 4 import category. */
function classifyImport(file, specifier) {
  if (specifier === 'three') return 'three';
  if (!specifier.startsWith('.')) return specifier.startsWith('/') ? 'absolute' : 'external';
  const target = path.resolve(path.dirname(file), specifier.split(/[?#]/)[0]);
  const rel = path.relative(ROOT, target).split(path.sep).join('/');
  if (rel === 'vendor/three/three.module.min.js' || rel.startsWith('vendor/three/')) return 'three';
  if (rel === 'src/main.js') return 'main';
  const srcRel = path.relative(SRC, target).split(path.sep).join('/');
  if (!srcRel.startsWith('..') && !path.isAbsolute(srcRel)) return srcRel.split('/')[0];
  return 'outside';
}

/** Builds a violation string when a category is forbidden for `top`. */
function importViolation(top, category) {
  const allowed = TABLE[top];
  if (!allowed) return `unknown source directory "${top}"`;
  if (allowed.includes('*') || allowed.includes(category)) return null;
  return `${top} may not import ${category}`;
}

/** Scans every file under src against the full section 4 table. */
function scanBoundaries() {
  const violations = [];
  for (const file of listSourceFiles(SRC)) {
    const rel = path.relative(SRC, file).split(path.sep).join('/');
    if (rel === 'main.js') continue; // main.js is the one place lanes meet.
    const slash = rel.indexOf('/');
    const top = slash === -1 ? 'root' : rel.slice(0, slash);
    for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
      const category = classifyImport(file, specifier);
      const violation = importViolation(top, category);
      if (violation) violations.push(`${rel}: imports "${specifier}" (${violation})`);
    }
  }
  return violations;
}

/** True for files under src/net/client, where DOM and socket APIs are allowed. */
function isNetClient(rel) {
  return rel === 'src/net/client' || rel.startsWith('src/net/client/');
}

/** Returns purity violations for one source string at a repo-relative path. */
function scanSourceText(rel, source) {
  const code = stripCommentsAndStrings(source);
  const violations = [];
  for (const [name, pattern] of BANNED_APIS) {
    if (pattern.test(code)) violations.push(`${rel}: uses ${name}`);
  }
  return violations;
}

/** Purity scan with the src/net/client exemption. */
function purityViolationsFor(rel, source) {
  if (isNetClient(rel)) return [];
  return scanSourceText(rel, source);
}

/** Scans the deterministic lanes for banned nondeterministic, maths or DOM APIs. */
function scanPurity() {
  const violations = [];
  for (const dir of PURITY_DIRS) {
    for (const file of listSourceFiles(path.join(SRC, dir))) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      violations.push(...purityViolationsFor(rel, readFileSync(file, 'utf8')));
    }
  }
  return violations;
}

/** True when a repo-relative path may read or write the aux field. */
function isAllowedAuxPath(rel) {
  return rel.startsWith('src/sim/') || rel.startsWith('src/contracts/') || rel.startsWith('tests/sim/');
}

/** Returns aux-field violations for one source string at a repo-relative path. */
function auxViolationsFor(rel, source) {
  if (isAllowedAuxPath(rel)) return [];
  return AUX_PATTERN.test(source) ? [`${rel}: uses the aux field`] : [];
}

/** Scans src and tests for aux-field access outside the allowed directories. */
function scanAux() {
  const violations = [];
  for (const base of [SRC, TESTS]) {
    for (const file of listSourceFiles(base)) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      violations.push(...auxViolationsFor(rel, readFileSync(file, 'utf8')));
    }
  }
  return violations;
}

test('directory scanner tolerates missing directories', () => {
  assert.deepEqual(listSourceFiles(path.join(SRC, 'definitely-missing')), []);
  assert.deepEqual(scanBoundaries(), []);
  assert.deepEqual(scanPurity(), []);
  assert.deepEqual(scanAux(), []);
});

test('section 4 table is enforced across all of src', () => {
  assert.equal(HAS_BLUEPRINT, true, 'docs/BLUEPRINT.md is present and its table applies');
  assert.deepEqual(scanBoundaries(), []);
});

test('src/contracts imports only itself', () => {
  const contractFiles = listSourceFiles(path.join(SRC, 'contracts'));
  assert.ok(contractFiles.length >= 4);
  const violations = [];
  for (const file of contractFiles) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
      const category = classifyImport(file, specifier);
      if (category !== 'contracts') violations.push(`${rel}: ${specifier} -> ${category}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('lane directories never import three, boot or src/main.js', () => {
  const forbidden = new Set(['three', 'boot', 'main']);
  const violations = [];
  for (const dir of LANE_DIRS) {
    for (const file of listSourceFiles(path.join(SRC, dir))) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        const category = classifyImport(file, specifier);
        if (forbidden.has(category)) {
          violations.push(`${rel}: ${specifier} -> ${category}`);
        }
      }
    }
  }
  assert.deepEqual(violations, []);
});

test('deterministic lanes never use randomness, wall clock, timers, floating-point maths or DOM globals', () => {
  assert.deepEqual(scanPurity(), []);
});

test('the aux field stays inside src/sim, src/contracts and tests/sim', () => {
  assert.deepEqual(scanAux(), []);
});

test('the boundary classifier catches representative violations', () => {
  const contractFile = path.join(SRC, 'contracts', 'types.js');
  const simFile = path.join(SRC, 'sim', 'index.js');
  const modesFile = path.join(SRC, 'modes', 'index.js');
  const audioFile = path.join(SRC, 'audio', 'index.js');
  const campaignsFile = path.join(SRC, 'campaigns', 'index.js');
  const netFile = path.join(SRC, 'net', 'index.js');
  const appFile = path.join(SRC, 'app', 'index.js');

  assert.equal(classifyImport(contractFile, './constants.js'), 'contracts');
  assert.equal(classifyImport(contractFile, '../sim/index.js'), 'sim');
  assert.equal(classifyImport(simFile, 'three'), 'three');
  assert.equal(classifyImport(simFile, '../boot/loop.js'), 'boot');
  assert.equal(classifyImport(simFile, '../main.js'), 'main');
  assert.equal(classifyImport(simFile, './helper.js'), 'sim');
  assert.equal(classifyImport(modesFile, '../sim/index.js'), 'sim');
  assert.equal(classifyImport(modesFile, '../campaigns/index.js'), 'campaigns');
  assert.equal(classifyImport(campaignsFile, '../contracts/types.js'), 'contracts');
  assert.equal(classifyImport(campaignsFile, './fuse-gauntlet.js'), 'campaigns');
  assert.equal(classifyImport(netFile, '../contracts/net.js'), 'contracts');
  assert.equal(classifyImport(netFile, './room.js'), 'net');
  assert.equal(classifyImport(audioFile, '../input/index.js'), 'input');
  assert.equal(classifyImport(
    simFile, '../../vendor/three/three.module.min.js',
  ), 'three');

  assert.ok(importViolation('contracts', 'sim'));
  assert.ok(importViolation('sim', 'three'));
  assert.ok(importViolation('sim', 'boot'));
  assert.ok(importViolation('sim', 'main'));
  assert.ok(importViolation('modes', 'sim'));
  assert.ok(importViolation('campaigns', 'modes'));
  assert.ok(importViolation('net', 'render'));
  assert.ok(importViolation('audio', 'input'));
  assert.ok(importViolation('boot', 'render'));
  assert.equal(importViolation('sim', 'contracts'), null);
  assert.equal(importViolation('ai', 'arenas'), null);
  assert.equal(importViolation('modes', 'ai'), null);
  assert.equal(importViolation('modes', 'campaigns'), null);
  assert.equal(importViolation('campaigns', 'contracts'), null);
  assert.equal(importViolation('campaigns', 'campaigns'), null);
  assert.equal(importViolation('net', 'contracts'), null);
  assert.equal(importViolation('net', 'net'), null);
  assert.equal(importViolation('app', 'three'), null);
  assert.equal(importViolation('app', 'render'), null);
  assert.equal(importViolation('app', 'boot'), null);
  assert.equal(importViolation('boot', 'three'), null);
  assert.equal(importViolation('main', 'three'), null);
});

test('import extraction finds static, re-export and dynamic specifiers but skips comments', () => {
  const sample = [
    "import * as THREE from 'three';",
    "import { readFileSync } from 'node:fs';",
    "import './side-effect.js';",
    "export { a } from './re-export.js';",
    "export * from './star.js';",
    "const dynamic = import('./dynamic.js');",
    "// import fake from './commented-out.js';",
    "/* export * from './block-comment.js'; */",
    "const text = \"import nope from './string.js'\";",
  ].join('\n');
  const specs = importSpecifiers(sample);
  for (const expected of [
    'three', 'node:fs', './side-effect.js', './re-export.js', './star.js', './dynamic.js',
  ]) {
    assert.ok(specs.includes(expected), `missing ${expected}`);
  }
  assert.ok(!specs.includes('./commented-out.js'));
  assert.ok(!specs.includes('./block-comment.js'));
});

test('import scanner catches default-plus-named, default-plus-namespace and template dynamic imports', () => {
  const sample = [
    "import a, { b } from './mixed.js';",
    "import a, * as c from './namespace.js';",
    "const p = import(`./template.js`);",
    "import plain from './plain.js';",
  ].join('\n');
  const specs = importSpecifiers(sample);
  for (const expected of ['./mixed.js', './namespace.js', './template.js', './plain.js']) {
    assert.ok(specs.includes(expected), `missing ${expected}`);
  }

  const probeFile = path.join(SRC, 'sim', 'probe.js');
  for (const [source, expected] of [
    ["import a, { b } from '../boot/one.js';", 'boot'],
    ["import a, * as c from '../render/two.js';", 'render'],
    ['const p = import(`../boot/three.js`);', 'boot'],
  ]) {
    const [specifier] = importSpecifiers(source);
    assert.ok(specifier, `expected a specifier from ${source}`);
    const category = classifyImport(probeFile, specifier);
    assert.equal(category, expected);
    assert.ok(importViolation('sim', category), `expected a violation for ${source}`);
  }
});

test('import scanner finds specifiers with no whitespace after import', () => {
  const sample = [
    "import{x}from'../boot/loop.js'",
    "import*as T from'three'",
  ].join('\n');
  const specs = importSpecifiers(sample);
  assert.ok(specs.includes('../boot/loop.js'), 'missing ../boot/loop.js');
  assert.ok(specs.includes('three'), 'missing three');

  const probeFile = path.join(SRC, 'sim', 'probe.js');
  for (const [source, expected] of [
    ["import{x}from'../boot/loop.js';", 'boot'],
    ["import*as T from'three';", 'three'],
  ]) {
    const [specifier] = importSpecifiers(source);
    assert.ok(specifier, `expected a specifier from ${source}`);
    const category = classifyImport(probeFile, specifier);
    assert.equal(category, expected);
    assert.ok(importViolation('sim', category), `expected a violation for ${source}`);
  }
});

test('scanner self-tests flag aux fields and banned APIs on in-memory sources', () => {
  const auxField = ['.', 'aux'].join('');
  const auxSource = `const value = state${auxField};`;
  assert.equal(auxViolationsFor('src/render/probe.js', auxSource).length, 1);
  assert.deepEqual(auxViolationsFor('src/sim/probe.js', auxSource), []);
  assert.deepEqual(auxViolationsFor('src/contracts/probe.js', auxSource), []);
  assert.deepEqual(auxViolationsFor('tests/sim/probe.js', auxSource), []);

  const bannedSamples = {
    'Math.random': 'const v = Math.random();',
    'Date.now': 'const v = Date.now();',
    'performance.now': 'const v = performance.now();',
    setTimeout: 'setTimeout(() => {}, 1);',
    setInterval: 'setInterval(() => {}, 1);',
    'document.': 'const d = document.body;',
    'window.': 'const w = window.location;',
    '** operator': 'const v = 2 ** 3;',
    ...Object.fromEntries(BANNED_MATH.map((name) => [`Math.${name}`, `const v = Math.${name}(1);`])),
  };
  for (const [name] of BANNED_APIS) {
    assert.ok(
      scanSourceText('src/sim/probe.js', bannedSamples[name]).some((violation) => violation.includes(name)),
      `expected a violation for ${name}`,
    );
  }
  assert.deepEqual(scanSourceText(
    'src/sim/probe.js',
    '// Math.hypot(1, 2)\nconst s = "Math.hypot(1, 2)";',
  ), []);
  assert.deepEqual(scanSourceText('src/sim/probe.js', 'const s = "a ** b"; // 2 ** 3'), []);
  const templateSource = ['const s = `', '${', 'Math.random()', '}`;'].join('');
  assert.ok(
    scanSourceText('src/sim/probe.js', templateSource)
      .some((violation) => violation.includes('Math.random')),
    'template expressions remain visible to the purity scan',
  );
  const templateRegressionCases = [
    "const s = `player's roll ${Math.random()}`;",
    "const s = `player's turn`;\nconst r = Math.random();",
    'const s = `say "go`;\nconst r = Math.random();',
    'const s = `a//b ${Math.random()}`;',
  ];
  for (const source of templateRegressionCases) {
    assert.ok(
      scanSourceText('src/sim/probe.js', source)
        .some((violation) => violation.includes('Math.random')),
      `expected a Math.random violation for ${JSON.stringify(source)}`,
    );
  }
  assert.deepEqual(
    scanSourceText('src/sim/probe.js', 'const s = "Math.random()"; const t = \'Math.random()\';'),
    [],
  );
  assert.deepEqual(
    purityViolationsFor('src/net/client/probe.js', 'const w = window.document; const r = Math.random();'),
    [],
  );
});
