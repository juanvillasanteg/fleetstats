#!/usr/bin/env bash
# Checks how much what is published takes (pack.sh), which is what Orca installs. Its directory holds a
# version that is too large until somebody there looks at it. It does not say from where on: it held
# 0.1.0, with 7.8 MB, and those of others with 5.3 and 5.6. The rest of the repository has no limit,
# because nobody installs it. It changes nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

MOST=5000000 NEAR=4800000

tree=$(.github/pack.sh)
files=$(git ls-tree -r --format='%(objectsize) %(path)' "$tree")
total=$(awk '{ sum += $1 } END { printf "%d", sum }' <<<"$files")
mb() { awk '{ size = $1; sub(/^[0-9]+ /, ""); printf "  %.2f MB  %s\n", size / 1e6, $0 }'; }
largest() {
  echo "What takes the most, by folder:"
  awk '{ size = $1; sub(/^[0-9]+ /, ""); if (!sub(/\/.*/, "/")) $0 = "(the rest)"; sum[$0] += size } END { for (name in sum) print sum[name], name }' <<<"$files" | sort -rn | sed -n 1,5p | mb
  echo "And by file:"
  sort -rn <<<"$files" | sed -n 1,10p | mb
}

says="What is published takes $(mb <<<"$total " | xargs)"
if ((total > MOST)); then
  echo "${GITHUB_ACTIONS:+::error::}$says, and Orca's directory may hold a version of more than 5 MB" >&2
  largest >&2
  exit 1
elif ((total > NEAR)); then
  echo "${GITHUB_ACTIONS:+::warning::}$says, and it cannot be published with more than 5 MB"
  largest
else
  echo "$says, of the 5 MB it can be published with"
fi
