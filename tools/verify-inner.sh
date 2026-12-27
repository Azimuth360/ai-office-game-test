#!/usr/bin/env bash
# Runs inside the sandbox. Do not call directly; use verify.sh.
set -euo pipefail

echo "== node $(node --version)"
test -s index.html
test -s vendor/three/three.module.min.js

echo "== syntax"
find src tools tests -type f \( -name '*.js' -o -name '*.mjs' \) -print0 | xargs -0 -n1 node --check

echo "== banned franchise word"
if grep -rIilE --exclude-dir=.git --exclude-dir=vendor 'bomber[ _-]?man' .; then
  echo "verify: banned word found in the files above" >&2
  exit 1
fi

echo "== tests"
node --import ./tools/three-loader.mjs --test 'tests/**/*.test.js'
