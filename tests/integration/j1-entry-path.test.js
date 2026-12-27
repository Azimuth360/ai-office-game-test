import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(ROOT, 'src');
const APP = path.join(SRC, 'app');
const INDEX = path.join(ROOT, 'index.html');
const MAIN = path.join(SRC, 'main.js');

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
    } else {
      out += ch;
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (ch === '\\') {
        if (i + 1 < source.length) { out += source[i + 1]; i++; }
      } else if (ch === quote) state = 'code';
    }
  }
  return out;
}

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

function listJsFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listJsFiles(full));
    else if (/\.(?:js|mjs)$/.test(entry)) out.push(full);
  }
  return out.sort();
}

function moduleEntryPath() {
  const html = readFileSync(INDEX, 'utf8');
  const scripts = [...html.matchAll(/<script\b[^>]*\btype\s*=\s*["']module["'][^>]*>/gi)];
  assert.ok(scripts.length > 0, 'index.html needs a module script');
  const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(scripts[0][0]);
  assert.ok(src, 'the module script needs a src');
  return path.resolve(ROOT, src[1]);
}

function reachableFromEntry() {
  const start = moduleEntryPath();
  assert.equal(start, MAIN, 'index.html should load ./src/main.js');
  const visited = new Set();
  const violations = [];
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.pop();
    if (visited.has(file)) continue;
    visited.add(file);
    if (!existsSync(file)) continue;
    const relative = path.relative(ROOT, file).split(path.sep).join('/');
    if (relative.startsWith('src/boot/')) violations.push(relative);
    for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
      if (!specifier.startsWith('.')) continue;
      const target = path.resolve(path.dirname(file), specifier.split(/[?#]/)[0]);
      if (!existsSync(target)) continue;
      if (statSync(target).isDirectory()) continue;
      queue.push(target);
    }
  }
  return { visited, violations };
}

test('the browser entry path index.html -> src/main.js -> src/app never reaches src/boot', () => {
  const { visited, violations } = reachableFromEntry();
  assert.deepEqual(violations, [], 'no module reachable from index.html may live in src/boot');
  const relative = [...visited].map((file) => path.relative(ROOT, file).split(path.sep).join('/'));
  assert.ok(relative.includes('src/main.js'));
  assert.ok(relative.some((file) => file.startsWith('src/app/')), 'src/app is part of the entry path');
  assert.ok(relative.some((file) => file.startsWith('src/sim/')), 'the real sim is part of the entry path');
  assert.ok(relative.some((file) => file.startsWith('src/render/')), 'the real renderer is part of the entry path');
  assert.ok(relative.every((file) => !file.startsWith('src/boot/')));
});

test('src/main.js and src/app add no blur, focus or visibility listeners and never reset the press buffer', () => {
  const files = [MAIN, ...listJsFiles(APP)];
  const violations = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const match of code.matchAll(/\baddEventListener\s*\(\s*['"`]([^'"`]+)['"`]/g)) {
      const type = match[1].toLowerCase();
      if (/blur|focus|visibility|pagehide/.test(type)) {
        violations.push(`${rel}: adds a ${match[1]} listener`);
      }
    }
    if (/\bon(?:blur|focus|focusin|focusout|visibilitychange)\s*=/.test(code)) {
      violations.push(`${rel}: assigns a blur/focus/visibility handler`);
    }
    if (/\bpressBuffer\s*\.\s*reset\b/.test(code) || /\breset\s*\(\s*\)/.test(code)) {
      violations.push(`${rel}: resets the press buffer`);
    }
  }
  assert.deepEqual(violations, []);
  const mainCode = stripComments(readFileSync(MAIN, 'utf8'));
  assert.ok(!/from\s*['"][^'"]*\/boot\//.test(mainCode), 'src/main.js must not import src/boot');
});
