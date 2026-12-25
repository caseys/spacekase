#!/bin/sh
# npm run lint: what ESLint, Prettier, knip and FTA have to say. npm run lint:fix: ESLint and Prettier put right what they can.
# --staged, before each commit: ESLint and Prettier put right what they can, in the files of the commit only. ESLint works out the types of all it reads, which
# takes minutes for the whole game. An error that a change makes in another file is found by the whole check, before a deploy.
cd "$(dirname "$0")/.." || exit 1
# The whole check is heavy (gigabytes): one at a time on this computer. A commit's own check is light and doesn't wait.
[ "$1" = --staged ] || [ -n "$TURN" ] || exec sh scripts/turn.sh sh lint/run.sh "$@"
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
staged() { git -c core.quotePath=false diff --cached --name-only --diff-filter=ACMR "$@"; }
# Runs a tool on those of some files that fit a pattern, if any do.
on() {
  some=$(printf '%s\n' "$1" | grep -E "$2") || return 0
  shift 2
  printf '%s\n' "$some" | tr '\n' '\0' | xargs -0 "$@"
}
code='\.(ts|js|mjs)$'
lint="$bin/eslint -c lint/eslint.config.js --max-warnings 0 --no-warn-ignored"
layout="$bin/prettier --log-level warn --ignore-unknown"
unstaged() { git -c core.quotePath=false diff --name-only; }
# Puts the files right, one tool after the other, and into the commit.
put_right() {
  bad=0
  on "$files" "$code" $lint --fix || bad=1
  on "$files" . $layout --write || bad=1
  new=$(unstaged | grep -Fx -e "$files") || return $bad
  case "$GIT_INDEX_FILE" in
    # `git commit <paths>` has an index of its own for the time: what is added there would look undone in the real one.
    *next-index-*) echo "Put right, commit again:"; bad=1 ;;
    *) echo "Put right and added:"; printf '%s\n' "$new" | tr '\n' '\0' | xargs -0 git add || bad=1 ;;
  esac
  printf '%s\n' "$new"
  return $bad
}
all=1
if [ "$1" = --staged ]; then
  files=$(staged)
  # Of a merge, only what is new in it: the rest was checked in its own commits.
  ! git rev-parse -q --verify MERGE_HEAD >/dev/null || files=$(staged MERGE_HEAD | grep -Fx -e "$files")
  # Other settings may find something anywhere.
  printf '%s\n' "$files" | grep -qE '^(lint/|\.prettier|(.*/)?tsconfig\.json$)' || all=0
  # Files that have changes outside the commit are only checked: putting them right would bring those in.
  outside=$(unstaged)
  part=$(printf '%s\n' "$files" | grep -Fx -e "$outside")
  files=$(printf '%s\n' "$files" | grep -Fxv -e "$outside")
fi
if [ "$1" = --fix ]; then
  eslint --fix || failed=1
  prettier --write || failed=1
  knip || failed=1
  node lint/fta.mjs || failed=1
else
  # Side by side: ESLint alone takes most of the time.
  if [ $all = 1 ]; then
    eslint & one=$!
    prettier --check & two=$!
  else
    put_right & one=$!
    (on "$part" "$code" $lint && on "$part" . $layout --check) & two=$!
  fi
  knip & three=$!
  node lint/fta.mjs & four=$!
  for job in $one $two $three $four; do wait $job || failed=1; done
fi
exit $failed
