#!/bin/sh
# One heavy job at a time on this computer, over every worktree and session: sh scripts/turn.sh <command…>
# Heavy is what fills many cores or gigabytes for minutes: the whole lint, filming, encoding (ffmpeg), a play-through in a hidden browser.
# It waits for the turn, runs the command and gives the turn up. Nobody has to manage it: the turn is a folder in the shared .git.
# sh scripts/turn.sh, alone: says who has the turn. A command run by one that has the turn runs at once.
lock=$(git rev-parse --path-format=absolute --git-common-dir)/turn
[ $# != 0 ] || { cat "$lock/what" 2>/dev/null || echo "The turn is free."; exit; }
[ -z "$TURN" ] || exec "$@"
said=
until mkdir "$lock" 2>/dev/null; do
  pid=$(cat "$lock/pid" 2>/dev/null)
  # Whoever had it is gone without giving it up.
  if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
    [ "$(cat "$lock/pid" 2>/dev/null)" != "$pid" ] || rm -rf "$lock"
    continue
  fi
  [ -n "$said" ] || echo "Waiting for the turn: $(cat "$lock/what" 2>/dev/null)" >&2
  said=1
  sleep 5
done
echo $$ > "$lock/pid"
echo "$* (in $(pwd), since $(date +%H:%M))" > "$lock/what"
trap 'rm -rf "$lock"' EXIT
trap 'exit 130' INT TERM
TURN=1 "$@"
