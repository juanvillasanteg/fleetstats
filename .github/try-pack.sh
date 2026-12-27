#!/usr/bin/env bash
# Tries what is published (pack.sh) as Orca will have it: in a folder of its own, with nothing else of
# the repository. Orca validates it and works out its entry for a catalog, and its worker is started
# from there. It needs the `orca` command (orca.sh), looks at the last commit and publishes nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

tree=$(.github/pack.sh)
commit=$(git -c user.name=FleetStats -c user.email=fleetstats@localhost commit-tree "$tree" -m 'What is published')
folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
git init -q "$folder"
git -C "$folder" fetch -q "$PWD" "$commit"
git -C "$folder" checkout -q FETCH_HEAD

orca plugin release-entry "$folder"
node tools/in-orca.ts tools/smoke-published.ts "$folder"
