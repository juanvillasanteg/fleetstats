// A Windows with WSLs that is not there: its registry, `wsl.exe` and the service behind it, which turns one on for whoever
// runs something in it, and off some time after the last session ends. By the clock of the test that uses it (inStoppedTime).
import { performance } from 'node:perf_hooks'
import type { Held } from '../src/held.ts'
import type { Answer } from '../src/ssh-host.ts'
import type { SshProcess } from '../src/ssh.ts'
import { WslFailure, type Distro, type WslAccess } from '../src/wsl.ts'
import { connections, linuxHost, WSL, type FakeSsh } from './fake-hosts.ts'

/** Two ids as Windows gives them, and those of the WSLs that there are at first. */
export const [UBUNTU, DEBIAN] = ['6f0f4e8a-0000-4000-8000-000000000001', '6f0f4e8a-0000-4000-8000-000000000002'] as const
export const BOOT = '0b0f4e8a-0000-4000-8000-00000000b007'

/** `ours`: of a FleetStats, which calls itself so. `since`: on the clock of the test. */
type Session = { ours: boolean; since: number; ssh?: FakeSsh }
type Wsl = Distro & {
  /** Since when it is on, on the clock of the test, and the number of the space of its processes; null while it is off. */
  on: { since: number; space: number } | null
  sessions: Set<Session>
  /** What of a reading it answers in another way. */
  over: Record<string, string | null>
  idle?: ReturnType<typeof setTimeout>
}

export class FakeWindows implements WslAccess {
  readonly wsls: Wsl[] = [UBUNTU, DEBIAN].map((id, i) => ({ id, name: ['Ubuntu', 'Debian'][i]!, on: null, sessions: new Set(), over: {} }))
  /** How long after the last session one turns itself off. */
  idleMs = 15_000
  /** How long a session is there in Windows before it is in its WSL. */
  startMs = 0
  /** How long `wsl.exe` takes to say which are on. */
  listMs = 50
  /** What happens just after it has looked. */
  afterLook = (): void => undefined
  /** What cannot be known, or is not allowed. */
  problem: 'wsl-forbidden' | 'broken' | null = null
  isMute = false
  /** WSL starts the programs of Windows there, so the sessions can be told. */
  interop = true
  /** Whose sessions its list of processes has: all but those of who asks, which with two FleetStats are of the other one too.
   *  Null when there is no list. */
  listed: 'persons' | 'all' | null = 'persons'
  /** How many times each thing was asked, which were turned on by us, and how many of our sessions there have been. */
  asked = { registry: 0, list: 0, sessions: 0 }
  turnedOn: string[] = []
  entered = 0
  private spaces = 4_026_532_000
  /** When the virtual machine started. */
  private readonly start = performance.now() - 1_000_000

  one(id: string): Wsl {
    return this.wsls.find((one) => one.id === id)!
  }

  async distros(): Promise<Distro[] | null> {
    this.asked.registry += 1
    return this.isMute ? null : this.wsls.map(({ id, name }) => ({ id, name }))
  }

  async running(): Promise<string[]> {
    this.asked.list += 1
    if (this.problem) throw new WslFailure(this.problem, 'no')
    const names = this.wsls.filter(({ on }) => on).map(({ name }) => name)
    this.afterLook()
    await new Promise((resolve) => setTimeout(resolve, this.listMs))
    return names
  }

  async sessions(): Promise<Held<number[]> | null> {
    this.asked.sessions += 1
    const [{ listed }, at] = [this, performance.now()]
    return listed && { value: this.wsls.flatMap(({ sessions }) => [...sessions]).filter(({ ours }) => !ours || listed === 'all').map(({ since }) => at - since), at }
  }

  /** Somebody opens a session, and what ends it. */
  person(id: string): () => void {
    return this.begin(this.one(id), { ours: false, since: performance.now() })
  }

  enter(name: string): SshProcess {
    const wsl = this.wsls.find((one) => one.name === name)!
    this.entered += 1
    if (!wsl.on) this.turnedOn.push(name)
    const session: Session = { ours: true, since: performance.now() }
    // One that is turned off says nothing more.
    const { opened, start } = connections((question) => (wsl.sessions.has(session) ? this.answer(wsl, session, question) : null), WSL)
    const child = start([])
    session.ssh = opened[0]!
    session.ssh.onKill = this.begin(wsl, session)
    return child
  }

  /** Turned off from outside, or from inside: every session ends. */
  turnOff(id: string): void {
    const wsl = this.one(id)
    clearTimeout(wsl.idle)
    wsl.on = null
    for (const { ssh } of wsl.sessions) {
      if (ssh && !ssh.killed) process.nextTick(() => ssh.emit('close', 1))
    }
    wsl.sessions.clear()
  }

  stop(): void {}

  private begin(wsl: Wsl, session: Session): () => void {
    clearTimeout(wsl.idle)
    wsl.on ??= { since: performance.now(), space: ++this.spaces }
    wsl.sessions.add(session)
    return () => {
      if (!wsl.sessions.delete(session) || wsl.sessions.size > 0) return
      wsl.idle = setTimeout(() => this.turnOff(wsl.id), this.idleMs)
      // A test that does not stop the time does not wait for it.
      wsl.idle.unref()
    }
  }

  private answer(wsl: Wsl, session: Session, question: string): string | Answer | null {
    const up = (performance.now() - this.start) / 1_000
    const { since, space } = wsl.on!
    if (question === 'others' && !('others' in wsl.over)) return this.interop ? `${[...wsl.sessions].filter((one) => one !== session && !one.ours && performance.now() - one.since >= this.startMs).length}\n` : { text: '', status: 1 }
    return linuxHost({ up: Math.floor(up), boot: BOOT, space }, {
      about: '/etc/os-release:PRETTY_NAME="Example Linux 12 (test)"',
      born: `=/proc/uptime\t${up.toFixed(2)} 1.00\n=/proc/1/stat\t1 (systemd) S 0 ${'0 '.repeat(17)}${Math.round((since - this.start) / 10)} 1 1 0`,
      ...wsl.over
    }).answers(question)
  }
}
