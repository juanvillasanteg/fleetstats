#!/usr/bin/env bash
# Checks that the version in orca-plugin.json can be the next one published, and prints the text of
# its release, which is its section of CHANGELOG.md. It changes nothing, so it can be run anywhere.
set -euo pipefail
cd "$(dirname "$0")/.."

stop() {
  echo "${GITHUB_ACTIONS:+::error::}$*" >&2
  exit 1
}

version=$(jq -r .version orca-plugin.json)
number='(0|[1-9][0-9]*)'
[[ $version =~ ^$number\.$number\.$number$ ]] || stop "The version in orca-plugin.json is \"$version\", not three numbers such as 1.2.3"

# Orca offers the highest version there is a tag for, with or without the "v". One that jumps too far
# could never be taken back, so only the three that can follow are accepted.
last=$(git ls-remote --tags --refs origin | sed -nE 's|^.*refs/tags/v?([0-9]+\.[0-9]+\.[0-9]+)$|\1|p' | sort -V | tail -n 1)
if [ -n "$last" ]; then
  IFS=. read -r major minor patch <<<"$last"
  case $version in
    "$major.$minor.$((patch + 1))" | "$major.$((minor + 1)).0" | "$((major + 1)).0.0") ;;
    *) stop "After $last comes $major.$minor.$((patch + 1)), $major.$((minor + 1)).0 or $((major + 1)).0.0, and orca-plugin.json has $version" ;;
  esac
fi

first=$(sed -n '/^## /{p;q;}' CHANGELOG.md)
[ "$first" = "## $version" ] || stop "CHANGELOG.md has to start with \"## $version\", and it starts with \"$first\""
text=$(awk '/^## / { sections++; next } sections == 1' CHANGELOG.md)
[[ $text =~ [^[:space:]] ]] || stop "CHANGELOG.md says nothing about $version"
echo "$text"
