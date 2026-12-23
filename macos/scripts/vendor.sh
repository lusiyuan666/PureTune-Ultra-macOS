#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
vendor="${VENDOR:-$PWD/.build/vendor}"
mkdir -p "$vendor"
cd "$vendor"
fetch(){
  if [[ ! -s "$1" ]]; then
    curl -fsSL --retry 3 "$2" -o "$1.partial"
    mv "$1.partial" "$1"
  fi
  echo "$3  $1" | shasum -a 256 -c -
}
electron=electron-v45.7.0-darwin-arm64.zip
fetch "$electron" "https://github.com/electron/electron/releases/download/v45.7.0/$electron" 6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3
if [[ ! -x electron/Electron.app/Contents/MacOS/Electron ]]; then ditto -xk "$electron" electron; fi
fetch headers.tgz 'https://nodejs.org/dist/v22.14.0/node-v22.14.0-headers.tar.gz' 715aedf641a024efdeeccd545ce4acdc4759155e08c32efdfe9069921fcfa86b
tar -zxf headers.tgz node-v22.14.0/include/node
audio(){
  fetch "$1.zip" "https://www.un4seen.com/files/$1.zip" "$2"
  unzip -oq "$1.zip" '*.dylib' '*.txt' '*.h'
}
audio bass24-osx dfadd6238896b02b144b2870655fb9ee2445fc84d5c00f7e1c56faf9343ce59c
audio bassmix24-osx 6dc7e4209b1bf784b825d0ddc2afabbe4047d00d4569965ebe91122079865f0b
audio bassflac24-osx 866f03fa23dfce1036930a8dbec9a3c51028d36f53a1b891689346e2b46275ad
audio bassopus24-osx 8fa038aa1e0f8143ba36078ead4e9dbcf7692b48cdf036f0e1741d7220c3f0f4
