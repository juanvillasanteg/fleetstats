import { assert, test } from 'orca/testing'
import { decodeBeacon, encodeBeacon } from '../src/beacon.ts'
import { cpuNameOf, LSCPU_PATH, lscpuName, readCpuName } from '../src/cpu-name.ts'
import { LocalSampler, realOs } from '../src/sampler.ts'
import { linuxHost, reading } from './fake-hosts.ts'
import { localSample } from './helpers.ts'
import { startedBy } from './started.ts'

/** `lscpu` of a computer with an ARM processor it calls `name`, as versions that indent print it. */
const lscpu = (name: string): string => `Architecture:           aarch64\nCPU(s):                 4\nVendor ID:              ARM\n  BIOS Model name:      Not this one\n  Model name:           ${name}\n    Model:              1\n  Model name:           Another kind of core\n`

test('what is written where a processor has no name is not its name', () => {
  for (const none of ['unknown', ' Unknown ', '-', '(null)', '', undefined, null]) assert.equal(cpuNameOf(none), '')
  assert.equal(cpuNameOf(' Neoverse-N1\n'), 'Neoverse-N1')
  assert.equal(lscpuName(lscpu('Oryon')), 'Oryon')
  assert.equal(lscpuName(lscpu('Oryon').replaceAll(/^ +/gm, '')), 'Oryon')
  for (const none of ['-', '(null)', '']) assert.equal(lscpuName(lscpu(none)), '', 'nor is that of the next line')
  assert.equal(lscpuName('Architecture: aarch64\n'), '')
})

test('a name that is not known is not said, here, by a paired host or over SSH', async () => {
  const sampler = new LocalSampler({ ...realOs, cpus: () => realOs.cpus().map((core) => ({ ...core, model: 'unknown' })) })
  assert.equal(sampler.sample().cpuModel, '')
  sampler.setCpuName('Oryon')
  assert.equal(sampler.sample().cpuModel, 'Oryon')
  const of = (cpuModel: string) => decodeBeacon(encodeBeacon(localSample({ cpuModel }), { run: 'r', seq: 1, intervalMs: 5_000 }))!.cpuModel
  assert.deepEqual([of('unknown'), of('Oryon')], ['', 'Oryon'])
  const { reader } = reading(linuxHost({ up: 1_000 }, { once: '/proc/cpuinfo:  Model name:           -' }).answers)
  assert.match((await reader.read(false)).at(-1)!.line, /"m":""/)
  reader.close()
})

test('lscpu is asked only on Linux, and only for a name Node does not know', async () => {
  const { started } = await startedBy(async () => {
    assert.equal(await readCpuName('linux', 'Neoverse-N1'), 'Neoverse-N1')
    assert.equal(await readCpuName('win32', 'unknown'), '')
    assert.equal(await readCpuName('darwin', undefined), '')
  })
  assert.deepEqual(started, [])
  const asked = await startedBy(async () => assert.equal(await readCpuName('linux', 'unknown'), '', 'one that is not there'))
  assert.deepEqual(asked.started, [{ file: LSCPU_PATH, args: [] }])
})
