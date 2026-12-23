#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
vendor="${VENDOR:-$PWD/.build/vendor}"
VENDOR="$vendor" bash scripts/wma.sh
# dotnet publish keeps stale files. In synced folders these can even be
# conflict copies of old executables. Start with an empty publish directory.
rm -rf .build/core
dotnet publish bridge -r osx-arm64 -c Release --self-contained true -o .build/core -p:RestoreLockedMode=true
cp "$vendor/pt-wma" .build/core/
for lib in libbass libbassflac libbassmix libbassopus;do
  lipo "$vendor/$lib.dylib" -thin arm64 -output ".build/core/$lib.dylib"
  if [[ "$lib" != libbass ]];then
    install_name_tool -change @rpath/libbass.dylib @loader_path/libbass.dylib ".build/core/$lib.dylib"
  fi
  codesign --force --sign - ".build/core/$lib.dylib"
done
clang -arch arm64 -mmacosx-version-min=13.0 -std=c11 -O2 -dynamiclib -I"$vendor/c" bridge/Output.c bridge/Thumbnail.c \
  -framework CoreFoundation -framework CoreGraphics -framework ImageIO -framework CoreAudio -framework AudioToolbox -L.build/core -lbass \
  -Wl,-install_name,@rpath/libptoutput.dylib -Wl,-rpath,@loader_path -o .build/core/libptoutput.dylib
codesign -f -s - .build/core/libptoutput.dylib
