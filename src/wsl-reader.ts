// Reads a WSL of this Windows that the person has chosen, with nothing installed in it: the same script and the same
// readers as for a host over SSH (src/ssh.ts, src/ssh-host.ts), over a session of `wsl.exe` that stays (src/wsl.ts).
// Here is when to come in and when to leave. A WSL is off most of the time, and turns itself off some 15 s after the last
// session in it ends. A session of ours is one more, so
//
//   it is never turned on       Before each session it is asked which are on. One that is off is left alone, and read again
//                               as soon as it is seen on.
//   nor kept on                 With each reading, and every LOOK_MS where that is seldom, it is asked how many sessions
//                               there are in it that are not of a FleetStats. With none this one ends.
//
// Between asking which are on and coming in there is a gap, of some 0.08 s, or half a second with the processor at 100%:
// one that is turned off right then is turned on by us. WSL has no way to come in only if it is on. It is noticed at once,
// because its first process was born after we asked, and the session ends before anything is read; the WSL turns itself off
// again 15 s later. If it was somebody else who turned it on right then, it looks the same: so it is come into again once
// those 15 s are over (OFF_MS) and it is still on, or sooner if their session is seen in Windows, as below.
//
// After leaving, one that goes on being on is left alone for FIRST_WAIT_MS, longer than it needs to turn itself off, and for
// twice as long each time that it is come into and nobody is seen in it, whatever for: whoever has set a longer time for
// that, it passes in the end. There is no longest wait, because one shorter than that time would keep it on for good. It
// begins anew once it is seen off, or somebody in it.
//
// Nobody waits for all that. While it is left alone it is looked in Windows whether somebody has begun a session, and with a
// new one it is come into with that reading. In which WSL that is cannot be seen (src/wsl.ts): each time that it is not seen
// in this one, the next is heeded only FIRST_WAIT_MS after the last visit, and then twice as long, for whoever goes on
// opening another not to keep this one on. Where Windows does not say which processes there are, there is only the wait.
//
// Without the programs of Windows in it (interop, in its wsl.conf) the sessions cannot be told, so it is not read.
import { performance } from 'node:perf_hooks'
import { parseProcStat, PROC_UPTIME_PATH } from './linux-processes.ts'
import type { Adapter, WslProblem } from './model.ts'
import type { Watched } from './sampler.ts'
import { HostFiles, MS_PER_TICK, uptimeMs, type Answer } from './ssh-host.ts'
import { SshFailure, SshReader, type Patience, type ReadLine, type RemoteReader, type SshProcess, type Way } from './ssh.ts'
import { WslFailure, type On, type Wsls } from './wsl.ts'

/** How long one that goes on being on is left alone after leaving it, the first time. */
export const FIRST_WAIT_MS = 30_000
/** How long one that did not turn itself off after leaving it needs to, and a little more: 15.0 to 15.3 s as measured. */
export const OFF_MS = 18_000
/** How often it is looked whether there is anybody else in it, at the least. */
export const LOOK_MS = 15_000
/** One that is turned off from inside is said to be on for some 0.2 s more. */
const LAG_MS = 500

/** For how long the WSL had been on, in ms, in the answer to `born`; null when it does not say. */
export function ageIn(answer: Answer | null): number | null {
  const files = new HostFiles(answer?.text)
  const up = uptimeMs(files.file(PROC_UPTIME_PATH))
  const first = parseProcStat(files.file('/proc/1/stat'))
  return up === null || !first ? null : up - first.startTicks * MS_PER_TICK
}

export class WslReader implements RemoteReader {
  private readonly id: string
  private readonly wsls: Wsls
  private readonly reader: SshReader
  /** It has just been seen on, so one session may start. */
  private on: On | null = null
  /** When it was asked whether it was on, before the last session. */
  private askedAt = 0
  /** For how long it is left alone while it goes on being on, and what is said of it meanwhile. */
  private wait: { since: number; ms: number; why: WslProblem } | null = null
  /** How long it is left alone after a visit: each one doubles it. */
  private waitMs = FIRST_WAIT_MS / 2
  /** How long after a visit a new session is a reason for another. */
  private newsMs = 0
  /** When the last session ended without being told to. */
  private cutAt = Number.NEGATIVE_INFINITY
  private looking?: ReturnType<typeof setInterval>
  /** Another with each reading and each time that it is closed: what one of before waits for is not for this one. */
  private turn = 0

  constructor(id: string, wsls: Wsls, version: string | null, patience: Partial<Patience> = {}) {
    this.id = id
    this.wsls = wsls
    const way: Way = { place: `wsl ${id}`, isGuest: true, start: () => this.enter(), check: () => this.check(), onEnd: (why) => this.ended(why) }
    this.reader = new SshReader(way, version, patience)
  }

  async read(processes = true, watched: Watched = {}): Promise<ReadLine[]> {
    clearInterval(this.looking)
    const turn = ++this.turn
    if (this.reader.isConnected) await this.lookAround()
    if (turn === this.turn && !this.reader.isConnected) this.on = await this.find()
    if (turn !== this.turn) throw new Error('WSL reading stopped')
    try {
      const lines = await this.reader.read(processes, watched)
      this.lookNowAndThen()
      return lines
    } catch (error) {
      if (error instanceof WslFailure || turn !== this.turn) throw error
      // What ends a session is nearly always that the WSL was turned off, and there is nothing wrong with that.
      await this.find()
      throw new WslFailure('broken', 'the WSL gave no reading')
    } finally {
      this.on = null
    }
  }

  adapters(): Promise<Adapter[]> {
    return this.reader.adapters()
  }

  /** The person does not want to wait. */
  hurry(): void {
    this.wait = null
  }

  close(): void {
    this.turn += 1
    clearInterval(this.looking)
    this.on = null
    this.reader.close()
  }

  private startAnew(waitMs: number): void {
    this.wait = null
    this.waitMs = waitMs
    this.newsMs = 0
  }

  /** That it is on, and may be come into now. Else it fails, with why not. */
  private async find(): Promise<On> {
    // As it is now: what it says is not of the moment that the wait is over.
    const left = this.wait !== null && performance.now() - this.wait.since < this.wait.ms ? this.wait : null
    const isCut = performance.now() - this.cutAt < LAG_MS
    let on = await this.wsls.find(this.id, isCut || !left)
    if (on && isCut) {
      await new Promise((resolve) => setTimeout(resolve, LAG_MS))
      on = await this.wsls.find(this.id, true)
    }
    if (on && left) {
      const isNews = performance.now() - left.since >= this.newsMs && (await this.wsls.isAnybodyNew(left.since))
      if (!isNews) throw new WslFailure(left.why, 'the WSL is left alone for a while')
      this.newsMs = Math.max(FIRST_WAIT_MS, 2 * this.newsMs)
      on = await this.wsls.find(this.id, true)
    }
    if (!on) {
      this.startAnew(FIRST_WAIT_MS / 2)
      throw new WslFailure('wsl-off', 'the WSL is off')
    }
    return on
  }

  /** The only place where a session starts. The reader would open another by itself after one that failed. */
  private enter(): SshProcess {
    const { on } = this
    this.on = null
    if (!on) throw new Error('it is not known to be on now')
    this.askedAt = on.askedAt
    this.waitMs *= 2
    return this.wsls.enter(on)
  }

  /** What is looked at as soon as a session begins: what it throws ends that. */
  private async check(): Promise<void> {
    const age = ageIn(await this.ask('born'))
    if (age === null) throw this.leaving('broken')
    // We have turned it on, or somebody has right then.
    if (age <= performance.now() - this.askedAt) throw this.leaving('wsl-off', OFF_MS)
    await this.seeOthers()
  }

  /** It fails when there is nobody else, or that cannot be known. With no answer, it is the reading that says why. */
  private async seeOthers(): Promise<void> {
    const answer = await this.ask('others')
    if (!answer) return
    if (answer.status !== 0 || !/^\d{1,9}\n?$/.test(answer.text)) throw this.leaving('wsl-no-interop')
    if (Number(answer.text) === 0) throw this.leaving('wsl-idle')
    this.startAnew(FIRST_WAIT_MS)
  }

  /** The same with a session that has begun, which ends then. */
  private async lookAround(): Promise<void> {
    try {
      await this.seeOthers()
    } catch (error) {
      this.reader.close()
      throw error
    }
  }

  private ask(question: string): Promise<Answer | null> {
    return this.reader.ask(question, { when: 'at once', needed: true })
  }

  /** Has it left alone for `ms`, and says why. */
  private leaving(why: WslProblem, ms = this.waitMs): WslFailure {
    this.wait = { since: performance.now(), ms, why }
    return new WslFailure(why, 'the WSL is not read now')
  }

  /** Between two readings, where they are seldom. */
  private lookNowAndThen(): void {
    this.looking = setInterval(() => {
      if (this.reader.isConnected) this.lookAround().catch(() => undefined)
    }, LOOK_MS)
    this.looking.unref?.()
  }

  /** A session is over. One that we ended is told of where that was decided. */
  private ended(why: Error): void {
    if (!(why instanceof SshFailure)) return
    this.leaving('broken')
    this.cutAt = performance.now()
  }
}
