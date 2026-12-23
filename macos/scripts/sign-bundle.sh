#!/bin/bash
# Input is the disposable staging bundle, never an installed application.
set -euo pipefail
app="${1:?staged bundle}"
identity="${DEVELOPER_ID_APPLICATION:--}"
if [[ "$identity" == - ]]; then
  codesign --force --deep --sign - "$app"
else
  [[ "$identity" == 'Developer ID Application: '* ]] || { echo 'Expected a Developer ID Application identity' >&2; exit 2; }
  opts=(--force --options runtime --timestamp --sign "$identity")
  jit=(--entitlements scripts/jit.plist)
  while IFS= read -r -d '' item; do
    case "$item" in
      *.framework) codesign "${opts[@]}" "$item" ;;
      *.app) codesign "${opts[@]}" "${jit[@]}" "$item" ;;
      */PureTuneCore) codesign "${opts[@]}" "${jit[@]}" "$item" ;;
      *.dylib|*.node|*/pt-wma|*/UpdateHelper|*/chrome_crashpad_handler|*/ShipIt)
        codesign "${opts[@]}" "$item" ;;
    esac
  done < <(find "$app/Contents" -depth \( -type f -o -type d \) -print0)
  codesign "${opts[@]}" "${jit[@]}" "$app"
  codesign -dvv "$app" 2>&1 | grep 'runtime' >/dev/null
fi
codesign --verify --strict --deep "$app"
for item in "$app/Contents/Resources/UpdateHelper" "$app/Contents/Resources/NowPlaying.node" "$app/Contents/Resources/core/PureTuneCore" "$app/Contents/Resources/core/pt-wma" "$app/Contents/Resources/core/"*.dylib;do
  codesign --verify --strict "$item"
done
