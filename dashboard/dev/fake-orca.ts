// A stand-in for the `window.orca` of an Orca frame: it answers as the worker does, with the hosts
// of samples.ts, and posts new readings at the pace the panel asks for.
import { CoreRing } from '../../src/core-history.ts'
import { useOf } from '../../src/history.ts'
import type { BatteryReading, CliInfo, FleetSnapshot, FleetUpdate, HistoryColumns, MachineView, PackedCores, PowerReading, SshSetup, SshTest, SshTo, WslSetup } from '../../src/model.ts'
import { thresholdsOf } from '../../src/limits.ts'
import { isSure } from '../../src/same-host.ts'
import { readSettings } from '../../src/settings.ts'
import { givenName } from '../../src/host-label.ts'
import { addressOf, isSameTo, sshToIn } from '../../src/ssh-to.ts'
import { renamed, withoutWsl } from '../src/data/binding.ts'
import { isAdded, windowsNamed } from '../src/model/fleet.ts'
import { onWindows } from '../src/model/ssh.ts'
import { withChosen } from '../src/model/wsls.ts'
import { loadsAt, SixHours } from './six-hours.ts'
import { fakeSettings } from './settings.ts'
import { adaptersOf, ALIASES, AS_THEY_COME, gpusOf, healthOf, host, KINDS, PROBLEMS, processesFor, SCENES, trafficFor, unread, windowsOf, withWsls, wslHere, wslsTold, type Scene, type WslIs } from './samples.ts'

/** What comes of trying to connect to a host: it is the one that Orca has, that one and a WSL, it is another, that
 *  cannot be told, nothing yet, or why it cannot be read. */
export const TRIES = ['same', 'wsl', 'other', 'unsure', 'trying', ...PROBLEMS] as const
export type Try = (typeof TRIES)[number]

/** What can power this computer. */
export const POWERS = ['ac', 'battery'] as const
export type Power = (typeof POWERS)[number]

export type FakeOptions = {
  scene?: Scene
  /** What powers this computer; as its scene has it when absent. */
  power?: Power
  /** Time between readings in the half hour there already is, ms. */
  every?: number
  /** False: no new readings. */
  live?: boolean
  /** The worker is one from before it kept what each core does and more than half an hour, and said that
   *  Orca has told it which hosts there are. */
  old?: boolean
  /** The worker answers with an error, or never. */
  broken?: 'error' | 'silent'
  /** The worker starts with the panel and takes this many seconds to answer, or it never does and
   *  nobody says that it is too long. Then each host comes, and is read, in its turn. */
  wait?: number | 'always'
  /** How long after one another they do, ms. */
  step?: number
  /** What comes of trying to connect, and the names there are in the SSH configuration. */
  ssh?: Try
  aliases?: string[]
  /** How each of the two WSLs of this Windows is, in the scene that has them. */
  wsls?: readonly WslIs[]
  /** What the settings that Orca keeps say of the temperatures, and what else is in them; and whether it lets them be
   *  changed. */
  fahrenheit?: boolean
  settings?: Record<string, unknown>
  refuses?: boolean
  /** Orca does not say them. */
  silent?: boolean
  /** The worker has not heard yet that a setting has changed: its readings say what there was. */
  behind?: boolean
  /** What comes of asking Orca to open a page, which the person can refuse; `nowhere` is an Orca without that,
   *  as in a browser. */
  opens?: 'cancelled' | 'consent-unavailable' | 'rate_limited' | 'nowhere'
}

export type FakeOrca = ReturnType<typeof fakeOrca>

/** The hosts with this computer powered so. */
function poweredBy(machines: readonly MachineView[], by: Power): MachineView[] {
  const batteryOf = (now: BatteryReading | null): BatteryReading => ({ ...(now?.present ? now : { percent: 61 }), present: true, source: by, state: by === 'ac' ? 'charging' : 'discharging', minutesRemaining: null })
  return machines.map((machine) => (machine.kind === 'local' && machine.system ? { ...machine, system: { ...machine.system, battery: batteryOf(machine.system.battery) } } : machine))
}

/** What each core of a host has done in its half hour. */
function coresOf({ cpu, history }: MachineView): PackedCores | null {
  if (!cpu.perCore || !cpu.percent) return null
  const ring = new CoreRing(cpu.perCore.length)
  history.t.forEach((at, k) => ring.add(loadsAt(cpu, history.cpu[k] ?? 0, at), at))
  return ring.pack()
}

export function fakeOrca({ scene = 'three', power, every, live = true, old = false, broken, wait, step = 700, ssh = 'same', aliases = ALIASES, wsls = AS_THEY_COME, fahrenheit = false, settings: kept, refuses, silent, behind = false, opens }: FakeOptions = {}) {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  /** What the panel asked for, for the tests to look at. */
  const requests: { name: string; input: unknown }[] = []
  /** The pages that Orca was asked to open. */
  const opened: string[] = []
  let machines: MachineView[] = scene === 'wsls' ? withWsls(wsls, Date.now(), every) : SCENES[scene](Date.now(), every)
  let told: WslSetup = scene === 'wsls' ? wslsTold(wsls) : { distros: [] }
  if (power) machines = poweredBy(machines, power)
  const sixHours = new SixHours()
  let listed = true
  /** Why Orca does not say its hosts just now. */
  let runError: string | null = null
  /** The hosts there were before the worker started over. */
  let before: MachineView[] = []
  let seq = 1
  let beat = 0
  const settings = fakeSettings({ fahrenheit, ...kept }, refuses, silent)
  const first = { ...settings.values }
  /** What the worker goes by. */
  function heard(): Pick<FleetSnapshot, 'thresholds' | 'fahrenheit'> & { cli: Pick<CliInfo, 'path' | 'source' | 'error'> } {
    const now = readSettings(behind ? first : settings.values)
    return { thresholds: thresholdsOf(now), fahrenheit: now.fahrenheit, cli: { path: '/usr/bin/orca', source: null, error: null } }
  }
  let timer: ReturnType<typeof setInterval> | undefined

  const chosen = new Map<string, SshTo>(machines.filter((machine) => machine.ssh && isAdded(machine)).map(({ id, name }) => [id, { alias: aliases.find((alias) => name.replaceAll('-', '').startsWith(alias)) ?? name }]))
  if (scene === 'ssh') {
    // One that was written, with all there can be of it.
    chosen.set('ssh-1', { alias: 'git@192.0.2.30', port: 2222, key: '~/.ssh/deploy key' })
    // One that was paired again since, which is another for Orca.
    chosen.set('gone', { alias: 'old-nas' })
  }
  function connect(id: string | null): Promise<SshTest> {
    if (ssh === 'trying') return new Promise(() => {})
    if (ssh !== 'same' && ssh !== 'wsl' && ssh !== 'other' && ssh !== 'unsure') return Promise.resolve({ ok: false, problem: ssh })
    const machine = machines.find((one) => one.id === id)
    const name = machine?.host.hostname ?? 'box'
    const own = { cores: machine?.host.cores ?? 4, memory: machine?.memory?.total ?? 3.8 * 2 ** 30 }
    const wsl = (ssh === 'wsl' || machine?.host.wsl) && { wsl: true as const }
    if (!machine) return Promise.resolve({ ok: true, same: null, found: own, known: null, name, ...wsl })
    if (ssh === 'other') return Promise.resolve({ ok: true, same: 'no', found: { cores: 4, memory: 3.8 * 2 ** 30 }, known: own, name: 'pi-garage' })
    return Promise.resolve({ ok: true, same: ssh === 'unsure' ? 'unknown' : 'yes', found: own, known: ssh === 'unsure' ? null : own, name, ...wsl })
  }
  const setSsh = (id: string, ssh: MachineView['ssh']): void => void (machines = machines.map((machine) => (machine.id === id ? { ...machine, ssh } : machine)))
  const sshOf = (id: string): MachineView['ssh'] => machines.find((machine) => machine.id === id)?.ssh
  /** What each host is called here, also one that is not there any more. */
  const names = new Map<string, string>(machines.flatMap(({ id, called }) => (called ? [[id, called]] : [])))
  function call(id: string, name = ''): void {
    if (name) names.set(id, name)
    else names.delete(id)
    machines = renamed(machines, id, name)
  }
  function rename(id: string, name: string): { ok: boolean } {
    if (refuses) return { ok: false }
    call(id, givenName(name))
    read()
    return { ok: true }
  }
  const hadWindows = new Set<string>()
  /** As the worker does: the Windows of a WSL is one more host while it is wanted, unless it is there by itself. */
  function showWindows(id: string, on: boolean): boolean {
    const wsl = machines.find((machine) => machine.id === id)
    if (refuses || !wsl?.ssh || (on && !wsl.host.wsl && !hadWindows.has(id))) return false
    const { windows, ...ssh } = wsl.ssh
    if (windows !== undefined) hadWindows.add(id)
    if (on && windows === undefined) {
      const its = windowsNamed(wsl.host.hostname, machines) ?? windowsOf(wsl, Date.now(), every)
      if (!machines.includes(its)) machines = [...machines, its]
      setSsh(id, { ...ssh, windows: its.id })
    } else if (!on) {
      for (const its of machines.filter((machine) => machine.ssh?.wsl === id)) names.delete(its.id)
      machines = machines.filter((machine) => machine.ssh?.wsl !== id)
      setSsh(id, ssh)
    }
    return true
  }
  /** As the worker does: one that is chosen is one more host, which is read if it is on. */
  function setWsl(distro: string, on: boolean): { ok: boolean; id?: string; why?: string } {
    const at = told.distros.findIndex((one) => one.distro === distro)
    const { host: chosen, running, gone } = told.distros[at] ?? { gone: true }
    if (refuses) return { ok: false }
    if (on && gone) return { ok: false, why: 'gone' }
    if (on && chosen) return { ok: true, id: chosen }
    const own = on ? wslHere(at, running ? 'read' : 'off', Date.now(), every) : null
    machines = own ? [...machines, own] : withoutWsl(machines, distro)
    told = withChosen(told, distro, own && own.id)!
    return { ok: true, ...(own && { id: own.id }) }
  }
  /** As the worker does: that WSL is the paired one from now on, which is read from here. */
  function joinWsl({ id, name: _, called, kind: _kind, wsl, ...own }: MachineView, like: string): { ok: boolean; id: string } {
    const { only: _only, like: _like, ...known } = wsl!
    machines = machines.filter((machine) => machine.id !== id).map((machine) => (machine.id === like ? { ...machine, basicSince: undefined, ...own, ...(called && { called }), wsl: known } : machine))
    told = { distros: told.distros.map((one) => (one.host === id ? { ...one, host: like } : one)) }
    read()
    return { ok: true, id: like }
  }
  /** As the worker does: from now on it is connected to so, or not any more. */
  function keep(id: string | null, to: SshTo | null, called = '', windows = false): { ok: boolean } {
    if (to === null) {
      showWindows(id!, false)
      chosen.delete(id!)
      if (sshOf(id!)?.only) machines = machines.filter((machine) => machine.id !== id)
      if (!machines.some((machine) => machine.id === id)) names.delete(id!)
      setSsh(id!, undefined)
    } else if (id === null) {
      const added = `ssh-${chosen.size}`
      chosen.set(added, to)
      const kind = ssh === 'wsl' ? { ...KINDS.wslAlone, hostname: 'box' } : KINDS.small
      machines = [...machines, { ...host({ ...kind, id: added, name: addressOf(to) }, Date.now(), every), ssh: { only: true, problem: null, retryAt: null } }]
      call(added, called)
      if (windows) showWindows(added, true)
    } else {
      chosen.set(id, to)
      setSsh(id, { ...sshOf(id), was: undefined, problem: null, retryAt: null })
      if (sshOf(id)?.only) machines = machines.map((machine) => (machine.id === id ? { ...machine, name: addressOf(to) } : machine))
      if (ssh === 'wsl') machines = machines.map((machine) => (machine.id === id ? { ...machine, host: { ...machine.host, wsl: true as const } } : machine))
      if (windows) showWindows(id, true)
    }
    read()
    return { ok: true }
  }
  /** As the worker does: testing what a host is read with says how it is now, unless another computer may
   *  have answered. */
  async function test(id: string | null, to: SshTo): Promise<SshTest> {
    const came = await connect(id)
    if (id === null || !isSameTo(chosen.get(id), to)) return came
    const ssh = sshOf(id)
    if (!came.ok && ssh?.problem) setSsh(id, { ...ssh, problem: came.problem })
    if (came.ok && isSure(came.same)) setSsh(id, { ...ssh, problem: null, retryAt: null })
    read()
    return came
  }

  const common = () => {
    const { cli, ...said } = heard()
    return { v: 1 as const, seq, generatedAt: Date.now(), mode: 'fast' as const, intervalMs: beat, cli: { ...cli, runError, ...(listed && !old ? { listed } : {}) }, ...said, historyRev: 0, run: 'sample' }
  }
  const emit = (event: string, payload: unknown): void => listeners.get(event)?.forEach((handler) => handler(payload))

  /** What the chips draw in this reading. `gw` is of all the GPUs, and the first one draws its part of that. */
  const drawn = ({ gpuW, gpusW }: PowerReading, { cw, gw }: HistoryColumns): PowerReading => {
    const [cpuW, all] = [cw?.[0] ?? null, gw?.[0] ?? null]
    if (gpusW === undefined) return { cpuW, gpuW: all }
    return { cpuW, gpuW: gpusW && gpuW && all ? (all * gpuW) / gpusW : gpuW, gpusW: gpusW === null ? null : all }
  }

  /** One more reading of every host that answers. `load`: of its processor, which is else near what it was. */
  function read(load?: number): void {
    const now = Date.now()
    const appended: Record<string, HistoryColumns> = {}
    const roll = (value: number | null | undefined, by: number, max = 100): number | null => (typeof value === 'number' ? Math.max(0, Math.min(max, value + (Math.random() - 0.5) * by)) : null)
    machines = machines.map((machine) => {
      if (!machine.online || !machine.memory) return machine
      const { history, memory, system } = machine
      const point: HistoryColumns = { t: [now], cpu: [load ?? roll(machine.cpu.percent, 6)], mem: [roll(history.mem.at(-1), 0.6)] }
      if (history.ram) point.ram = [roll(history.ram.at(-1), 0.6)]
      if (history.ce && machine.cpu.source === 'load') point.ce = [1]
      if (history.cs) point.cs = [Math.min(point.cpu[0]!, roll(history.cs.at(-1), 2)!)]
      if (history.ct) point.ct = [system?.temp?.cpuC ?? null]
      if (history.gt) point.gt = [system?.temp?.gpuC ?? null]
      if (history.gpu) point.gpu = [roll(history.gpu.at(-1), 6)]
      if (history.vram) point.vram = [history.vram.at(-1)!]
      if (history.rx) Object.assign(point, { rx: [roll(history.rx.at(-1), 1e6, 1e9)], tx: [roll(history.tx!.at(-1), 1e5, 1e9)] })
      if (history.dr) Object.assign(point, { dr: [roll(history.dr.at(-1), 1e6, 1e9)], dw: [roll(history.dw!.at(-1), 5e5, 1e9)] })
      if (history.cw) point.cw = [roll(history.cw.at(-1), 4, 900)]
      if (history.gw) point.gw = [system?.power?.gpusW === null ? null : roll(history.gw.at(-1), 12, 9_000)]
      // It goes on for as long as somebody looks at it, a point every minute and a half.
      const goes = { charging: 1, discharging: -1 }[system?.battery?.state as string] ?? 0
      const level = history.bat?.at(-1)
      const isNew = level !== history.bat?.[history.t.findIndex((at) => at > now - 90_000) - 1]
      if (typeof level === 'number') point.bat = [isNew ? level : Math.max(1, Math.min(99, level + goes))]
      const flow = history.bw?.at(-1)
      if (typeof flow === 'number') point.bw = [Math.sign(flow) * Math.max(0.1, roll(Math.abs(flow), 1.5, 300)!)]
      appended[machine.id] = point
      const gpus = system?.gpus?.map((gpu) => ({ ...gpu, percent: gpu.asleep ? 0 : roll(gpu.percent, 6)! }))
      const use = gpus && gpusOf(machine.id)
      if (use) {
        use.t.push(now)
        const read = new Map(gpus.map((gpu) => [gpu.id, useOf(gpu)]))
        for (const { id, gpu, vram } of use.gpus) {
          gpu.push(read.get(id)?.gpu ?? null)
          vram?.push(read.get(id)?.vram ?? null)
        }
      }
      // In place, so that a reading costs next to nothing here: what is measured is the panel.
      for (const [key, values] of Object.entries(history)) (values as unknown[]).push(point[key as keyof HistoryColumns]?.[0] ?? null)
      const percent = (point.ram ?? point.mem)[0]!
      return {
        ...machine, updatedAt: now, lastSeenAt: now,
        cpu: { ...machine.cpu, percent: point.cpu[0]!, ...(point.cs && { system: point.cs[0]! }), perCore: machine.cpu.perCore?.map((core) => roll(core, 12)!) ?? null },
        memory: { ...memory, percent, used: (percent / 100) * memory.total, available: (1 - percent / 100) * memory.total },
        health: healthOf(point.cpu[0]!, point.mem[0]!, machine.cpu.source === 'load'),
        system: system && {
          ...system,
          net: system.net && { ...system.net, rxBytesPerSec: point.rx![0]!, txBytesPerSec: point.tx![0]! },
          disk: system.disk && { ...system.disk, readBytesPerSec: point.dr?.[0] ?? null, writeBytesPerSec: point.dw?.[0] ?? null },
          gpu: system.gpu && { ...system.gpu, percent: point.gpu![0]! },
          ...(gpus && { gpus }),
          battery: system.battery && { ...system.battery, percent: point.bat?.[0] ?? system.battery.percent, ...(point.bw && { watts: point.bw[0]! }) },
          power: system.power && drawn(system.power, point),
          ...(system.speed && { speed: { ...system.speed, mhz: roll(system.speed.mhz, 180, 10_000) } })
        }
      }
    })
    seq += 1
    const update: FleetUpdate = { ...common(), recentMs: 30_000, appended, machines: machines.map(({ history: _, ...state }) => state) }
    emit('fleet.update', update)
  }

  /** As the worker, it reads what is on screen at the pace the panel says with each request. */
  function pace(input: unknown): void {
    const wanted = (input as { view?: { intervalMs?: number } } | undefined)?.view?.intervalMs ?? 5_000
    if (!live || wanted === beat) return
    beat = wanted
    clearInterval(timer)
    timer = setInterval(() => read(), wanted)
  }

  const pass = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
  /** The first answer of something that takes as long as the worker is told to. */
  const slow = (): Promise<void> => (wait === 'always' ? new Promise(() => {}) : pass(wait! * 1_000))
  /** What there is before Orca has said which hosts it has. */
  const own = ({ kind, ssh, wsl }: MachineView): boolean => kind === 'local' || ssh?.only === true || wsl?.only === true
  /** The worker as it starts: this computer first, then the others once Orca has said which it has,
   *  and the readings of each a moment later. */
  async function start(): Promise<void> {
    const all = machines
    const readings = (id: string): void => {
      machines = machines.map((machine) => (machine.id === id ? all.find((one) => one.id === id)! : machine))
      read()
    }
    listed = false
    machines = all.filter(own).map((machine) => unread(machine))
    await slow()
    void (async () => {
      const [first, ...others] = all.map(({ id }) => id)
      await pass(step)
      readings(first!)
      await pass(step)
      listed = true
      machines = all.map((machine) => machines.find(({ id }) => id === machine.id) ?? unread(machine, true))
      read()
      for (const id of others) {
        await pass(step)
        readings(id)
      }
    })()
  }
  const started = wait === undefined ? null : start()
  /** The first list of processes takes as long as the worker. */
  let listing = wait === undefined

  const orca = {
    api: { major: 1, minor: 6 },
    locale: 'en',
    host: { has: () => false },
    on: () => ({ dispose() {} }),
    settings,
    shell: opens === 'nowhere' ? undefined : {
      async openExternal(url: string): Promise<{ opened: boolean; reason?: 'cancelled' | 'consent-unavailable' }> {
        // As Orca, which opens nothing that the person has not just asked for.
        if (!navigator.userActivation.isActive) throw Object.assign(new Error('needs a click or key press in the frame'), { code: 'not_permitted' })
        opened.push(url)
        if (opens === 'rate_limited') throw Object.assign(new Error('too many requests'), { code: opens })
        return opens ? { opened: false, reason: opens } : { opened: true }
      }
    },
    plugin: {
      request(name: string, input?: unknown, { timeoutMs = 30_000 }: { timeoutMs?: number } = {}): Promise<unknown> {
        requests.push({ name, input })
        // Orca waits for a worker as long as it is told to, and then says so.
        if (broken === 'silent') return new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error(`${name} timed out after ${timeoutMs}ms`), { code: 'timeout' })), timeoutMs))
        if (broken === 'error') return Promise.reject(Object.assign(new Error('The plugin worker is not running'), { code: 'unavailable' }))
        if (name === 'fleet.snapshot' || name === 'fleet.heartbeat') pace(input)
        const snapshot = (): FleetSnapshot => ({ ...common(), historyWindowMs: 30 * 60_000, machines: structuredClone(machines) })
        if (name === 'fleet.snapshot') return started ? started.then(snapshot) : Promise.resolve(snapshot())
        if (name === 'fleet.heartbeat') return Promise.resolve({ ok: true, mode: 'fast', seq })
        if (name === 'fleet.processes') {
          const machine = machines.find(({ id }) => id === (input as { id: string }).id)
          if (machine && !listing) {
            listing = true
            return slow().then(() => processesFor(machine, Date.now()))
          }
          return machine ? Promise.resolve(processesFor(machine, Date.now())) : Promise.reject(new Error('unknown host'))
        }
        if (name === 'fleet.cores' && !old) {
          const { id } = input as { id: string }
          const machine = machines.find((one) => one.id === id)
          return Promise.resolve({ machineId: id, cores: machine ? coresOf(machine) : null })
        }
        if (name === 'fleet.gpus' && !old) {
          const { id } = input as { id: string }
          return Promise.resolve({ machineId: id, gpus: gpusOf(id) })
        }
        if (name === 'fleet.addresses' && !old) {
          const { id } = input as { id: string }
          const machine = machines.find((one) => one.id === id)
          return Promise.resolve({ machineId: id, adapters: machine ? adaptersOf(machine) : [] })
        }
        if ((name === 'fleet.minutes' || name === 'fleet.coreMinutes' || name === 'fleet.gpuMinutes') && !old) {
          const { id, since, rev } = input as { id: string; since?: number; rev?: number }
          const machine = machines.find((one) => one.id === id)
          const { ring, cores } = machine ? sixHours.of(machine) : { ring: null, cores: null }
          const minutes = (name === 'fleet.minutes' ? ring?.minutes(Date.now(), since, rev) : name === 'fleet.gpuMinutes' ? ring?.gpuMinutes(Date.now(), since, rev) : cores?.packMinutes(Date.now(), since, rev)) ?? null
          return Promise.resolve({ machineId: id, minutes })
        }
        if (name === 'fleet.about' && !old) return Promise.resolve({ orca: '1.4.321' })
        if (name === 'fleet.traffic' && !old) {
          const { id } = input as { id: string }
          const machine = machines.find((one) => one.id === id)
          return Promise.resolve({ machineId: id, traffic: machine?.online ? trafficFor(machine, Date.now(), sixHours.of(machine).ring.minutes(Date.now())) : null })
        }
        if (name === 'fleet.ssh') return Promise.resolve({ chosen: [...chosen].map(([id, to]) => ({ id, ...to, ...(names.has(id) && { called: names.get(id)! }) })), aliases } satisfies SshSetup)
        const { id = null, called, name: next, windows, on } = (input ?? {}) as { id?: string | null; called?: string; name?: string; windows?: boolean; on?: boolean }
        if (name === 'fleet.rename' && !old) return Promise.resolve(rename(id!, next!))
        if (name === 'fleet.testSsh' || name === 'fleet.saveSsh') {
          const to = sshToIn(input, onWindows(machines))
          if (!to) return Promise.reject(Object.assign(new Error('needs { id, alias }'), { code: 'invalid_params' }))
          return name === 'fleet.testSsh' ? test(id, to) : Promise.resolve(keep(id, to, called, windows))
        }
        if (name === 'fleet.joinSsh') {
          const its = machines.find((machine) => machine.id === id)
          if (its?.wsl?.like && !refuses) return Promise.resolve(joinWsl(its, its.wsl.like))
          const like = sshOf(id!)?.like
          if (like && !names.has(like)) call(like, names.get(id!))
          return Promise.resolve(like ? { ...keep(id, null), id: like } : { ok: false })
        }
        if (name === 'fleet.sshWindows' && !old) {
          const ok = showWindows(id!, on === true)
          if (ok) read()
          return Promise.resolve({ ok })
        }
        if (name === 'fleet.wsls' && !old) return Promise.resolve(structuredClone(told))
        if (name === 'fleet.setWsl' && !old) {
          const { distro } = input as { distro: string }
          const done = setWsl(distro, on === true)
          if (done.ok) read()
          return Promise.resolve(done)
        }
        if (name === 'fleet.removeSsh') return Promise.resolve(keep(id, null))
        if (name === 'fleet.retry') return Promise.resolve({ ok: true })
        return Promise.reject(Object.assign(new Error(`no handler for ${name}`), { code: 'unknown_method' }))
      },
      on(event: string, handler: (payload: unknown) => void) {
        const set = listeners.get(event) ?? new Set()
        listeners.set(event, set.add(handler))
        return { dispose: () => void set.delete(handler) }
      }
    }
  }
  return {
    orca,
    settings,
    opened,
    requests,
    read,
    /** What this Windows says of its WSLs from now on, as when the person opens or closes one. */
    tell(change: (told: WslSetup) => WslSetup): void {
      told = change(told)
    },
    /** Changes the hosts from now on: for the tests, a GPU that arrives late or a host that leaves. */
    change(edit: (machines: MachineView[]) => MachineView[]): void {
      machines = edit(machines)
      read()
    },
    /** This computer is unplugged or plugged in, which is said at once. */
    power(by: Power): void {
      machines = poweredBy(machines, by)
      read()
    },
    /** The worker answers from the next request on, or fails in this way. */
    mend: (how?: FakeOptions['broken']): void => void (broken = how),
    /** The worker starts over, and Orca has not said yet which hosts it has. */
    startOver(): void {
      listed = false
      before = machines
      machines = machines.filter(own)
      read()
    },
    /** Orca fails to say them again, for this reason; or not any more. */
    failList(reason: string | null): void {
      runError = reason
      read()
    },
    /** And now it has: the same as before. */
    list(): void {
      listed = true
      machines = before
      read()
    }
  }
}
