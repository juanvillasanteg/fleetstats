// What `orca plugin test` gives the tests, so that they can be run without it: in Node a file, or those
// with some name, because Orca only runs them all; and all of them in Bun, which is what Orca runs the
// plugin in. With the `orca` command on the PATH:
//
//   npm run test:one -- test/cli.test.ts
//   npm run test:one -- --test-name-pattern="a timeout" test/cli.test.ts
//   npm run test:bun
//
// DEP0205 is how the kit loads itself, which Node 26 warns about: test/programs.test.ts would take the
// warning for a program that was refused.
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { orcaResources } from './orca-files.ts'

const KIT = 'app.asar.unpacked/resources/plugins/declarative'
const resources = orcaResources(join(KIT, 'orca-test-register.mjs'))
if (!resources) throw new Error('No `orca` command on the PATH comes with the test kit: install Orca')

type Bun = { plugin(plugin: { name: string; setup(build: { onResolve(where: { filter: RegExp }, to: () => { path: string }): void }): void }): void }
const { Bun: bun } = globalThis as { Bun?: Bun }
// The kit loads itself with what only Node has.
if (bun) bun.plugin({ name: 'orca/testing', setup: (build) => build.onResolve({ filter: /^orca\/testing$/ }, () => ({ path: join(resources, KIT, 'orca-testing.mjs') })) })
else await import(pathToFileURL(join(resources, KIT, 'orca-test-register.mjs')).href)
