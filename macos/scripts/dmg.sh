#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# A file provider can restore FinderInfo during signing. Use a short-lived,
# local macOS signing directory, then copy the signed app back to artifacts.
stage="$(mktemp -d "${TMPDIR:-/tmp}/PureTune-sign.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
APP="$stage/PureTune Ultra.app"
version="$(node -p "require('./package.json').version")"
DMG="$PWD/artifacts/PureTune-Ultra-$version-macOS-arm64.dmg"
ditto --norsrc --noextattr "artifacts/PureTune Ultra.app" "$APP"
ln -s /Applications "$stage/Applications"
codesign --force --deep --sign - "$APP"
codesign --verify --strict --deep "$APP"
if [[ "${1:-}" != --app ]];then
  hdiutil create -ov -srcfolder "$stage" -volname 'PureTune Ultra' -fs APFS -format UDZO "$DMG"
  hdiutil verify "$DMG"
fi
ditto "$APP" "artifacts/PureTune Ultra.app"
