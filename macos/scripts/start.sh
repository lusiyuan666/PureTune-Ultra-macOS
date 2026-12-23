#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export VENDOR="${VENDOR:-$PWD/.build/vendor}"
bash scripts/vendor.sh
bash scripts/core.sh
node scripts/icons.cjs
mkdir -p .build/App.iconset
swift scripts/brand.swift
iconutil -c icns .build/App.iconset -o .build/App.icns
clang -arch arm64 -mmacosx-version-min=13.0 -fobjc-arc -O2 -bundle -undefined dynamic_lookup -framework AppKit -framework QuartzCore -framework MediaPlayer -framework CoreGraphics \
  -I"$VENDOR/node-v22.14.0/include/node" bridge/NowPlaying.m -o .build/NowPlaying.node
if [[ "${1:-}" != --build ]];then exec "$VENDOR/electron/Electron.app/Contents/MacOS/Electron" .; fi
