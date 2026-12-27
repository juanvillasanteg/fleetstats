#!/usr/bin/env bash
# Tries what is published (pack.sh) as Orca will have it: in a folder of its own, with nothing else of
# the repository. Orca validates it and works out its entry for a catalog, and its worker is started
# from there in both of what Orca may run it in. It needs the `orca` command (orca.sh), looks at the last
# commit and publishes nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

tree=$(.github/pack.sh)
commit=$(git -c user.name=FleetStats -c user.email=fleetstats@localhost commit-tree "$tree" -m 'What is published')
folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
git init -q "$folder"
git -C "$folder" fetch -q "$PWD" "$commit"
git -C "$folder" checkout -q FETCH_HEAD

# Without the entry, whose commit is this one and not that of any tag.
orca plugin release-entry "$folder" >/dev/null
node tools/in-orca.ts tools/smoke-published.ts "$folder"
node tools/smoke-published.ts "$folder"
