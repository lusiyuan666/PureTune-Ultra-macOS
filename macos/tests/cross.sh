#!/bin/bash
# Compile the Windows service regressions against the actual Mac services.
# Keep the test entry point and data outside of the packaged project.
set -euo pipefail
cd "$(dirname "$0")/.."
# Canonicalize macOS's /var alias. The library deliberately rejects symlink ancestors.
export TMPDIR="$(cd "${TMPDIR:-/tmp}" && pwd -P)/"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/pt-cross.XXXXXXXX")"
trap 'rm -rf "$scratch"' EXIT
mkdir -p "$scratch/macos/bridge"
ln -s "$PWD/../CloudLitePlayer" "$scratch/CloudLitePlayer"
cp bridge/*.cs bridge/*.csproj bridge/packages.lock.json tests/ListeningChecks.cs tests/services/*.cs tests/BackgroundChecks.cs tests/CrossChecks.cs tests/MacPlaylistChecks.cs "$scratch/macos/bridge/"
native="$(dirname "${CORE:-$PWD/.build/core/PureTuneCore}")"
cd "$scratch/macos/bridge"
sed -i '' '/^using var core = new Core();/,/^loop.Run();/d' Program.cs
cat > ../entry.txt <<'CS'
loop.BeginInvoke(async () => {
    try { await ServiceChecks.Run(); await BackgroundChecks.Run(); await ListeningChecks.Run(); await CrossChecks.Run(); await Core.CheckMixedLists(); }
    catch (Exception error) { Console.Error.WriteLine(error); Environment.ExitCode = 1; }
    finally { loop.Finish(); }
});
loop.Run();
CS
sed -i '' '/^SynchronizationContext.SetSynchronizationContext(loop);/r ../entry.txt' Program.cs
dotnet build -c Release --nologo -v:q
cp "$native"/lib{bass,bassmix,bassflac,bassopus,ptoutput}.dylib bin/Release/net10.0/
dotnet bin/Release/net10.0/PureTuneCore.dll --data-dir "$scratch/profile"
