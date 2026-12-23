#!/bin/bash
# Standalone decoder for local ASF/WMA, built from unmodified FFmpeg source.
# This script and the exact original archive are also shipped beside its license.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
script="$root/scripts/$(basename "$0")"
vendor="${VENDOR:-$root/.build/vendor}"
mkdir -p "$vendor"
cd "$vendor"
version=9.1
archive="ffmpeg-$version.tar.xz"
if [[ ! -s "$archive" ]];then
  curl -fsSL --retry 3 "https://ffmpeg.org/releases/$archive" -o "$archive.partial"
  mv "$archive.partial" "$archive"
fi
echo "1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433  $archive" | shasum -a 256 -c -
out="$PWD/pt-wma"
stamp=$(shasum -a 256 "$script" | awk '{print $1}')
if [[ -x "$out" && -f "$out.stamp" && $(cat "$out.stamp") == "$stamp" ]];then
  (cd "$vendor" && shasum -a 256 -c pt-wma.sha256)
  exit 0
fi
build=$(mktemp -d /private/tmp/puretune-wma-XXXXXXXX)
trap 'rm -rf "$build"' EXIT
tar -xf "$archive" -C "$build"
cd "$build/ffmpeg-$version"
export MACOSX_DEPLOYMENT_TARGET=13.0
./configure --arch=arm64 --cc=clang --disable-autodetect --disable-debug --disable-doc \
  --disable-gpl --disable-nonfree --disable-version3 --disable-network --disable-all \
  --enable-ffmpeg --enable-avcodec --enable-avformat --enable-avfilter --enable-swresample \
  --enable-protocol=file --enable-demuxer=asf --enable-muxer=wav \
  --enable-decoder=wmav1,wmav2,wmapro,wmalossless,wmavoice \
  --enable-filter=anull,aresample,aformat --enable-encoder=pcm_f32le
make -j4 ffmpeg
./ffmpeg -L 2>&1 | grep 'Lesser General Public License' >/dev/null
./ffmpeg -hide_banner -decoders | grep 'wmav2' >/dev/null
cp COPYING.LGPLv2.1 "$out-LGPL.txt"
cp ffmpeg "$out"
codesign -f -s - "$out"
cd "$vendor"
shasum -a 256 pt-wma > pt-wma.sha256
echo "$stamp" > "$out.stamp"
