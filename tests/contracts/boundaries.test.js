import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(ROOT, 'src');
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
  modes: ['contracts', 'modes', 'ai', 'arenas'],
  audio: ['contracts', 'audio'],
  input: ['contracts', 'input'],
  ui: ['contracts', 'ui'],
  boot: ['contracts', 'boot', 'three'],
  main: ['*'],
};

const LANE_DIRS = ['sim', 'ai', 'arenas', 'modes', 'audio', 'input', 'ui'];
const PURITY_DIRS = ['sim', 'ai', 'arenas', 'modes'];
const BANNED_APIS = [
  ['Math.random', /\bMath\s*\.\s*random\b/],
  ['Date.now', /\bDate\s*\.\s*now\b/],
  ['performance.now', /\bperformance\s*\.\s*now\b/],
  ['setTimeout', /\bsetTimeout\b/],
  ['document.', /\bdocument\s*\./],
  ['window.', /\bwindow\s*\./],
];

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

/** Extracts static, re-export and dynamic import specifiers from JS source. */
function importSpecifiers(source) {
  const code = stripComments(source);
  const specs = [];
  const patterns = [
    /\bimport\s*(?:\*\s*as\s+[A-Za-z_$][\w$]*|\{[^}]*\}|[A-Za-z_$][\w$]*)\s*from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bexport\s*(?:\*|\{[^}]*\})\s*(?:as\s+[A-Za-z_$][\w$]*\s*)?from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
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

/** Scans sim/ai/arenas/modes for banned nondeterministic or DOM APIs. */
function scanPurity() {
  const violations = [];
  for (const dir of PURITY_DIRS) {
    for (const file of listSourceFiles(path.join(SRC, dir))) {
      const code = stripComments(readFileSync(file, 'utf8'));
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      for (const [name, pattern] of BANNED_APIS) {
        if (pattern.test(code)) violations.push(`${rel}: uses ${name}`);
      }
    }
  }
  return violations;
}

test('directory scanner tolerates missing directories', () => {
  assert.deepEqual(listSourceFiles(path.join(SRC, 'definitely-missing')), []);
  assert.equal(existsSync(path.join(SRC, 'sim')), false);
  assert.deepEqual(scanBoundaries(), []);
  assert.deepEqual(scanPurity(), []);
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

test('sim, ai, arenas and modes never use wall clock, randomness or DOM globals', () => {
  assert.deepEqual(scanPurity(), []);
});

test('the boundary classifier catches representative violations', () => {
  const contractFile = path.join(SRC, 'contracts', 'types.js');
  const simFile = path.join(SRC, 'sim', 'index.js');
  const modesFile = path.join(SRC, 'modes', 'index.js');
  const audioFile = path.join(SRC, 'audio', 'index.js');

  assert.equal(classifyImport(contractFile, './constants.js'), 'contracts');
  assert.equal(classifyImport(contractFile, '../sim/index.js'), 'sim');
  assert.equal(classifyImport(simFile, 'three'), 'three');
  assert.equal(classifyImport(simFile, '../boot/loop.js'), 'boot');
  assert.equal(classifyImport(simFile, '../main.js'), 'main');
  assert.equal(classifyImport(simFile, './helper.js'), 'sim');
  assert.equal(classifyImport(modesFile, '../sim/index.js'), 'sim');
  assert.equal(classifyImport(audioFile, '../input/index.js'), 'input');
  assert.equal(classifyImport(
    simFile, '../../vendor/three/three.module.min.js',
  ), 'three');

  assert.ok(importViolation('contracts', 'sim'));
  assert.ok(importViolation('sim', 'three'));
  assert.ok(importViolation('sim', 'boot'));
  assert.ok(importViolation('sim', 'main'));
  assert.ok(importViolation('modes', 'sim'));
  assert.ok(importViolation('audio', 'input'));
  assert.ok(importViolation('boot', 'render'));
  assert.equal(importViolation('sim', 'contracts'), null);
  assert.equal(importViolation('ai', 'arenas'), null);
  assert.equal(importViolation('modes', 'ai'), null);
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
