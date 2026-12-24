#!/bin/sh
# npm run lint: what ESLint, Prettier, knip and FTA have to say. npm run lint:fix: ESLint and Prettier put right what they can.
cd "$(dirname "$0")/.." || exit 1
# The tools, the first time and whenever their list has changed.
[ lint/node_modules/.package-lock.json -nt lint/package-lock.json ] || npm ci --prefix lint --no-audit --no-fund >/dev/null || exit 1
# The server's bindings as types, which git doesn't keep: without them ESLint takes needed casts for needless ones.
[ ! -d server ] || [ -f server/env.d.ts ] || (cd server && npx --yes wrangler types env.d.ts --strict-vars false >/dev/null) || exit 1
bin=lint/node_modules/.bin
eslint() { $bin/eslint -c lint/eslint.config.js --max-warnings 0 "$@" .; }
prettier() { $bin/prettier --log-level warn "$@" .; }
# What only the online part uses looks unused where that part is missing (src/app/online.ts).
knip() { if [ -d src/online ]; then $bin/knip --reporter compact; else $bin/knip --reporter compact --exclude exports,types; fi; }
failed=0
if [ "$1" = --fix ]; then
  eslint --fix || failed=1
  prettier --write || failed=1
  knip || failed=1
  node lint/fta.mjs || failed=1
else
  # Side by side: ESLint alone takes most of the time.
  eslint & one=$!
  prettier --check & two=$!
  knip & three=$!
  node lint/fta.mjs & four=$!
  for job in $one $two $three $four; do wait $job || failed=1; done
fi
exit $failed
