// The beacon: one compact log line per interval that a paired desktop reads back with
// `orca plugin logs <key> --environment <id> --json`.
//
// Compatibility: the version stays 1 for as long as fields are only added. A reader ignores keys
// it does not know, and every key added since Fleet Monitor's first release (`cg`; `mm` in its 1.1;
// `nw`, `dk`, `gp`, `bt` and `pl` in 1.2; `wm` in 1.3; `fv` in 1.4; `sw`, `pw`, `sp`, `cs`, `ab`, `td`, `gx`, `wi`, `k`
// and `rs` in `gp`, `s` in `pw` and `f` in `mm` here) is optional, so a machine that runs any Fleet Monitor is read too.
//
// Any computer paired with this one reads it. What is private to this one is not in a sample, so that it
// cannot get here: see src/addresses.ts.
// The process list travels in lines of its own (src/process-line.ts), which beacon readers skip.
import { ABOUT_MAX, memoryTypeOf, plausibleSpeed, saidOf } from './about.ts'
import { wearOf, withWatts } from './battery.ts'
import { clipText, COUNT_LIMITS, firstEntries, GPU_NUMBERS, GPUS_MAX, isPluginVersion, isTime, lastEntries } from './bounds.ts'
import { groupsFit } from './core-groups.ts'
import { plausibleMhz } from './cpu-speed.ts'
import { cpuNameOf } from './cpu-name.ts'
import { DAY_MAX_BYTES } from './daily-traffic.ts'
import { DAYS_TOLD } from './days.ts'
import { GPU_NAME_MAX, isInterfaceName, MAX_VOLUMES, plausibleWatts, POWER_MAX_W, TEMP_MAX_C, TEMP_MIN_C, VOLUME_NAME_MAX } from './mac-system.ts'
import type { About, BatteryReading, BatteryWear, BeaconRecord, CoreGroup, DayTotals, DiskReading, GpuReading, LocalSample, MacMemory, MacSystem, MemoryKind, MemoryKit, NetReading, OtherGpu, PowerReading, PressureLevel, SpeedReading, TempReading, VolumeReading, WinMemory } from './model.ts'
import { isWslId } from './wsl-id.ts'

/** Fleet Monitor's own, kept so that a machine that runs it is read as one that runs FleetStats. */
export const BEACON_PREFIX = 'FLEETMON1 '
export const BEACON_VERSION = 1
/** Orca cuts a worker log line at 8192 characters without saying so, and every version reads one that long: stay
 *  under that. All there is to tell of a computer with 512 cores and eight GPUs, each thing at its longest, takes
 *  some 7,700. */
export const BEACON_MAX_CHARS = 7_900
export const BEACON_INTERVAL_MS = 5_000
/** A beacon older than this many intervals is stale. */
export const BEACON_STALE_INTERVALS = 3
const TEXT_LIMIT = 96

type Wire = {
  v: number
  r: string
  q: number
  t: number
  iv: number
  h: string
  p: string
  a: string
  rl: string
  m: string
  n: number
  u: number
  c: number | null
  /** How much of `c` was the system's own work. */
  cs?: number
  pc?: number[]
  /** Core groups over `pc`: [kind, start, count], kind `P` (performance) or `E` (efficiency). */
  cg?: [string, number, number][]
  mt: number
  mf: number
  /** Absent when the writer does not know it. */
  l?: [number, number, number]
  /** A Mac's memory as Activity Monitor counts it. See WireMac. */
  mm?: WireMac
  /** Network, disk, GPU and battery. See WireNet and the rest. */
  nw?: WireNet
  dk?: WireDisk
  gp?: WireGpu
  /** The other GPUs it has. See WireOther. */
  gx?: WireOther[]
  sw?: [number, number]
  bt?: WireBattery
  /** CPU and GPU temperature. See WireTemp. */
  tp?: WireTemp
  /** The watts the CPU and the GPU draw. See WirePower. */
  pw?: WirePower
  /** How fast the processor goes. See WireSpeed. */
  sp?: WireSpeed
  /** A Windows computer's memory as Task Manager shows it. See WireWinMemory. */
  wm?: WireWinMemory
  /** What the computer is, once it has been read. See WireAbout. */
  ab?: WireAbout
  /** How much it has received and sent each day. See WireTraffic. */
  td?: WireTraffic
  /** Of a WSL, what tells it from any other (src/wsl-id.ts), in one line of every so many: some 25 characters. */
  wi?: string
  /** 1 when this copy also writes process lines (publishing on). 2 when it cannot list its
   *  processes at all (a Windows machine whose PowerShell cannot run the reader). */
  pl?: 1 | 2
  /** The writer's version; empty when it could not read its own. Absent from a Fleet Monitor
   *  before 1.4. */
  fv?: string
}

/** `nw`: the default interface and its bytes per second in (`r`) and out (`t`), absent on the
 *  first reading; `a`, how old in ms, only when carried over a failed read. */
type WireNet = { i: string; r?: number; t?: number; a?: number }
/** `dk`: the main volume's size (`s`) and used bytes (`u`), with their age (`sa`, ms); bytes per
 *  second read (`r`) and written (`w`) over every disk, with their age (`ia`, ms); and every
 *  local volume (`v`): [name, size, used, 1 for the main one else 0], the main one first, with one 1
 *  more for one that nothing can be written to. */
type WireDisk = { s?: number; u?: number; sa?: number; r?: number; w?: number; ia?: number; v?: WireVolume[] }
type WireVolume = [name: string, size: number, used: number, main: 0 | 1, readOnly?: 1]
/** `gp`: GPU utilisation % (`u`) and its age (`a`, ms); its name (`n`); its memory in use and in
 *  all, in bytes (`mem`), with `sh` 1 when that is the computer's own, and `rs` 1 when the computer keeps it for
 *  this one, which is in its processor; and the number it goes by while its
 *  writer runs (`k`), left out when it is 0. */
type WireGpu = { u: number; a?: number; n?: string; mem?: [number, number]; sh?: 1; rs?: 1; k?: number }
/** `gx`: each of the others, with a number of its own (`k`), and what of the first is in `tp` and `pw`: its
 *  temperature (`c`, in whole °C), its watts (`w`, to one decimal) and that it is at rest (`o` 1). With two there
 *  are some 110 characters more in the line, and with eight some 720. */
type WireOther = WireGpu & { k: number; c?: number; w?: number; o?: 1 }
/** `tp`: CPU (`c`) and GPU (`g`) temperature in whole °C; `z` 1 when the CPU figure is an ACPI
 *  thermal zone, `o` 1 when the GPU is at rest with its sensors off; age in ms (`a`). */
type WireTemp = { c?: number; g?: number; z?: 1; o?: 1; a?: number }
/** `pw`: the watts the CPU (`c`) and the first GPU (`g`) draw, to one decimal; age in ms (`a`). Where another GPU says
 *  its own too, those of all of them (`s`), some 10 characters, or null while one of them does not. */
type WirePower = { c?: number; g?: number; s?: number | null; a?: number }
/** `sp`: how fast the processor goes now (`c`) and its base speed (`b`), in MHz: some 24 characters. */
type WireSpeed = { c?: number; b?: number }
/** `bt`: a battery (`b` 1) or none (`b` 0); its charge % (`p`); state `c` charging, `d`
 *  discharging, `f` charged, `n` not charging (`st`); power source `a` AC, `b` battery, `u` UPS
 *  (`ps`); minutes remaining (`m`); the watts that go into it, or out of it below zero, to one
 *  decimal (`w`); age in ms (`a`); and how worn it is (`h`), which is not in every line, and has nothing
 *  in it when that is not known. */
type WireBattery = { b: 0 | 1; p?: number; st?: 'c' | 'd' | 'f' | 'n'; ps?: 'a' | 'b' | 'u'; m?: number; w?: number; a?: number; h?: WireWear }
/** `h`, of `bt`: what the battery holds when full, now (`f`) and when it was new (`n`), in Wh, or in mAh when
 *  `mah` is 1; and how many times each has been charged (`c`). */
type WireWear = { f?: number; n?: number; mah?: 1; c?: number[] }

/** `wm`: bytes available (`a`), committed (`c`) of the commit limit (`cl`), cached (`k`), paged
 *  (`pp`) and non-paged pool (`np`); a figure that could not be read is left out; `ag`, how old in
 *  ms, only when carried over a failed read. */
type WireWinMemory = { a: number; c?: number; cl?: number; k?: number; pp?: number; np?: number; ag?: number }

/** `ab`: its system (`o`) and its model (`m`), with `b` 1 when that is only its board's; how many modules
 *  of memory there is a place for (`s`), when that is known; and each kind of module there is (`k`). Of a WSL,
 *  all but the system is of the computer its Windows is on, and goes apart (`w`). It is in one line of every so
 *  many, and all of it is in that one. */
type WireAbout = { o?: string; m?: string; b?: 1; s?: number; k?: WireKind[]; w?: WireAbout }
/** Bytes of one; where each is; its type; what it runs at and the most it can; its maker and its part; and
 *  1 when it is built in. The last ones are left out when there is nothing of them, and the others are null. */
type WireKind = [bytes: number, at: number[], ...rest: (string | number | null)[]]

/** `td`: the day it is there and the first one it counted, by their number since 1970; and from that day
 *  back, the kB received and sent on each of the last DAYS_TOLD, or 0 for one that was not counted. It is in
 *  one line of every so many. */
type WireTraffic = [today: number, since: number, ...days: ([received: number, sent: number] | 0)[]]

const WIRE_STATE: Record<NonNullable<BatteryReading['state']>, NonNullable<WireBattery['st']>> = { charging: 'c', discharging: 'd', charged: 'f', 'not-charging': 'n' }
const WIRE_SOURCE: Record<NonNullable<BatteryReading['source']>, NonNullable<WireBattery['ps']>> = { ac: 'a', battery: 'b', ups: 'u' }

/** A key with a number, or nothing for null/undefined. */
function opt<K extends string>(key: K, value: number | null | undefined, round = true): { [P in K]?: number } {
  return (value === null || value === undefined || !Number.isFinite(value) ? {} : { [key]: round ? Math.round(value) : value }) as { [P in K]?: number }
}

/** The volumes for `dk.v`: at most MAX_VOLUMES, each named in at most VOLUME_NAME_MAX characters. */
function encodeVolumes(volumes: readonly VolumeReading[] | undefined): Pick<WireDisk, 'v'> {
  const v: WireVolume[] = []
  for (const vol of volumes ?? []) {
    if (v.length >= MAX_VOLUMES) break
    const name = clipText(vol.name, VOLUME_NAME_MAX)
    if (!name || !Number.isSafeInteger(vol.totalBytes) || !Number.isSafeInteger(vol.usedBytes)) continue
    const row: WireVolume = [name, vol.totalBytes, vol.usedBytes, vol.main ? 1 : 0]
    if (vol.readOnly) row[4] = 1
    v.push(row)
  }
  return v.length > 0 ? { v } : {}
}

/** `dk.v` back to volumes: names as text, bounded; a row out of shape is left out. */
function decodeVolumes(raw: unknown): VolumeReading[] | null {
  const out: VolumeReading[] = []
  for (const row of firstEntries(raw, MAX_VOLUMES)) {
    if (!Array.isArray(row)) continue
    const name = str(row[0], VOLUME_NAME_MAX)
    const total = within(row[1], 1, MAX_VOLUME_BYTES)
    const used = total === null ? null : within(row[2], 0, total)
    if (!name || total === null || used === null) continue
    out.push({ name, totalBytes: total, usedBytes: used, ...(row[3] === 1 ? { main: true } : {}), ...(row[4] === 1 && { readOnly: true as const }) })
  }
  return out.length > 0 ? out : null
}

type WireSystem = Pick<Wire, 'nw' | 'dk' | 'gp' | 'gx' | 'bt' | 'tp' | 'pw' | 'sp' | 'wm' | 'sw'>

function encodeSystem(system: MacSystem | null | undefined, told: MacSystem | null | undefined): WireSystem {
  if (!system) return {}
  const out: WireSystem = {}
  if (system.swap) out.sw = [system.swap.used, system.swap.total]
  const { net, disk, gpu, battery, temp, power, speed, winMemory } = system
  if (net && isInterfaceName(net.iface)) out.nw = { i: net.iface, ...opt('r', net.rxBytesPerSec), ...opt('t', net.txBytesPerSec), ...opt('a', net.ageMs) }
  if (disk) {
    const dk: WireDisk = {
      ...opt('s', disk.totalBytes),
      ...opt('u', disk.usedBytes),
      ...opt('sa', disk.spaceAgeMs),
      ...opt('r', disk.readBytesPerSec),
      ...opt('w', disk.writeBytesPerSec),
      ...opt('ia', disk.ioAgeMs),
      ...encodeVolumes(disk.volumes)
    }
    if (Object.keys(dk).length > 0) out.dk = dk
  }
  if (gpu && Number.isFinite(gpu.percent)) out.gp = { ...encodeGpu(gpu), ...(gpu.id && { k: gpu.id }) }
  if (system.gpus?.length) {
    out.gx = system.gpus.slice(0, GPUS_MAX - 1).map((other) => ({ k: other.id, ...encodeGpu(other), ...opt('c', other.celsius), ...(other.watts === undefined ? {} : { w: round1(other.watts) }), ...(other.asleep && { o: 1 as const }) }))
  }
  if (temp && (temp.cpuC !== null || temp.gpuC !== null || temp.gpuOff)) {
    out.tp = {
      ...opt('c', temp.cpuC),
      ...opt('g', temp.gpuC),
      ...(temp.cpuZone && temp.cpuC !== null ? { z: 1 as const } : {}),
      ...(temp.gpuOff && temp.gpuC === null ? { o: 1 as const } : {}),
      ...opt('a', temp.ageMs)
    }
  }
  if (power && [power.cpuW, power.gpuW, power.gpusW].some((watts) => typeof watts === 'number')) {
    const { gpusW } = power
    out.pw = { ...opt('c', power.cpuW, false), ...opt('g', power.gpuW, false), ...(gpusW !== undefined && { s: gpusW && round1(gpusW) }), ...opt('a', power.ageMs) }
  }
  if (speed) out.sp = { ...opt('c', speed.mhz), ...opt('b', speed.baseMhz) }
  if (battery) {
    out.bt = {
      b: battery.present ? 1 : 0,
      ...opt('p', battery.percent),
      ...(battery.state ? { st: WIRE_STATE[battery.state] } : {}),
      ...(battery.source ? { ps: WIRE_SOURCE[battery.source] } : {}),
      ...opt('m', battery.minutesRemaining),
      ...(battery.watts === undefined ? {} : { w: round1(battery.watts) }),
      ...opt('a', battery.ageMs),
      ...(battery.present && !(told && JSON.stringify(battery.wear) === JSON.stringify(told.battery?.wear)) && { h: encodeWear(battery.wear ?? {}) })
    }
  }
  if (winMemory && Number.isFinite(winMemory.available)) {
    out.wm = {
      a: Math.round(winMemory.available),
      ...opt('c', winMemory.committed),
      ...opt('cl', winMemory.commitLimit),
      ...opt('k', winMemory.cached),
      ...opt('pp', winMemory.pagedPool),
      ...opt('np', winMemory.nonPagedPool),
      ...opt('ag', winMemory.ageMs)
    }
  }
  return out
}

function encodeGpu({ percent, ageMs, name, vram }: GpuReading): WireGpu {
  const called = clipText(name, GPU_NAME_MAX)
  return { u: Math.round(percent), ...opt('a', ageMs), ...(called && { n: called }), ...(vram && { mem: [vram.used, vram.total] }), ...(vram?.shared && { sh: 1 as const }), ...(vram?.reserved && { rs: 1 as const }) }
}

/** A GPU in another machine's `gp` or in its `gx`; null without how busy it is. */
function decodeGpu(raw: unknown): GpuReading | null {
  const gp = record(raw)
  const percent = gp && within(gp.u, 0, 100)
  if (!gp || percent === null) return null
  const [age, vram, name] = [ageOf(gp.a), memoryPair(gp.mem), str(gp.n, GPU_NAME_MAX)]
  return { percent, ...(age === undefined ? {} : { ageMs: age }), ...(vram && { vram: { ...vram, ...(gp.sh === 1 && { shared: true as const }), ...(gp.rs === 1 && { reserved: true as const }) } }), ...(name && { name }) }
}

/** The number that a GPU goes by, if it is one that there is. */
function numberOf(raw: unknown): number | null {
  const number = within(record(raw)?.k, 0, GPU_NUMBERS - 1)
  return Number.isInteger(number) ? number : null
}

/** The others, each with a number that no other has: one without it could be taken for another. */
function decodeOthers(raw: unknown, first: number | null): OtherGpu[] {
  const taken = new Set([first])
  return firstEntries(raw, GPUS_MAX - 1).flatMap((one): OtherGpu[] => {
    const [gpu, id] = [decodeGpu(one), numberOf(one)]
    if (!gpu || id === null || taken.has(id)) return []
    taken.add(id)
    const { c, w, o } = one as Record<string, unknown>
    const [celsius, watts] = [within(c, TEMP_MIN_C, TEMP_MAX_C), plausibleWatts(w)]
    return [{ ...gpu, id, ...(celsius !== null && { celsius: Math.round(celsius) }), ...(watts !== null && { watts }), ...(o === 1 && { asleep: true as const }) }]
  })
}

function encodeWear({ capacity, cycles }: BatteryWear): WireWear {
  return { ...(capacity && { f: capacity.now, n: capacity.new, ...(capacity.unit === 'mAh' && { mah: 1 as const }) }), ...(cycles && { c: cycles }) }
}

/** Null when it says that it is not known, and undefined when it says nothing. */
function decodeWear(raw: unknown): BatteryWear | null | undefined {
  const h = record(raw)
  if (!h) return undefined
  const [now, first] = [num(h.f), num(h.n)]
  return wearOf(now === null || first === null ? null : { now, new: first, unit: h.mah === 1 ? 'mAh' : 'Wh' }, firstEntries(h.c, MAX_BATTERIES)) ?? null
}

/** No computer has more batteries of its own. */
const MAX_BATTERIES = 8
/** Bytes per second beyond this are nonsense (a terabyte a second). */
const MAX_RATE = 1e12
/** A volume larger than this is nonsense (an exbibyte). */
const MAX_VOLUME_BYTES = 2 ** 60

function record(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
}

/** An age in ms that is there: kept, bounded; one out of shape still says "carried", at the
 *  longest. Absent stays absent. */
function ageOf(value: unknown): number | undefined {
  if (value === undefined) return undefined
  const n = num(value)
  return n === null ? MAX_FIGURE_AGE_MS : Math.min(MAX_FIGURE_AGE_MS, Math.max(0, Math.round(n)))
}

const within = (value: unknown, min: number, max: number): number | null => {
  const n = num(value)
  return n === null || n < min || n > max ? null : n
}

function memoryPair(raw: unknown) {
  if (!Array.isArray(raw)) return null
  const total = within(raw[1], 0, MAX_MEMORY_BYTES)
  const used = total === null ? null : within(raw[0], 0, total)
  return total === null || used === null ? null : { used, total }
}

/** The system readings in another machine's beacon: each part bounded, or null when out of shape. */
function decodeSystem(w: Record<string, unknown>): MacSystem | null {
  let net: NetReading | null = null
  const nw = record(w.nw)
  if (nw && isInterfaceName(nw.i)) {
    const age = ageOf(nw.a)
    net = { iface: nw.i, rxBytesPerSec: within(nw.r, 0, MAX_RATE), txBytesPerSec: within(nw.t, 0, MAX_RATE), ...(age === undefined ? {} : { ageMs: age }) }
  }
  let disk: DiskReading | null = null
  const dk = record(w.dk)
  if (dk) {
    const total = within(dk.s, 1, MAX_VOLUME_BYTES)
    const used = total === null ? null : within(dk.u, 0, total)
    const spaceAge = ageOf(dk.sa)
    const ioAge = ageOf(dk.ia)
    const read = within(dk.r, 0, MAX_RATE)
    const write = within(dk.w, 0, MAX_RATE)
    const volumes = decodeVolumes(dk.v)
    if (used !== null || read !== null || write !== null || volumes) {
      disk = {
        totalBytes: used === null ? null : total,
        usedBytes: used,
        ...(used !== null && spaceAge !== undefined ? { spaceAgeMs: spaceAge } : {}),
        readBytesPerSec: read,
        writeBytesPerSec: write,
        ...((read !== null || write !== null) && ioAge !== undefined ? { ioAgeMs: ioAge } : {}),
        ...(volumes ? { volumes } : {})
      }
    }
  }
  const first = decodeGpu(w.gp)
  // The first there was goes by none, as that of an earlier version.
  const id = first && (numberOf(w.gp) ?? 0)
  const gpu = first && { ...first, ...(id && { id }) }
  const gpus = decodeOthers(w.gx, id)
  let battery: BatteryReading | null = null
  const bt = record(w.bt)
  if (bt && (bt.b === 0 || bt.b === 1)) {
    const age = ageOf(bt.a)
    const source = bt.ps === 'a' ? 'ac' : bt.ps === 'b' ? 'battery' : bt.ps === 'u' ? 'ups' : null
    const present = bt.b === 1
    const wear = present ? decodeWear(bt.h) : undefined
    const state = bt.st === 'c' ? 'charging' : bt.st === 'd' ? 'discharging' : bt.st === 'f' ? 'charged' : bt.st === 'n' ? 'not-charging' : null
    battery = {
      present,
      percent: present ? within(bt.p, 0, 100) : null,
      state: present ? state : null,
      source,
      minutesRemaining: present ? within(bt.m, 0, 100_000) : null,
      ...(wear !== undefined && { wear }),
      ...(age === undefined ? {} : { ageMs: age })
    }
    battery = withWatts(battery, num(bt.w))
  }
  let temp: TempReading | null = null
  const tp = record(w.tp)
  if (tp) {
    const cpuC = within(tp.c, TEMP_MIN_C, TEMP_MAX_C)
    const gpuC = within(tp.g, TEMP_MIN_C, TEMP_MAX_C)
    const gpuOff = gpuC === null && tp.o === 1
    if (cpuC !== null || gpuC !== null || gpuOff) {
      const age = ageOf(tp.a)
      temp = {
        cpuC: cpuC === null ? null : Math.round(cpuC),
        gpuC: gpuC === null ? null : Math.round(gpuC),
        ...(cpuC !== null && tp.z === 1 ? { cpuZone: true as const } : {}),
        ...(gpuOff ? { gpuOff: true as const } : {}),
        ...(age === undefined ? {} : { ageMs: age })
      }
    }
  }
  let power: PowerReading | null = null
  const pw = record(w.pw)
  if (pw) {
    const cpuW = plausibleWatts(pw.c)
    const gpuW = plausibleWatts(pw.g)
    const gpusW = plausibleWatts(pw.s, GPUS_MAX * POWER_MAX_W)
    const age = ageOf(pw.a)
    if ([cpuW, gpuW, gpusW].some((watts) => watts !== null)) power = { cpuW, gpuW, ...(pw.s !== undefined && { gpusW }), ...(age === undefined ? {} : { ageMs: age }) }
  }
  let speed: SpeedReading | null = null
  const sp = record(w.sp)
  if (sp) {
    const [mhz, baseMhz] = [plausibleMhz(sp.c), plausibleMhz(sp.b)]
    if (mhz !== null || baseMhz !== null) speed = { mhz, baseMhz }
  }
  let winMemory: WinMemory | null = null
  const wm = record(w.wm)
  const available = wm ? within(wm.a, 0, MAX_MEMORY_BYTES) : null
  if (wm && available !== null) {
    const commitLimit = within(wm.cl, 0, MAX_MEMORY_BYTES)
    const committed = within(wm.c, 0, commitLimit ?? MAX_MEMORY_BYTES)
    const age = ageOf(wm.ag)
    winMemory = {
      available,
      committed,
      commitLimit,
      cached: within(wm.k, 0, MAX_MEMORY_BYTES),
      pagedPool: within(wm.pp, 0, MAX_MEMORY_BYTES),
      nonPagedPool: within(wm.np, 0, MAX_MEMORY_BYTES),
      ...(age === undefined ? {} : { ageMs: age })
    }
  }
  const swap = memoryPair(w.sw)
  if (!(net || disk || gpu || gpus.length || battery || temp || power || speed || winMemory || swap)) return null
  return { net, disk, gpu, ...(gpus.length ? { gpus } : {}), battery, ...(swap ? { swap } : {}), ...(temp ? { temp } : {}), ...(power ? { power } : {}), ...(speed ? { speed } : {}), ...(winMemory ? { winMemory } : {}) }
}

/** `mm`: bytes, except `ps` (page size), the page rates and `pl`. Only `t` and `u` are always
 *  there; a figure that could not be read is left out. */
type WireMac = {
  /** total, used, app, wired, compressed, cached */
  t: number
  u: number
  a: number
  w: number
  c: number
  k: number
  /** of the cached, what is of files alone and so in none of the others */
  f?: number
  /** swap used, swap total */
  su?: number
  st?: number
  /** pressure level as the kernel numbers it: 1 normal, 2 warning, 4 critical */
  pl?: number
  /** percent of memory available */
  pa?: number
  ps: number
  /** swap-ins and swap-outs per second since the previous reading; sustained swap-outs */
  si?: number
  so?: number
  ss?: number
  /** Only on a reading carried over a failed read : how old, in ms, the
   *  `vm_stat` figures (`va`) and the kernel's (`ka`) are. Readers that do not know them ignore
   *  them. */
  va?: number
  ka?: number
}

const WIRE_PRESSURE: Record<PressureLevel, number> = { normal: 1, warning: 2, critical: 4 }

function encodeMac(m: MacMemory | null | undefined): WireMac | undefined {
  if (!m) return undefined
  const opt = <K extends string>(key: K, value: number | null): { [P in K]?: number } =>
    (value === null ? {} : { [key]: value }) as { [P in K]?: number }
  return {
    t: m.total,
    u: m.used,
    a: m.app,
    w: m.wired,
    c: m.compressed,
    k: m.cached,
    ...opt('f', m.files ?? null),
    ...opt('su', m.swapUsed),
    ...opt('st', m.swapTotal),
    ...opt('pl', m.pressure === null ? null : WIRE_PRESSURE[m.pressure]),
    ...opt('pa', m.availablePercent),
    ps: m.pageSize,
    ...opt('si', m.swapInsPerSec),
    ...opt('so', m.swapOutsPerSec),
    ...opt('ss', m.sustainedSwapOutsPerSec),
    ...opt('va', m.ageMs === undefined ? null : Math.round(m.ageMs)),
    ...opt('ka', m.pressureAgeMs === undefined ? null : Math.round(m.pressureAgeMs))
  }
}

/** The longest age a carried figure may claim; the writers carry none for longer than 5 min. */
const MAX_FIGURE_AGE_MS = 3_600_000

/** Page rates beyond this are nonsense, not readings. */
const MAX_PAGE_RATE = 1e9

/** `mm` from another machine's beacon: every figure bounded (bytes within its total, a known
 *  pressure level, a percentage, rates not below 0), or null when its core is missing. */
function decodeMac(raw: unknown): MacMemory | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const w = raw as Record<string, unknown>
  const total = num(w.t)
  const pageSize = num(w.ps)
  if (total === null || total < 2 ** 26 || total > MAX_MEMORY_BYTES || pageSize === null || pageSize < 1024 || pageSize > 1024 * 1024) return null
  const bytes = (value: unknown, max = total): number | null => {
    const n = num(value)
    return n === null || n < 0 ? null : Math.min(max, n)
  }
  const used = bytes(w.u)
  const app = bytes(w.a)
  const wired = bytes(w.w)
  const compressed = bytes(w.c)
  const cached = bytes(w.k)
  if (used === null || app === null || wired === null || compressed === null || cached === null) return null
  const files = bytes(w.f, cached)
  const swapTotal = bytes(w.st, MAX_MEMORY_BYTES)
  const swapUsed = swapTotal === null ? null : bytes(w.su, swapTotal)
  const level = num(w.pl)
  const available = num(w.pa)
  const rate = (value: unknown): number | null => {
    const n = num(value)
    return n === null || n < 0 ? null : Math.min(MAX_PAGE_RATE, n)
  }
  // An age that is there but out of shape still says "carried": it is kept, at the longest.
  const age = (value: unknown): { ms?: number } => {
    if (value === undefined) return {}
    const n = num(value)
    return { ms: n === null ? MAX_FIGURE_AGE_MS : Math.min(MAX_FIGURE_AGE_MS, Math.max(0, Math.round(n))) }
  }
  const vmAge = age(w.va).ms
  const kernelAge = age(w.ka).ms
  return {
    total,
    used,
    app,
    wired,
    compressed,
    cached,
    ...(files === null ? {} : { files }),
    swapUsed,
    swapTotal: swapUsed === null ? null : swapTotal,
    pressure: level === 1 ? 'normal' : level === 2 ? 'warning' : level === 4 ? 'critical' : null,
    availablePercent: available === null || available < 0 || available > 100 ? null : available,
    pageSize: Math.round(pageSize),
    swapInsPerSec: rate(w.si),
    swapOutsPerSec: rate(w.so),
    sustainedSwapOutsPerSec: rate(w.ss),
    ...(vmAge === undefined ? {} : { ageMs: vmAge }),
    ...(kernelAge === undefined ? {} : { pressureAgeMs: kernelAge })
  }
}

const WIRE_KIND: Record<CoreGroup['kind'], string> = { performance: 'P', efficiency: 'E' }

/** Only the two literal wire kinds. A lookup in a plain object would also find `constructor`,
 *  `toString` and the rest of Object.prototype, and put a function into the model. */
function kindOfWire(value: unknown): CoreGroup['kind'] | null {
  if (value === 'P') return 'performance'
  if (value === 'E') return 'efficiency'
  return null
}

/** Bounds on what a beacon may claim. Every value the plugin itself writes is inside them. */
const MAX_CORES = 4_096
/** An earlier version's line holds at most about 2,000 per-core values ("0,0,..."), and no more are taken. */
const MAX_PER_CORE = 2_048
const MAX_UPTIME_SEC = 100 * 365 * 86_400
const MAX_MEMORY_BYTES = 2 ** 52
const MAX_LOAD = 1_000_000
/** Freshness is judged in intervals, so a beacon cannot claim one long enough to stay fresh for
 *  hours. The plugin writes every 5 s. */
const MIN_INTERVAL_MS = 1_000
const MAX_INTERVAL_MS = 60_000

function encodeGroups(groups: readonly CoreGroup[] | null | undefined, cores: number): [string, number, number][] | undefined {
  if (!groups || !groupsFit(groups, cores)) return undefined
  return groups.map((g) => [WIRE_KIND[g.kind], g.start, g.count])
}

function decodeGroups(raw: unknown, cores: number): CoreGroup[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 4) return null
  const groups: CoreGroup[] = []
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 3) return null
    const kind = kindOfWire(entry[0])
    const start = entry[1]
    const count = entry[2]
    if (!kind || typeof start !== 'number' || typeof count !== 'number') return null
    groups.push({ kind, start, count })
  }
  return groupsFit(groups, cores) ? groups : null
}

function encodeAbout({ system, model, board, memory, windows }: About): WireAbout {
  const kindOf = ({ bytes, at, type, speed, top, maker, part, fixed }: MemoryKind): WireKind => {
    const rest = [type, speed, top, maker, part, fixed && 1].map((value) => value ?? null)
    while (rest.length > 0 && rest.at(-1) === null) rest.pop()
    return [bytes, at, ...rest]
  }
  return {
    ...(system && { o: system }),
    ...(model && { m: model }),
    ...(board && { b: 1 as const }),
    ...(memory && { ...(memory.slots !== null && { s: memory.slots }), k: memory.kinds.map(kindOf) }),
    ...(windows && { w: encodeAbout(windows) })
  }
}

/** The memory in another machine's `ab`: all of it in shape, or none. */
function decodeKit(raw: Record<string, unknown>): MemoryKit | null {
  if (!Array.isArray(raw.k) || raw.k.length === 0 || raw.k.length > ABOUT_MAX.kinds) return null
  const isPlace = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < ABOUT_MAX.slots
  const slots = raw.s === undefined ? null : raw.s
  if (slots !== null && !isPlace(slots) && slots !== ABOUT_MAX.slots) return null
  const taken = new Set<number>()
  const kinds: MemoryKind[] = []
  for (const row of raw.k as unknown[]) {
    if (!Array.isArray(row)) return null
    const [bytes, at, type, speed, top, maker, part, fixed] = row as unknown[]
    if (within(bytes, 1, MAX_MEMORY_BYTES) === null || !Array.isArray(at) || at.length === 0 || at.length > ABOUT_MAX.slots || !at.every(isPlace)) return null
    if (fixed !== 1) {
      // One in each place.
      for (const place of at) {
        if (taken.has(place) || (slots !== null && place >= slots)) return null
        taken.add(place)
      }
    }
    const known = { type: memoryTypeOf(type), speed: plausibleSpeed(speed), top: plausibleSpeed(top), maker: saidOf(maker, ABOUT_MAX.maker), part: saidOf(part, ABOUT_MAX.part), fixed: fixed === 1 ? true : null }
    kinds.push({ at, bytes: bytes as number, ...(Object.fromEntries(Object.entries(known).filter(([, value]) => value !== null)) as Omit<MemoryKind, 'at' | 'bytes'>) })
  }
  return { slots, kinds }
}

/** The computer in another machine's `ab`, or in its `w`; null without anything of it. */
function decodePc(raw: unknown): NonNullable<About['windows']> | null {
  const pc = record(raw)
  if (!pc) return null
  const [model, memory] = [saidOf(pc.m, ABOUT_MAX.model), decodeKit(pc)]
  return model || memory ? { ...(model && { model, ...(pc.b === 1 && { board: true as const }) }), ...(memory && { memory }) } : null
}

/** What another machine says it is: what of it is text that says something, and nothing without any. */
function decodeAbout(raw: unknown): About | null {
  const ab = record(raw)
  if (!ab) return null
  const [system, own, windows] = [saidOf(ab.o, ABOUT_MAX.system), decodePc(ab), decodePc(ab.w)]
  return system || own || windows ? { ...(system && { system }), ...own, ...(windows && { windows }) } : null
}

const KB = 1_000

function encodeTraffic({ today, since, days }: DayTotals): WireTraffic {
  const moved = new Map(days.map(([day, rx, tx]) => [day, [Math.round(rx / KB), Math.round(tx / KB)] as [number, number]]))
  return [today, since, ...Array.from({ length: today - days[0]![0] + 1 }, (_, i) => moved.get(today - i) ?? (0 as const))]
}

/** What another machine says it has moved each day: the days in shape, or null without any. */
function decodeTraffic(raw: unknown): DayTotals | null {
  if (!Array.isArray(raw)) return null
  const [today, since, ...back] = raw as unknown[]
  const isDay = (value: unknown): value is number => Number.isInteger(value) && isTime((value as number) * 86_400_000)
  if (!isDay(today) || !isDay(since)) return null
  const days = firstEntries(back, DAYS_TOLD).flatMap((both, i): DayTotals['days'] => {
    const [received, sent] = Array.isArray(both) ? [0, 1].map((k) => within(both[k], 0, DAY_MAX_BYTES / KB)) : []
    return typeof received === 'number' && typeof sent === 'number' && today >= i ? [[today - i, received * KB, sent * KB]] : []
  })
  if (days.length === 0) return null
  days.reverse()
  return { today, since: Math.min(since, days[0]![0]), days }
}

const round1 = (value: number): number => Math.round(value * 10) / 10
const round2 = (value: number): number => Math.round(value * 100) / 100
const clip = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text)

/** One beacon line for `orca.log`, or null when even the trimmed form will not fit. `processes`
 *  says that this copy also writes process lines, or (`'unavailable'`) that it cannot list them.
 *  What need not be in every line, because whoever reads the log has many of the last ones (withTold), is
 *  left out where it is as in `told`, the sample of the last beacon; and `traffic`, what it has moved each day,
 *  which always changes a little, is given when this is the line to say it in. */
export function encodeBeacon(
  sample: LocalSample,
  meta: { run: string; seq: number; intervalMs: number; processes?: boolean | 'unavailable'; version?: string | null; told?: LocalSample | null; traffic?: DayTotals | null },
  maxChars = BEACON_MAX_CHARS
): string | null {
  const wire: Wire = {
    v: BEACON_VERSION,
    r: clip(meta.run, 16),
    q: meta.seq,
    t: sample.t,
    iv: meta.intervalMs,
    h: clip(sample.hostname, 255),
    p: clip(sample.platform, 32),
    a: clip(sample.arch, 32),
    rl: clip(sample.release, 64),
    m: clip(sample.cpuModel, 128),
    n: sample.cores,
    u: sample.uptimeSec,
    c: sample.cpu ? round1(sample.cpu.total) : null,
    ...(sample.cpu?.system === undefined ? {} : { cs: round1(sample.cpu.system) }),
    ...(sample.cpu ? { pc: sample.cpu.perCore.map((value) => Math.round(value)) } : {}),
    ...(sample.cpu ? { cg: encodeGroups(sample.coreGroups, sample.cpu.perCore.length) } : {}),
    mt: sample.memory.total,
    mf: sample.memory.free,
    ...(!sample.load.some(Number.isNaN) && { l: [round2(sample.load[0]), round2(sample.load[1]), round2(sample.load[2])] }),
    ...(sample.macMemory ? { mm: encodeMac(sample.macMemory) } : {}),
    ...encodeSystem(sample.system, meta.told?.system),
    ...(sample.about && sample.about !== meta.told?.about && { ab: encodeAbout(sample.about) }),
    ...(meta.traffic ? { td: encodeTraffic(meta.traffic) } : {}),
    ...(sample.wslId && sample.wslId !== meta.told?.wslId && { wi: sample.wslId }),
    ...(meta.processes === 'unavailable' ? { pl: 2 as const } : meta.processes ? { pl: 1 as const } : {}),
    // A writer that says nothing is a Fleet Monitor before 1.4; one that could not read its version
    // says so
    // with an empty string, so it is not taken for an older one.
    ...('version' in meta ? { fv: isPluginVersion(meta.version) ? meta.version : '' } : {})
  }
  // Degrade in steps: what the computer is first, which whoever reads this one may have from another; what it
  // has moved each day, which is not of now; then the GPUs but the first; then per-core values (and the
  // groups over them), then the network, disk, GPU, battery, temperature, power, speed and Windows memory figures,
  // then long free-text fields. The Mac memory figures (about 200 characters) stay in every step: they are
  // what health and alerts are judged on.
  const timely = { ...wire, ab: undefined }
  const figures = { ...timely, td: undefined }
  const alone = { ...figures, gx: undefined }
  const bare = { ...alone, pc: undefined, cg: undefined }
  const plain = { ...bare, nw: undefined, dk: undefined, gp: undefined, sw: undefined, bt: undefined, tp: undefined, pw: undefined, sp: undefined, wm: undefined }
  const attempts: Wire[] = [wire, timely, figures, alone, bare, plain, { ...plain, h: clip(wire.h, TEXT_LIMIT), m: clip(wire.m, TEXT_LIMIT), rl: clip(wire.rl, 32) }]
  for (const attempt of attempts) {
    const line = BEACON_PREFIX + JSON.stringify(attempt)
    if (line.length <= maxChars) {
      return line
    }
  }
  return null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Text from another machine's beacon: bounded, with bidirectional controls neutralized. */
function str(value: unknown, max = 255): string | null {
  return typeof value === 'string' ? clipText(value, max) : null
}

/** A beacon from one log line, or null for anything that is not a whole, valid beacon. */
export function decodeBeacon(line: unknown, loggedAt: number | null = null): BeaconRecord | null {
  if (typeof line !== 'string' || !line.startsWith(BEACON_PREFIX) || line.length > 8192) {
    return null
  }
  let raw: unknown
  try {
    raw = JSON.parse(line.slice(BEACON_PREFIX.length))
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const w = raw as Record<string, unknown>
  if (w.v !== BEACON_VERSION) {
    return null
  }
  const seq = num(w.q)
  const t = w.t
  const iv = num(w.iv)
  const cores = num(w.n)
  const memTotal = num(w.mt)
  const memFree = num(w.mf)
  const run = str(w.r, 16)
  if (
    seq === null ||
    !Number.isSafeInteger(seq) ||
    seq < 0 ||
    !isTime(t) ||
    iv === null ||
    iv <= 0 ||
    cores === null ||
    cores < 1 ||
    memTotal === null ||
    memFree === null ||
    run === null
  ) {
    return null
  }
  const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, value))
  const load = Array.isArray(w.l) ? w.l.slice(0, 3).map((value) => clamp(num(value) ?? 0, MAX_LOAD)) : null
  const cpu = w.c === null ? null : num(w.c)
  const cpuSystem = cpu === null ? null : within(w.cs, 0, Math.min(100, cpu))
  const perCore =
    Array.isArray(w.pc) && w.pc.length <= MAX_PER_CORE && w.pc.every((value) => num(value) !== null)
      ? (w.pc as number[]).map((value) => Math.min(100, Math.max(0, value)))
      : null
  const total = clamp(memTotal, MAX_MEMORY_BYTES)
  const system = decodeSystem(w)
  const about = decodeAbout(w.ab)
  const traffic = decodeTraffic(w.td)
  return {
    run,
    seq,
    t,
    intervalMs: Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, iv)),
    hostname: str(w.h) ?? '',
    platform: str(w.p, 32) ?? '',
    arch: str(w.a, 32) ?? '',
    release: str(w.rl, 64) ?? '',
    // An earlier version, and Fleet Monitor, send what Node says where it does not know the name.
    cpuModel: cpuNameOf(str(w.m, 128)),
    cores: Math.min(MAX_CORES, Math.round(cores)),
    uptimeSec: Math.round(clamp(num(w.u) ?? 0, MAX_UPTIME_SEC)),
    cpu: cpu === null ? null : Math.min(100, Math.max(0, cpu)),
    ...(cpuSystem === null ? {} : { cpuSystem }),
    perCore,
    memTotal: total,
    memFree: Math.min(total, Math.max(0, memFree)),
    load: load && [load[0] ?? 0, load[1] ?? 0, load[2] ?? 0],
    coreGroups: perCore ? decodeGroups(w.cg, perCore.length) : null,
    macMemory: decodeMac(w.mm),
    // Only where the beacon has them.
    ...(system ? { system } : {}),
    ...(about ? { about } : {}),
    ...(traffic ? { traffic } : {}),
    ...(isWslId(w.wi) && { wslId: w.wi }),
    ...(w.pl === 1 ? { publishesProcesses: true } : w.pl === 2 ? { cannotListProcesses: true } : {}),
    // An fv that is not a version comes from a writer that could not read its own.
    ...(isPluginVersion(w.fv) ? { version: w.fv } : w.fv !== undefined ? { versionUnknown: true as const } : {}),
    loggedAt: loggedAt ?? t
  }
}

export type BeaconLog = {
  /** Every beacon, in the order it was logged. */
  records: BeaconRecord[]
  /** The newest beacon: the highest sequence of the run that wrote the last beacon line. */
  latest: BeaconRecord | null
}

/**
 * The beacons in a `plugin logs` answer. Orca appends a plugin's log lines in order and returns
 * them as they are, so the last beacon line is the newest whatever the remote's clock says; within
 * its run the sequence decides. A remote clock set back therefore never makes an older beacon
 * look like the newest, as sorting by the remote's own times would.
 */
export function readBeaconLog(lines: readonly unknown[]): BeaconLog {
  const inLogOrder: BeaconRecord[] = []
  for (const entry of lastEntries(lines, COUNT_LIMITS.logLines)) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const { line, ts } = entry as { line?: unknown; ts?: unknown }
    const record = decodeBeacon(line, num(ts))
    if (record) {
      inLogOrder.push(record)
    }
  }
  let latest = inLogOrder[inLogOrder.length - 1] ?? null
  for (const record of inLogOrder) {
    if (latest && record.run === latest.run && record.seq > latest.seq) latest = record
  }
  return { records: inLogOrder, latest }
}

/** The newest beacon with what its writer does not say in every one (encodeBeacon): each thing as the last of
 *  these `records` that says it or, with none, as `before`, the newest one of the last time, had it. Only of the
 *  same run: a worker says it all as it starts, and another one may be of a version that never does. */
export function withTold(latest: BeaconRecord | null, records: readonly BeaconRecord[], before: BeaconRecord | null): BeaconRecord | null {
  if (!latest) return null
  const run = [before, ...records].filter((one) => one !== null && one.run === latest.run) as BeaconRecord[]
  const last = <T>(of: (one: BeaconRecord) => T | undefined): T | undefined => run.map(of).filter((said) => said !== undefined).at(-1)
  const [about, traffic, wslId, wear] = [last((one) => one.about), last((one) => one.traffic), last((one) => one.wslId), last((one) => one.system?.battery?.wear)]
  const whole = { ...latest, ...(about && { about }), ...(traffic && { traffic }), ...(wslId && { wslId }) }
  if (!whole.system?.battery?.present || wear === undefined) return whole
  const { wear: _, ...battery } = whole.system.battery
  return { ...whole, system: { ...whole.system, battery: { ...battery, ...(wear && { wear }) } } }
}

/** Every beacon in a `plugin logs` answer, oldest first. Lines from older worker runs are kept;
 *  ordering is by the remote's log time, then by sequence. */
export function readBeacons(lines: readonly unknown[]): BeaconRecord[] {
  return readBeaconLog(lines).records.sort((a, b) => a.loggedAt - b.loggedAt || a.t - b.t || a.seq - b.seq)
}

export type BeaconTracker = {
  run: string | null
  seq: number | null
  /** Local clock, when the newest beacon last moved forward. */
  advancedAt: number | null
}

export type BeaconAssessment = {
  fresh: boolean
  ageMs: number | null
  restarted: boolean
  advanced: boolean
  /** The remote's clock says the beacon is older than the limit. */
  clockStale: boolean
  tracker: BeaconTracker
}

/**
 * Is the newest beacon current? Judged on the remote's own clock when `remoteNow` is known (from
 * the remote's diagnostics `collectedAt`), and otherwise by whether its sequence keeps moving on
 * the local clock. Either test failing makes it stale.
 *
 * The limit is `staleIntervals` beacon intervals, plus `allowanceMs`: how long the reader has, by
 * its own schedule, not asked for a newer beacon since it last read one (0 when judging a read
 * just made). A new run id, or a sequence lower than the last one seen, is a restart.
 */
export function assessBeacon(
  latest: BeaconRecord | null,
  tracker: BeaconTracker,
  context: { localNow: number; remoteNow: number | null; staleIntervals?: number; allowanceMs?: number }
): BeaconAssessment {
  if (!latest) {
    return { fresh: false, ageMs: null, restarted: false, advanced: false, clockStale: false, tracker }
  }
  const allowance = Number.isFinite(context.allowanceMs) ? Math.max(0, context.allowanceMs ?? 0) : 0
  const limit = Math.max(latest.intervalMs, 1_000) * (context.staleIntervals ?? BEACON_STALE_INTERVALS) + allowance
  const restarted =
    tracker.run !== null && (tracker.run !== latest.run || (tracker.seq !== null && latest.seq < tracker.seq))
  const advanced = restarted || tracker.seq === null || latest.seq > tracker.seq
  const next: BeaconTracker = advanced
    ? { run: latest.run, seq: latest.seq, advancedAt: context.localNow }
    : tracker
  const ageMs = context.remoteNow === null ? null : Math.max(0, context.remoteNow - latest.t)
  const stalledFor = next.advancedAt === null ? 0 : context.localNow - next.advancedAt
  const freshByClock = ageMs === null ? true : ageMs <= limit
  // The first sighting cannot show movement; let the remote clock decide it.
  const freshByMovement = stalledFor <= limit
  const firstSighting = tracker.seq === null
  const fresh = ageMs === null && firstSighting ? false : freshByClock && freshByMovement
  return { fresh, ageMs, restarted, advanced, clockStale: !freshByClock, tracker: next }
}

export function emptyTracker(): BeaconTracker {
  return { run: null, seq: null, advancedAt: null }
}
