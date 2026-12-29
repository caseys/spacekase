#!/bin/sh
# npm run lint: ESLint and Prettier put right what they can, then the rest is said, with what knip and FTA find (2026-12-28:
# lint always fixes). npm run lint:check: only says, changing nothing.
# By hand only, once it was agreed to. --staged: the files about to be committed only. ESLint and Prettier put right what they can in them; what knip and FTA find elsewhere is said as a reminder, not refused. ESLint works out the types of all it reads, which
# takes minutes for the whole game. An error that a change makes in another file is found by the whole check only.
cd "$(dirname "$0")/.." || exit 1
# The whole check of files that have passed it already isn't run again: that answer is given. It is kept beside the turn
# (scripts/turn.sh) under the name git has for the files as they are, so it holds for every folder and session that has
# the same. A folder with changes not committed has no such name and is checked as it is. Only a pass is kept: a failure
# may be the network's, and whoever asks next checks again.
if [ $# = 0 ] && [ -z "$LINT_ASKED" ] && ! git status --porcelain | grep -q .; then
  kept=$(git rev-parse --path-format=absolute --git-common-dir)/lint-kept
  mkdir -p "$kept"
  find "$kept" -mindepth 1 -mtime +7 -delete 2>/dev/null
  kept=$kept/$(git rev-parse 'HEAD^{tree}')
  if [ -f "$kept.passed" ]; then
    echo "(These files were checked already, and passed: this is that answer.)" >&2
    cat "$kept.passed"
    exit 0
  fi
  # Its turn first, and nothing held while it waits: the turn is the only thing anybody waits for, so two that ask about
  # the same files can't each wait for the other. Whoever has the turn already (a deploy) goes straight on. Those who
  # asked meanwhile find the answer above when their turn comes.
  [ -n "$TURN" ] || exec sh scripts/turn.sh sh lint/run.sh
  trap 'rm -f "$kept.$$" "$kept.$$.code"' EXIT
  trap 'exit 130' INT TERM
  { LINT_ASKED=1 sh lint/run.sh; echo $? > "$kept.$$.code"; } 2>&1 | tee "$kept.$$"
  code=$(cat "$kept.$$.code" 2>/dev/null || echo 1)
  # (Not if the files changed meanwhile, nor if it was stopped.)
  [ "$code" != 0 ] || [ "$kept" != "${kept%/*}/$(git rev-parse 'HEAD^{tree}')" ] || git status --porcelain | grep -q . || mv "$kept.$$" "$kept.passed"
  exit "$code"
fi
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
  # Its own files and no others, whatever they are: what other settings find elsewhere is for the whole check to say.
  all=0
  mine=$files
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
  # A commit is refused for its own files only. What can be said only of the whole game (what nothing uses, a file of
  # somebody else's that is too complex) would stop every commit of every session: here it is said and not refused, a
  # reminder to whoever it belongs to. The whole check, before a deploy, refuses it.
  if [ "$1" = --staged ]; then
    (said=$(knip 2>&1) || printf 'Not stopping this commit. If one of these is yours, put it right before you land:\n%s\n' "$said" >&2) & three=$!
    (printf '%s\n' "$mine" | tr '\n' '\0' | xargs -0 node lint/fta.mjs --only) & four=$!
  else
    knip & three=$!
    node lint/fta.mjs & four=$!
  fi
  for job in $one $two $three $four; do wait $job || failed=1; done
fi
exit $failed
