// The browser tests in parts, for several machines to run them at the same time (ci.yml). They take
// `test` from here and not from Node: with PART=2/4 it runs the second of every four and leaves out the
// others, and without PART it is Node's own.
//
// With LIST, a file, it adds there every test there is, and whether it is of this part:
// `.github/parts.sh` reads those of all the parts.
import { appendFileSync } from 'node:fs'
import { relative } from 'node:path'
import { test as own, type TestFn, type TestOptions } from 'node:test'

export { after, before, describe } from 'node:test'

type Test = (name: string, ...how: [run: TestFn] | [options: TestOptions, run: TestFn]) => void

const { PART, LIST } = process.env
const run = own as Test

function inParts(which: string): Test {
  const [part, parts] = (/^(\d+)\/(\d+)$/.exec(which)?.slice(1) ?? []).map(Number)
  if (!part || !parts || part > parts) throw new Error(`PART is "${which}", and not one such as 2/4`)
  const file = relative('.', process.argv[1]!)
  let count = 0
  return (name, ...how) => {
    const isOurs = count % parts === part - 1
    count += 1
    // With its number, because two can have the same name.
    if (LIST) appendFileSync(LIST, [file, count, JSON.stringify(name), parts, isOurs ? 'run' : 'left'].join('\t') + '\n')
    if (isOurs) run(name, ...how)
  }
}

export const test: Test = PART ? inParts(PART) : run
