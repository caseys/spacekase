#!/bin/sh
# npm test: each test file as a program of its own. They are built into a folder named after this checkout: the worktrees share one
# node_modules, and the tests of two sessions would else mix.
cd "$(dirname "$0")/.." || exit 1
out=node_modules/.test-$(basename "$PWD")
trap 'rm -rf "$out"' EXIT
trap 'exit 130' INT TERM
node_modules/.bin/vite build --config test/vite.config.ts --outDir "$PWD/$out" || exit 1
for t in "$out"/*.test.js; do node "$t" || exit 1; done
