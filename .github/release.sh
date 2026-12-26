#!/usr/bin/env bash
# Checks that the version in orca-plugin.json can be the next one published, and prints the text of
# its release, which is its section of CHANGELOG.md. It changes nothing, so it can be run anywhere.
# WITHOUT is the machine it was not checked on, if whoever publishes has decided to do without one.
set -euo pipefail
cd "$(dirname "$0")/.."

stop() {
  echo "${GITHUB_ACTIONS:+::error::}$*" >&2
  exit 1
}

unchecked=
case ${WITHOUT:-none} in
  none) ;;
  macos-latest) unchecked='a Mac with Apple silicon' ;;
  macos-26-intel) unchecked='a Mac with an Intel processor' ;;
  windows-11-arm) unchecked='Windows on ARM' ;;
  ubuntu-26.04-arm) unchecked='Linux on ARM' ;;
  *) stop "\"$WITHOUT\" is not a machine that can be left out" ;;
esac

version=$(jq -r .version orca-plugin.json)
number='(0|[1-9][0-9]*)'
[[ $version =~ ^$number\.$number\.$number$ ]] || stop "The version in orca-plugin.json is \"$version\", not three numbers such as 1.2.3"

# Orca offers the highest version there is a tag for, and is not strict about how it is written: this
# reads the same tags. One that jumps too far could never be taken back, so only the three that can
# follow are accepted.
last=$(git ls-remote --tags --refs origin | sed -nE 's|^.*refs/tags/[vV]?([0-9]+\.[0-9]+\.[0-9]+)(\+.*)?$|\1|p' | sort -V | tail -n 1)
next=$version
if [ -n "$last" ]; then
  # Empty until it is known: a sum that fails leaves this block without ending the script.
  next=
  IFS=. read -r major minor patch <<<"$last"
  major=$((10#$major)) minor=$((10#$minor)) patch=$((10#$patch)) # 08 is 8
  next="$major.$minor.$((patch + 1)) $major.$((minor + 1)).0 $((major + 1)).0.0"
fi
[[ " $next " == *" $version "* ]] || stop "After $last can only come ${next// /, }, and orca-plugin.json has $version"

# From the first heading to the next. A "## " inside a block of code is not one.
section=$(awk '
  match($1, /^(```+|~~~+)/) {
    mark = substr($1, 1, RLENGTH)
    if (!fence) fence = mark
    else if (index(mark, fence) == 1 && $0 ~ /^ *[`~]+ *$/) fence = ""
  }
  /^## / && !fence { headings++ }
  headings > 1 { exit }
  headings { print }
  END { exit fence != "" }
' CHANGELOG.md) || stop "A block of code in CHANGELOG.md is never closed"
first=${section%%$'\n'*}
text=${section#"$first"}
[ "$first" = "## $version" ] || stop "CHANGELOG.md has to start with \"## $version\", and it starts with \"$first\""
[[ $text =~ [^[:space:]] ]] || stop "CHANGELOG.md says nothing about $version"

# What this prints is the text of the release, and nothing else.
.github/size.sh >&2

echo "$text"
[ -z "$unchecked" ] || printf '\nThis version was not checked on %s before it was published, because GitHub had none available.\n' "$unchecked"
