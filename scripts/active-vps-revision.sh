#!/usr/bin/env bash
set -euo pipefail

pid=$(pm2 pid importadora </dev/null)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
directory=$(readlink -e "/proc/$pid/cwd")

if [[ -e "$directory/.git" ]]; then
  revision=$(git -C "$directory" rev-parse --verify HEAD)
elif [[ "${directory##*/}" =~ ^github-([0-9a-f]{40})-[0-9]+-[0-9]+$ ]]; then
  revision=${BASH_REMATCH[1]}
else
  echo "Cannot identify the active VPS revision." >&2
  exit 1
fi

[[ "$revision" =~ ^[0-9a-f]{40}$ ]]
printf '%s\n' "$revision"
