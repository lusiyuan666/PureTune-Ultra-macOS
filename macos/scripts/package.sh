#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export VENDOR="${VENDOR:-$PWD/.build/vendor}"
bash scripts/start.sh --build
APP="$PWD/artifacts/PureTune Ultra.app"
RES="$APP/Contents/Resources"
mkdir -p artifacts
rm -rf "$APP"
ditto --norsrc --noextattr "$VENDOR/electron/Electron.app" "$APP"
python3 scripts/bundle.py "$APP"
rm -f "$RES/default_app.asar" "$RES/electron.icns"
mkdir -p "$RES/app" "$RES/licenses"
ditto --norsrc --noextattr app "$RES/app/app"
cp package.json "$RES/app/"
ditto --norsrc --noextattr .build/core "$RES/core"
rm -f "$RES/core/"*.pdb
cp .build/NowPlaying.node .build/App.icns "$RES/"
swiftc -O -target arm64-apple-macos13.0 bridge/UpdateHelper.swift -o "$RES/UpdateHelper"
codesign -f -s - "$RES/UpdateHelper"
cp ../LICENSE ../LICENSE.qrc "$VENDOR"/bass*.txt "$RES/licenses/"
mkdir -p "$RES/licenses/ffmpeg/scripts"
cp "$VENDOR"/pt-wma-LGPL.txt "$VENDOR"/ffmpeg-9.1.tar.xz "$RES/licenses/ffmpeg/"
cp scripts/wma.sh "$RES/licenses/ffmpeg/scripts/"
cp licenses/TagLibSharp*.txt "$RES/licenses/"
cp "$VENDOR"/electron/LICENSE "$RES/licenses/Electron-LICENSE"
cp "$VENDOR"/electron/LICENSES.chromium.html "$RES/licenses/"
cp node_modules/lucide/LICENSE "$RES/licenses/Lucide-LICENSE"
nuget="${NUGET_PACKAGES:-$HOME/.nuget/packages}"
cp "$nuget/managedbass/4.0.2/LICENSE.md" "$RES/licenses/ManagedBass.md"
cp "$nuget/managedbass.mix/4.0.2/LICENSE.md" "$RES/licenses/ManagedBass.Mix.md"
runtime="$(python3 -c 'import json; print(json.load(open(".build/core/PureTuneCore.runtimeconfig.json"))["runtimeOptions"]["includedFrameworks"][0]["version"])')"
cp "$nuget/microsoft.netcore.app.runtime.osx-arm64/$runtime/LICENSE.TXT" "$RES/licenses/Dotnet-LICENSE.txt"
cp "$nuget/microsoft.netcore.app.runtime.osx-arm64/$runtime/THIRD-PARTY-NOTICES.TXT" "$RES/licenses/Dotnet-ThirdParty.txt"
sed 's/Copyright (c) 2026 i-han9/Copyright (c) 2013-2018 Raffael Herrmann/;/^---/,$d' ../LICENSE > "$RES/licenses/QRCoder-LICENSE"
for exe in "$RES/NowPlaying.node" "$RES/core/PureTuneCore" "$RES/core/pt-wma" "$RES/core/"*.dylib; do
  codesign -f -s - "$exe"
done
bash scripts/dmg.sh "${1:-}"
