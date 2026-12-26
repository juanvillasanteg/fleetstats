// The invented hosts that the panel is developed with and the pictures show (dashboard/dev/samples.ts): each says
// only what its system tells, and its figures agree with each other.
import { assert, test } from 'orca/testing'
import { host, KINDS, processesFor, SCENES, trafficFor } from '../dashboard/dev/samples.ts'
import { SixHours } from '../dashboard/dev/six-hours.ts'
import type { MachineView } from '../src/model.ts'

/** Noon, wherever this runs. */
const NOON = new Date(2027, 0, 15, 12).getTime()
const machines: MachineView[] = (Object.keys(SCENES) as (keyof typeof SCENES)[]).filter((scene) => scene !== 'full').flatMap((scene) => SCENES[scene](NOON))

test('a host with Linux or macOS does not say what the plugin cannot read there', () => {
  for (const { name, host: { platform, wsl }, system } of machines) {
    if (platform === 'win32' || !system) continue
    // One is there for what the panel does when only one of two is known.
    if (!wsl && name !== KINDS.dozing.name) assert.equal(system.power?.cpuW ?? null, null, `${name}: the watts of its processor`)
    if (platform === 'darwin') assert.deepEqual([system.gpu?.name, system.gpu?.vram, system.power?.gpuW ?? null], [undefined, undefined, null], name)
    else if (!system.gpu?.name?.startsWith('NVIDIA')) assert.deepEqual([system.gpu?.name, system.gpu?.vram, system.power?.gpuW ?? null], [undefined, undefined, null], name)
  }
})

test('today has at least what the graphs say of the last six hours', () => {
  let counted = 0
  for (const machine of machines) {
    const minutes = new SixHours().of(machine).ring.minutes(NOON)
    const days = trafficFor(machine, NOON, minutes)?.days
    if (!days || !minutes) continue
    counted += 1
    const [, received, sent] = days.at(-1)!
    const moved = (figure: 'rx' | 'tx'): number => minutes.mean[figure]!.reduce<number>((sum, rate) => sum + (rate ?? 0) * 60, 0)
    assert.ok(received >= moved('rx') - 1 && sent >= moved('tx') - 1, `${machine.name}: ${received} of ${moved('rx')}, ${sent} of ${moved('tx')}`)
  }
  assert.ok(counted > 5, String(counted))
})

test('the processes take nearly all that the processor does, and no more', () => {
  for (const kind of [KINDS.windows, KINDS.linuxAmd, KINDS.macbook, KINDS.many]) {
    const machine = host(kind, NOON)
    const all = machine.cpu.percent! * machine.host.cores!
    const sum = processesFor(machine, NOON).columns.cpu.reduce<number>((total, cpu) => total + (cpu ?? 0), 0)
    assert.ok(sum > all * 0.8 && sum < all * 1.1, `${kind.name}: ${sum} of ${all}`)
  }
})
