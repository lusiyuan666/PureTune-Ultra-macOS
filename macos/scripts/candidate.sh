#!/bin/bash
# Build a local candidate. No git push, public manifest edits or uploads.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -n "${WINDOWS_REPO:-}" ]]; then node scripts/check-windows.cjs;fi
bash scripts/package.sh
ver="$(node -p 'require("./package.json").version')"
name="PureTune-Ultra-$ver-macOS-arm64.dmg"
(cd artifacts;shasum -a 256 "$name" > "$name.sha256";shasum -a 256 -c "$name.sha256")
mountDir="$(mktemp -d "${TMPDIR:-/tmp}/pt-tests.XXXXXXXX")"
hdiutil attach -nobrowse -readonly -mountpoint "$mountDir" "artifacts/$name"
trap 'diskutil eject "$mountDir";rmdir "$mountDir" 2>/dev/null || true' EXIT
bundle="$mountDir/PureTune Ultra.app"
codesign --verify --deep --strict "$bundle"
export CORE="$bundle/Contents/Resources/core/PureTuneCore"
export PURETUNE_EXE="$bundle/Contents/MacOS/PureTune Ultra"
node --test tests/*.test.cjs
bash tests/cross.sh
# Device ownership changes the system route. Keep exclusive and playback
# continuity scenarios sequential, with independent temporary profiles.
for test in comments background upgrade-resume cross smart access storage tags cue crossfade album-fade tone tools mini quick output expressive lyrics immersive long runtime recovery skin headers lists pages smoke endurance quit update-rollback;do
  echo "Running $test"
  node --require ./tests/inactive-space.cjs "tests/$test.cjs"
done
if [[ -n "${BASE_APP:-}" ]];then
  node tests/patch.cjs "$BASE_APP" "$bundle" "$PWD/artifacts"
  export DELTA_FROM="$(plutil -extract CFBundleShortVersionString raw "$BASE_APP/Contents/Info.plist")"
fi
if [[ "${SIGN_LOCAL_MANIFEST:-}" == 1 ]];then
  node scripts/release-feed.cjs stable --local
  node scripts/release-feed.cjs beta --local
  LOCAL_BETA_FEED="$PWD/artifacts/local-update-macos-beta.json" LOCAL_UPDATE_FEED="$PWD/artifacts/local-update-macos.json" node tests/updates.cjs
fi
