// What a computer is (src/about.ts) and where each system says it: what is told of it and what is left
// out, that it is read once and nothing waits for it, and that nothing private is asked for on the way.
// Every computer here is invented.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { assert, describe, test } from 'orca/testing'
import { ABOUT_MAX, ABOUT_RETRY_MS, AboutReader, kitOf, makerOf, modelOf, saidOf, type Module, type Read } from '../src/about.ts'
import { DMI_FILES, GREP_PATHS, parseOsRelease, parseUdevMemory, readLinuxAbout, UDEV_DMI_PATH, UDEV_MEMORY_ARGS } from '../src/linux-about.ts'
import { WSL_HOST_TEMP_ARGS } from '../src/linux-system.ts'
import { MAC_MODULE_KEYS, MAC_MODULES_SCRIPT, MAC_NAME_SCRIPT, modelOfId, parseMacIs, parseMacMemory, parseMacModules, readMacAbout } from '../src/mac-about.ts'
import type { ExecFile } from '../src/mac-memory.ts'
import { LocalSampler, type CpuInfo } from '../src/sampler.ts'
import { parseWindowsAbout, readWindowsAbout, WIN_ABOUT_SCRIPT } from '../src/win-about.ts'
import { flush, inOsascript, inStoppedTime } from './helpers.ts'
import { INTEL_MAC, intelMacHost, LINUX, LINUX_MODULES, linuxHost, MAC, MAC_MEMORY, macHost, macModules, pieceOf, reading, udevDevice, WINDOWS_PC, WSL } from './fake-hosts.ts'
import { decodeBeacon } from '../src/beacon.ts'

const GIB = 2 ** 30
const module = (more: Partial<Module> = {}): Module => ({ place: null, bytes: 16 * GIB, type: 'DDR4', rated: 3_200, running: 3_200, maker: 'Example', part: 'AB16G32S22', fixed: false, ...more })

describe('what is worth telling', () => {
  test('is not what makers leave filled in for nobody', () => {
    const fillers = ['', '   ', 'To be filled by O.E.M.', 'To Be Filled By O.E.M', 'System Product Name', 'SystemProductName', 'System manufacturer', 'System Version', 'Default string', 'Default string-CF-WCP', 'Undefined', 'Unknown', 'Unknown-[0x8501]', 'Not Specified', 'Not Available', 'NO DIMM', 'N/A', 'None', 'null', 'O.E.M.', 'OEM', 'INVALID', 'Empty', 'Type1ProductConfigId', 'All Series', 'Super Server', 'Base Board Product Name', 'Manufacturer00', 'ModulePartNumber00', 'Array1_PartNumber0', 'PartNum0', '0', '00000000', '0x0000', 'FFFFFFFF', '.....', '- -', '123456789', '<OUT OF SPEC>', '<BAD INDEX>']
    assert.deepEqual(fillers.filter((text) => saidOf(text, 64) !== null), [])
    const names = ['X', 'Laptop 13', 'OptiPlex 7080', '4100ES', 'DX4860', 'Default Industries D1', 'Otherworld M2', 'NUC8i7BEH', '联想 小新', 'System76 Lemur']
    assert.deepEqual(names.map((text) => saidOf(text, 64)), names)
    assert.deepEqual([undefined, null, 7, {}].map((value) => saidOf(value, 64)), [null, null, null, null])
  })

  test('fits in a line and in its room, whatever it is made of', () => {
    assert.equal(saidOf('  Laptop\n\u0000 13 \u202e ', 64), 'Laptop 13 \ufffd')
    assert.equal(saidOf('x'.repeat(5_000) + 'y', 20), null, 'one letter over and over')
    assert.equal(saidOf('xy'.repeat(5_000), 20)!.length, 20)
  })

  test('of a maker is its name and not its company', () => {
    const names = { 'Dell Inc.': 'Dell', LENOVO: 'Lenovo', 'Hewlett-Packard': 'HP', 'ASUSTeK COMPUTER INC.': 'ASUS', 'Micro-Star International Co., Ltd.': 'MSI', 'Gigabyte Technology Co., Ltd.': 'Gigabyte', 'Microsoft Corporation': 'Microsoft', 'Kingston Technology': 'Kingston', 'Micron Technology, Inc.': 'Micron', 'G Skill Intl': 'G.Skill', Example: 'Example' }
    assert.deepEqual(Object.keys(names).map(makerOf), Object.values(names))
    // Its number, where the firmware does not know the name.
    assert.deepEqual(['80CE000080CE', '0x802C', '04CB', 'Unknown', '0000'].map(makerOf), [null, null, null, null, null])
  })
})

describe('which computer it is', () => {
  test('has the maker before it, once', () => {
    assert.deepEqual(modelOf({ maker: 'Example Inc.', product: 'Laptop 13' }), { model: 'Example Laptop 13' })
    assert.deepEqual(modelOf({ maker: 'HP', product: 'HP EliteBook 840 G8 Notebook PC' }), { model: 'HP EliteBook 840 G8 Notebook PC' })
    assert.deepEqual(modelOf({ maker: 'To be filled by O.E.M.', product: 'Mini 5' }), { model: 'Mini 5' })
    assert.deepEqual(modelOf({ maker: 'LENOVO', product: '21AHCTO1WW', version: 'ThinkPad T14 Gen 3', board: '21AHCTO1WW' }), { model: 'Lenovo ThinkPad T14 Gen 3' })
    assert.equal(modelOf({ maker: 'Example', product: 'x y '.repeat(200) }).model!.length <= ABOUT_MAX.model, true)
  })

  test('is its board, and is said to be, when it was built from parts', () => {
    const board = { boardMaker: 'ASUSTeK COMPUTER INC.', board: 'ROG STRIX B650E-F GAMING WIFI' }
    assert.deepEqual(modelOf({ maker: 'System manufacturer', product: 'System Product Name', enclosure: '3\n', ...board }), { model: 'ASUS ROG STRIX B650E-F GAMING WIFI', board: true })
    assert.deepEqual(modelOf({ maker: 'ASUS', product: 'ASUS', enclosure: 3, ...board }), { model: 'ASUS ROG STRIX B650E-F GAMING WIFI', board: true })
    // The board's own name, or its number, in the place of the computer's.
    const gigabyte = { maker: 'Gigabyte Technology Co., Ltd.', product: 'B650 AORUS ELITE AX', boardMaker: 'Gigabyte Technology Co., Ltd.', board: 'B650 AORUS ELITE AX' }
    assert.deepEqual(modelOf({ ...gigabyte, enclosure: 3 }), { model: 'Gigabyte B650 AORUS ELITE AX', board: true })
    assert.deepEqual(modelOf({ maker: 'Micro-Star International Co., Ltd.', product: 'MS-7D75', boardMaker: 'Micro-Star International Co., Ltd.', board: 'MAG B650 TOMAHAWK WIFI (MS-7D75)', enclosure: 3 }), { model: 'MSI MAG B650 TOMAHAWK WIFI (MS-7D75)', board: true })
    // A laptop can be called as its board too, and so are a virtual machine and a tablet of Microsoft's.
    assert.deepEqual(modelOf({ ...gigabyte, enclosure: 10 }), { model: 'Gigabyte B650 AORUS ELITE AX' })
    assert.deepEqual(modelOf({ maker: 'Microsoft Corporation', product: 'Virtual Machine', boardMaker: 'Microsoft Corporation', board: 'Virtual Machine', enclosure: 3 }), { model: 'Microsoft Virtual Machine' })
  })

  test('is not told when nothing says it', () => {
    assert.deepEqual(modelOf({}), {})
    assert.deepEqual(modelOf({ maker: 'Default string', product: 'Default string', boardMaker: 'Default string', board: 'Default string', enclosure: 3 }), {})
  })
})

describe('the memory', () => {
  test('puts the same modules together, each in its place, and counts the free ones', () => {
    const alike = { bytes: 16 * GIB, type: 'DDR4', speed: 3_200, maker: 'Example', part: 'AB16G32S22' }
    assert.deepEqual(kitOf(4, [module({ place: 3 }), module({ place: 1 })]), { slots: 4, kinds: [{ at: [1, 3], ...alike }] })
    assert.deepEqual(kitOf(4, [module({ place: 0 }), module({ place: 1, part: 'CD16G32' }), module({ place: 2 }), module({ place: 3, bytes: 0 })]), { slots: 4, kinds: [{ at: [0, 2], ...alike }, { at: [1], ...alike, part: 'CD16G32' }] })
    // It does not say where they are, or says it wrong; nor how many places there are, or fewer than modules.
    for (const place of [null, 9]) assert.deepEqual(kitOf(4, [module({ place }), module({ place })])!.kinds[0]!.at, [0, 1])
    for (const places of [null, 0, 1, 5_000]) assert.equal(kitOf(places, [module(), module()])!.slots, null)
  })

  test('says what it runs at, and the most it can when that is more', () => {
    const speeds = (rated: number | null, running: number | null, type: string | null = 'DDR4') => {
      const { speed, top } = kitOf(null, [module({ rated, running, type })])!.kinds[0]!
      return [speed, top]
    }
    assert.deepEqual(speeds(6_000, 4_800), [4_800, 6_000])
    assert.deepEqual([speeds(3_200, 3_200), speeds(4_800, 6_000), speeds(null, 3_200)], [[3_200, undefined], [6_000, undefined], [3_200, undefined]])
    assert.deepEqual([speeds(3_200, 0), speeds(null, null), speeds(65_535, -1)], [[undefined, 3_200], [undefined, undefined], [undefined, undefined]])
    // Half of the most is what some run at, with nobody to have set them up.
    assert.deepEqual([speeds(4_266, 2_133), speeds(3_200, 1_600), speeds(6_400, 3_200, 'DDR5'), speeds(4_267, 2_133, 'LPDDR4'), speeds(1_600, 800, null)], [[2_133, 4_266], [1_600, 3_200], [3_200, 6_400], [2_133, 4_267], [800, 1_600]])
    // Less than its type can run at is its clock, which is half of its transfers.
    assert.deepEqual([speeds(2_400, 1_200), speeds(1_333, 667, 'DDR3'), speeds(5_600, 2_800, 'DDR5'), speeds(3_200, 1_333), speeds(null, 1_200), speeds(1_200, 1_200)], [[2_400, undefined], [1_333, undefined], [5_600, undefined], [2_666, 3_200], [2_400, undefined], [2_400, undefined]])
  })

  test('that is built in has no slot, however many chips it is in', () => {
    const chips = Array.from({ length: 4 }, (_, place) => module({ place, bytes: 4 * GIB, type: 'LPDDR5', fixed: true }))
    const kit = kitOf(4, chips)!
    assert.deepEqual([kit.slots, kit.kinds.length, kit.kinds[0]!.at.length, kit.kinds[0]!.fixed], [0, 1, 4, true])
    // Some of it, and a slot beside it that is free or not.
    assert.deepEqual(kitOf(2, [module({ place: 0, fixed: true })])!.slots, 1)
    const mixed = kitOf(3, [module({ place: 0, fixed: true }), module({ place: 2 })])!
    assert.deepEqual([mixed.slots, mixed.kinds.map(({ at, fixed }) => [at, fixed])], [2, [[[1], undefined], [[0], true]]])
  })

  test('of a virtual machine is no module that anybody could buy', () => {
    const none = { type: 'RAM', part: 'Not Specified', maker: 'QEMU', rated: null, running: null }
    assert.equal(kitOf(1, [module({ place: 0, ...none })]), null)
    assert.equal(kitOf(2, []), null)
    // VMware gives a part, among many places.
    for (const type of ['DRAM', 'RAM']) assert.equal(kitOf(64, [module({ place: 0, ...none, type, maker: 'VMware Virtual RAM', part: 'VMW-16384MB' })]), null, type)
    assert.deepEqual(kitOf(1, [module({ place: 0, ...none, type: null, maker: 'Example', part: 'AB16G' })])!.kinds, [{ at: [0], bytes: 16 * GIB, maker: 'Example', part: 'AB16G' }], 'one of an old computer may not know its type')
    // Or so many kinds that it is no memory of anybody's.
    assert.equal(kitOf(null, Array.from({ length: 9 }, (_, i) => module({ part: `PART-${i}-X` }))), null)
  })
})

describe('Windows', () => {
  const answer = (more: object = {}): string => JSON.stringify({ x: 0, s: 'Microsoft Windows 11 Pro', v: '24H2', f: { maker: 'Example Inc.', product: 'Example Book 14', enclosure: 10, boardMaker: 'Example Inc.', board: '0ABC12' }, n: 2, m: [{ t: 'Physical Memory 0', l: 'DIMM A', b: 16 * GIB, k: 26, s: 3_200, r: 3_200, m: 'Example', p: 'AB16G32S22      ' }], ...more })

  test('says what it is, its model and its modules', () => {
    assert.deepEqual(parseWindowsAbout(answer()), { whole: true, about: { system: 'Windows 11 Pro 24H2', model: 'Example Book 14', memory: { slots: 2, kinds: [{ at: [0], bytes: 16 * GIB, type: 'DDR4', speed: 3_200, maker: 'Example', part: 'AB16G32S22' }] } } })
  })

  test('goes without the name of its maker, whatever letters that has', () => {
    assert.deepEqual(['Microsoft Windows 11 Home', 'Майкрософт Windows 10 Pro', 'Windows Server 2025 Standard'].map((s) => parseWindowsAbout(answer({ s, v: null }))!.about.system), ['Windows 11 Home', 'Windows 10 Pro', 'Windows Server 2025 Standard'])
  })

  test('says what it can when a part could not be read, and that there is more', () => {
    assert.deepEqual(parseWindowsAbout(answer({ x: 2, m: undefined, n: undefined, s: undefined, v: undefined })), { whole: false, about: { model: 'Example Book 14' } })
    assert.deepEqual(parseWindowsAbout(answer({ v: 'not one', f: null, m: [null, 7, { b: 'x' }] })), { whole: true, about: { system: 'Windows 11 Pro' } })
    for (const text of ['', 'null', '[]', '{}', 'At line:1 char:1', undefined]) assert.equal(parseWindowsAbout(text), null)
  })

  test('has no modules in a virtual machine, whatever that calls them', () => {
    for (const k of [3, 7]) assert.equal(parseWindowsAbout(answer({ n: 64, m: [{ t: 'Physical Memory 0', l: 'RAM slot #0', b: 16 * GIB, k, m: 'VMware Virtual RAM', p: 'VMW-16384MB' }] }))!.about.memory, undefined)
  })

  test('tells what is soldered by its type or by its place, and the kinds it has a number for', () => {
    const kinds = (row: object) => parseWindowsAbout(answer({ m: [{ t: 'Physical Memory 0', b: GIB, p: 'AB1', ...row }] }))!.about.memory!.kinds[0]!
    assert.deepEqual([kinds({ k: 35 }).type, kinds({ k: 35 }).fixed], ['LPDDR5', true])
    assert.deepEqual([kinds({ k: 26, l: 'Motherboard' }).fixed, kinds({ k: 26, l: 'ChannelA-DIMM0' }).fixed], [true, undefined])
    assert.deepEqual([24, 26, 34, 0, 2].map((k) => kinds({ k }).type), ['DDR3', 'DDR4', 'DDR5', undefined, undefined])
  })

  test('is asked for each thing by its name, and for no other: there is a serial number and a UUID beside them', async () => {
    const queries = [...WIN_ABOUT_SCRIPT.matchAll(/Get-CimInstance -ClassName (\w+)([^)|]*)/g)]
    assert.deepEqual(queries.map(([, name]) => name), ['Win32_PhysicalMemory', 'Win32_PhysicalMemoryArray', 'Win32_OperatingSystem'])
    for (const [, name, rest] of queries) assert.match(rest!, /^ -Property \w+(, \w+)* -OperationTimeoutSec \d+( -ErrorAction Stop)?$/, name)
    assert.ok(!/serial|uuid|identifying|asset|username|owner|GetValueNames|Get-ItemProperty/i.test(WIN_ABOUT_SCRIPT))
    // As src/win-host.ts explains.
    assert.ok(!/["`]|\$input\b/.test(WIN_ABOUT_SCRIPT))
    const asked: unknown[] = []
    await readWindowsAbout({ PATH: 'C:\\x' }, async (file, _args, { env }) => (asked.push(file, env), { error: null, stdout: answer() }))
    assert.deepEqual(asked, ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', { PATH: 'C:\\x', SystemRoot: 'C:\\Windows' }])
  })
})

describe('Linux', () => {
  const files = (all: Record<string, string>, asked: string[] = []) => async (file: string) => (asked.push(file), all[file] ?? null)
  const dmi = (all: Partial<Record<keyof typeof DMI_FILES, string>>) => Object.fromEntries(Object.entries(all).map(([key, text]) => [`/sys/class/dmi/id/${DMI_FILES[key as keyof typeof DMI_FILES]}`, `${text}\n`]))
  const release = { '/etc/os-release': 'NAME="Example"\nPRETTY_NAME="Example Linux 12 (test)"\nID=example\n', '/proc/sys/kernel/osrelease': '6.1.0-test\n' }

  test('is called as it calls itself', () => {
    assert.deepEqual(['PRETTY_NAME="Example Linux 12"', "PRETTY_NAME='Example Linux'", 'PRETTY_NAME=Example', 'A=1\nPRETTY_NAME="The \\"Big\\" One"\n', 'NAME=x', '', null].map(parseOsRelease), ['Example Linux 12', 'Example Linux', 'Example', 'The "Big" One', null, null, null])
  })

  test('says its model and its memory, and reads no file with anything private', async () => {
    const asked: string[] = []
    const { about, whole } = await readLinuxAbout({ readFile: files({ ...release, ...dmi({ maker: 'Example Inc.', product: 'Laptop 13', enclosure: '10' }) }, asked), memory: async () => LINUX_MODULES })
    assert.deepEqual({ about, whole }, { whole: true, about: { system: 'Example Linux 12 (test)', model: 'Example Laptop 13', memory: { slots: 2, kinds: [{ at: [0, 1], bytes: 16 * GIB, type: 'DDR5', speed: 4_800, top: 5_600, maker: 'Example', part: 'AB16G56S46' }] } } })
    assert.deepEqual(asked.filter((file) => /serial|uuid|asset|udev|machine-id/.test(file)), [])
  })

  test('says no memory on an ARM board, which has its name elsewhere', async () => {
    const arm = await readLinuxAbout({ readFile: files({ '/usr/lib/os-release': release['/etc/os-release'], '/proc/device-tree/model': 'Example Pi 5 Model B Rev 1.0\u0000' }), memory: async () => null })
    assert.deepEqual(arm.about, { system: 'Example Linux 12 (test)', model: 'Example Pi 5 Model B Rev 1.0' })
    assert.deepEqual(await readLinuxAbout({ readFile: files({}), memory: async () => null }), { about: {}, whole: false })
  })

  describe('in WSL', () => {
    const wsl = { ...release, '/proc/sys/kernel/osrelease': '6.6.0-microsoft-standard-WSL2' }
    const windows = { model: 'Example X670 CREATOR ÑÜ 9', board: true, memory: { slots: 4, kinds: [{ at: [1, 3], bytes: 32 * GIB, type: 'DDR5', speed: 4_800, top: 6_000, maker: 'Example', part: 'AB32G60C36' }] } }

    test('says apart which computer its Windows is on and what memory that has, asked in pieces', async () => {
      const asked: string[] = []
      const askWindows = async (question = 'temp') => (asked.push(question), pieceOf(question))
      const told: unknown[] = []
      const read = await readLinuxAbout({ readFile: files(wsl), askWindows, tell: (about) => told.push(about), memory: async () => assert.fail('nor is it looked for') })
      assert.deepEqual(read, { whole: true, about: { system: 'Example Linux 12 (test)', windows } })
      assert.deepEqual(told, [{ system: 'Example Linux 12 (test)' }], 'its own is said before')
      assert.ok(asked.length > 1)
      assert.deepEqual(asked, asked.map((_, i) => `about ${i}`))
    })

    test('says its system alone where Windows does not answer, and asks again a few times', async () => {
      const [first, second] = [pieceOf('about 0'), pieceOf('about 1')]
      const ways: Record<string, (string | null)[]> = {
        'no PowerShell': [null], 'it ended in the middle': [first, null], 'it could not': ['about 0\r'], 'another question': ['cpu 61 energy 100000 5000\r'],
        'another number of pieces': [first, second.replace(/^about \d/, 'about 9')], 'not base64': ['about 1 {}\r'], 'not what was asked': [`about 1 ${Buffer.from('{"y":1}').toString('base64')}\r`]
      }
      for (const [how, answers] of Object.entries(ways)) {
        const read = await readLinuxAbout({ readFile: files(wsl), askWindows: async (question = 'temp') => answers[Number(question.split(' ')[1])] ?? null })
        assert.deepEqual(read, { whole: false, about: { system: 'Example Linux 12 (test)' } }, how)
      }
      // Where Windows can say one of the two, that is said, and the other asked for again.
      const half = await readLinuxAbout({ readFile: files(wsl), askWindows: async (question = 'temp') => pieceOf(question, { ...WINDOWS_PC, x: 1, m: undefined, n: undefined }) })
      assert.deepEqual(half, { whole: false, about: { system: 'Example Linux 12 (test)', windows: { model: windows.model, board: true } } })
      // On a virtual machine there is nothing to say of it, and nothing to wait for.
      const virtual = await readLinuxAbout({ readFile: files(wsl), askWindows: async (question = 'temp') => pieceOf(question, { x: 0, f: {}, n: 1, m: [] }) })
      assert.deepEqual(virtual, { whole: true, about: { system: 'Example Linux 12 (test)' } })
    })

    test('and no other Linux asks any Windows', async () => {
      const { about } = await readLinuxAbout({ readFile: files({ ...release, ...dmi({ product: 'Laptop 13' }) }), askWindows: async () => assert.fail('it has none'), memory: async () => null })
      assert.deepEqual(about, { system: 'Example Linux 12 (test)', model: 'Laptop 13' })
    })

    test('the PowerShell it asks is given each thing by its name too, in one line and with no double quote', () => {
      const script = WSL_HOST_TEMP_ARGS.at(-1)!
      assert.ok(!/["\n]/.test(script))
      assert.ok(!/serial|uuid|identifying|asset|username|owner/i.test(script))
    })
  })

  test('has the free slots of its memory, and none of it when the list was cut short', () => {
    const kit = parseUdevMemory([...udevDevice(1), 'E:MEMORY_DEVICE_0_TYPE=Unknown', ...udevDevice(3), 'E:MEMORY_ARRAY_NUM_DEVICES=4'].join('\n'))!
    assert.deepEqual([kit.slots, kit.kinds.map(({ at }) => at)], [4, [[1, 3]]])
    assert.equal(parseUdevMemory(udevDevice(0).join('\n')), null)
    assert.deepEqual([parseUdevMemory(''), parseUdevMemory(null)], [null, null])
    assert.equal(parseUdevMemory([...udevDevice(0, { TYPE: 'DRAM', MANUFACTURER: 'VMware Virtual RAM', PART_NUMBER: 'VMW-16384MB' }), 'E:MEMORY_ARRAY_NUM_DEVICES=64'].join('\n')), null)
    const soldered = parseUdevMemory([...udevDevice(0, { FORM_FACTOR: 'Row Of Chips', TYPE: 'DDR4' }), 'E:MEMORY_ARRAY_NUM_DEVICES=1'].join('\n'))!
    assert.deepEqual([soldered.slots, soldered.kinds[0]!.fixed], [0, true])
  })

  const grep = GREP_PATHS.find((file) => existsSync(file))
  if (grep) test('takes the lines it wants out of a file with the serial number of each module, with the real `grep`', () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-udev-'))
    try {
      const secret = ['E:MEMORY_DEVICE_0_SERIAL_NUMBER=SECRET1', 'E:MEMORY_DEVICE_0_ASSET_TAG=SECRET2', 'E:MEMORY_DEVICE_0_BANK_LOCATOR=SECRET3', 'E:ID_SERIAL=SECRET4', 'I:123', 'G:systemd']
      writeFileSync(path.join(folder, 'udev'), [...secret, ...LINUX_MODULES.split('\n')].join('\n'))
      const said = execFileSync(grep, UDEV_MEMORY_ARGS.map((arg) => (arg === UDEV_DMI_PATH ? path.join(folder, 'udev') : arg)), { encoding: 'utf8' })
      assert.equal(said.trim(), LINUX_MODULES)
    } finally {
      rmSync(folder, { recursive: true })
    }
  })

  test('tries the other place where `grep` can be, and does without where there is none', async () => {
    const tried: string[] = []
    const exec = (where: string | null): ExecFile => async (file) => (tried.push(file), file === where ? { error: null, stdout: LINUX_MODULES } : { error: Object.assign(new Error('no'), { code: 'ENOENT' }), stdout: '' })
    assert.ok((await readLinuxAbout({ readFile: files(release), exec: exec('/bin/grep') })).about.memory)
    assert.equal((await readLinuxAbout({ readFile: files(release), exec: exec(null) })).about.memory, undefined)
    assert.deepEqual(tried, [...GREP_PATHS, ...GREP_PATHS])
  })
})

describe('a Mac', () => {
  const says = (all: Record<string, string>, asked: string[] = []): ExecFile => async (file, args) => {
    const key = Object.keys(all).find((start) => `${file} ${args.join(' ')}`.includes(start))
    asked.push([file, ...args].join(' '))
    return key === undefined ? { error: new Error('no'), stdout: '' } : { error: null, stdout: all[key]! }
  }
  const memory = MAC_MEMORY.replace('"Example"', '"Hynix"')

  test('with an Apple chip says the name it is sold by, and the memory in its chip', async () => {
    assert.deepEqual(await readMacAbout({ exec: says({ 'kern.osproductversion': `27.2\nMac14,2\n${24 * GIB}\n`, osascript: 'MacBook Air (13-inch, M2, 2022)\u0000\n', SPMemoryDataType: memory }), apple: true }), {
      whole: true, about: { system: 'macOS 27.2', model: 'MacBook Air (13-inch, M2, 2022)', memory: { slots: 0, kinds: [{ at: [0], bytes: 24 * GIB, type: 'LPDDR5', maker: 'SK hynix', fixed: true }] } }
    })
    // A virtual one, whose firmware does not say it.
    assert.equal((await readMacAbout({ exec: says({ 'kern.osproductversion': '27.2\nVirtualMac2,1\n', osascript: '\n', SPMemoryDataType: memory }), apple: true })).about.model, 'VirtualMac2,1')
  })

  test('with an Intel one says its modules, and is not asked for a name it does not have', async () => {
    const asked: string[] = []
    const { about, whole } = await readMacAbout({ exec: says({ 'kern.osproductversion': `15.7.1\niMac99,1\n${32 * GIB}\n`, osascript: macModules() }, asked), apple: false })
    assert.deepEqual([about, whole], [{ system: 'macOS 15.7.1', model: 'iMac 99,1', memory: { slots: null, kinds: [{ at: [0, 1], bytes: 16 * GIB, type: 'DDR4', speed: 2_400, maker: 'Example', part: 'AB16G24S17' }] } }, true])
    assert.deepEqual(asked, ['/usr/sbin/sysctl -n kern.osproductversion hw.model hw.memsize', `/usr/bin/osascript -l JavaScript -e ${MAC_MODULES_SCRIPT}`], 'nor is system_profiler, which would say their serial numbers')
    // It has not answered, or has nothing to say, as a virtual one.
    assert.deepEqual(await readMacAbout({ exec: says({ 'kern.osproductversion': 'iMac99,1\n' }), apple: false }), { about: { model: 'iMac 99,1' }, whole: false })
    assert.deepEqual(await readMacAbout({ exec: says({ 'kern.osproductversion': 'iMac99,1\n', osascript: '{}\n' }), apple: false }), { about: { model: 'iMac 99,1' }, whole: true })
    // Should the other ever say them, none of it is taken.
    const slots = { _name: 'global_name', _items: [{ _name: 'BANK 0/ChannelA-DIMM0', dimm_size: '8 GB', dimm_type: 'DDR4', dimm_serial_number: '0x1234' }], dimm_type: 'DDR4' }
    assert.equal(parseMacMemory(JSON.stringify({ SPMemoryDataType: [slots] }), 8 * GIB), null)
    for (const text of ['', null, '[]', '{"SPMemoryDataType":{}}', '{"SPMemoryDataType":[]}', '{"SPMemoryDataType":[null]}', memory.slice(0, 40)]) assert.equal(parseMacMemory(text, 8 * GIB), null)
    assert.equal(parseMacMemory(memory, null), null)
  })

  test('with an Intel one has slots when one of them is empty, and else nobody knows', () => {
    const kind = { bytes: 8 * GIB, type: 'DDR3', speed: 1_600, maker: 'Example', part: 'AB8G16S11' }
    const modules = (sizes: number[], over: Parameters<typeof macModules>[1] = {}, all = sizes.reduce((sum, size) => sum + size, 0)) => parseMacModules(macModules(sizes, { type: 'DDR3', speed: '1600 MHz', part: 'AB8G16S11', ...over }), all)
    assert.deepEqual(modules([8 * GIB, 0, 8 * GIB, 0]), { slots: 4, kinds: [{ at: [0, 2], ...kind }] })
    assert.deepEqual(modules([0, 8 * GIB]), { slots: 2, kinds: [{ at: [1], ...kind }] })
    assert.deepEqual(modules([8 * GIB, 8 * GIB]), { slots: null, kinds: [{ at: [0, 1], ...kind }] }, 'full slots and soldered memory look the same')
    assert.deepEqual(modules([4 * GIB, 4 * GIB], { type: 'LPDDR3' })?.slots, 0, 'this kind is always soldered')
    assert.equal(modules([0, 0]), null)
    // The number for "32 GB or more", in as many bits as there were for it.
    const big = 32 * GIB - 2 ** 20
    assert.deepEqual(modules([big, big, 0, 0], {}, 64 * GIB)?.kinds[0]?.bytes, 32 * GIB)
    assert.equal(modules([big, 0], {}, 64 * GIB), null, 'which of the two it is, only all the memory says')
    assert.equal(modules([big, 0], {}, null!), null)
  })

  test('with an Intel one leaves out what is missing, says nothing, or is not one for each module', () => {
    const [one, two] = [16 * GIB, 8 * GIB]
    const read = (lists: Record<string, string[] | null>) => parseMacModules(macModules([one, two], {}, lists), one + two)
    const all = { type: 'DDR4', speed: 2_400, maker: 'Example', part: 'AB16G24S17' }
    assert.deepEqual(read({}), { slots: null, kinds: [{ at: [0], bytes: one, ...all }, { at: [1], bytes: two, ...all }] })
    const { speed: _speed, maker: _maker, ...some } = all
    assert.deepEqual(read({ 'dimm-speeds': null, 'dimm-manufacturer': null }), { slots: null, kinds: [{ at: [0], bytes: one, ...some }, { at: [1], bytes: two, ...some }] })
    // Whose it is, of fewer or more than there are, is not known.
    assert.deepEqual(read({ 'dimm-speeds': ['2400 MHz'], 'dimm-manufacturer': ['Example', '', 'Other'] }), read({ 'dimm-speeds': null, 'dimm-manufacturer': null }))
    assert.deepEqual(read({ 'dimm-speeds': ['0 MHz', 'Unknown'], 'dimm-manufacturer': ['0x80CE', '0x802C'] }), read({ 'dimm-speeds': null, 'dimm-manufacturer': null }))
    // On the older ones the part is in hexadecimal, with its spaces.
    const hex = (text: string) => `0x${Buffer.from(text).toString('hex').toUpperCase()}`
    assert.deepEqual(read({ 'dimm-part-number': [hex('AB16G24S17  '), hex('\u0001\u0002AB')] })?.kinds.map(({ part }) => part), ['AB16G24S17', undefined])
    for (const reg of [[], null]) assert.equal(read({ reg }), null, 'nothing without how many there are')
    // A virtual one's are none that anybody could buy.
    assert.equal(read({ 'dimm-types': ['DRAM', 'DRAM'] }), null)
    for (const text of [null, '', '{}', '[]', 'execution error', '{"reg":7}', '{"reg":"AAAA"}']) assert.equal(parseMacModules(text, one), null, String(text))
  })

  test('is told by what it answers, and by its identifier when that says what it is', () => {
    assert.deepEqual([parseMacIs('15.7.1\niMac20,1\n17179869184\n'), parseMacIs('iMac20,1\n'), parseMacIs(null)], [{ version: '15.7.1', id: 'iMac20,1', bytes: 16 * GIB }, { version: null, id: 'iMac20,1', bytes: null }, { version: null, id: null, bytes: null }])
    assert.deepEqual(['MacBookAir9,1', 'Macmini8,1', 'iMacPro1,1', 'iMac20,1', 'MacPro7,1', 'MacBook10,1', 'Mac14,6', 'VirtualMac2,1'].map(modelOfId), ['MacBook Air 9,1', 'Mac mini 8,1', 'iMac Pro 1,1', 'iMac 20,1', 'Mac Pro 7,1', 'MacBook 10,1', 'Mac14,6', 'VirtualMac2,1'])
  })

  test('is asked for that name alone, in a script that Node can at least read', () => {
    assert.deepEqual([...MAC_NAME_SCRIPT.matchAll(/CreateCFProperty\(at, \$\('([^']+)'\)/g)].map(([, name]) => name), ['product-name'])
    assert.ok(!/serial|uuid|CreateCFProperties/i.test(MAC_NAME_SCRIPT))
    // It is given to a shell in single quotes, and is one function.
    assert.equal(typeof new vm.Script(`(${MAC_NAME_SCRIPT})`), 'object')
  })

  test('with an Intel one is asked for each thing of its modules by its name, and never for a serial number', () => {
    const memory: Record<string, Buffer> = { reg: Buffer.from([1, 2]), 'dimm-types': Buffer.from('DDR4\0'), 'dimm-serial-number': Buffer.from('EXAMPLE\0'), 'slot-names': Buffer.from('EXAMPLE\0') }
    const run = (at: number) => {
      const asked: string[] = []
      let held = 0
      const said = inOsascript({
        IORegistryEntryFromPath: (_port: number, path: string) => (assert.equal(path, 'IODeviceTree:/memory'), (held = at)),
        // One that is not there has nothing to ask it.
        IORegistryEntryCreateCFProperty: (_at: number, key: string) => (assert.ok(held), asked.push(key), memory[key] ? { base64EncodedStringWithOptions: () => memory[key]!.toString('base64') } : {}),
        IOObjectRelease: () => void (held = 0)
      })(MAC_MODULES_SCRIPT)
      return [said, asked, held]
    }
    assert.deepEqual(run(7), ['{"reg":"AQI=","dimm-types":"RERSNAA="}', [...MAC_MODULE_KEYS], 0])
    assert.deepEqual(run(0), ['{}', [], 0], 'a Mac without them')
    assert.ok(!/serial|uuid|CreateCFProperties/i.test(MAC_MODULES_SCRIPT))
  })
})

describe('reading it once', () => {
  test('is tried again a few times while something is missing, and then no more; what has come stays', async () => {
    let now = 0
    const tries: number[] = []
    const gives: (Read | null)[] = [null, { about: { system: 'A' }, whole: false }, { about: { model: 'B' }, whole: false }]
    const reader = new AboutReader(async () => gives[tries.push(now) - 1] ?? assert.fail('one too many'), () => now)
    const seen: unknown[] = []
    for (; now < 3 * 3_600_000; now += 5_000) {
      reader.look()
      await flush()
      if (JSON.stringify(reader.value) !== JSON.stringify(seen.at(-1))) seen.push(reader.value)
    }
    assert.deepEqual(tries, [0, ABOUT_RETRY_MS[0], ABOUT_RETRY_MS[0] + ABOUT_RETRY_MS[1]])
    assert.deepEqual(seen, [null, { system: 'A' }, { system: 'A', model: 'B' }])
  })

  test('has what comes first at once, and the rest when it comes', async () => {
    let rest!: (read: Read) => void
    const reader = new AboutReader((tell) => (tell({ system: 'A' }), tell({}), new Promise((resolve) => (rest = resolve))), () => 0)
    reader.look()
    assert.deepEqual(reader.value, { system: 'A' })
    rest({ about: { system: 'A', windows: { model: 'B' } }, whole: true })
    await flush()
    assert.deepEqual(reader.value, { system: 'A', windows: { model: 'B' } })
  })

  test('is not tried again once all has come, nor while one has not ended, and an error is a try', async () => {
    let now = 0
    let tries = 0
    const whole = new AboutReader(async () => (tries += 1, { about: { system: 'A' }, whole: true }), () => now)
    const never = new AboutReader(() => (tries += 100, new Promise(() => undefined)), () => now)
    const fails = new AboutReader(() => (tries += 10_000, Promise.reject(new Error('no'))), () => now)
    for (; now < 3_600_000; now += 5_000) {
      for (const reader of [whole, never, fails]) reader.look()
      await flush()
    }
    assert.equal(tries, 30_101)
  })

  test('begins once the first sample is taken, holds up none, and goes with the ones after it has come', async () => {
    const cpus: CpuInfo[] = [{ model: 'x', times: { user: 1, nice: 0, sys: 1, idle: 1, irq: 0 } }]
    const source = { cpus: () => cpus, totalmem: () => 1, freemem: () => 1, loadavg: () => [0, 0, 0], uptime: () => 1, hostname: () => 'h', platform: () => 'linux', arch: () => 'x64', release: () => '1', now: () => 1 }
    let come!: (read: Read) => void
    let asked = 0
    const sampler = new LocalSampler(source, null, undefined, {}, null, new AboutReader(() => (asked += 1, new Promise((resolve) => (come = resolve)))))
    await sampler.prepare()
    assert.equal(asked, 0)
    assert.equal('about' in sampler.sample(), false)
    assert.equal(asked, 1)
    await sampler.prepare()
    assert.equal('about' in sampler.sample(), false, 'it is still on its way')
    come({ about: { system: 'A' }, whole: true })
    await flush()
    assert.deepEqual([sampler.sample().about, sampler.sample().about, asked], [{ system: 'A' }, { system: 'A' }, 1])
  })
})

describe('over SSH', () => {
  test('a Mac is asked again for what `osascript` did not manage to say, as one that is not over SSH is', () => inStoppedTime(async ({ pass }) => {
    const mac = intelMacHost()
    let fails = true
    const { reader } = reading((question) => {
      const text = mac.answers(question)
      return fails && question === 'helper modules 0' ? '\u0001modules 0' : text
    }, INTEL_MAC)
    const memoryAfter = async (ms: number) => {
      await pass(ms, 1_000)
      return decodeBeacon((await reader.read(false)).at(-1)!.line)!.about?.memory?.kinds.length
    }
    assert.deepEqual([await memoryAfter(0), await memoryAfter(1_000)], [undefined, undefined])
    fails = false
    await memoryAfter(ABOUT_RETRY_MS[0])
    assert.deepEqual([await memoryAfter(1_000), mac.asked.filter((question) => question === 'helper modules 0').length], [1, 2])
    reader.close()
  }))

  test('a host says the same as by itself, once for each start of it, and WSL what its Windows says', async () => {
    const clock = { up: 1_000, boot: 'first' }
    const sysctl = '/usr/sbin/sysctl -n kern.osproductversion hw.model hw.memsize'
    for (const [about, host, first, says] of [
      [LINUX, linuxHost(clock), 'about', { system: 'Example Linux 12 (test)', model: 'Example Laptop 13', memory: { slots: 2, kinds: [{ at: [0, 1], bytes: 16 * GIB, type: 'DDR5', speed: 4_800, top: 5_600, maker: 'Example', part: 'AB16G56S46' }] } }],
      [WSL, linuxHost(clock), 'about', { system: 'Example Linux 12 (test)', windows: { model: 'Example X670 CREATOR ÑÜ 9', board: true, memory: { slots: 4, kinds: [{ at: [1, 3], bytes: 32 * GIB, type: 'DDR5', speed: 4_800, top: 6_000, maker: 'Example', part: 'AB32G60C36' }] } } }],
      [INTEL_MAC, intelMacHost(), sysctl, { system: 'macOS 15.7.1', model: 'iMac 99,1', memory: { slots: null, kinds: [{ at: [0, 1], bytes: 16 * GIB, type: 'DDR4', speed: 2_400, maker: 'Example', part: 'AB16G24S17' }] } }],
      [MAC, macHost(), sysctl, { system: 'macOS 27.2', model: 'MacBook Air (13-inch, M2, 2022)', memory: { slots: 0, kinds: [{ at: [0], bytes: 16 * GIB, type: 'LPDDR5', maker: 'Example', fixed: true }] } }]
    ] as const) {
      const { reader } = reading(host.answers, about)
      const beacon = async () => decodeBeacon((await reader.read(false)).at(-1)!.line)!
      assert.equal((await beacon()).about, undefined)
      assert.ok(!host.asked.slice(0, host.asked.indexOf('now') + 1).includes(first), 'not before the reading')
      for (let i = 0; i < 20; i += 1) await flush()
      clock.up += 5
      assert.deepEqual((await beacon()).about, says, about)
      clock.up += 5
      await beacon()
      assert.equal(host.asked.filter((question) => question === first).length, 1)
      assert.equal(host.asked.some((question) => /^(helper )?modules/.test(question)), about === LINUX || about === INTEL_MAC)
      assert.deepEqual(host.asked.filter((question) => question.startsWith('helper about ')), about === WSL ? ['helper about 0', 'helper about 1'] : [])
      reader.close()
    }
  })
})
