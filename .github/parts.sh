#!/usr/bin/env bash
# Checks that every browser test was given to one part and only one (dashboard/dev/parts.ts), from the
# lists that all the parts have left in the folder $1. A part whose job goes well has run what it was
# given, and test/browser-tests.test.ts looks for files that none of them has.
set -euo pipefail

# Each line has a file, the number of a test there, its name, how many parts there are, and whether it is of this one.
cat "$1"/* | awk -F '\t' '
  { test = $1 " " $2 " " $3; seen[test]++; ran[test] += $5 == "run"; parts = $4 }
  END {
    for (test in seen) {
      all++
      wrong = seen[test] != parts ? "In the list of " seen[test] " of " parts : ran[test] != 1 ? "Given to " ran[test] : ""
      if (wrong && ++bad <= 20) print wrong " parts: " test
    }
    if (bad || !all) { print "::error::Not given to one part, of " all + 0 " browser tests: " bad + 0; exit 1 }
    print all " tests, each in one of " parts " parts"
  }'
