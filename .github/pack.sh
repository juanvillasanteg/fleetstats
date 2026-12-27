#!/usr/bin/env bash
# Makes what is published, which is all that Orca installs, and says the name that Git gives it, which
# is that of a tree: FILES, as they are in the last commit, and nothing else. The same commit always
# gives the same one. It is only made in this copy of the repository, and nothing is sent.
#
#   git ls-tree -r "$(.github/pack.sh)"
set -euo pipefail
cd "$(dirname "$0")/.."

# What Orca runs, what its directory shows and what a person may want to read. The worker cannot use
# anything else (test/programs.test.ts), and a link to anything else has to be a whole address
# (try-pack.sh).
FILES=(orca-plugin.json src dashboard/dist media docs README.md CHANGELOG.md LICENSE THIRD_PARTY_NOTICES)

stop() {
  echo "${GITHUB_ACTIONS:+::error::}$*" >&2
  exit 1
}

for file in "${FILES[@]}"; do
  git cat-file -e "HEAD:$file" 2>/dev/null || stop "\"$file\" has to be published, and it is not in the last commit"
done
# Git writes a name with an accent, a quote or a backslash in a way of its own, between quotes, and with it
# release.yml could not say to GitHub what goes in.
odd=$(git -c core.quotePath=true ls-tree -r --name-only HEAD -- "${FILES[@]}" | grep '^"' || true)
[ -z "$odd" ] || stop "What is published needs plainer names than ${odd//$'\n'/ }"

folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
export GIT_INDEX_FILE=$folder/index
git ls-tree -r -z HEAD -- "${FILES[@]}" | git update-index -z --index-info
git write-tree
