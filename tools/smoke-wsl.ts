// Reads a WSL of this Windows as the plugin does, for about 20 seconds, compares it with what that WSL says of itself in a
// session of the tool's own, and exits 1 when something is missing or wrong. It never turns one on: it takes one that is on
// already, that of the name given or the first one, and looks that those that are off stay so.
//
//   node tools/smoke-wsl.ts [name]
//   node tools/in-orca.ts tools/smoke-wsl.ts [name]    in the program Orca runs the plugin in
//   node tools/smoke-wsl.ts [name] --until-off         also whether it turns itself off once this leaves: up to 3 minutes,
//                                                      and only if nobody else is using it
//
// For Windows, with a WSL 2 that is on.
import { isDeepStrictEqual } from 'node:util'
import { decodeBeacon } from '../src/beacon.ts'
import { parseOsRelease } from '../src/linux-about.ts'
import { parseProcStat, type ProcStat } from '../src/linux-processes.ts'
import { meminfoBytes } from '../src/linux-system.ts'
import type { BeaconRecord } from '../src/model.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { SESSION_NAME } from '../src/ssh-scripts.ts'
import { PowerShellHost } from '../src/win-host.ts'
import { parseProcAnswer, WindowsProcessSampler, type ProcAnswer } from '../src/win-processes.ts'
import { isDistroName, ownWsls, sessionsIn as sessionsHere, Wsls, WslFailure } from '../src/wsl.ts'
import { wslIdOf } from '../src/wsl-id.ts'
import { WslReader } from '../src/wsl-reader.ts'
import { onScreen, until } from '../test/helpers.ts'
import { check, checkAll, familyOf, run, RUNTIME, settled, sleep, within, type Verdict } from './smoke.ts'

const [untilOff, [wanted]] = [process.argv.includes('--until-off'), process.argv.slice(2).filter((arg) => !arg.startsWith('--'))]
const host = new PowerShellHost()
const access = ownWsls(host, new WindowsProcessSampler({ host }))
const wsls = new Wsls(access)
const readers: WslReader[] = []
const reads = (id: string): WslReader => (readers.push(new WslReader(id, wsls, '0.0.0')), readers.at(-1)!)
const problemOf = (error: unknown): string => (error instanceof WslFailure ? error.problem : String(error))

/** A session of somebody, which says what `sh` does. */
class Person {
  private said = ''
  private readonly child

  constructor(name: string) {
    this.child = access.enter(name)
    this.child.stdout.setEncoding('utf8').on('data', (text: string) => (this.said += text))
    // Not in the place of what it is started by, which has something to do at the end: LINGER in src/ssh-scripts.ts.
    this.child.stdin.write('export PATH=/usr/bin:/bin; /bin/sh\n')
  }

  async ask(command: string): Promise<string> {
    this.child.stdin.write(`${command}; echo; echo that-is-all\n`)
    if (!(await until(() => this.said.endsWith('\nthat-is-all\n')))) throw new Error(`no answer to ${command}`)
    const answer = this.said.slice(0, -'\nthat-is-all\n'.length)
    this.said = ''
    return answer
  }

  /** All that is running there. */
  async processes(): Promise<ProcStat[]> {
    return (await this.ask('cat /proc/[0-9]*/stat 2>/dev/null')).split('\n').flatMap((line) => parseProcStat(line) ?? [])
  }

  leave(): void {
    this.child.stdin.end()
  }
}

/** What the WSL says of itself. */
async function truth(person: Person) {
  const [stat, memory, uptime, boot, space, name, system, rows] = (await person.ask("head -1 /proc/stat; echo ==; cat /proc/meminfo; echo ==; cat /proc/uptime; echo ==; cat /proc/sys/kernel/random/boot_id; echo ==; readlink /proc/self/ns/pid; echo ==; uname -n; echo ==; cat /etc/os-release; echo ==; df -Pk / | tail -1")).split('\n==\n') as string[]
  const [user, nice, sys, idle, wait, irq, soft] = stat!.trim().split(/\s+/).slice(1).map(Number) as number[]
  return {
    busy: user! + nice! + sys! + irq! + soft!, all: user! + nice! + sys! + irq! + soft! + idle! + wait!,
    total: meminfoBytes(memory!, 'MemTotal'), free: meminfoBytes(memory!, 'MemAvailable'), up: Number(uptime!.split(' ')[0]),
    id: wslIdOf(boot, space), name: name!.trim(), system: parseOsRelease(system), size: Number(rows!.split(/\s+/)[1]) * 1024
  }
}

/** All that is running in this Windows. */
const processesHere = async (): Promise<ProcAnswer> => parseProcAnswer(await host.request('proc', 60_000)) ?? { t: 0, rows: [] }

/** The names of those that this process has started and are there, also through others, but for its PowerShell. */
async function children(): Promise<string[]> {
  const { rows: all } = await processesHere()
  const own = familyOf(all.map(({ pid, ppid }) => [pid, ppid]), process.pid)
  return all.filter(({ pid, name }) => own.has(pid) && pid !== process.pid && !/^(?:powershell|conhost)/i.test(name)).map(({ name }) => name)
}

/** All that goes by the name of a FleetStats there: its sessions, and what counts the time of each, which is nobody's child. */
const namedIn = (all: readonly ProcStat[]): number[] => all.filter(({ comm }) => comm === SESSION_NAME).map(({ pid }) => pid)
/** Those of them that are sessions. WSL says in the name of what holds each which process it began: the rest are held by
 *  whatever takes care of those that have lost their parent. */
const sessionsIn = (all: readonly ProcStat[]): number[] => namedIn(all).filter((pid) => all.some(({ comm }) => comm === `Relay(${pid})`))

async function main(): Promise<void> {
  console.log(`${RUNTIME}\n`)
  const asked = performance.now()
  const { problem, distros } = await wsls.list()
  console.log(`     the list took ${Math.round(performance.now() - asked)} ms`)
  const one = distros.find(({ name, running }) => running && (wanted === undefined || name === wanted))
  check(!problem && distros.every(({ name }) => isDistroName(name)), `the WSLs there are: ${distros.map(({ name, running }) => `${name} (${running ? 'on' : 'off'})`).join(', ') || problem || 'none'}`)
  if (!one) throw new Error('none is on, and this turns none on: open one and try again')

  for (const { id, name } of distros.filter(({ running }) => !running).slice(0, 3)) {
    const said = await reads(id).read().then(() => 'read', problemOf)
    check(said === 'wsl-off' && !(await access.running()).includes(name), `${name} is off, and stays so (${said})`)
  }

  // Those that are off took a while. This tool turns none on either.
  if (!(await access.running()).includes(one.name)) throw new Error(`${one.name} has been turned off meanwhile: open it and try again`)
  const person = new Person(one.name)
  await person.ask(':')
  const own = (await children()).length
  // How it is seen that somebody comes back to one that was left: that of this tool is as any other, but that it is its own.
  const running = await processesHere()
  const [all, others] = [sessionsHere(running, 0), sessionsHere(running, process.pid)]
  check(all.length > others.length && all.every((age) => age >= 0), `a session is seen in the processes of this Windows, and this tool's are known to be its own (${all.length}, ${others.length} of others)`)
  // What was there before, which is of nobody here.
  const were = await person.processes()
  const [reader, other] = [reads(one.id), reads(one.id)]
  const took: number[] = []
  let [before, now] = [await truth(person), await truth(person)]
  let beacon: BeaconRecord | null = null
  let list: ReturnType<typeof decodeProcessLine> = null
  let verdicts: Verdict[] = []
  for (let i = 0; i < 6 || !settled(verdicts); i += 1) {
    if (i > 0) await sleep(2_500)
    const from = performance.now()
    const lines = await reader.read(true, onScreen())
    took.push(Math.round(performance.now() - from))
    beacon = decodeBeacon(lines.at(-1)!.line)!
    list = decodeProcessLine(lines[0]!.line, null, true)
    ;[before, now] = [now, await truth(person)]
    const busy = (100 * (now.busy - before.busy)) / (now.all - before.all)
    const { gpu, temp, power, speed, battery, disk, net } = beacon.system ?? {}
    verdicts = [
      { ok: beacon.wslId === now.id && now.id !== null, what: `it is that WSL (${beacon.wslId}; there ${now.id})` },
      { ok: beacon.hostname === now.name, what: 'its hostname' },
      { ok: beacon.about ? isDeepStrictEqual(beacon.about, { system: now.system }) : null, what: `its system, and nothing of the computer (${JSON.stringify(beacon.about)}; there ${now.system})` },
      { ok: beacon.cpu === null ? null : within(beacon.cpu, [busy], 0.15, 8), what: `processor: ${beacon.cpu}%; there ${busy.toFixed(1)}%` },
      { ok: within(beacon.memTotal, [now.total], 0), what: `memory: how much there is (${beacon.memTotal}; there ${now.total})` },
      { ok: within(beacon.memFree, [before.free, now.free], 0.1), what: `memory: how much is free (${beacon.memFree}; there ${now.free})` },
      { ok: within(beacon.uptimeSec, [before.up, now.up], 0, 2), what: `up for ${beacon.uptimeSec} s; there ${now.up}` },
      { ok: disk?.totalBytes === undefined ? null : disk.totalBytes === now.size, what: `disk: its size (${disk?.totalBytes}; there ${now.size})` },
      { ok: typeof net?.rxBytesPerSec === 'number' || null, what: `network: in and out (${JSON.stringify(net)})` },
      { ok: ![gpu, temp, power, speed, battery].some(Boolean), what: 'nothing of what its Windows gives: GPU, temperature, power, speed or battery' },
      { ok: list ? (list.total ?? 0) > 2 && list.rows.every(({ name }) => !name.startsWith('/')) : null, what: `processes: ${list?.total}` }
    ]
  }
  checkAll(verdicts)
  console.log(`     each reading took ${took.join(', ')} ms`)

  check((await other.read().then(() => 'read', problemOf)) === 'read', 'another FleetStats reads it at the same time')
  const are = await person.processes()
  const isNew = (pid: number): boolean => !namedIn(were).includes(pid)
  const sessions = sessionsIn(are).filter(isNew)
  check(sessions.length === 2, `both are known there as what they are (${sessions.length})`)
  const family = new Set(namedIn(are).filter(isNew).flatMap((pid) => [...familyOf(are.map((one) => [one.pid, one.ppid]), pid)]))
  const runs = are.filter(({ pid }) => family.has(pid)).map(({ comm }) => comm)
  check(runs.length > sessions.length && runs.length < 12 && !runs.some((name) => /powershell|init|nvidia/i.test(name)), `and start no program of Windows (${runs.join(' ')})`)
  console.log(`     in Windows: ${(await children()).join(' ')}`)

  for (const one of readers) one.close()
  check(await until(async () => !namedIn(await person.processes()).some(isNew), 100), 'nothing of it is left in the WSL once it is closed')
  check(await until(async () => (await children()).length <= own, 100), `nor in Windows, but for the session of this tool (${(await children()).join(' ')})`)
  if (untilOff) await seeOff(one.id, one.name, person)
  person.leave()
}

/** Leaves it, and waits for it to turn itself off, and the virtual machine after it, reading it all the while as the plugin does:
 *  that asks Windows every few seconds which are on, and is not to keep anything on. */
async function seeOff(id: string, name: string, person: Person): Promise<void> {
  const reader = reads(id)
  check((await reader.read(false).then(() => 'read', problemOf)) === 'read', 'it is read again')
  person.leave()
  const left = performance.now()
  const said: string[] = []
  const off = await until(async () => {
    const what = await reader.read(false).then(() => 'read', problemOf)
    if (said.at(-1) !== what) said.push(`${what} at ${((performance.now() - left) / 1_000).toFixed(1)} s`)
    if (what === 'read' && performance.now() - left > 20_000) throw new Error('somebody else is using it, so it stays on')
    return what === 'wsl-off'
  }, 5_000)
  check(off && !(await access.running()).includes(name), `it turns itself off once nobody uses it (${said.join(', ')})`)
  const vm = async (): Promise<boolean> => (await processesHere()).rows.some(({ name }) => /^vmmem(?:WSL)?$/i.test(name))
  const others = await access.running()
  if (others.length > 0) return console.log(`     the virtual machine stays, for ${others.join(', ')}`)
  const then = new Set<string>()
  let gone = false
  for (let i = 0; i < 2 && !gone; i += 1) {
    gone = await until(async () => {
      then.add(await reader.read(false).then(() => 'read', problemOf))
      return !(await vm())
    }, 5_000)
  }
  check(gone && [...then].join() === 'wsl-off', `and so does the virtual machine (${((performance.now() - left) / 1_000).toFixed(0)} s), with the WSL off all the while (${[...then].join(', ')})`)
}

if (process.platform !== 'win32') throw new Error('This is for Windows')
await run(main, () => {
  for (const one of readers) one.close()
  wsls.stop()
  host.stop()
})
