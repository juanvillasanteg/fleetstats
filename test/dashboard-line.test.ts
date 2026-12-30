// A host in one line of the overview (dashboard/src/model/line.ts), and what the hosts of one computer share. Every value
// is invented.
import { assert, describe, test } from 'orca/testing'
import { host, KINDS, SCENES, THRESHOLDS, unread, type Kind } from '../dashboard/dev/samples.ts'
import type { MachineView } from '../src/model.ts'
import { cardOf } from '../dashboard/src/model/host.ts'
import { lineOf } from '../dashboard/src/model/line.ts'

const NOW = 1_800_000_000_000
const GB = 1e9
const plain = (text: string): string => text.replaceAll('\u00a0', ' ')
function shown(machine: MachineView, machines: MachineView[] = [machine]) {
  const card = cardOf(machine, { machines, now: NOW, period: 1_800_000, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false })
  return { card, line: lineOf(card) }
}
const at = (kind: Kind, cpu: number, memory: number, over: Partial<Kind> = {}): MachineView => host({ ...kind, cpu: { at: [[0, cpu], [30, cpu]], noise: 0 }, memory: [kind.memory[0], { at: [[0, memory], [30, memory]], noise: 0 }], ...over }, NOW)
const cells = (machine: MachineView, machines?: MachineView[]): string[] => shown(machine, machines).line.cells.map(({ words, red }) => plain(`${words}${red ? ' !' : ''}`))
const said = (machine: MachineView): string[] => shown(machine).line.said.map(({ text, red }) => `${text}${red ? ' !' : ''}`)
const pointed = (machine: MachineView): string[] => shown(machine).line.said.map(({ words }) => plain(words))
const DISK = { ...KINDS.server, disks: undefined }

describe('a host in one line', () => {
  test('has what its GPU, its processor and its memory are at, in that order, each with its figure in words', () => {
    const machine = at(KINDS.gamer, 12, 42)
    const { line } = shown(machine)
    assert.deepEqual(line.cells.map(({ part, value }) => [part, value]).slice(1), [['cpu', '12'], ['memory', '42']])
    assert.deepEqual([line.cells.map(({ name }) => name), line.cells.map(({ short }) => short)], [['GPU', 'CPU', 'Memory'], ['GPU', 'CPU', 'Mem']])
    assert.deepEqual([cells(machine).slice(1), line.said, line.disk, line.battery], [['CPU 12%', 'Memory 42%'], [], null, null])
  })
  test('has no bar for what is not known: no GPU, or one of which there is only what it did', () => {
    assert.deepEqual(cells(at(KINDS.server, 31, 64)), ['CPU 31%', 'Memory 64%'])
    const gamer = at(KINDS.gamer, 12, 42)
    assert.deepEqual(cells({ ...gamer, system: { ...gamer.system!, gpu: null } }), ['CPU 12%', 'Memory 42%'])
    const silent = at(KINDS.basic, 26, 47)
    assert.deepEqual(cells({ ...silent, cpu: { ...silent.cpu, percent: null } }), ['Memory 47%'])
  })
  test('says that a figure is only estimated, or that it is of another thing, as its card does', () => {
    assert.deepEqual(cells(at(KINDS.basic, 26, 47)), ['CPU 26%, estimated', 'Memory 47%'])
    assert.deepEqual(cells(at(KINDS.basicMac, 18, 44))[1], 'Memory 44%, pressure')
  })
  test('and an estimate is marked as one, which the pressure of a Mac is not, nor what is measured', () => {
    const marks = (kind: Kind) => shown(at(kind, 31, 47)).line.cells.map(({ part, value, estimated }) => [part, value, estimated])
    assert.deepEqual([marks(KINDS.basic), marks(KINDS.basicMac), marks(KINDS.server)], [[['cpu', '~31', true], ['memory', '47', false]], [['cpu', '~31', true], ['memory', '47', false]], [['cpu', '31', false], ['memory', '47', false]]])
    assert.equal(shown(at(KINDS.basic, 100, 47)).line.cells[0]!.red, false, 'it is never judged, as on its card')
  })
  test('over a limit only that bar is red, and says why', () => {
    const machine = at(KINDS.server, 31, 96)
    const { line } = shown(machine)
    assert.deepEqual(line.cells.map(({ red }) => red), [false, true])
    assert.match(cells(machine)[1]!, /^Memory 96%\. Memory has been above 95% for at least 30 minutes\. !$/)
    assert.deepEqual(cells(at(KINDS.server, 97, 96)).map((words) => words.endsWith('!')), [true, true])
    assert.match(line.spoken, /^Critical, CPU 31%, Memory 96%\./)
    assert.deepEqual(line.said, [])
  })
})

describe('in the place of its bars', () => {
  const [server, pi, fresh] = ['server', 'small', 'new'].map((id) => SCENES.ssh(NOW).find((machine) => machine.id === id)!)
  test('says in a few words that it is off or on its way, and red only when that is a warning', () => {
    const off = SCENES.sparse(NOW)[2]!
    const lost = { ...off, lost: { since: NOW - 60_000 } } as MachineView
    assert.deepEqual([said(off), said(lost), said({ ...lost, ssh: { problem: 'no-answer', retryAt: null } })], [['Offline'], ['Offline !'], ['No answer !']])
    assert.deepEqual([said(unread(at(KINDS.server, 1, 1), true)), said(unread(at(KINDS.server, 1, 1)))], [['Connecting'], ['Waiting']])
    assert.deepEqual(shown(off).line.cells, [])
    assert.match(pointed(off)[0]!, /^Offline\. Last seen 2 ?h 14 ?m(in)? ago/)
  })
  test('what is wrong with how it is read, which is only a warning when its key has changed', () => {
    assert.deepEqual([said(server!), said(pi!)], [['Its key has changed !'], ['No answer']])
    assert.deepEqual(said(fresh!), ['Connecting'])
  })
  test('since when there is nothing new of it, for nobody to take that for how it is now', () => {
    const machine = at(KINDS.server, 31, 64)
    const old = { ...machine, history: { ...machine.history, t: machine.history.t.map((t) => t - 420_000) } }
    assert.deepEqual([said(old).map(plain), shown(old).line.cells], [['read 7 min ago'], []])
  })
  test('and with that, what is over a limit is said too: no warning of its card is left out', () => {
    const machine = { ...at(KINDS.server, 31, 96), ssh: { problem: 'key-changed', retryAt: null } } as MachineView
    assert.deepEqual(said(machine), ['Its key has changed !', 'Memory 96% !'])
    assert.deepEqual(pointed(machine), ['Its key has changed, so only what Orca tells is shown.', 'Memory 96%. Memory has been above 95% for at least 30 minutes.'], 'each with its own reason, and nothing twice')
  })
})

describe('beside its name', () => {
  test('is how much room is left in a disk that is nearly full, that of the one with the least, and all of them in words', () => {
    const { line, card } = shown(at(DISK, 31, 64, { disk: [991, 1_000], disks: [['/data', 1_985, 2_000], ['/home', 100, 500]] }))
    assert.deepEqual([line.disk!.size, plain(line.disk!.words)], ['9\u00a0GB', 'Disk: 9 GB free, /data: 15 GB free'])
    assert.ok(Math.abs(line.disk!.full - 99.1) < 0.01)
    assert.equal(line.cells.length, 2, 'its bars stay')
    assert.equal(card.facts.find((fact) => fact?.id === 'disk')!.red, true)
    assert.match(plain(line.spoken), /^CPU 31%, Memory 64%, Disk: 9 GB free, \/data: 15 GB free$/)
    assert.equal(shown(at(DISK, 31, 64, { disk: [500, 1_000] })).line.disk, null)
  })
  test('is a battery that is low, as on its card, and no other', () => {
    const laptop = (percent: number): MachineView => at(KINDS.roaming, 7, 38, { battery: [percent, 'discharging', 20] })
    assert.deepEqual([shown(laptop(12)).line.battery?.percent, shown(laptop(47)).line.battery], [12, null])
    assert.match(shown(laptop(12)).line.spoken, /, Battery 12%, on battery$/)
  })
})

describe('what a Windows that is only read through its WSL shows', () => {
  const rtx = 'NVIDIA GeForce RTX 4070 Ti SUPER'
  const pair = (gpu: string | null, theirs: string | null): MachineView[] => {
    const wsl = { ...at({ ...KINDS.wslAlone, gpu: gpu === null ? undefined : { load: { at: [[0, 50], [30, 50]], noise: 0 }, name: gpu, vram: [8, 16] } } as Kind, 9, 38), ssh: { problem: null, retryAt: null, windows: 'its' } }
    const windows = { ...at({ ...KINDS.gamer, id: 'its', name: 'Windows', hostname: 'tower-7', gpu: theirs === null ? undefined : { load: { at: [[0, 50], [30, 50]], noise: 0 }, name: theirs, vram: [8, 16] } } as Kind, 12, 42), ssh: { only: true as const, problem: null, retryAt: null, wsl: wsl.id } }
    return [wsl, windows]
  }
  const parts = (machines: MachineView[]): string[] => machines.map((machine) => shown(machine, machines).card.graphs.map(({ part }) => part).join(' '))
  test('is not the GPU that its WSL gives, whichever of them is open, unless it is another one', () => {
    assert.deepEqual(parts(pair(rtx, rtx.toUpperCase())), ['cpu gpu memory', 'cpu memory'])
    assert.deepEqual(parts(pair(rtx, 'AMD Radeon(TM) Graphics')), ['cpu gpu memory', 'cpu gpu memory'])
    assert.deepEqual(parts(pair(null, rtx)), ['cpu memory', 'cpu gpu memory'])
    assert.deepEqual(cells(pair(rtx, rtx)[1]!, pair(rtx, rtx)), ['CPU 12%', 'Memory 42%'])
  })
  test('and is that GPU while its WSL does not say how busy it is, as on battery, whatever it did before', () => {
    const [wsl, windows] = pair(rtx, rtx) as [MachineView, MachineView]
    const quiet: MachineView = { ...wsl, system: { ...wsl.system!, gpu: null } }
    assert.deepEqual(cells(windows, [quiet, windows]).map((words) => words.split(' ')[0]), ['GPU', 'CPU', 'Memory'])
  })
  test('nor a battery that its WSL has too, which is of the same computer', () => {
    const [wsl, windows] = pair(rtx, rtx) as [MachineView, MachineView]
    const on = (machine: MachineView, percent: number): MachineView => ({ ...machine, system: { ...machine.system!, battery: { present: true, percent, state: 'discharging', source: 'battery', minutesRemaining: null } } }) as MachineView
    const batteries = (machines: MachineView[]) => machines.map((machine) => shown(machine, machines).card.battery?.percent)
    assert.deepEqual(batteries([on(wsl, 61), on(windows, 62)]), [61, undefined])
    assert.deepEqual(batteries([wsl, on(windows, 62)]), [undefined, 62], 'which one that does not say it leaves to the Windows')
  })
  test('and the disk of its WSL is a file of it, so it says how much it has used, as with any other Windows', () => {
    const [wsl, windows] = pair(rtx, rtx) as [MachineView, MachineView]
    const disk = (machines: MachineView[]) => shown(wsl, machines).card.facts.find((fact) => fact?.id === 'disk')
    assert.deepEqual([plain(disk([wsl, windows])!.value), disk([wsl, windows])!.full, plain(disk([wsl])!.value)], ['231 GB used', null, '850 GB free'])
  })
  test('nor the watts of the computer, which its WSL has, and the card of the WSL is as without it', () => {
    const [wsl, windows] = pair(rtx, rtx)
    const [card, its] = [wsl!, windows!].map((machine) => shown(machine, [wsl!, windows!]).card)
    // Only what is said of its disk is another thing.
    assert.deepEqual(card, { ...shown(wsl!).card, tag: card!.tag, facts: card!.facts })
    assert.deepEqual([card!.watts !== null, its!.watts], [true, null])
    assert.deepEqual([card, its].map((one) => plain(one!.graphs[0]!.note).replace(/\d+ W/, 'watts')), ['64 °C · watts', '16 cores'])
    assert.equal(its!.tag, 'Read from build-wsl')
  })
})
