// One resident Windows PowerShell, asked for readings over its standard input and output.
//
// Windows ships no small command-line tools for a network adapter's byte counters, disk traffic,
// GPU utilisation, the battery or a process list with memory figures. What it has is .NET, and
// the way to it that every Windows has is powershell.exe (Windows PowerShell 5.1), which costs a
// few hundred ms of CPU each time it starts. So one is started with the first request and kept:
//
//   PowerShell says it started    ready
//   Node writes one line          <id> <command>
//   PowerShell answers with one   <id> <compact JSON>      (`<id> null` when the read failed)
//
// It does nothing between requests: there is no timer in the script, and every cadence, age and
// rate is worked out in TypeScript (src/win-system.ts, src/win-processes.ts), where it is tested.
// The script ends when its standard input closes, which is what happens when the worker dies, so
// it is never left behind. The commands:
//
//   mem    the raw "Memory" counters Task Manager's memory page is made of: available bytes,
//          commit charge and limit, paged and non-paged pool, and its "Cached" (the standby
//          lists and the modified list)
//   net    the adapter that is up, is neither loopback nor a tunnel, and has a default gateway
//          (the first with an IPv4 one): its name and cumulative bytes received and sent
//          (System.Net.NetworkInformation), or neither when there is none. To find it .NET lists every
//          adapter there is, which takes 80 ms of processor with 11 of them, against 0.3 to read one.
//          And how many adapters, addresses and routes there are (`k`), which is another count when a
//          network comes or goes; null where that cannot be read. They are counted before the list, for
//          what changes meanwhile to be seen the next time
//   nic    the same of the adapter that `net` found last, without listing any: null if it is not there
//          any more. Nor is it said to be up or not, which .NET only knows of those it lists
//   disk   cumulative bytes read and written over every physical disk: the raw values of the
//          PhysicalDisk counters "Disk Read Bytes/sec" and "Disk Write Bytes/sec", instance _Total
//   vol    each local fixed volume that is mounted, at a drive letter or in a folder (CIM's
//          Win32_Volume, DriveType 3; System.IO.DriveInfo's fixed drives where CIM cannot answer),
//          at most 32: where it is mounted, its label, its size and the space free on it; never a
//          network or removable drive, so a mapped share that has gone away cannot hold it up
//   gpu    a row for each GPU: its name, and of what kind it is; its memory, from what Windows writes in
//          the registry about it and from the "GPU Adapter Memory" counters; and its utilisation between this
//          request and the one before, from the "GPU Engine" counters (Windows 10 1709 and
//          later), so there is none in the first answer. A GPU has several engines (3D, copy,
//          video decode, ...), each with one counter per process using it: an engine's figure is
//          the sum over its processes, and the GPU's is its busiest engine, which is the one
//          figure Task Manager shows for a GPU. None of this wakes one that sleeps: no process
//          uses it, so it is at 0. Where Windows does not say which GPU is which, one row with
//          only the utilisation, if the computer has just one: that of the busiest of several
//          could be taken for another's.
//          Of an NVIDIA one it says too where it is on the PCI bus, as nvidia-smi does of each of
//          its own, when WMI has it.
//          A computer whose only display adapters are software ones (a virtual machine or a
//          server without a GPU: Microsoft's basic display adapter, Hyper-V's video) gets no
//          figure, though those too have engine counters. They are told by their device id (ROOT,
//          VMBUS or SWD) or by running on Windows' own basic display driver (display.inf: a
//          card with no driver of its maker's, as on most cloud machines), since Windows
//          translates their names.
//          WMI is asked both things with the first request, with a time limit, and not again
//   find   asks WMI those two things again, for when it did not have them: while a driver is
//          changed there may be no GPU. It says nothing
//   bat    the power line, the battery's charge and flags, and the seconds it has left
//          (System.Windows.Forms.SystemInformation.PowerStatus); and, of a computer with a battery,
//          the rate it charges or discharges at, what it holds, and what it can hold now and when it
//          was new, of several all together (Windows.Devices.Power.Battery, Windows 10 and later), and
//          how long that took, for one that is slow not to be asked more often (`ms`).
//          Where Windows does not give that report the rest comes without it, and it is not asked for
//          again in ten minutes. And how many times each has been charged, from WMI (BatteryCycleCount),
//          every six hours: many say 0, which is that they do not know. WMI's BatteryStaticData is not
//          asked for anything: the battery's serial number is in it.
//          A UPS connected by USB (a device of the driver HidBatt) is one more battery for Windows, all
//          together with the rest, and that of a virtual machine is made up, with only the charge of the
//          real one. Then `own` is false: the figures are not those of a battery of the computer's own
//   temp   the hottest ACPI thermal zone, in kelvin, from the "Thermal Zone Information"
//          counters: often the motherboard's zone, not the CPU's own sensor, which Windows does
//          not give without elevation. The GPU's own sensor, which Task Manager shows, is only
//          reached through native code (D3DKMTQueryAdapterInfo), which would mean compiling C#
//          from this PowerShell: security tools take that for an attack, so it is not asked here.
//          An NVIDIA GPU's comes from nvidia-smi instead (src/win-system.ts)
//   pow    the energy every CPU package has used since Windows started, in µWh, and when the
//          meter took it, in ms: the "Energy Meter" counters' `energy` and `time`, the instances
//          named for a package (`RAPL_Package0_PKG`), which are the processor's own energy
//          counter; null on a computer without that meter (a virtual machine, an older CPU)
//   speed  what Windows counts of how fast the processor goes, and its base speed (READ_SPEED in
//          src/cpu-speed.ts)
//   vms    how long the virtual machines of this computer have run since each started, in ms, all of
//          their processors added up: WSL 2, Docker Desktop, the sandbox and Hyper-V's own, by the
//          hypervisor's count of each virtual processor (the root's, which is Windows itself, are
//          counted apart). Windows has that time in its own as the kernel's. 0 with none; null where
//          there are some and that cannot be told: the counters cannot be read, or they are another
//          maker's (VMware's or VirtualBox's, where Windows' hypervisor is off), of which only the name
//          of their program is looked for; or on Windows Server, whose hypervisor shares out the
//          processors by itself, so that Windows does not count them. With it goes a number that is
//          another once any of them has gone: it takes its time with it, which nobody would see in
//          the sum while another works. One that starts adds only what it has run since. The first is
//          the hour, so that a PowerShell that starts again does not say one that was already said
//   proc   every process from one read of the "Process" counters: pid, parent pid, name,
//          cumulative CPU time, private working set and start time
//   wsls   each WSL that Windows' registry has for this user, at most 64: its id, its name, and the flags and the state
//          that say of which kind it is and whether it is installed (src/wsl.ts). Asked only for the panel that shows
//          them, and for those that the person has chosen
//
// .NET keeps what it learns of the counters for the life of the process, a missing or broken
// category included. So when a request fails, the script lets go of that (CloseSharedResources,
// once a minute at most) and the next request looks afresh: counters repaired meanwhile (`lodctr
// /R`) are found without restarting anything.
//
// .NET takes the counters' English names on every display language. Nothing here needs
// elevation, and no path, command line or window title is read at all: a process's name is its
// counter instance name, which is the image's file name without `.exe`.
//
// Cost, measured on a 4-core virtual machine with about 150 processes (tools/smoke-system.ts): the
// first answer comes about 4.5 s after the first request, PowerShell's start and its first use of
// the counters included; each later request is answered in 10 to 20 ms; the process holds about
// 65 MB and used under 1% of one core, asked every 7 s. On a Windows 11 desktop with 32 logical
// processors, an RTX 4090 and about 430 processes: the first answer took 6 to 7 s, later ones 10
// to 50 ms; the process held about 150 MB (130 MB private) and used 0.2% of one core with nobody
// looking, 1.2% with this computer's process list asked for every 3 s. `vms` takes it 3 ms, or 4 where
// it has to look at the names of 360 processes; how long each process has run, which has it too, 12. `speed` takes it
// half a millisecond with 16 logical processors.
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { StringDecoder } from 'node:string_decoder'
import { READ_SPEED } from './cpu-speed.ts'
import type { Timers } from './processes.ts'
import { spawn } from './start.ts'

/** NVIDIA's number on the PCI bus. */
export const NVIDIA_VENDOR = 0x10de

/** What the script answers to; anything else is answered `null`. */
export const HOST_COMMANDS = ['mem', 'net', 'nic', 'disk', 'vol', 'gpu', 'bat', 'proc', 'temp', 'pow', 'speed', 'vms', 'find', 'wsls'] as const

/** The first line of whatever PowerShell is given: only its own modules. Before its first command it
 *  may look through every one that has been installed, for this user or for all, which where there are
 *  hundreds took over 20 s in a virtual machine with an ARM processor. It holds for that process alone. */
export const OWN_MODULES = String.raw`$env:PSModulePath = $PSHOME + '\Modules'`

/**
 * The script, as powershell.exe is given it after `-Command`. Three things it must never hold:
 *   a double quote    Windows passes arguments as one command line, and a quote in one has to be
 *                     escaped in a way two parsers must agree on; with none, the text arrives as
 *                     it is written here (the script makes the quote JSON needs from its number)
 *   `$input`          PowerShell reads all of standard input itself, to the end, for a command
 *                     that mentions it, and the loop below would never see a line
 *   a backtick        PowerShell's escape character, and the end of this template
 * Written for Windows PowerShell 5.1. The counter names indexed out of a category read are in
 * lower case because that is how .NET keys them, whichever way PowerShell looks them up; and a
 * category's instances are walked with GetEnumerator, never `.Values`, which PowerShell may read
 * as the entry of that name (a process called `values`, say).
 */
export const HOST_SCRIPT = hostScript()

/** The same script, with `more` questions: a function for each and the line that asks it (src/ssh-windows.ts). */
export function hostScript(more: { functions: string; answers: string } = { functions: '', answers: '' }): string {
  return String.raw`
${OWN_MODULES}
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
try { [Console]::OutputEncoding = $utf8 } catch { }
$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$out.NewLine = [string][char]10
$q = [string][char]34
$bad = [regex]'[\x00-\x1f]'
$global:fmNic = $null
$global:fmDisk = $null
$global:fmGpu = $null
$global:fmGpus = $null
$global:fmPlaces = @{}
$global:fmReset = [DateTime]::MinValue
$global:fmForms = $false
$global:fmHv = $null
$global:fmVms = @{}
$global:fmSince = [long][Math]::Floor([DateTime]::UtcNow.Ticks / 10000)
$global:fmRateFrom = [DateTime]::MinValue
$global:fmCyclesFrom = [DateTime]::MinValue
$global:fmCycles = $null

function FmJson($value) {
  ConvertTo-Json -InputObject $value -Compress -Depth 4
}

function FmCount {
  try {
    $g = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    $n = foreach ($s in $g.GetIPv4GlobalStatistics(), $g.GetIPv6GlobalStatistics()) { $s.NumberOfInterfaces, $s.NumberOfIPAddresses, $s.NumberOfRoutes }
    $n -join ' '
  } catch { $null }
}

function FmNet {
  $k = FmCount
  $pick = $null
  $spare = $null
  foreach ($i in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($i.OperationalStatus -ne 'Up') { continue }
    $kind = $i.NetworkInterfaceType
    if ($kind -eq 'Loopback' -or $kind -eq 'Tunnel') { continue }
    $gates = $null
    try { $gates = $i.GetIPProperties().GatewayAddresses } catch { continue }
    foreach ($g in $gates) {
      $a = $g.Address
      if ($null -eq $a -or $a.Equals([System.Net.IPAddress]::Any) -or $a.Equals([System.Net.IPAddress]::IPv6Any)) { continue }
      if ($a.AddressFamily -eq 'InterNetwork') { $pick = $i; break }
      if ($null -eq $spare) { $spare = $i }
    }
    if ($null -ne $pick) { break }
  }
  if ($null -eq $pick) { $pick = $spare }
  $global:fmNic = $pick
  FmNic $k
}

function FmNic($k = (FmCount)) {
  if ($null -eq $global:fmNic) { return FmJson @{ k = $k } }
  try {
    $s = $global:fmNic.GetIPStatistics()
    FmJson @{ n = $global:fmNic.Name; rx = $s.BytesReceived; tx = $s.BytesSent; k = $k }
  } catch { $global:fmNic = $null }
}

function FmDisk {
  if ($null -eq $global:fmDisk) {
    $r = New-Object System.Diagnostics.PerformanceCounter('PhysicalDisk', 'Disk Read Bytes/sec', '_Total')
    $w = New-Object System.Diagnostics.PerformanceCounter('PhysicalDisk', 'Disk Write Bytes/sec', '_Total')
    $global:fmDisk = @($r, $w)
  }
  try {
    FmJson @{ r = $global:fmDisk[0].RawValue; w = $global:fmDisk[1].RawValue }
  } catch {
    $global:fmDisk = $null
    throw
  }
}

function FmVol {
  $rows = New-Object System.Collections.ArrayList
  $vols = $null
  try {
    $vols = @(Get-CimInstance -ClassName Win32_Volume -Filter 'DriveType=3' -Property Name, Label, Capacity, FreeSpace -OperationTimeoutSec 5)
  } catch { $vols = $null }
  if ($null -ne $vols -and $vols.Count -gt 0) {
    foreach ($v in $vols) {
      if ($rows.Count -ge 32) { break }
      if (-not $v.Name -or $v.Name.StartsWith('\\?\')) { continue }
      if ($null -eq $v.Capacity -or $null -eq $v.FreeSpace) { continue }
      [void]$rows.Add(@{ n = $v.Name; l = $v.Label; s = [long]$v.Capacity; f = [long]$v.FreeSpace })
    }
  } else {
    foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
      if ($rows.Count -ge 32) { break }
      if ($d.DriveType -ne [System.IO.DriveType]::Fixed) { continue }
      try {
        if (-not $d.IsReady) { continue }
        [void]$rows.Add(@{ n = $d.Name; l = $d.VolumeLabel; s = $d.TotalSize; f = $d.AvailableFreeSpace })
      } catch { }
    }
  }
  FmJson @($rows)
}

function FmWsls {
  $rows = New-Object System.Collections.ArrayList
  $root = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Lxss')
  if ($null -ne $root) {
    foreach ($k in $root.GetSubKeyNames()) {
      if ($rows.Count -ge 64) { break }
      $d = $root.OpenSubKey($k)
      if ($null -eq $d) { continue }
      [void]$rows.Add(@{ i = $k; n = $d.GetValue('DistributionName'); f = $d.GetValue('Flags'); s = $d.GetValue('State') })
      $d.Close()
    }
    $root.Close()
  }
  FmJson @($rows)
}

function FmByCard($counter) {
  $sums = @{}
  foreach ($e in $counter.GetEnumerator()) {
    if ($e.Key -match 'luid_(0x[0-9a-f]+_0x[0-9a-f]+)_') { $sums[$Matches[1]] = [long]$sums[$Matches[1]] + $e.Value.RawValue }
  }
  $sums
}

function FmFind {
  try {
    $real = @(Get-CimInstance -ClassName Win32_VideoController -Property PNPDeviceID, InfFilename, Name -OperationTimeoutSec 5 | Where-Object { $_.PNPDeviceID -and $_.PNPDeviceID -notmatch '^(ROOT|VMBUS|SWD)\\' -and $_.InfFilename -ne 'display.inf' -and $_.Name -notlike 'Microsoft Basic*' })
    if ($real.Count -gt 0 -or $null -eq $global:fmGpus) { $global:fmGpus = $real.Count }
    $keys = [string[]]@('{60B193CB-5276-4D0F-96FC-F173ABAD3EC6} 2', 'DEVPKEY_Device_BusNumber', 'DEVPKEY_Device_Address')
    foreach ($g in $real) {
      if ($g.PNPDeviceID -notmatch 'VEN_${NVIDIA_VENDOR.toString(16)}') { continue }
      $e = New-CimInstance -ClassName Win32_PnPEntity -Key DeviceID -Property @{ DeviceID = $g.PNPDeviceID } -ClientOnly
      $v = @{}
      foreach ($p in (Invoke-CimMethod -InputObject $e -MethodName GetDeviceProperties -Arguments @{ devicePropertyKeys = $keys } -OperationTimeoutSec 5).deviceProperties) { $v[$p.KeyName] = $p.Data }
      if ($null -ne $v[$keys[1]] -and $null -ne $v[$keys[2]]) { $global:fmPlaces[[string]$v[$keys[0]]] = 32 * [long]$v[$keys[1]] + ($v[$keys[2]] -shr 16) }
    }
  } catch { if ($null -eq $global:fmGpus) { $global:fmGpus = -1 } }
}

function FmCards {
  $data = (New-Object System.Diagnostics.PerformanceCounterCategory('GPU Adapter Memory')).ReadCategory()
  $own = FmByCard $data['dedicated usage']
  $lent = FmByCard $data['shared usage']
  $root = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\Microsoft\DirectX')
  if ($null -eq $root) { return }
  try {
    foreach ($k in $root.GetSubKeyNames()) {
      $a = $root.OpenSubKey($k)
      if ($null -eq $a) { continue }
      try {
        $luid = $a.GetValue('AdapterLuid')
        $size = $a.GetValue('DedicatedVideoMemory')
        $maker = $a.GetValue('VendorId')
        if ($null -eq $luid -or $null -eq $size -or $maker -eq 5140) { continue }
        $at = '0x{0:x8}_0x{1:x8}' -f ($luid -shr 32), ($luid -band 4294967295)
        if (-not $own.ContainsKey($at)) { continue }
        $r = @{ i = $at; v = $maker; t = $a.GetValue('AdapterType'); n = $a.GetValue('Description'); d = @($own[$at], $size); s = @([long]$lent[$at], $a.GetValue('SharedSystemMemory')) }
        if ($maker -eq ${NVIDIA_VENDOR}) { $r.b = $global:fmPlaces[[string]$luid] }
        $r
      } finally { $a.Close() }
    }
  } finally { $root.Close() }
}

function FmGpu {
  if ($null -eq $global:fmGpus) { FmFind }
  if ($global:fmGpus -eq 0) { return $null }
  if (-not [System.Diagnostics.PerformanceCounterCategory]::Exists('GPU Engine')) { return $null }
  $now = (New-Object System.Diagnostics.PerformanceCounterCategory('GPU Engine')).ReadCategory()['utilization percentage']
  if ($null -eq $now -or $now.Count -eq 0) { return $null }
  $old = $global:fmGpu
  $keep = @{}
  $sums = @{}
  foreach ($e in $now.GetEnumerator()) {
    $d = $e.Value
    $n = $d.InstanceName
    $s = $d.Sample
    $keep[$n] = $s
    if ($null -eq $old -or -not $old.ContainsKey($n)) { continue }
    if ($n -match 'luid_(0x[0-9a-f]+_0x[0-9a-f]+_phys_\d+_eng_\d+)_engtype_') {
      $k = $Matches[1]
      $v = 0
      try { $v = [System.Diagnostics.CounterSampleCalculator]::ComputeCounterValue($old[$n], $s) } catch { $v = 0 }
      $sums[$k] = [double]$sums[$k] + $v
    }
  }
  $global:fmGpu = $keep
  $use = @{}
  foreach ($e in $sums.GetEnumerator()) {
    $at = $e.Key.Substring(0, $e.Key.IndexOf('_phys_'))
    $use[$at] = [Math]::Min(100, [Math]::Max([double]$use[$at], $e.Value))
  }
  $rows = @()
  try { $rows = @(FmCards) } catch { }
  if ($rows.Count -eq 0 -and $global:fmGpus -eq 1) {
    foreach ($v in $use.GetEnumerator()) { if ($rows.Count -eq 0 -or $v.Value -gt $rows[0].p) { $rows = @(@{ p = $v.Value }) } }
  } elseif ($null -ne $old) {
    foreach ($r in $rows) { $r.p = [double]$use[$r.i] }
  }
  if ($rows.Count -eq 0) { return $null }
  FmJson $rows
}

function FmMem {
  $data = (New-Object System.Diagnostics.PerformanceCounterCategory('Memory')).ReadCategory()
  $v = @{}
  foreach ($k in 'available bytes', 'committed bytes', 'commit limit', 'pool paged bytes', 'pool nonpaged bytes', 'standby cache reserve bytes', 'standby cache normal priority bytes', 'standby cache core bytes', 'modified page list bytes') {
    $v[$k] = $null
    $c = $data[$k]
    if ($null -eq $c) { continue }
    foreach ($e in $c.GetEnumerator()) { $v[$k] = $e.Value.RawValue; break }
  }
  if ($null -eq $v['available bytes']) { return $null }
  $k = $null
  if ($null -ne $v['standby cache reserve bytes'] -and $null -ne $v['standby cache normal priority bytes'] -and $null -ne $v['standby cache core bytes'] -and $null -ne $v['modified page list bytes']) {
    $k = $v['standby cache reserve bytes'] + $v['standby cache normal priority bytes'] + $v['standby cache core bytes'] + $v['modified page list bytes']
  }
  FmJson @{ a = $v['available bytes']; c = $v['committed bytes']; cl = $v['commit limit']; pp = $v['pool paged bytes']; np = $v['pool nonpaged bytes']; k = $k }
}

function FmBat {
  if (-not $global:fmForms) {
    Add-Type -AssemblyName System.Windows.Forms
    $global:fmForms = $true
  }
  $p = [System.Windows.Forms.SystemInformation]::PowerStatus
  $r = @{ line = [int]$p.PowerLineStatus; flag = [int]$p.BatteryChargeStatus; pct = [int][Math]::Round(100 * $p.BatteryLifePercent); secs = [int]$p.BatteryLifeRemaining }
  if ($r.flag -band 128) { return FmJson $r }
  $r.own = -not ([Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\HidBatt\Enum', 'Count', 0) -gt 0 -or [Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\HARDWARE\DESCRIPTION\System\BIOS', 'SystemProductName', '') -match 'virtual|vmware')
  if ([DateTime]::UtcNow -ge $global:fmRateFrom) {
    $t = [DateTime]::UtcNow
    try {
      $b = [Windows.Devices.Power.Battery,Windows.Devices.Power,ContentType=WindowsRuntime]::AggregateBattery.GetReport()
      $r.rate = $b.ChargeRateInMilliwatts
      $r.left = $b.RemainingCapacityInMilliwattHours
      $r.full = $b.FullChargeCapacityInMilliwattHours
      $r.design = $b.DesignCapacityInMilliwattHours
    } catch { $global:fmRateFrom = [DateTime]::UtcNow.AddMinutes(10) }
    $r.ms = [long]([DateTime]::UtcNow - $t).TotalMilliseconds
  }
  if ([DateTime]::UtcNow -ge $global:fmCyclesFrom) {
    $global:fmCyclesFrom = [DateTime]::UtcNow.AddHours(6)
    $global:fmCycles = $null
    try { $global:fmCycles = @(Get-CimInstance -Namespace root/wmi -ClassName BatteryCycleCount -Property CycleCount -OperationTimeoutSec 5 | ForEach-Object { $_.CycleCount }) } catch { }
  }
  $r.cycles = $global:fmCycles
  FmJson $r
}

function FmTemp {
  $z = $null
  try {
    if ([System.Diagnostics.PerformanceCounterCategory]::Exists('Thermal Zone Information')) {
      $c = (New-Object System.Diagnostics.PerformanceCounterCategory('Thermal Zone Information')).ReadCategory()['temperature']
      if ($null -ne $c) {
        foreach ($e in $c.GetEnumerator()) {
          $k = $e.Value.RawValue
          if ($k -gt 0 -and ($null -eq $z -or $k -gt $z)) { $z = $k }
        }
      }
    }
  } catch { $z = $null }
  if ($null -eq $z) { return $null }
  FmJson @{ z = $z }
}

function FmPow {
  if (-not [System.Diagnostics.PerformanceCounterCategory]::Exists('Energy Meter')) { return $null }
  $data = (New-Object System.Diagnostics.PerformanceCounterCategory('Energy Meter')).ReadCategory()
  $en = $data['energy']
  $ti = $data['time']
  if ($null -eq $en -or $null -eq $ti) { return $null }
  $e = [long]0
  $t = $null
  foreach ($x in $en.GetEnumerator()) {
    if ($x.Value.InstanceName -notmatch '_pkg$') { continue }
    $e = $e + $x.Value.RawValue
    if ($null -eq $t) { $t = $ti[$x.Key].RawValue }
  }
  if ($null -eq $t) { return $null }
  FmJson @{ e = [long][Math]::Floor($e / 1000000); t = $t }
}

function FmSpeed {
  ${READ_SPEED.replace(/\n/g, '\n  ')}
  FmJson $s
}

function FmVms {
  $t = $null
  $ran = @{}
  try {
    $sum = [long]0
    foreach ($e in (New-Object System.Diagnostics.PerformanceCounterCategory('Hyper-V Hypervisor Virtual Processor')).ReadCategory()['% total run time'].GetEnumerator()) {
      if ($e.Key -eq '_total') { continue }
      $sum += $e.Value.RawValue
      $ran[$e.Key] = $e.Value.RawValue
    }
    if ($null -eq $global:fmHv) { $global:fmHv = (New-Object System.Diagnostics.PerformanceCounterCategory('Hyper-V Hypervisor Root Virtual Processor')).ReadCategory()['% total run time'].Count -gt 0 }
    if ($sum -gt 0 -or $global:fmHv) { $t = $sum }
  } catch { }
  if ($null -eq $t) {
    foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
      if ($p.ProcessName -match '^(vmmem|vmware.vmx|virtualboxvm|vboxheadless|qemu.system)') { return $null }
    }
    $t = 0
    $ran = @{}
  }
  if ($t -gt 0 -and [Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Control\ProductOptions', 'ProductType', $null) -ne 'WinNT') { return $null }
  $old = $global:fmVms
  foreach ($e in $old.GetEnumerator()) {
    if (-not $ran.ContainsKey($e.Key) -or $ran[$e.Key] -lt $e.Value) { $global:fmSince++; break }
  }
  $global:fmVms = $ran
  FmJson @{ t = [long][Math]::Floor($t / 10000); s = $global:fmSince }
}

function FmProc {
  $data = (New-Object System.Diagnostics.PerformanceCounterCategory('Process')).ReadCategory()
  $par = $data['creating process id']
  $cpu = $data['% processor time']
  $mem = $data['working set - private']
  $age = $data['elapsed time']
  $t = 0
  $rows = New-Object System.Collections.Generic.List[string]
  foreach ($e in $data['id process'].GetEnumerator()) {
    $k = $e.Key
    $d = $e.Value
    $n = $d.InstanceName
    $t = $d.Sample.TimeStamp100nSec
    if ($n -eq '_Total' -or $n -eq 'Idle') { continue }
    $rows.Add('[' + $d.RawValue + ',' + $par[$k].RawValue + ',' + $q + $bad.Replace($n, ' ').Replace('\', '\\').Replace($q, '\' + $q) + $q + ',' + $cpu[$k].RawValue + ',' + $mem[$k].RawValue + ',' + $age[$k].RawValue + ']')
  }
  '{' + $q + 't' + $q + ':' + $t + ',' + $q + 'p' + $q + ':[' + ($rows -join ',') + ']}'
}
${more.functions}
$out.WriteLine('ready')
$out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $at = $line.IndexOf(' ')
  if ($at -lt 1) { continue }
  $id = $line.Substring(0, $at)
  $r = $null
  try {
    $ErrorActionPreference = 'Stop'
    switch ($line.Substring($at + 1)) {
      'net' { $r = FmNet }
      'nic' { $r = FmNic }
      'disk' { $r = FmDisk }
      'vol' { $r = FmVol }
      'mem' { $r = FmMem }
      'gpu' { $r = FmGpu }
      'bat' { $r = FmBat }
      'proc' { $r = FmProc }
      'temp' { $r = FmTemp }
      'pow' { $r = FmPow }
      'speed' { $r = FmSpeed }
      'vms' { $r = FmVms }
      'find' { $r = FmFind }
      'wsls' { $r = FmWsls }${more.answers}
    }
  } catch {
    $r = $null
    if ($line.EndsWith(' gpu')) { $global:fmGpu = $null }
    if (([DateTime]::UtcNow - $global:fmReset).TotalSeconds -ge 60) {
      $global:fmReset = [DateTime]::UtcNow
      $global:fmDisk = $null
      try { [System.Diagnostics.PerformanceCounter]::CloseSharedResources() } catch { }
    }
  }
  if ($r -isnot [string] -or $r.Length -eq 0) { $r = 'null' }
  $out.WriteLine($id + ' ' + $r)
  $out.Flush()
}
`.trim()
}

/** Before the script: no banner, no profile (a person's own could print or take seconds), no
 *  prompt ever, and `-Command` with the script as plain text. Never `-EncodedCommand`, which
 *  security tools take for something hiding. */
export const HOST_FLAGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'] as const

const DEFAULT_SYSTEM_ROOT = 'C:\\Windows'

/** A Windows variable, whatever case its name is in: Windows ignores the case, but an
 *  environment copied into a plain object does not. */
export function readEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toUpperCase() === name.toUpperCase())
  return key === undefined ? undefined : env[key]
}

/** The first of the variables `names` that is a plain path on a lettered drive; `fallback`
 *  otherwise. */
function folderOf(env: NodeJS.ProcessEnv, names: readonly string[], fallback: string): string {
  for (const name of names) {
    const value = readEnv(env, name)
    if (value !== undefined && /^[A-Za-z]:\\[^/:*?"<>|\u0000-\u001f]*$/.test(value) && value.length <= 200) return value
  }
  return fallback
}

/** The Windows folder: `SystemRoot`, else `windir`, when it is a plain path on a lettered drive;
 *  `C:\Windows` otherwise. */
export function systemRoot(env: NodeJS.ProcessEnv): string {
  return folderOf(env, ['SystemRoot', 'windir'], DEFAULT_SYSTEM_ROOT)
}

/** The 64-bit Program Files folder: `ProgramW6432`, else `ProgramFiles`, as systemRoot checks
 *  them; `C:\Program Files` otherwise. */
export function programFiles(env: NodeJS.ProcessEnv): string {
  return folderOf(env, ['ProgramW6432', 'ProgramFiles'], 'C:\\Program Files')
}

/** Windows PowerShell by its full path, so that nothing on PATH can stand in for it. */
export function powershellPath(env: NodeJS.ProcessEnv): string {
  return path.win32.join(systemRoot(env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/** `env`, with what PowerShell cannot do without. Orca starts a worker with a short list of variables, and
 *  Windows programs look for their own files through SystemRoot: it is given should the list ever lack it. */
export function powershellEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return readEnv(env, 'SystemRoot') === undefined ? { ...env, SystemRoot: systemRoot(env) } : env
}

/** What PowerShellHost needs of a child process (a test seam). */
export type HostChild = {
  pid?: number | undefined
  stdin: { write(text: string): unknown; on(event: 'error', listener: (error: Error) => void): unknown } | null
  stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null
  on(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  kill(signal?: NodeJS.Signals): boolean
}
export type SpawnHost = (file: string, args: readonly string[], env: NodeJS.ProcessEnv) => HostChild

export const realSpawnHost: SpawnHost = (file, args, env) =>
  spawn(file, [...args], { stdio: ['pipe', 'pipe', 'ignore'], env, shell: false, windowsHide: true }) as unknown as HostChild

const realTimers: Timers = {
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms)
    handle.unref?.()
    return handle
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
}

/** How much longer than its own timeout a command may take the first time a process runs it: it may
 *  load the performance counters or WMI, which can take seconds. */
export const HOST_FIRST_RUN_MS = 10_000
/** And the same for PowerShell to start, which comes before (an estimate: well under a second as a
 *  rule, several on a computer that is busy, as one often is just after signing in). On a computer where
 *  it takes longer still, each one that is ended before it has started gives the next twice as long, up
 *  to HOST_START_MAX_MS: with the same time for all, none would ever get to answer. One that starts
 *  within HOST_START_MS puts it back. It is never given to a command, or one that hangs would keep
 *  the others waiting for as long. */
export const HOST_START_MS = 10_000
export const HOST_START_MAX_MS = 60_000
/** After a process that ended, stalled or could not be started, the next one waits: 5 s, then
 *  twice as long each time up to 5 minutes, and 5 s again only after a process that lasted
 *  5 minutes. */
export const HOST_RESTART_MIN_MS = 5_000
export const HOST_RESTART_MAX_MS = 5 * 60_000
/** After this many processes in a row that never answered anything, PowerShell is taken to be
 *  unusable here (blocked by policy, or in Constrained Language Mode, where the script cannot
 *  run): it is tried again only every HOST_GIVE_UP_MS, and `unavailable` says so meanwhile. */
export const HOST_GIVE_UP_STARTS = 5
export const HOST_GIVE_UP_MS = 60 * 60_000
/** A command that runs out of time this many times in a row is answered null, unasked, for
 *  HOST_FIRST_REFUSAL_MS the first time and HOST_GIVE_UP_MS after: each time it stalls,
 *  PowerShell is killed and every other reading waits. */
export const HOST_STALL_LIMIT = 3
export const HOST_FIRST_REFUSAL_MS = 10 * 60_000
/** Commands left alone after their first stall instead: asked with every reading, so each stall
 *  would cost every other reading its PowerShell every few seconds, and they are only detail (the
 *  memory rows, what part of the CPU's time is the system's, and how fast it goes). */
const STALL_LIMIT_OF: Readonly<Record<string, number>> = Object.freeze({ mem: 1, vms: 1, speed: 1 })
/** How many stalls in a row leave `command` alone. */
export function stallLimitOf(command: string): number {
  return Object.hasOwn(STALL_LIMIT_OF, command) ? STALL_LIMIT_OF[command]! : HOST_STALL_LIMIT
}
/** Longest answer line, in characters. A process list is about 80 bytes a process. */
export const HOST_LINE_MAX = 4 * 1024 * 1024
/** Requests that may wait at once; each reader asks for one thing at a time, so a handful do. */
export const HOST_QUEUE_MAX = 32
/** Lines that are no answer, since it was last asked something: PowerShell may print some by itself, and one of another
 *  computer (src/ssh-windows.ts) could go on for ever, where each costs as much as an answer. */
export const HOST_ODD_LINES_MAX = 50
/** No request may wait longer than this, whatever it asks for. */
const TIMEOUT_MAX_MS = 10 * 60_000
/** A command is one plain word, so a request can never carry a second line. */
const COMMAND = /^[a-z]{1,16}$/

/** What a request came to: `answered` only when PowerShell itself sent this request's line
 *  (its value may still be null: the handler failed). Not answered: nothing was asked (stopped,
 *  pausing, a command left alone) or the process went before it answered. */
export type HostAnswer = { answered: boolean; value: unknown }
const UNASKED: HostAnswer = Object.freeze({ answered: false, value: null })

type Waiting = { command: string; timeoutMs: number; resolve: (answer: HostAnswer) => void }

/**
 * One resident powershell.exe running HOST_SCRIPT, started with the first request. Requests are
 * answered one at a time, in order but for those that go `ahead`. The process is killed when an
 * answer does not come in time, a line runs past HOST_LINE_MAX or too many are no answer, and on `stop()`; whenever it goes,
 * by itself or not, everything waiting is answered null, and requests are answered null without
 * starting anything until a growing pause is over. `request` never rejects and never throws. On any
 * other platform nothing is started and every answer is null.
 */
export class PowerShellHost {
  private readonly spawnHost: SpawnHost
  private readonly timers: Timers
  private readonly platform: string
  private readonly file: string
  private readonly env: NodeJS.ProcessEnv
  /** Where there is one, it is who asks that says when another may be started, and there is no pause here. */
  private readonly mayStart: (() => boolean) | undefined
  /** The questions that are never left alone. */
  private readonly needed: readonly string[]
  private readonly startMaxMs: number
  private child: HostChild | null = null
  private decoder = new StringDecoder('utf8')
  /** What has come of a line, and how long that is. */
  private parts: string[] = []
  private size = 0
  /** How many have come that are no answer (HOST_ODD_LINES_MAX). */
  private odd = 0
  /** Whether this process has started: it has said so, or answered. */
  private ready = false
  /** Whether it has answered anything. */
  private answered = false
  private active: (Waiting & { id: number; timer: unknown; sentAt: number }) | null = null
  private queue: Waiting[] = []
  /** Ids go on across processes, so an answer from one is never taken for another's. */
  private nextId = 1
  private pause: unknown = null
  private restartDelay = HOST_RESTART_MIN_MS
  /** What the next process is given to start. */
  private startMs = HOST_START_MS
  /** When the running process was started, and how many in a row have ended without answering. */
  private startedAt = 0
  private barren = 0
  /** How many times in a row each command has run out of time, and which are left alone until when. */
  private readonly stalls = new Map<string, number>()
  private readonly refusedUntil = new Map<string, number>()
  private readonly refusals = new Map<string, number>()
  /** Commands the running process has answered: their first run in it is over. */
  private readonly warm = new Set<string>()
  private stopped = false
  private readonly mono: () => number

  constructor(deps: { spawn?: SpawnHost; timers?: Timers; platform?: string; env?: NodeJS.ProcessEnv; mono?: () => number; mayStart?: () => boolean; needed?: readonly string[]; startMaxMs?: number } = {}) {
    this.mayStart = deps.mayStart
    this.needed = deps.needed ?? []
    this.startMaxMs = deps.startMaxMs ?? HOST_START_MAX_MS
    this.mono = deps.mono ?? (() => performance.now())
    this.spawnHost = deps.spawn ?? realSpawnHost
    this.timers = deps.timers ?? realTimers
    this.platform = deps.platform ?? process.platform
    const env = deps.env ?? process.env
    this.file = powershellPath(env)
    this.env = powershellEnv(env)
  }

  /** Whether a PowerShell process is running now. */
  get running(): boolean {
    return this.child !== null
  }

  /** Whether it runs, and PowerShell has said that it started. */
  get isReady(): boolean {
    return this.child !== null && this.ready
  }

  /**
   * Asks for one reading: the parsed JSON of the answer, or null when there is none (the read
   * failed, PowerShell did not answer in time, it ended, it is not running and may not be started
   * yet, or the command is being left alone). "In time" is `timeoutMs` from when the request is
   * sent, or from when a new process has started, and HOST_FIRST_RUN_MS more for a command's first
   * run in a process. The time a request waits for the ones before it does not count, so a caller
   * with a deadline of its own keeps its own.
   * `ahead`: of all that waits, for one that takes next to nothing and that somebody waits for.
   */
  request(command: string, timeoutMs: number, ahead = false): Promise<unknown | null> {
    return this.ask(command, timeoutMs, ahead).then((answer) => answer.value)
  }

  /** `request`, saying as well whether PowerShell answered at all: a caller that counts failures
   *  must not count the times nothing was asked. */
  ask(command: string, timeoutMs: number, ahead = false): Promise<HostAnswer> {
    if (this.platform !== 'win32' || this.stopped || this.pause !== null || this.queue.length >= HOST_QUEUE_MAX) return Promise.resolve(UNASKED)
    if (typeof command !== 'string' || !COMMAND.test(command) || !(timeoutMs > 0)) return Promise.resolve(UNASKED)
    const refused = this.refusedUntil.get(command)
    if (refused !== undefined) {
      if (this.mono() < refused) return Promise.resolve(UNASKED)
      // Its hour is up: one more try, and one more stall puts it back.
      this.refusedUntil.delete(command)
      this.stalls.set(command, stallLimitOf(command) - 1)
    }
    return new Promise((resolve) => {
      this.queue[ahead ? 'unshift' : 'push']({ command, timeoutMs: Math.min(timeoutMs, TIMEOUT_MAX_MS), resolve })
      this.send()
    })
  }

  /** Whether `command` is being left alone for now: it ran out of time HOST_STALL_LIMIT times in
   *  a row. A caller can then say that its reading cannot be had, not that it failed just now. */
  refusing(command: string): boolean {
    const until = this.refusedUntil.get(command)
    return until !== undefined && this.mono() < until
  }

  /** True while PowerShell looks unusable on this computer: HOST_GIVE_UP_STARTS processes in a
   *  row ended without answering anything. It is still tried again, once an hour. */
  get unavailable(): boolean {
    return this.barren >= HOST_GIVE_UP_STARTS
  }

  /** Kills the process and answers everything waiting with null. For good: a request made after
   *  this is answered null and starts nothing, so a late one cannot leave a PowerShell running. */
  stop(): void {
    this.stopped = true
    this.timers.clearTimeout(this.pause)
    this.pause = null
    this.kill()
    this.release()
  }

  /** Writes the next waiting request, starting PowerShell first when none runs. */
  private send(): void {
    if (this.active || this.queue.length === 0) return
    if (!this.child && this.mayStart?.() === false) return this.release()
    if (!this.child && !this.start()) {
      // Nothing started at all: as barren as a process that never answered.
      this.ready = this.answered = false
      this.failed()
      return
    }
    const child = this.child
    const next = this.queue.shift()
    if (!child || !next) return
    const id = this.nextId++
    this.odd = 0
    this.active = { ...next, id, timer: null, sentAt: this.mono() }
    this.limit(next.timeoutMs + (this.ready ? this.firstRunMs(next.command) : this.startMs))
    try {
      child.stdin?.write(`${id} ${next.command}\n`)
    } catch {
      this.failed()
    }
  }

  private firstRunMs(command: string): number {
    return this.warm.has(command) ? 0 : HOST_FIRST_RUN_MS
  }

  /** Gives the request that is being answered `ms` from now. */
  private limit(ms: number): void {
    const active = this.active!
    this.timers.clearTimeout(active.timer)
    active.timer = this.timers.setTimeout(() => {
      if (this.active !== active) return
      // The same command, too slow again and again (a counter provider or WMI that hangs):
      // asking it only costs every other reading its PowerShell, so it is left alone a while.
      // Not where it was PowerShell that did not start, which is not the command's doing.
      if (this.ready) {
        const stalls = (this.stalls.get(active.command) ?? 0) + 1
        this.stalls.set(active.command, stalls)
        if (stalls >= stallLimitOf(active.command) && !this.needed.includes(active.command)) {
          // Ten minutes the first time (it may have been a bad moment), an hour after that.
          const before = this.refusals.get(active.command) ?? 0
          this.refusals.set(active.command, before + 1)
          this.refusedUntil.set(active.command, this.mono() + (before === 0 ? HOST_FIRST_REFUSAL_MS : HOST_GIVE_UP_MS))
        }
      }
      this.failed(true)
    }, ms)
  }

  private start(): boolean {
    let child: HostChild
    try {
      child = this.spawnHost(this.file, [...HOST_FLAGS, HOST_SCRIPT], this.env)
    } catch {
      return false
    }
    const ended = (): void => {
      if (this.child === child) this.failed()
    }
    // A program that cannot be started says so in an `error` event, which must be listened for.
    child.on('error', ended)
    child.on('exit', ended)
    if (!child.stdin || !child.stdout) {
      try {
        child.kill('SIGKILL')
      } catch {
        // Never started.
      }
      return false
    }
    // Writing to a process that has gone fails in an event of the pipe's own.
    child.stdin.on('error', ended)
    child.stdout.on('data', (chunk) => this.take(child, chunk))
    this.child = child
    this.decoder = new StringDecoder('utf8')
    this.ready = false
    this.answered = false
    this.warm.clear()
    this.startedAt = this.mono()
    return true
  }

  /** Output arrives in pieces that need not end where a line, or even a character, does. Each is looked at once,
   *  however small: over SSH the host chooses them. */
  private take(child: HostChild, chunk: Buffer | string): void {
    if (this.child !== child) return
    const lines = (typeof chunk === 'string' ? chunk : this.decoder.write(chunk)).split('\n')
    for (const [i, text] of lines.entries()) {
      this.parts.push(text)
      this.size += text.length
      if (this.size > HOST_LINE_MAX) return this.failed()
      if (i === lines.length - 1) return
      const line = this.parts.join('')
      this.parts = []
      this.size = 0
      this.answer(line)
      if (this.child !== child) return
    }
  }

  private started(): void {
    this.ready = true
    if (this.mono() - this.startedAt <= HOST_START_MS) this.startMs = HOST_START_MS
  }

  private answer(line: string): void {
    const active = this.active
    const text = line.replace(/^\uFEFF/, '').replace(/\r$/, '')
    if (!this.ready && text === 'ready') {
      this.started()
      // What it took to start is not of the request that waits for it.
      if (active) {
        active.sentAt = this.mono()
        this.limit(active.timeoutMs + this.firstRunMs(active.command))
      }
      return
    }
    const space = text.indexOf(' ')
    // Any line but the answer waited for is dropped: one for a request already given up on, or
    // something PowerShell printed by itself.
    if (!active || space < 1 || text.slice(0, space) !== String(active.id)) {
      this.odd += 1
      if (this.odd > HOST_ODD_LINES_MAX) this.failed()
      return
    }
    this.timers.clearTimeout(active.timer)
    this.active = null
    if (!this.ready) this.started()
    this.answered = true
    this.barren = 0
    // The command is well again only when it answered within its own time: an answer that needed
    // the first-run allowance would otherwise wipe the slate each time PowerShell is started
    // again, and a command that is always a little too slow would never be left alone.
    if (this.mono() - active.sentAt <= active.timeoutMs) {
      this.stalls.delete(active.command)
      this.refusals.delete(active.command)
    }
    this.warm.add(active.command)
    let value: unknown = null
    try {
      value = JSON.parse(text.slice(space + 1))
    } catch {
      // Not JSON: no reading, but the process answered, so it stays.
      value = null
    }
    active.resolve({ answered: true, value })
    this.send()
  }

  /** This process is of no more use (it ended, stalled, or wrote a line too long), or none could
   *  be started: it is killed, everything waiting is answered null, and the pause begins. */
  private failed(timedOut = false): void {
    // The pause grows with each failure and starts over only after a process that lasted: one
    // answer does not count, or a PowerShell that answers `net` and then stalls on a counter
    // would be started again every few seconds for good.
    const lasted = this.child !== null && this.mono() - this.startedAt >= HOST_RESTART_MAX_MS
    // A process that was only slow (a disk busy after sign-in) is not one that cannot run: only
    // one that ended, or never started, without a word counts towards giving up.
    if (!this.answered && !timedOut) this.barren += 1
    if (!this.ready && timedOut) this.startMs = Math.min(this.startMaxMs, this.startMs * 2)
    this.kill()
    this.release()
    if (this.stopped || this.pause !== null || this.mayStart) return
    if (lasted) this.restartDelay = HOST_RESTART_MIN_MS
    const delay = this.barren >= HOST_GIVE_UP_STARTS ? HOST_GIVE_UP_MS : this.restartDelay
    this.restartDelay = Math.min(HOST_RESTART_MAX_MS, this.restartDelay * 2)
    this.pause = this.timers.setTimeout(() => {
      this.pause = null
    }, delay)
  }

  private release(): void {
    const waiting: Waiting[] = this.active ? [this.active, ...this.queue] : this.queue
    if (this.active) this.timers.clearTimeout(this.active.timer)
    this.active = null
    this.queue = []
    for (const w of waiting) w.resolve(UNASKED)
  }

  private kill(): void {
    const child = this.child
    this.child = null
    this.parts = []
    this.size = 0
    if (!child) return
    try {
      child.kill('SIGKILL')
    } catch {
      // Already gone.
    }
  }
}
