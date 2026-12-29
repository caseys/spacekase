#!/bin/sh
# One heavy job at a time on this computer, over every worktree and session: sh scripts/turn.sh <command…>
# Heavy is what fills many cores or gigabytes for minutes: the whole lint, filming, encoding (ffmpeg), a play-through in a hidden browser.
# It waits for the turn, runs the command and gives the turn up. Nobody has to manage it: the turn is a folder in the shared .git,
# and who waits has a file in the one beside it, named by when they came: first come, first served. TURN_FIRST=1: before all others (a deploy).
# The same command in the same folder that waits already isn't run twice: the later one gets what the first one says.
# sh scripts/turn.sh, alone: says who has the turn, and who waits. A command run by one that has the turn runs at once.
lock=$(git rev-parse --path-format=absolute --git-common-dir)/turn
queue=$lock-queue
joined=$lock-joined
waiting() { ls "$queue" 2>/dev/null | sort -t- -k1,1n -k2,2n; }
alive() { kill -0 "${1#*-}" 2>/dev/null; }
# Scripts that agents write start a hidden Chrome with a profile in their temporary folder and leave it there: 38 GB in a week. So whoever
# gets the turn clears those away, on the side: only whole profiles in Claude's temporary folder that nobody has touched for six
# hours, that no running program names, and that hold nothing of a script's own. Elsewhere (the trailer's, with its login) they stay.
sweep() {
  find "$1" -maxdepth 7 -name node_modules -prune -o -name 'Local State' -type f -print 2>/dev/null | while IFS= read -r state; do
    old=${state%/*}
    [ -d "$old/Default" ] && [ "${old##*/}" != scratchpad ] || continue
    [ -z "$(find "$old" -maxdepth 2 -mmin -360 2>/dev/null | head -1)" ] || continue
    [ -z "$(find "$old" -maxdepth 1 \( -name '*.[jt]s' -o -name '*.mjs' -o -name '*.py' -o -name '*.md' -o -name '*.png' -o -name '*.jpg' -o -name .git \) | head -1)" ] || continue
    # (from the folder's own name on: /tmp is a link to /private/tmp, and either may have been given)
    ! ps -axo args= | grep -v grep | grep -qF -- "${1##*/}${old#"$1"}" || continue
    rm -rf "$old"
  done
}
if [ $# = 0 ]; then
  cat "$lock/what" 2>/dev/null || echo "The turn is free."
  for t in $(waiting); do
    alive "$t" || continue
    what=$(cat "$queue/$t" 2>/dev/null)
    echo "  waits $(ps -o etime= -p "${t#*-}" | tr -d ' '): ${what:-$(ps -o args= -p "${t#*-}" | cut -c1-120)}"
  done
  exit
fi
[ -z "$TURN" ] || exec "$@"
said=
mkdir -p "$queue" "$joined"
find "$joined" -type f -mmin +1440 -exec rm -f {} + 2>/dev/null
me="$* (in $(pwd))"
# The same waits already: its answer will do, as it hasn't looked at a file yet. (If it goes without one, this waits for itself.)
for t in $(waiting); do
  [ "$(cat "$queue/$t" 2>/dev/null)" = "$me" ] && alive "$t" || continue
  : > "$joined/$t.with.$$"
  trap 'rm -f "$joined/$t.with.$$"' EXIT
  trap 'exit 130' INT TERM
  # (looked at again after that mark: whoever begins takes its own file away first and then looks for marks)
  if [ -f "$queue/$t" ]; then
    echo "The same waits for the turn already: this gets its answer." >&2
    while alive "$t" && [ ! -f "$joined/$t.code" ]; do sleep 2; done
    if [ -f "$joined/$t.code" ]; then
      cat "$joined/$t.log"
      exit "$(cat "$joined/$t.code")"
    fi
  fi
  rm -f "$joined/$t.with.$$"
done
now=$(date +%s)
[ -z "$TURN_FIRST" ] || now=$((now - 1000000000))
mine=$now-$$
printf '%s\n' "$me" > "$queue/$mine"
trap 'rm -f "$queue/$mine"' EXIT
trap 'exit 130' INT TERM
# Is nobody still waiting who came before?
first() {
  for t in $(waiting); do
    [ "$t" != "$mine" ] || return 0
    ! alive "$t" || return 1
    rm -f "$queue/$t"
  done
}
until first && mkdir "$lock" 2>/dev/null; do
  pid=$(cat "$lock/pid" 2>/dev/null)
  # Whoever had it is gone without giving it up.
  if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
    [ "$(cat "$lock/pid" 2>/dev/null)" != "$pid" ] || rm -rf "$lock"
    continue
  fi
  # Or was stopped before it said who it is.
  [ -n "$pid" ] || [ -z "$(find "$lock" -maxdepth 0 -mmin +1 2>/dev/null)" ] || rmdir "$lock" 2>/dev/null
  [ -n "$said" ] || echo "Waiting for the turn: $(cat "$lock/what" 2>/dev/null)" >&2
  said=1
  sleep 5
done
rm -f "$queue/$mine"
echo $$ > "$lock/pid"
echo "$* (in $(pwd), since $(date +%H:%M))" > "$lock/what"
trap 'rm -rf "$lock"' EXIT
trap 'exit 130' INT TERM
export TURN=1
sweep "/private/tmp/claude-$(id -u)" > /dev/null 2>&1 < /dev/null &
if ls "$joined/$mine.with."* >/dev/null 2>&1; then
  # Others wait for what it says.
  { "$@"; echo $? > "$joined/$mine.is"; } 2>&1 | tee "$joined/$mine.log"
  mv "$joined/$mine.is" "$joined/$mine.code"
  exit "$(cat "$joined/$mine.code")"
fi
"$@"
