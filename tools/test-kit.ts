// What `orca plugin test` gives the tests, so that Node can run some of them: a file, or those with
// some name. Orca only runs them all. `npm run test:one` loads it, with the `orca` command on the PATH:
//
//   npm run test:one -- test/cli.test.ts
//   npm run test:one -- --test-name-pattern="a timeout" test/cli.test.ts
//
// DEP0205 is how the kit loads itself, which Node 26 warns about: test/programs.test.ts would take the
// warning for a program that was refused.
import { existsSync, realpathSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const commands = process.env.PATH!.split(delimiter).flatMap((dir) => ['orca', 'orca-ide', 'orca.exe'].map((name) => join(dir, name)))
const kit = commands
  .filter((file) => existsSync(file))
  .map((file) => join(dirname(realpathSync(file)), '../app.asar.unpacked/resources/plugins/declarative/orca-test-register.mjs'))
  .find((file) => existsSync(file))
if (!kit) throw new Error('No `orca` command on the PATH comes with the test kit: install Orca')
await import(pathToFileURL(kit).href)
