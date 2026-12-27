#!/usr/bin/env bash
# Tries what is published (pack.sh) in the oldest Orca that the manifest says it works with, `engines.orca`.
# To validate the manifest is not enough: Orca's own check says that the drawn icon of a panel works from
# 1.4.274 on, and 1.4.274 refuses it. It looks at the last commit and publishes nothing.
#
# When the manifest asks for another, this stops until SHA256 is that of its orca-ide_<version>_amd64.deb,
# which GitHub shows beside it in https://github.com/stablyai/orca/releases.
set -euo pipefail
cd "$(dirname "$0")/.."

SHA256=46fb018af43fa9e47b4a4c9f681a66ecc871d231be896298301cd0e2c2e8d952

stop() { echo "::error::$*"; exit 1; }
# Orca has files in /tmp with the same name for all of one user, and leaves a process running.
[ "${GITHUB_ACTIONS:-}" = true ] || stop "It is only for GitHub Actions, because it could disturb an Orca that is open"
folder=$RUNNER_TEMP/oldest
mkdir -p "$folder/home" "$folder/plugin"

tree=$(.github/pack.sh)
git archive "$tree" | tar -x -C "$folder/plugin"
version=$(jq -r '.engines.orca | ltrimstr(">=")' "$folder/plugin/orca-plugin.json")
grep -qF "It needs Orca $version or newer" "$folder/plugin/README.md" || stop "README.md does not say that it needs Orca $version"
curl -fsSL --retry 3 -o "$folder/orca.deb" "https://github.com/stablyai/orca/releases/download/v$version/orca-ide_${version}_amd64.deb"
sha256sum -c - <<<"$SHA256  $folder/orca.deb" || stop "Put the SHA256 of Orca $version in .github/try-oldest.sh"
dpkg-deb -x "$folder/orca.deb" "$folder/orca"
# With nothing else of the environment: XDG_CONFIG_HOME alone would take its profile out of that folder.
env -i GITHUB_ACTIONS=true PATH="$PATH" HOME="$folder/home" xvfb-run -a node tools/smoke-oldest.ts "$folder/orca/opt/Orca" "$folder/plugin"
