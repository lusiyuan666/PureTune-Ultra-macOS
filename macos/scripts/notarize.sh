#!/bin/bash
# Run separately on a release Mac after testing a Developer ID candidate.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DEVELOPER_ID_APPLICATION:?Missing Developer ID}"
: "${NOTARY_PROFILE:?Missing Keychain profile}"
[[ "$DEVELOPER_ID_APPLICATION" == 'Developer ID Application: '* ]]
name="PureTune-Ultra-$(node -p 'require("./package.json").version')-macOS-arm64.dmg"
cd artifacts
codesign --verify --deep --strict 'PureTune Ultra.app'
codesign -dv --verbose=4 'PureTune Ultra.app' 2>&1 | grep -F "Authority=$DEVELOPER_ID_APPLICATION" >/dev/null
codesign -f --timestamp -s "$DEVELOPER_ID_APPLICATION" "$name"
xcrun notarytool submit "$name" --keychain-profile "$NOTARY_PROFILE" --wait
xcrun stapler staple "$name"
xcrun stapler validate "$name"
hdiutil verify "$name"
shasum -a 256 "$name" > "$name.sha256"
shasum -a 256 -c "$name.sha256"
