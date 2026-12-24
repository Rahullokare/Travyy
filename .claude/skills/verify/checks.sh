#!/usr/bin/env bash
# Every check CI runs, side by side. Prints one line per check, and the end of the log of any that fail.
# Usage: checks.sh [app|server|database]   (no argument: all three)
set -uo pipefail
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)" || exit 1

only="${1:-all}"
logs="$(mktemp -d)"
pids=()
names=()

run() { # name, folder, command…
  local name="$1" dir="$2"
  shift 2
  (cd "$dir" && "$@") >"$logs/$name" 2>&1 &
  pids+=($!)
  names+=("$name")
}

for dir in . server supabase; do
  if [ ! -d "$dir/node_modules" ]; then
    echo "Installing packages in $dir"
    (cd "$dir" && npm ci --no-audit --no-fund) >"$logs/install" 2>&1 || {
      tail -20 "$logs/install"
      exit 1
    }
  fi
done

if [ "$only" = all ] || [ "$only" = app ]; then
  run app-typecheck . npm run typecheck
  run app-lint . npm run lint
  run app-format . npm run format:check
  run app-tests . npm test -- --ci
fi
if [ "$only" = all ] || [ "$only" = server ]; then
  run server-typecheck server npm run typecheck
  run server-tests server npm test
fi
if [ "$only" = all ] || [ "$only" = database ]; then
  run database-typecheck supabase npm run typecheck
  run database-tests supabase npm test
fi

failed=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then
    echo "ok    ${names[$i]}"
  else
    failed=1
    echo "FAIL  ${names[$i]}"
    tail -40 "$logs/${names[$i]}" | sed 's/^/      /'
  fi
done
echo "Logs: $logs"
exit $failed
