#!/bin/bash
# Use one visible test window at a time. Keep every round, including failures.
# Set PURETUNE_EXE to test the executable in a prebuilt app.
set -euo pipefail
cd "$(dirname "$0")/.."
export REQUIRE_HZ="${REQUIRE_HZ:-120}"
rounds="${ROUNDS:-3}"
if ! [[ "$REQUIRE_HZ" =~ ^[1-9][0-9]*$ && "$rounds" =~ ^[1-9][0-9]*$ ]]; then
  echo "REQUIRE_HZ and ROUNDS must be positive whole numbers" >&2
  exit 2
fi
if [[ "${TEST_OCCLUSION_FIXTURE:-0}" != 0 ]]; then
  echo "Use a visible desktop and native window visibility for timing measurements" >&2
  exit 2
fi
if [[ -n "${PURETUNE_EXE:-}" && ! -x "$PURETUNE_EXE" ]]; then
  echo "PURETUNE_EXE is not executable" >&2
  exit 2
fi
runs=0
failed=0
measure_group() {
  local name="$1" repetitions="$2" i result
  shift 2
  printf 'BEGIN %s %s Hz\n' "$name" "$REQUIRE_HZ"
  for ((i=1; i<=repetitions; i++)); do
    echo "ROUND $i"
    result=0
    node "$@" || result=$?
    echo "EXIT $i $result"
    runs=$((runs+1))
    if [[ $result == 130 || $result == 143 ]]; then exit "$result"; fi
    if [[ $result != 0 ]]; then failed=$((failed+1)); fi
  done
  echo "END $name"
}
measure_group playback "$rounds" tests/high-refresh.cjs
measure_group mini "$rounds" tests/high-refresh.cjs --mini-caps
measure_group transitions "$rounds" tests/transition-refresh.cjs
measure_group scroll "$rounds" tests/scroll-refresh.cjs
measure_group visual "$rounds" tests/visual-refresh.cjs
measure_group settled "$rounds" tests/visual-refresh.cjs --after-playback
measure_group entry "$rounds" tests/lyric-seek.cjs
measure_group idle "$rounds" tests/idle-refresh.cjs
measure_group minute 1 tests/refresh-soak.cjs
printf 'Refresh checks at %s Hz, %d of %d passed\n' "$REQUIRE_HZ" "$((runs-failed))" "$runs"
[[ $failed == 0 ]]
