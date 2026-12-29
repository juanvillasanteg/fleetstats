// The resident PowerShell (src/win-host.ts): what the script may never hold, and the host's life
// with a fake child process and a fake clock. The script itself runs only on Windows: there, what
// it does with two GPUs is tried in PowerShell with invented counters.
import { execFileSync } from 'node:child_process'
import { assert, describe, test } from 'orca/testing'
import { WSL_HOST_TEMP_ARGS } from '../src/linux-system.ts'
import {
  HOST_COMMANDS,
  HOST_FIRST_REFUSAL_MS,
  HOST_FIRST_RUN_MS,
  HOST_FLAGS,
  HOST_GIVE_UP_MS,
  HOST_GIVE_UP_STARTS,
  HOST_STALL_LIMIT,
  HOST_LINE_MAX,
  HOST_ODD_LINES_MAX,
  HOST_QUEUE_MAX,
  HOST_RESTART_MAX_MS,
  HOST_SCRIPT,
  HOST_START_MAX_MS,
  HOST_START_MS,
  PowerShellHost,
  powershellPath,
  realSpawnHost,
  type HostChild,
  type SpawnHost
} from '../src/win-host.ts'
import { parseGpuAnswer, type WindowsGpu } from '../src/win-system.ts'
import { come, FakeTime, flush } from './helpers.ts'

const ENV = { SystemRoot: 'C:\\Windows' }

describe('the script', () => {
  test('no double quote, no backtick, no $input, plain ASCII, and short enough for a command line', () => {
    assert.equal(HOST_SCRIPT.includes('"'), false, 'a double quote would have to survive Windows argument quoting')
    assert.equal(HOST_SCRIPT.includes('`'), false)
    assert.equal(/\$input\b/i.test(HOST_SCRIPT), false, 'PowerShell would read standard input itself')
    assert.equal(/^[\x20-\x7e\n]+$/.test(HOST_SCRIPT), true, 'nothing a code page could change, no tab, no carriage return')
    assert.equal(HOST_SCRIPT.endsWith('\\'), false, 'a last backslash would escape the closing quote')
    // Windows takes 32,767 characters for a whole command line.
    assert.ok(HOST_SCRIPT.length < 16_000, `${HOST_SCRIPT.length} characters`)
  })

  test('every command is there, and the counters by their English names', () => {
    for (const command of HOST_COMMANDS) assert.ok(HOST_SCRIPT.includes(`'${command}' { $r = `), command)
    for (const name of ['PhysicalDisk', 'Disk Read Bytes/sec', 'Disk Write Bytes/sec', 'GPU Engine', 'utilization percentage', 'Process', 'id process', 'creating process id', '% processor time', 'working set - private', 'elapsed time', 'Hyper-V Hypervisor Virtual Processor', 'Hyper-V Hypervisor Root Virtual Processor', '% total run time', 'Processor Information', 'actual frequency', 'processor frequency']) {
      assert.ok(HOST_SCRIPT.includes(`'${name}'`), name)
    }
    assert.ok(HOST_SCRIPT.includes('[Console]::In.ReadLine()'))
    // Compiling C# from a hidden PowerShell (Add-Type -TypeDefinition, which runs csc.exe) or
    // building native calls at run time is what security tools look for; this script does neither.
    assert.equal(/Add-Type\s+-(?!AssemblyName\b)|TypeDefinition|DllImport|DefinePInvokeMethod|DefineDynamicAssembly/i.test(HOST_SCRIPT), false)
    assert.equal(/Get-Process|Get-WmiObject|Win32_Process|CommandLine|MainWindowTitle|\.Path\b/i.test(HOST_SCRIPT), false, 'nothing that reads a path, a command line or a title')
    // WMI is asked four things, each with a time limit: the names of the display adapters, once;
    // where the one that is shown is on the PCI bus, once; the local fixed volumes (Win32_Volume,
    // DriveType 3: never a network or removable one), once a minute, for the ones mounted in a
    // folder that System.IO.DriveInfo cannot see; and how many times each battery has been charged,
    // every six hours, and never what else WMI has of one, which is its serial number too.
    assert.deepEqual(HOST_SCRIPT.match(/(?:Get-CimInstance|Invoke-CimMethod)[^|\n]*/g)!.map((asked) => asked.replace(/\)\.deviceProperties.*/, '')), [
      "Get-CimInstance -ClassName Win32_Volume -Filter 'DriveType=3' -Property Name, Label, Capacity, FreeSpace -OperationTimeoutSec 5)",
      'Get-CimInstance -ClassName Win32_VideoController -Property PNPDeviceID, InfFilename, Name -OperationTimeoutSec 5 ',
      'Invoke-CimMethod -InputObject $e -MethodName GetDeviceProperties -Arguments @{ devicePropertyKeys = $keys } -OperationTimeoutSec 5',
      'Get-CimInstance -Namespace root/wmi -ClassName BatteryCycleCount -Property CycleCount -OperationTimeoutSec 5 '
    ])
    assert.equal(/Win32_(?:Portable)?Battery|BatteryStaticData|SerialNumber|UniqueID/i.test(HOST_SCRIPT), false)
  })

  test('the flags: the script as plain text, never encoded', () => {
    assert.deepEqual([...HOST_FLAGS], ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'])
    assert.equal(HOST_FLAGS.some((flag) => /^-e(nc|ncodedcommand)?$/i.test(flag)), false)
    // No script file is run, so the execution policy has nothing to say; asking to bypass it is
    // what security tools look for.
    assert.equal(HOST_FLAGS.some((flag) => /executionpolicy|bypass/i.test(flag)), false)
  })

  test('PowerShell by its full path under the Windows folder, whatever case the variable is in', () => {
    assert.equal(powershellPath({ SystemRoot: 'D:\\WinNT' }), 'D:\\WinNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    assert.equal(powershellPath({ SYSTEMROOT: 'C:\\Windows\\' }), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    assert.equal(powershellPath({ windir: 'E:\\W' }), 'E:\\W\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    const fallback = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    assert.equal(powershellPath({}), fallback)
    assert.equal(powershellPath({ SystemRoot: 'Windows' }), fallback, 'not a full path')
    assert.equal(powershellPath({ SystemRoot: '\\\\server\\share' }), fallback, 'not on a lettered drive')
    assert.equal(powershellPath({ SystemRoot: 'C:\\Win"dows' }), fallback)
  })
})

if (process.platform === 'win32') {
  /** A PowerShell with `script` in place of the real one, and what it answers to each question. Its limits of time never
   *  come: there may be eight of them starting at once. */
  function running(script: string): { ask: (command: string) => Promise<unknown>; stop: () => void } {
    const host = new PowerShellHost({ timers: new FakeTime(), spawn: (file, _args, env) => realSpawnHost(file, [...HOST_FLAGS, script], env) })
    return { ask: (command) => come(host.request(command, 60_000)), stop: () => host.stop() }
  }

  /** What `script` answers to each of `commands`, one after the other. */
  async function said(script: string, ...commands: string[]): Promise<unknown[]> {
    const host = running(script)
    try {
      const answers: unknown[] = []
      for (const command of commands) answers.push(await host.ask(command))
      return answers
    } finally {
      host.stop()
    }
  }

  /** The script with its counters read from a function of that name. */
  const counted = (script: string): string => script.replaceAll(/\(New-Object System\.Diagnostics\.PerformanceCounterCategory\(('[^']+')\)\)\.ReadCategory\(\)/g, '(Counters $1)')
  const COUNTED = counted(HOST_SCRIPT)
  /** What takes the place of Windows' own records, in the script itself: `$gpus` are the GPUs and
   *  `$loads` how busy each is at each reading, in its order. `$listed` says, given how many times
   *  WMI has been asked, whether it lists them; and `$change` runs before each reading. A function
   *  comes before a cmdlet of the same name. */
  const INVENTED = `
$turn = -1
$asked = 0
function Member($to, $name, $does) { Add-Member -InputObject $to -MemberType ScriptMethod -Name $name -Value $does -PassThru }
function Key($g) { Member (Member (New-Object PSObject -Property @{ g = $g }) GetValue { param($n) $this.g[$n] }) Close { } }
$registry = Member (Member (Member (New-Object PSObject) GetSubKeyNames { 0..($gpus.Count - 1) }) OpenSubKey { param($n) Key $gpus[$n] }) Close { }
function Get-CimInstance { param($ClassName, $Property, $OperationTimeoutSec)
  $global:asked++
  if (& $listed $asked) { foreach ($g in $gpus) { New-Object PSObject -Property @{ PNPDeviceID = $g.id; InfFilename = 'oem1.inf'; Name = $g.Description } } }
}
function New-CimInstance { param($ClassName, $Key, $Property, [switch]$ClientOnly) $Property.DeviceID }
function Invoke-CimMethod { param($InputObject, $MethodName, $Arguments, $OperationTimeoutSec)
  $g = @($gpus | Where-Object { $_.id -eq $InputObject })[0]
  @{ deviceProperties = @(@{ KeyName = $Arguments.devicePropertyKeys[0]; Data = $g.AdapterLuid }, @{ KeyName = 'DEVPKEY_Device_BusNumber'; Data = $g.bus }, @{ KeyName = 'DEVPKEY_Device_Address'; Data = 0 }) }
}
function Counters($name) {
  $rows = @{}
  if ($name -eq 'GPU Adapter Memory') {
    foreach ($g in $gpus) { if (-not $g.indirect) { $rows['luid_0x00000000_0x{0:x8}_phys_0' -f $g.AdapterLuid] = @{ RawValue = $g.used } } }
    return @{ 'dedicated usage' = $rows; 'shared usage' = $rows }
  }
  $global:turn++
  . $change
  for ($i = 0; $i -lt $gpus.Count; $i++) {
    if ($gpus[$i].indirect) { continue }
    foreach ($process in 7, 8) {
      $busy = [long]0
      for ($t = 0; $t -le $turn; $t++) { $busy += $loads[$t][$i] * 50000 }
      $n = 'pid_{0}_luid_0x00000000_0x{1:x8}_phys_0_eng_0_engtype_3D' -f $process, $gpus[$i].AdapterLuid
      $at = [long]10000000 * $turn
      $rows[$n.ToLower()] = @{ InstanceName = $n; Sample = (New-Object System.Diagnostics.CounterSample($busy, 0, 0, 10000000, $at, $at, [System.Diagnostics.PerformanceCounterType]::Timer100Ns)) }
    }
  }
  @{ 'utilization percentage' = $rows }
}
`
  const AMD = "@{ id = 'PCI\\VEN_1002&DEV_1'; AdapterLuid = [long]258; bus = 116; VendorId = 4098; Description = 'AMD Radeon(TM) Graphics'; DedicatedVideoMemory = 512MB; SharedSystemMemory = 16GB; used = 100MB }"
  const rtx = (luid: number, bus: number | '$null'): string => `@{ id = 'PCI\\VEN_10DE&DEV_${luid}'; AdapterLuid = [long]${luid}; bus = ${bus}; VendorId = 4318; Description = 'NVIDIA GeForce RTX 4080'; DedicatedVideoMemory = 16GB; SharedSystemMemory = 16GB; used = 1GB }`

  /** What the script says of `gpus` at each of `loads`, as the reader understands it: of each GPU,
   *  its use, where it is on the PCI bus and the MB of its own, or what `of` takes. WMI is asked to
   *  `find` them again before each reading but the first. */
  async function told(gpus: string[], loads: number[][], { listed = '$true', change = '', edit = (script: string): string => script, of = ({ own, place, reading }: WindowsGpu): unknown => [reading?.percent ?? null, place, own / 2 ** 20] } = {}): Promise<unknown[]> {
    const script = `\n$gpus = @(${gpus.join(', ')})\n$loads = @(${loads.map((each) => `,@(${each.join(', ')})`).join(' + ')})\n$listed = { param($times) ${listed} }\n$change = { ${change} }${INVENTED}`
      + edit(COUNTED
        .replace("[System.Diagnostics.PerformanceCounterCategory]::Exists('GPU Engine')", '$true')
        .replace("[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\\Microsoft\\DirectX')", '$registry'))
    const host = running(script)
    try {
      const said: unknown[] = []
      for (const _ of loads) {
        if (said.length > 0) await host.ask('find')
        said.push(parseGpuAnswer(await host.ask('gpu')).map(of))
      }
      return said
    } finally {
      host.stop()
    }
  }

  describe('the script, with invented counters', () => {
    const PLACE = 65 * 32
    const nvidia = (use: number | null, place: number | null = PLACE) => [use, place, 16 * 1024]

    test('of each GPU, its own use, and where one of NVIDIA is on the PCI bus, if Windows says it', async () => {
      const all = (amd: number | null, first: number | null, second: number | null) => [[amd, null, 512], nvidia(first), nvidia(second, null)]
      assert.deepEqual(await told([AMD, rtx(257, 65), rtx(300, '$null')], [[0, 0, 0], [90, 0, 0], [0, 60, 5]]), [all(null, null, null), all(90, 0, 0), all(0, 60, 5)])
    })

    test('which one is in the processor, by its own entry: a display that is not there has one with the same name', async () => {
      const amd = (luid: number, kind: string, indirect = false): string => `@{ id = 'PCI\\VEN_1002&DEV_${luid}'; AdapterLuid = [long]${luid}; bus = 116; VendorId = 4098; Description = 'AMD Radeon(TM) Graphics'; DedicatedVideoMemory = 4GB; SharedSystemMemory = 16GB; used = 100MB; AdapterType = ${kind}; indirect = $${indirect} }`
      const of = ({ id, reading }: WindowsGpu): unknown => [Number(id.split('_')[1]), reading?.vram?.reserved ?? false]
      const kinds = async (...gpus: string[]): Promise<unknown> => (await told(gpus, [gpus.map(() => 0), gpus.map(() => 5)], { of }))[1]
      assert.deepEqual(await Promise.all([
        kinds(amd(300, '66', true), amd(258, '35'), rtx(257, 65)),
        kinds(amd(300, '35', true), amd(258, '$null'))
      ]), [[[258, true], [257, false]], [[258, false]]])
    })

    test('when Windows does not say which is which: the use of the only one, and nothing of two', async () => {
      const edit = (script: string): string => script.replace('$root = $registry', '$root = $null')
      const [one, two] = await Promise.all([told([rtx(257, 65)], [[0], [40]], { edit }), told([AMD, rtx(257, 65)], [[0, 0], [90, 0]], { edit })])
      assert.deepEqual(one, [[], [[40, null, 0]]])
      assert.deepEqual(two, [[], []], "the busiest one's could be taken for the other's")
    })

    test('while a driver is changed WMI may list no GPU: it is not lost, and is found when it does', async () => {
      const change = 'if ($turn -eq 2) { $gpus[0].AdapterLuid = [long]300 }'
      const [changed, none] = await Promise.all([
        told([rtx(257, 65)], [[0], [10], [20], [30], [40]], { listed: '$times -eq 1 -or $times -gt 4', change }),
        // The first `gpu` asks too, and the turns are of when there is one.
        told([rtx(257, 65)], [[0], [30], [0]], { listed: '$times -gt 1' })
      ])
      assert.deepEqual(changed, [[nvidia(null)], [nvidia(10)], [nvidia(0, null)], [nvidia(30, null)], [nvidia(40)]])
      assert.deepEqual(none, [[], [nvidia(null)], [nvidia(30)]])
    })
  })

  test('the script, and that of a WSL, of the speed: what Windows counts of all the cores together, and the highest base speed there is among them', async () => {
    const instances = (of: Record<string, [raw: number, ran: number]>): string => `@{ ${Object.entries(of).map(([name, [raw, ran]]) => `'${name}' = @{ RawValue = [long]${raw}; Sample = @{ BaseValue = [long]${ran} } }`).join('; ')} }`
    // Two kinds of core, with the slow ones first. What is of them all is no base speed of any.
    const frequency = instances({ '0,0': [1_800, 0], '0,1': [1_800, 0], '0,_total': [9_000, 0], '0,2': [3_000, 0], '0,3': [2_900, 0], _total: [9_000, 0] })
    const actual = instances({ _total: [600_000_999, 160_000], '0,0': [900_000_000, 300_000] })
    // An early Windows 10 has only the base speed, and that is no failure.
    const script = `
$turn = -1
$readings = @(@{ 'processor frequency' = ${frequency}; 'actual frequency' = ${actual} }, @{ 'processor frequency' = ${frequency} })
function Counters($name) {
  if ($name -ne 'Processor Information') { throw 'Access is denied' }
  $global:turn++
  if ($turn -ge $readings.Count) { throw 'Access is denied' }
  $readings[$turn]
}
`
    assert.deepEqual(await said(script + COUNTED, 'speed', 'speed', 'speed'), [[600_001, 160_000, 3_000], [0, 0, 3_000], null])
    // Without the board, the thermal zones and the energy meter of this computer.
    const wsl = script + counted(WSL_HOST_TEMP_ARGS.at(-1)!.replace('$g = $true;', '$g = $false;').replaceAll(/\[System\.Diagnostics\.PerformanceCounterCategory\]::Exists\('[^']+'\)/g, '$false'))
    const lines = execFileSync(powershellPath(process.env), [...WSL_HOST_TEMP_ARGS.slice(0, -1), wsl], { input: 'temp\npower\npower\n', encoding: 'utf8' })
    assert.deepEqual(lines.trimEnd().split(/\r?\n/), ['zone 0 speed 600001 160000 3000', 'speed 0 0 3000'], 'and nothing at the third')
  })

  /** What there is of virtual machines at a reading: `runs` is how long each virtual processor has run,
   *  in units of 100 ns, or null when the counters cannot be read; `root`, whether Windows' hypervisor
   *  runs; and `programs`, those that are open. */
  type Guests = { runs: Record<string, number> | null; root?: boolean; programs?: string[]; product?: string }
  type Told = { t: number; s: number } | null
  /** What the script says of them at each reading. */
  async function vmsOf(readings: Guests[]): Promise<Told[]> {
    const instances = (of: Record<string, number>): string => `@{ '% total run time' = @{ ${Object.entries(of).map(([name, ran]) => `'${name}' = @{ RawValue = [long]${ran} }`).join('; ')} } }`
    const given = readings.map(({ runs, root = true, programs = ['explorer'], product = 'WinNT' }) => `@{ runs = ${runs ? instances(runs) : '$null'}; root = ${instances(root ? { _total: 90_000, 'root vp 0': 90_000 } : {})}; programs = @(${programs.map((name) => `@{ ProcessName = '${name}' }`).join(', ')}); product = '${product}' }`)
    const script = `
$turn = -1
$readings = @(${given.join(', ')})
function Counters($name) {
  if ($name -eq 'Hyper-V Hypervisor Root Virtual Processor') { return $readings[$turn].root }
  if ($name -ne 'Hyper-V Hypervisor Virtual Processor') { throw $name }
  $global:turn++
  $global:fmHv = $null
  if ($null -eq $readings[$turn].runs) { throw 'Access is denied' }
  $readings[$turn].runs
}
`
      + COUNTED
        .replace('[System.Diagnostics.Process]::GetProcesses()', '$readings[$turn].programs')
        .replace(/\[Microsoft\.Win32\.Registry\]::GetValue\([^)]*ProductOptions[^)]*\)/, '$readings[$turn].product')
    const host = running(script)
    try {
      const said: Told[] = []
      for (const _ of readings) said.push((await host.ask('vms')) as Told)
      return said
    } finally {
      host.stop()
    }
  }

  test('the script, of the virtual machines: how long they have run, none, or that nobody knows', async () => {
    const two = { _total: 70_000_000, 'one:hv vp 0': 40_000_000, 'one:hv vp 1': 10_009_999, 'two:hv vp 0': 20_000_000 }
    const cases: [Guests, number | null, string][] = [
      [{ runs: two }, 7_000, 'of all of them, in ms, and not of the root'],
      [{ runs: { _total: 0 }, programs: ['vmmemCmZygote'] }, 0, 'the hypervisor has none'],
      [{ runs: {}, root: false }, 0, 'it does not run, and there is no program of another'],
      [{ runs: {}, root: false, programs: ['explorer', 'vmware-vmx'] }, null, "another maker's"],
      [{ runs: null, programs: ['vmmemWSL'] }, null, 'there is one, and the counters are not for this user'],
      [{ runs: null }, 0, 'they are not, and there is none'],
      [{ runs: two, product: 'ServerNT' }, null, 'Windows Server does not count them in its own time'],
      [{ runs: { _total: 0 }, product: 'ServerNT' }, 0, 'nor has it any']
    ]
    const said = await vmsOf(cases.map(([given]) => given))
    for (const [i, [, wanted, why]] of cases.entries()) assert.equal(said[i]?.t ?? null, wanted, why)
  })

  test('the script, of the virtual machines: whether one of them has gone', async () => {
    const one = { 'one:hv vp 0': 40_000_000 }
    const cases: [Record<string, number> | null, boolean, string][] = [
      [{ ...one, 'two:hv vp 0': 20_000_000 }, false, 'nobody knows of any before'],
      [{ ...one, 'two:hv vp 0': 30_000_000 }, false, 'they go on'],
      [null, false, 'it could not be read, which changes nothing'],
      [{ ...one, 'two:hv vp 0': 30_000_000 }, false, 'nor does it that none has run'],
      [{ 'one:hv vp 0': 90_000_000 }, true, 'the other has closed, though all together have run for longer'],
      [{ 'three:hv vp 0': 95_000_000 }, true, 'as many, but another'],
      [{ 'three:hv vp 0': 10_000_000 }, true, 'it has closed and started again'],
      [{ 'three:hv vp 0': 10_000_000, 'three:hv vp 1': 0 }, false, 'one that starts, and what it has run is of this time'],
      [{}, true, 'none is left'],
      [{}, false, 'nor is there any yet']
    ]
    const said = await vmsOf(cases.map(([runs]) => ({ runs: runs && { _total: 0, ...runs }, programs: runs ? ['explorer'] : ['vmmemWSL'] })))
    assert.equal(said[2], null)
    let last = said[0]!.s
    for (const [i, [, changes, why]] of cases.entries()) {
      const set = said[i]?.s ?? last
      assert.equal(set > last, changes, why)
      last = set
    }
  })

  describe('the script, with the network', () => {
    test('the adapter that was found is read without listing them again, until it is not there', async () => {
      // It has carried 100 bytes more each time that it is read, and is gone after the third. What it has
      // sent is how many times they have been listed.
      const ADAPTERS = `
$lists = 0
$wifi = New-Object PSObject -Property @{ Name = 'Wi-Fi'; OperationalStatus = 'Up'; NetworkInterfaceType = 'Wireless80211'; carried = 0 }
Add-Member -InputObject $wifi -MemberType ScriptMethod -Name GetIPProperties -Value { @{ GatewayAddresses = @(@{ Address = [System.Net.IPAddress]::Parse('192.0.2.1') }) } }
Add-Member -InputObject $wifi -MemberType ScriptMethod -Name GetIPStatistics -Value { $this.carried += 100; if ($this.carried -gt 300) { throw 'gone' }; @{ BytesReceived = $this.carried; BytesSent = $lists } }
function Adapters { $global:lists++; $wifi }
`
      const LIST = '[System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()'
      const COUNTS = '[System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()'
      // There is one address more each time that they are counted.
      const PROPERTIES = `
$global:addresses = 0
$properties = New-Object PSObject
Add-Member -InputObject $properties -MemberType ScriptMethod -Name GetIPv4GlobalStatistics -Value { $global:addresses++; @{ NumberOfInterfaces = 4; NumberOfIPAddresses = $global:addresses; NumberOfRoutes = 30 } }
Add-Member -InputObject $properties -MemberType ScriptMethod -Name GetIPv6GlobalStatistics -Value { @{ NumberOfInterfaces = 5; NumberOfIPAddresses = 9; NumberOfRoutes = 40 } }
`
      const script = ADAPTERS + PROPERTIES + HOST_SCRIPT.replace(LIST, '(Adapters)').replace(COUNTS, '$properties')
      const k = (addresses: number): string => `4 ${addresses} 30 5 9 40`
      const wifi = (rx: number, addresses: number) => ({ n: 'Wi-Fi', rx, tx: 1, k: k(addresses) })
      assert.deepEqual(await said(script, 'nic', 'net', 'nic', 'nic', 'nic', 'nic'), [{ k: k(1) }, wifi(100, 2), wifi(200, 3), wifi(300, 4), null, { k: k(6) }])
      const off = script.replace("'Up'; NetworkInterfaceType", "'Down'; NetworkInterfaceType")
      assert.deepEqual(await said(off, 'net', 'nic'), [{ k: k(1) }, { k: k(2) }], 'with no network')
      assert.deepEqual(await said(off.replace('$g = $properties', '$g = $null'), 'net', 'nic'), [{ k: null }, { k: null }], 'and where they cannot be counted')
    })

    test('those of this computer: the same adapter, its counters go on, and how many there are can be told', async () => {
      const [found, again] = (await said(HOST_SCRIPT, 'net', 'nic')) as { n?: string; rx?: number; tx?: number; k: string }[]
      assert.equal(again!.n, found!.n)
      if (found!.n) assert.ok(again!.rx! >= found!.rx! && again!.tx! >= found!.tx!)
      for (const { k } of [found!, again!]) assert.match(k, /^[1-9]\d*( \d+){5}$/)
    })
  })

  describe('the script, with an invented battery', () => {
    const REPORT = '[Windows.Devices.Power.Battery,Windows.Devices.Power,ContentType=WindowsRuntime]::AggregateBattery.GetReport()'
    const GIVEN = '@{ ChargeRateInMilliwatts = 1000 * $turn; RemainingCapacityInMilliwattHours = $null; FullChargeCapacityInMilliwattHours = 46200; DesignCapacityInMilliwattHours = 57000 }'
    const UPS = "[Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\HidBatt\\Enum', 'Count', 0)"
    const PRODUCT = "[Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\\HARDWARE\\DESCRIPTION\\System\\BIOS', 'SystemProductName', '')"
    /** What comes without the report, on a computer that does not count its charges. */
    const STATUS = { line: 1, flag: 8, pct: 75, secs: -1, cycles: null, own: true }
    const { cycles: _, own: __, ...NO_BATTERY } = STATUS
    const HOLDS = { left: null, full: 46_200, design: 57_000 }

    /** What the script says to `bat`, twice, with `report` in place of the real one: `$turn` is how
     *  many times it has been asked for, and `$counted` how many WMI has for how many times each battery
     *  has been `charged`. `ups` is how many there are, null as when there has never been one, and `product`
     *  what the computer's maker calls it. How long the report took (`ms`) is never the same, and only that it is there with it is looked at. */
    async function said(report: string, { flag = STATUS.flag, charged = "throw 'no such class'", ups = null as number | null, product = 'Example Book 14' as string | null, edit = (script: string): string => script } = {}): Promise<unknown[]> {
      const status = `@{ PowerLineStatus = 1; BatteryChargeStatus = ${flag}; BatteryLifePercent = 0.75; BatteryLifeRemaining = -1 }`
      const invented = `
$turn = 0
$counted = 0
function Get-CimInstance { param($Namespace, $ClassName, $Property, $OperationTimeoutSec) $global:counted++; foreach ($count in $(${charged})) { @{ CycleCount = $count } } }
`
      assert.ok([UPS, PRODUCT, REPORT].every((real) => HOST_SCRIPT.includes(real)))
      const host = running(invented + edit(HOST_SCRIPT.replace('[System.Windows.Forms.SystemInformation]::PowerStatus', status).replace(UPS, `(${ups ?? '$null'})`).replace(PRODUCT, product === null ? '$null' : `'${product}'`).replace(REPORT, `$($global:turn++; ${report})`)))
      try {
        const answers = [await host.ask('bat'), await host.ask('bat')] as Record<string, unknown>[]
        return answers.map(({ ms, ...rest }) => {
          if ('rate' in rest) assert.equal(typeof ms, 'number', 'it comes with the report')
          if (!('cycles' in rest)) assert.equal(ms, undefined, 'the report was not asked for')
          return rest
        })
      } finally {
        host.stop()
      }
    }

    test('its rate and what it holds come with the rest, unless there is no battery or Windows does not know', async () => {
      const [battery, none, unknown] = await Promise.all([said(GIVEN), said(GIVEN, { flag: 128 }), said(GIVEN, { flag: 255 })])
      assert.deepEqual(battery, [1_000, 2_000].map((rate) => ({ ...STATUS, rate, ...HOLDS })))
      assert.deepEqual(none, Array(2).fill({ ...NO_BATTERY, flag: 128 }))
      assert.deepEqual(unknown, Array(2).fill({ ...NO_BATTERY, flag: 255 }))
    })

    test('where Windows does not have it, the rest comes as before, and it is asked for again only after a while', async () => {
      const failing = `if ($turn -eq 1) { throw 'none' }; ${GIVEN}`
      const [failed, missing, later] = await Promise.all([
        said(failing),
        said(REPORT.replaceAll('.Power', '.NoSuchThing')),
        said(failing, { edit: (script) => script.replace('AddMinutes(10)', 'AddMinutes(0)') })
      ])
      assert.deepEqual([failed, missing], [[STATUS, STATUS], [STATUS, STATUS]])
      assert.deepEqual(later, [STATUS, { ...STATUS, rate: 2_000, ...HOLDS }])
    })

    test('how many times each battery has been charged is asked for once, and again hours later', async () => {
      const countOf = async (options: object): Promise<unknown[]> => (await said(GIVEN, options)).map((answer) => (answer as { cycles: unknown }).cycles)
      const again = { charged: '193 + $counted', edit: (script: string) => script.replace('AddHours(6)', 'AddHours(0)') }
      assert.deepEqual(await Promise.all([countOf({ charged: '193 + $counted' }), countOf(again), countOf({ charged: '193, 45' }), countOf({ charged: '0' })]), [[[194], [194]], [[194], [195]], [[193, 45], [193, 45]], [[0], [0]]])
    })

    test('says when the figures are not of a battery of its own: with a UPS connected, or in a virtual machine', async () => {
      const cases: [object, own: boolean][] = [
        [{ ups: 1 }, false], [{ ups: 0 }, true], [{ product: null }, true],
        ...['Virtual Machine', 'VirtualBox', 'VMware20,1', 'Parallels ARM Virtual Machine'].map((product): [object, boolean] => [{ product }, false])
      ]
      const all = await Promise.all(cases.map(([options]) => said(GIVEN, options)))
      for (const [i, [options, own]] of cases.entries()) assert.deepEqual(all[i]![0], { ...STATUS, rate: 1_000, ...HOLDS, own }, JSON.stringify(options))
    })

    test('whatever this computer has, asking for the real one breaks nothing', async () => {
      for (const answer of await said(REPORT)) assert.deepEqual(answer, { ...(answer as object), ...STATUS })
      const real = running(HOST_SCRIPT)
      try {
        assert.equal(typeof ((await real.ask('bat')) as { flag?: unknown }).flag, 'number')
      } finally {
        real.stop()
      }
    })
  })
}

/** A fake powershell.exe: records each start and what is written to it, lets a test answer,
 *  end it, or break its pipe. */
function fakePowerShell() {
  const children: {
    file: string
    args: readonly string[]
    env: NodeJS.ProcessEnv
    written: string[]
    killed: string | null
    say(text: string | Buffer): void
    exit(): void
    fail(): void
    breakPipe(): void
  }[] = []
  const spawn: SpawnHost = (file, args, env) => {
    const listeners: Record<string, ((...a: unknown[]) => void)[]> = { data: [], exit: [], error: [], pipe: [] }
    const record = {
      file,
      args,
      env,
      written: [] as string[],
      killed: null as string | null,
      say: (text: string | Buffer) => listeners.data!.forEach((fn) => fn(text)),
      exit: () => {
        record.killed = 'exited'
        listeners.exit!.forEach((fn) => fn(1, null))
      },
      fail: () => listeners.error!.forEach((fn) => fn(new Error('spawn ENOENT'))),
      breakPipe: () => listeners.pipe!.forEach((fn) => fn(new Error('write EPIPE')))
    }
    children.push(record)
    const child: HostChild = {
      pid: 2000 + children.length,
      stdin: { write: (text) => record.written.push(text), on: (_e, fn) => listeners.pipe!.push(fn as (...a: unknown[]) => void) },
      stdout: { on: (_e, fn) => listeners.data!.push(fn as (...a: unknown[]) => void) },
      on: (event: string, fn: (...a: never[]) => void) => listeners[event]!.push(fn as (...a: unknown[]) => void),
      kill: (signal) => {
        record.killed = signal ?? 'SIGTERM'
        return true
      }
    } as HostChild
    return child
  }
  const running = () => children.filter((c) => c.killed === null)
  return { children, spawn, running }
}

function setup(platform = 'win32', env: NodeJS.ProcessEnv = ENV) {
  const time = new FakeTime()
  const ps = fakePowerShell()
  const host = new PowerShellHost({ spawn: ps.spawn, timers: time, platform, env, mono: () => time.now() })
  return { time, ps, host }
}

describe('the PowerShell host', () => {
  test('it starts with the first request, and each request is one line with its id', async () => {
    const { time, ps, host } = setup('win32', { windir: 'D:\\Win', PATH: 'C:\\somewhere' })
    assert.equal(ps.children.length, 0, 'nothing runs until asked')
    const net = host.request('net', 2_000)
    assert.equal(ps.children.length, 1)
    const child = ps.children[0]!
    assert.equal(child.file, 'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    assert.deepEqual(child.args, [...HOST_FLAGS, HOST_SCRIPT])
    assert.deepEqual(child.env, { windir: 'D:\\Win', PATH: 'C:\\somewhere', SystemRoot: 'D:\\Win' }, 'PowerShell is given SystemRoot when the worker has none')
    assert.deepEqual(child.written, ['1 net\n'])
    child.say('1 {"n":"Ethernet","rx":5,"tx":6}\n')
    assert.deepEqual(await net, { n: 'Ethernet', rx: 5, tx: 6 })
    const disk = host.request('disk', 2_000)
    assert.deepEqual(child.written, ['1 net\n', '2 disk\n'])
    child.say('2 {"r":1,"w":2}\n')
    assert.deepEqual(await disk, { r: 1, w: 2 })
    assert.equal(ps.children.length, 1, 'the same process answers')
    assert.equal(host.running, true)
    assert.equal(time.pending, 0, 'no timer left behind an answer')
  })

  test('an environment that has SystemRoot is passed as it is', () => {
    const env = { SYSTEMROOT: 'C:\\Windows', TEMP: 'C:\\Temp' }
    const { ps, host } = setup('win32', env)
    void host.request('net', 2_000)
    assert.equal(ps.children[0]!.env, env)
    host.stop()
  })

  test('an answer in pieces: a byte order mark, a carriage return, a character cut in two', async () => {
    const { ps, host } = setup()
    const net = host.request('net', 2_000)
    const bytes = Buffer.from('\uFEFF1 {"n":"Réseau","rx":1,"tx":2}\r\n', 'utf8')
    const cut = bytes.indexOf(0xc3) + 1
    ps.children[0]!.say(bytes.subarray(0, cut))
    ps.children[0]!.say(bytes.subarray(cut, cut + 9))
    ps.children[0]!.say(bytes.subarray(cut + 9))
    assert.deepEqual(await net, { n: 'Réseau', rx: 1, tx: 2 })
    // Two answers in one piece, and a name holding a line separator JSON allows.
    const a = host.request('bat', 2_000)
    const b = host.request('proc', 2_000)
    await flush()
    ps.children[0]!.say('2 {"line":1}\n')
    ps.children[0]!.say('3 {"t":1,"p":[[4,0,"a\u2028b",1,2,3]]}\n4 never asked\n')
    assert.deepEqual(await a, { line: 1 })
    assert.deepEqual(await b, { t: 1, p: [[4, 0, 'a\u2028b', 1, 2, 3]] })
    host.stop()
  })

  test('one request at a time, in the order asked', async () => {
    const { ps, host } = setup()
    const asked = [host.request('net', 2_000), host.request('disk', 2_000), host.request('proc', 2_000)]
    const child = ps.children[0]!
    assert.deepEqual(child.written, ['1 net\n'], 'the others wait')
    child.say('1 1\n')
    assert.deepEqual(child.written, ['1 net\n', '2 disk\n'])
    child.say('2 2\n')
    child.say('3 3\n')
    assert.deepEqual(await Promise.all(asked), [1, 2, 3])
    assert.deepEqual(child.written, ['1 net\n', '2 disk\n', '3 proc\n'])
    host.stop()
  })

  test('the time a request waits its turn does not count towards its timeout', async () => {
    const { time, ps, host } = setup()
    const first = host.request('net', 5_000)
    ps.children[0]!.say('1 1\n')
    await first
    const slow = host.request('proc', 5_000)
    const behind = host.request('net', 1_000)
    time.advance(4_000)
    assert.equal(ps.children[0]!.killed, null, 'the one behind has not been asked yet')
    ps.children[0]!.say('2 2\n')
    time.advance(999)
    ps.children[0]!.say('3 3\n')
    assert.deepEqual([await slow, await behind], [2, 3])
    host.stop()
  })

  test('a line that is not the answer waited for is dropped; null and broken JSON are null', async () => {
    const { ps, host } = setup()
    const child = () => ps.children[0]!
    const net = host.request('net', 2_000)
    child().say('WARNING: something PowerShell printed by itself\n')
    child().say('7 {"n":"other"}\n')
    child().say('1\n')
    child().say('\n')
    child().say('1 {"n":"mine"}\n')
    assert.deepEqual(await net, { n: 'mine' })
    child().say('1 {"n":"again"}\n')
    const gpu = host.request('gpu', 2_000)
    child().say('2 null\n')
    assert.equal(await gpu, null, 'the read failed')
    const bat = host.request('bat', 2_000)
    child().say('3 {"line":\n')
    assert.equal(await bat, null, 'not JSON')
    assert.equal(child().killed, null, 'it answered, so it stays')
    const disk = host.request('disk', 2_000)
    child().say('4 {"r":1,"w":2}\n')
    assert.deepEqual(await disk, { r: 1, w: 2 })
    host.stop()
  })

  test('no answer in time kills it; a late answer is ignored; it starts again after a pause', async () => {
    const { time, ps, host } = setup()
    const first = host.request('net', 2_000)
    ps.children[0]!.say('1 {"ok":1}\n')
    await first
    const slow = host.request('disk', 2_000)
    const behind = host.request('gpu', 2_000)
    // `disk` has not run in this PowerShell yet, so it has longer: its first
    // use loads the performance counters.
    time.advance(1_999 + HOST_FIRST_RUN_MS)
    assert.equal(ps.children[0]!.killed, null)
    time.advance(1)
    assert.equal(ps.children[0]!.killed, 'SIGKILL')
    assert.equal(host.running, false)
    assert.deepEqual([await slow, await behind], [null, null], 'everything waiting is answered')
    ps.children[0]!.say('2 {"r":1,"w":2}\n')
    // During the pause nothing is started, and nothing waits.
    assert.equal(await host.request('net', 2_000), null)
    time.advance(4_999)
    assert.equal(await host.request('net', 2_000), null)
    assert.equal(ps.children.length, 1)
    time.advance(1)
    const again = host.request('net', 2_000)
    assert.equal(ps.children.length, 2, 'a new process after 5 s')
    assert.deepEqual(ps.children[1]!.written, ['3 net\n'], 'ids go on, so an old answer can never fit')
    ps.children[0]!.say('3 {"from":"the dead one"}\n')
    ps.children[1]!.say('2 {"r":1,"w":2}\n')
    ps.children[1]!.say('3 {"n":"new"}\n')
    assert.deepEqual(await again, { n: 'new' })
    host.stop()
    assert.equal(ps.running().length, 0)
  })

  test('a new process gets longer for its first answer, because PowerShell has to start', async () => {
    const { time, ps, host } = setup()
    const first = host.request('net', 2_000)
    time.advance(2_000 + HOST_START_MS - 1)
    assert.equal(ps.children[0]!.killed, null)
    time.advance(1)
    assert.equal(ps.children[0]!.killed, 'SIGKILL')
    assert.equal(await first, null)
  })

  test('the pause doubles with each failure, an answer or not, and starts over only after a process that lasted', async () => {
    const { time, ps, host } = setup()
    /** Starts a process, has it answer one request, then ends it `after` ms later. */
    const answerThenEnd = async (after: number): Promise<void> => {
      const asked = host.request('net', 1_000)
      const child = ps.children.at(-1)!
      child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
      assert.equal(await asked, 1)
      time.advance(after)
      child.exit()
    }
    await answerThenEnd(1_000)
    time.advance(4_999)
    assert.equal(await host.request('net', 1_000), null, 'the first pause is 5 s')
    time.advance(1)
    // It answered again, and stalled again: the pause still doubles (it did not start over).
    await answerThenEnd(1_000)
    assert.equal(ps.children.length, 2)
    time.advance(9_999)
    assert.equal(await host.request('net', 1_000), null, 'the second pause is 10 s, though the process answered')
    time.advance(1)
    await answerThenEnd(1_000)
    time.advance(19_999)
    assert.equal(await host.request('net', 1_000), null, 'the third is 20 s')
    time.advance(1)
    // One that lasted five minutes was a working PowerShell: 5 s again after it.
    await answerThenEnd(HOST_RESTART_MAX_MS)
    time.advance(4_999)
    assert.equal(await host.request('net', 1_000), null)
    time.advance(1)
    void host.request('net', 1_000)
    assert.equal(ps.children.length, 5)
    assert.equal(host.unavailable, false)
    host.stop()
  })

  test('the pause never passes five minutes while PowerShell answers at all', async () => {
    const { time, ps, host } = setup()
    for (let i = 0; i < 12; i += 1) {
      const asked = host.request('net', 1_000)
      const child = ps.children.at(-1)!
      child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
      await asked
      child.exit()
      time.advance(HOST_RESTART_MAX_MS)
    }
    assert.equal(ps.children.length, 12, 'one start for each pause that ended')
    void host.request('net', 1_000)
    ps.children.at(-1)!.exit()
    time.advance(HOST_RESTART_MAX_MS - 1)
    assert.equal(await host.request('net', 1_000), null)
    time.advance(1)
    void host.request('net', 1_000)
    assert.equal(ps.children.length, 14)
    host.stop()
  })

  test('five in a row that never answer: PowerShell is unusable here, and is tried once an hour', async () => {
    const { time, ps, host } = setup()
    for (let i = 0; i < HOST_GIVE_UP_STARTS; i += 1) {
      assert.equal(host.unavailable, false)
      void host.request('net', 1_000)
      ps.children.at(-1)!.exit()
      if (i < HOST_GIVE_UP_STARTS - 1) time.advance(HOST_RESTART_MAX_MS)
    }
    assert.equal(ps.children.length, HOST_GIVE_UP_STARTS)
    assert.equal(host.unavailable, true)
    time.advance(HOST_GIVE_UP_MS - 1)
    assert.equal(await host.request('net', 1_000), null)
    assert.equal(ps.children.length, HOST_GIVE_UP_STARTS, 'nothing is started for an hour')
    time.advance(1)
    const asked = host.request('net', 1_000)
    assert.equal(ps.children.length, HOST_GIVE_UP_STARTS + 1)
    // The day it answers, it is usable again.
    const child = ps.children.at(-1)!
    child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
    assert.equal(await asked, 1)
    assert.equal(host.unavailable, false)
    host.stop()
  })

  test('a command that stalls three times in a row on a working PowerShell is left alone: ten minutes, then an hour', async () => {
    const { time, ps, host } = setup()
    /** One round: `net` is answered, then `gpu` gets no answer and its time runs out. */
    const round = async (): Promise<void> => {
      const net = host.request('net', 1_000)
      const child = ps.children.at(-1)!
      child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
      assert.equal(await net, 1)
      const gpu = host.request('gpu', 1_000)
      // Its first run in this PowerShell, so it has longer.
      time.advance(1_000 + HOST_FIRST_RUN_MS)
      assert.equal(await gpu, null)
      time.advance(HOST_RESTART_MAX_MS)
    }
    for (let i = 0; i < HOST_STALL_LIMIT; i += 1) await round()
    assert.equal(ps.children.length, HOST_STALL_LIMIT)
    // Now `gpu` is answered null without being asked, and nothing is started for it.
    assert.equal(await host.request('gpu', 1_000), null)
    assert.equal(ps.children.length, HOST_STALL_LIMIT)
    // The others go on working.
    const net = host.request('net', 1_000)
    const child = ps.children.at(-1)!
    child.say(`${child.written.at(-1)!.split(' ')[0]} 7\n`)
    assert.equal(await net, 7)
    assert.equal(child.written.some((line) => line.endsWith(' gpu\n')), false, 'this PowerShell was never asked for it')
    assert.equal(host.unavailable, false, 'one slow command is not "PowerShell cannot run"')
    // Ten minutes from its third stall the first time (five of them have passed in the last
    // round's pause); then it is asked once more.
    time.advance(HOST_FIRST_REFUSAL_MS - HOST_RESTART_MAX_MS - 1)
    assert.equal(await host.request('gpu', 1_000), null)
    time.advance(1)
    const again = host.request('gpu', 1_000)
    child.say(`${child.written.at(-1)!.split(' ')[0]} 9\n`)
    assert.equal(await again, 9)
    host.stop()
  })

  test('a command that stalls again on its retry is left alone for an hour that time', async () => {
    const { time, ps, host } = setup()
    /** `net` is answered, then `gpu` runs out of time; resolves when the pause after it is over. */
    const stall = async (): Promise<void> => {
      const net = host.request('net', 1_000)
      const child = ps.children.at(-1)!
      child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
      await net
      const gpu = host.request('gpu', 1_000)
      time.advance(1_000 + HOST_FIRST_RUN_MS)
      assert.equal(await gpu, null)
      time.advance(HOST_RESTART_MAX_MS)
    }
    for (let i = 0; i < HOST_STALL_LIMIT; i += 1) await stall()
    // Refused for ten minutes from the third stall; five have passed in the pause.
    time.advance(HOST_FIRST_REFUSAL_MS - HOST_RESTART_MAX_MS)
    const starts = ps.children.length
    // Its one retry stalls too: now it is an hour.
    await stall()
    assert.equal(ps.children.length, starts + 1)
    time.advance(HOST_GIVE_UP_MS - HOST_RESTART_MAX_MS - 1)
    assert.equal(await host.request('gpu', 1_000), null, 'a millisecond short of the hour, not asked')
    assert.equal(ps.children.at(-1)!.written.some((line) => line.endsWith(' gpu\n')), true)
    const asksBefore = ps.children.flatMap((c) => c.written).filter((line) => line.endsWith(' gpu\n')).length
    time.advance(1)
    const net = host.request('net', 1_000)
    const child = ps.children.at(-1)!
    child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
    await net
    const again = host.request('gpu', 1_000)
    assert.equal(ps.children.flatMap((c) => c.written).filter((line) => line.endsWith(' gpu\n')).length, asksBefore + 1, 'asked again once the hour is up')
    child.say(`${child.written.at(-1)!.split(' ')[0]} 5\n`)
    assert.equal(await again, 5)
    host.stop()
  })

  test('a command that is always a little too slow is left alone too: an answer that needed the first-run allowance does not clear it', async () => {
    const { time, ps, host } = setup()
    /** In a new PowerShell: `gpu` answers after 12 s (inside its first run's 20 s), then, asked
     *  again, runs out of its own 10 s. */
    const round = async (): Promise<void> => {
      const first = host.request('gpu', 10_000)
      const child = ps.children.at(-1)!
      time.advance(12_000)
      child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
      assert.equal(await first, 1, 'its first run has the allowance')
      const second = host.request('gpu', 10_000)
      time.advance(9_999)
      assert.equal(child.killed, null)
      time.advance(1)
      assert.equal(child.killed, 'SIGKILL', 'its second run in the same PowerShell has no allowance')
      assert.equal(await second, null)
      time.advance(HOST_RESTART_MAX_MS)
    }
    for (let i = 0; i < HOST_STALL_LIMIT; i += 1) {
      assert.equal(host.refusing('gpu'), false)
      await round()
    }
    assert.equal(host.refusing('gpu'), true, 'three stalls, with slow answers in between')
    assert.equal(host.refusing('net'), false)
    const starts = ps.children.length
    assert.equal(await host.request('gpu', 10_000), null)
    assert.equal(ps.children.length, starts, 'nothing is started for it')
    host.stop()
  })

  test('an answer in its own time does clear a command’s stalls', async () => {
    const { time, ps, host } = setup()
    const answer = async (command: string, value: number): Promise<void> => {
      const asked = host.request(command, 1_000)
      const child = ps.children.at(-1)!
      child.say(`${child.written.at(-1)!.split(' ')[0]} ${value}\n`)
      assert.equal(await asked, value)
    }
    for (let i = 0; i < HOST_STALL_LIMIT * 2; i += 1) {
      await answer('net', 1)
      // Two stalls, then an answer in time: never three in a row.
      if (i % 3 === 2) {
        await answer('gpu', 2)
      } else {
        const gpu = host.request('gpu', 1_000)
        time.advance(1_000 + HOST_START_MS)
        assert.equal(await gpu, null)
        time.advance(HOST_RESTART_MAX_MS)
      }
    }
    assert.equal(host.refusing('gpu'), false)
    host.stop()
  })

  test('where PowerShell takes longer to start than it is given, the next one is given twice as long, up to a minute', async () => {
    const { time, ps, host } = setup()
    for (const given of [HOST_START_MS, 2 * HOST_START_MS, 4 * HOST_START_MS, HOST_START_MAX_MS, HOST_START_MAX_MS]) {
      const asked = host.request('net', 1_000)
      time.advance(1_000 + given - 1)
      assert.equal(ps.children.at(-1)!.killed, null, `${given} ms and its own time`)
      time.advance(1)
      assert.equal(await asked, null)
      assert.equal(ps.running().length, 0)
      time.advance(HOST_RESTART_MAX_MS)
    }
    // One that starts at last, from when the request has its own time.
    const net = host.request('net', 1_000)
    const child = ps.children.at(-1)!
    time.advance(HOST_START_MAX_MS)
    child.say('ready\n')
    time.advance(1_000 + HOST_FIRST_RUN_MS - 1)
    assert.equal(child.killed, null)
    child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
    assert.equal(await net, 1)
    host.stop()
  })

  test('a command that hangs keeps the others waiting as long after slow starts as before, and first of all or not', async () => {
    const { time, ps, host } = setup()
    /** One that takes `start` to start, answers `others` and never `command`. It lasts no longer for how it started. */
    const hangs = async (start: number, command: string, ...others: string[]): Promise<void> => {
      const asked = [...others, command].map((each) => host.request(each, 1_000))
      const child = ps.children.at(-1)!
      time.advance(start)
      child.say('ready\n')
      for (const _ of others) child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
      time.advance(1_000 + HOST_FIRST_RUN_MS - 1)
      assert.equal(child.killed, null, command)
      time.advance(1)
      assert.equal(child.killed, 'SIGKILL', `${command}, after ${others.join() || 'nothing'}`)
      assert.equal((await Promise.all(asked)).at(-1), null)
      time.advance(HOST_RESTART_MAX_MS)
    }
    /** One that does not start in the `given` time. */
    const slow = async (given: number): Promise<void> => {
      const asked = host.request('net', 1_000)
      time.advance(1_000 + given - 1)
      assert.equal(ps.running().length, 1, `${given} ms`)
      time.advance(1)
      assert.equal(ps.running().length, 0, `${given} ms`)
      assert.equal(await asked, null)
      time.advance(HOST_RESTART_MAX_MS)
    }
    await slow(HOST_START_MS)
    await slow(2 * HOST_START_MS)
    await hangs(3 * HOST_START_MS, 'gpu', 'net')
    // It was slow to start, so the next one has as long. Where the command that hangs is the first, it is not
    // the start that is slow.
    await hangs(3 * HOST_START_MS, 'proc')
    await slow(4 * HOST_START_MS)
    // One that starts at once puts it back.
    await hangs(0, 'gpu', 'net')
    await slow(HOST_START_MS)
    host.stop()
  })

  test('a PowerShell that is only slow to start is not taken for one that cannot run', async () => {
    const { time, ps, host } = setup()
    for (let i = 0; i < HOST_GIVE_UP_STARTS + 2; i += 1) {
      const asked = host.request('net', 1_000)
      time.advance(1_000 + HOST_START_MAX_MS)
      assert.equal(await asked, null, 'its first answer did not come in time')
      time.advance(HOST_RESTART_MAX_MS)
    }
    assert.equal(ps.children.length, HOST_GIVE_UP_STARTS + 2, 'still tried every pause')
    assert.equal(host.unavailable, false)
    // And a slow start is not held against the command that happened to be first.
    const net = host.request('net', 1_000)
    const child = ps.children.at(-1)!
    child.say(`${child.written.at(-1)!.split(' ')[0]} 1\n`)
    assert.equal(await net, 1)
    host.stop()
  })

  test('ask() says whether PowerShell answered at all', async () => {
    const { time, ps, host } = setup()
    const first = host.ask('proc', 1_000)
    const child = ps.children[0]!
    child.say(`${child.written.at(-1)!.split(' ')[0]} null\n`)
    assert.deepEqual(await first, { answered: true, value: null }, 'answered, with no reading: the handler failed')
    const lost = host.ask('proc', 1_000)
    child.exit()
    assert.deepEqual(await lost, { answered: false, value: null }, 'the process went before it answered')
    assert.deepEqual(await host.ask('proc', 1_000), { answered: false, value: null }, 'pausing before a restart: nothing was asked')
    assert.deepEqual(await host.ask('no such command!', 1_000), { answered: false, value: null })
    time.advance(HOST_RESTART_MAX_MS)
    host.stop()
    assert.deepEqual(await host.ask('proc', 1_000), { answered: false, value: null }, 'stopped')
  })

  test('when it ends by itself, cannot start, or its pipe breaks, what waits is answered null', async () => {
    const { time, ps, host } = setup()
    const a = host.request('net', 2_000)
    const b = host.request('disk', 2_000)
    ps.children[0]!.exit()
    assert.deepEqual([await a, await b], [null, null])
    assert.equal(time.pending, 1, 'only the pause is left')
    time.advance(5_000)
    const c = host.request('net', 2_000)
    ps.children[1]!.fail()
    assert.equal(await c, null)
    time.advance(10_000)
    const d = host.request('net', 2_000)
    ps.children[2]!.breakPipe()
    assert.equal(await d, null)
    assert.equal(ps.children[2]!.killed, 'SIGKILL', 'a process that cannot be written to is no use')
    host.stop()
  })

  test('a spawn that throws, or gives no pipes, is tried again later', async () => {
    const time = new FakeTime()
    let tries = 0
    const host = new PowerShellHost({ spawn: () => { tries += 1; throw new Error('spawn EAGAIN') }, timers: time, platform: 'win32', env: ENV })
    assert.equal(await host.request('net', 2_000), null)
    assert.equal(await host.request('net', 2_000), null)
    assert.equal(tries, 1, 'not again during the pause')
    time.advance(5_000)
    assert.equal(await host.request('net', 2_000), null)
    assert.equal(tries, 2)
    host.stop()
    let killed = 0
    const bare = new PowerShellHost({ spawn: () => ({ stdin: null, stdout: null, on: () => undefined, kill: () => { killed += 1; return true } }), timers: new FakeTime(), platform: 'win32', env: ENV })
    assert.equal(await bare.request('net', 2_000), null)
    assert.equal(killed, 1)
  })

  test('a line too long ends it', async () => {
    const { time, ps, host } = setup()
    const first = host.request('proc', 2_000)
    ps.children[0]!.say(`1 "${'x'.repeat(HOST_LINE_MAX)}`)
    assert.equal(ps.children[0]!.killed, 'SIGKILL')
    assert.equal(await first, null)
    time.advance(5_000)
    // Whole, newline and all, in one piece.
    const second = host.request('proc', 2_000)
    ps.children[1]!.say(`2 "${'x'.repeat(HOST_LINE_MAX)}"\n`)
    assert.equal(ps.children[1]!.killed, 'SIGKILL')
    assert.equal(await second, null)
    host.stop()
  })

  test('one that keeps saying what nobody asked ends, and waits as any that fails', async () => {
    const { time, ps, host } = setup()
    // Something that PowerShell prints by itself is only left out, with each question.
    for (let id = 1; id <= 5; id += 1) {
      const said = host.request('net', 2_000)
      ps.children[0]!.say(`${'a warning\r\n'.repeat(HOST_ODD_LINES_MAX)}${id} {"n":${id}}\n`)
      assert.deepEqual(await said, { n: id })
    }
    const last = host.request('net', 2_000)
    // All at once, or a few at a time; also what was asked before, said again.
    for (let i = 0; i < HOST_ODD_LINES_MAX; i += 10) ps.children[0]!.say('5 {"n":5}\n'.repeat(10))
    assert.equal(ps.children[0]!.killed, null)
    ps.children[0]!.say('x\n'.repeat(100_000))
    assert.equal(ps.children[0]!.killed, 'SIGKILL')
    assert.equal(await last, null)
    assert.equal(await host.request('net', 2_000), null)
    assert.equal(ps.children.length, 1, 'not again during the pause')
    // With nobody waiting for an answer either.
    time.advance(5_000)
    const more = host.request('net', 2_000)
    ps.children[1]!.say('6 {"n":6}\n')
    ps.children[1]!.say('7 {"n":7}\n')
    await more
    ps.children[1]!.say('x\n'.repeat(HOST_ODD_LINES_MAX + 1))
    assert.equal(ps.children[1]!.killed, 'SIGKILL')
    host.stop()
  })

  test('stop kills it for good and answers what waits', async () => {
    const { time, ps, host } = setup()
    const a = host.request('net', 2_000)
    const b = host.request('proc', 2_000)
    host.stop()
    assert.equal(ps.children[0]!.killed, 'SIGKILL')
    assert.deepEqual([await a, await b], [null, null])
    assert.equal(time.pending, 0, 'no timer left')
    time.advance(HOST_RESTART_MAX_MS)
    assert.equal(await host.request('net', 2_000), null)
    assert.equal(ps.children.length, 1, 'nothing starts after stop')
    // Stopped during a pause: the pause's timer goes too.
    const other = setup()
    void other.host.request('net', 2_000)
    other.ps.children[0]!.exit()
    other.host.stop()
    assert.equal(other.time.pending, 0)
    other.host.stop()
  })

  test('on anything but Windows nothing is started; nor for a command that is not one plain word', async () => {
    for (const platform of ['darwin', 'linux']) {
      const { ps, host } = setup(platform)
      assert.equal(await host.request('net', 2_000), null)
      assert.equal(ps.children.length, 0)
      host.stop()
    }
    const { ps, host } = setup()
    for (const command of ['', 'NET', 'net disk', 'net\n2 proc', 'x'.repeat(17), 'gpu;']) assert.equal(await host.request(command, 2_000), null, JSON.stringify(command))
    for (const timeout of [0, -1, Number.NaN]) assert.equal(await host.request('net', timeout), null)
    assert.equal(ps.children.length, 0)
  })

  test('one that goes ahead is asked before all that waits, and after what is being answered', async () => {
    const { ps, host } = setup()
    const all = [host.request('net', 2_000), host.request('gpu', 2_000), host.request('vms', 2_000, true)]
    const child = ps.children[0]!
    for (const id of [1, 2, 3]) child.say(`${id} ${id}\n`)
    assert.deepEqual(child.written, ['1 net\n', '2 vms\n', '3 gpu\n'])
    assert.deepEqual(await Promise.all(all), [1, 3, 2], 'each has its own answer')
    host.stop()
  })

  test('only so many requests may wait', async () => {
    const { ps, host } = setup()
    let answeredNull = 0
    const asked = Array.from({ length: HOST_QUEUE_MAX + 8 }, () => host.request('net', 2_000).then((value) => (value === null ? (answeredNull += 1) : 0)))
    await flush()
    assert.equal(answeredNull, 7, 'one is being answered, the queue is full, the rest are turned away')
    assert.deepEqual(ps.children[0]!.written, ['1 net\n'])
    host.stop()
    await Promise.all(asked)
    assert.equal(answeredNull, HOST_QUEUE_MAX + 8)
  })
})

test('the memory, the virtual machines and the speed are left alone after one stall; other commands after three', async () => {
  const { stallLimitOf, HOST_STALL_LIMIT } = await import('../src/win-host.ts')
  assert.equal(stallLimitOf('mem'), 1)
  assert.equal(stallLimitOf('vms'), 1)
  assert.equal(stallLimitOf('speed'), 1)
  assert.equal(stallLimitOf('cpu'), HOST_STALL_LIMIT, 'no longer a command')
  assert.equal(stallLimitOf('gpu'), HOST_STALL_LIMIT)
  assert.equal(stallLimitOf('constructor'), HOST_STALL_LIMIT, 'only its own keys')
})
