#!/usr/bin/env bash
# Makes what is published, which is all that Orca installs, and says the name that Git gives it, which
# is that of a tree: FILES, as they are in the last commit, and nothing else. The same commit always
# gives the same one. It is only made in this copy of the repository, and nothing is sent.
#
#   git ls-tree -r "$(.github/pack.sh)"
set -euo pipefail
cd "$(dirname "$0")/.."

# What Orca runs, what its directory shows and what a person may want to read. The worker cannot use
# anything else, and a link to anything else has to be a whole address: try-pack.sh checks both.
FILES=(orca-plugin.json src dashboard/dist media docs README.md CHANGELOG.md LICENSE THIRD_PARTY_NOTICES)

for file in "${FILES[@]}"; do
  git cat-file -e "HEAD:$file" 2>/dev/null && continue
  echo "${GITHUB_ACTIONS:+::error::}\"$file\" has to be published, and it is not in the last commit" >&2
  exit 1
done

folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
export GIT_INDEX_FILE=$folder/index
git ls-tree -r -z HEAD -- "${FILES[@]}" | git update-index -z --index-info
git write-tree
