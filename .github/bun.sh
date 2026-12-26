#!/usr/bin/env bash
# Puts Bun on the PATH, for the unit tests (`npm run test:bun`): the same one that is inside the program
# Orca runs plugins in, which has no test runner. It needs what orca.sh gets.
#
# When that release of Orca has another, this stops and says which. Change then BUN and its hashes, the
# sha256 that GitHub shows beside each file of https://github.com/oven-sh/bun/releases.
set -euo pipefail

BUN=1.5.0
case "$RUNNER_OS-$RUNNER_ARCH" in
  Linux-X64) name=bun-linux-x64 sha256=a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e ;;
  Windows-X64) name=bun-windows-x64 sha256=a0d14cdac6a3b97cb232fa0786fd371f2634241067e3e6b7f0ed73dcb3054511 ;;
  macOS-X64) name=bun-darwin-x64 sha256=02fc11bf84ae4fc0ff8b63e744f4e25599a277109e144f65b0e2f491bc9e29d5 ;;
  *) echo "No Bun for $RUNNER_OS $RUNNER_ARCH" >&2; exit 1 ;;
esac

# All that Orca's program has of Bun's command is what says which one it is.
theirs=$(BUN_BE_BUN=1 "$(dirname "$(command -v orca)")/../runtime/bun-aot/orca-runtime" --revision)

cd "$RUNNER_TEMP"
curl -fsSL --retry 3 -o bun.zip "https://github.com/oven-sh/bun/releases/download/bun-v$BUN/$name.zip"
echo "$sha256  bun.zip" | if command -v sha256sum >/dev/null; then sha256sum -c -; else shasum -a 256 -c -; fi
# The Git Bash of GitHub's Windows has no unzip.
if [ "$RUNNER_OS" = Windows ]; then 7z x -y bun.zip >/dev/null; else unzip -q bun.zip; fi
ours=$("$name/bun" --revision)
[ "$ours" = "$theirs" ] || { echo "::error::The tests would run in Bun $ours, and Orca has $theirs: change .github/bun.sh"; exit 1; }
echo "Bun $ours, as in Orca"

folder=$PWD/$name
if [ "$RUNNER_OS" = Windows ]; then folder=$(cygpath -w "$folder"); fi
echo "$folder" >>"$GITHUB_PATH"
