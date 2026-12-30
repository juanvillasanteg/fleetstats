// What the tools that try the worker for real share (smoke-system.ts, smoke-ssh.ts,
// smoke-published.ts, smoke-oldest.ts): saying what is right and what is not, and how a run ends.
//
// The computer may be so busy that a program takes seconds to start. So nothing is expected after a
// fixed time: what has not come is waited for, and what changes is compared with what it was just
// before and just after.
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { AUXV_PATH, FALLBACK_PAGE_BYTES, parseAuxvPageSize } from '../src/linux-processes.ts'
import type { ExecFile } from '../src/mac-memory.ts'
import { PROGRAM, RUN_SCRIPT } from './orca-files.ts'

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const failures: string[] = []

export function check(ok: boolean, what: string): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
  watchdog?.refresh()
}

/** One thing to check. `ok` is null while there is nothing to judge, which a busy computer may not have
 *  given yet. */
export type Verdict = { ok: boolean | null; what: string }

/** What has not come is waited for until this long after the start. Only what is broken takes it. */
const GIVE_UP_MS = 3 * 60_000
/** And a run that has said nothing for this long hangs. */
const HUNG_MS = 4 * 60_000
let watchdog: ReturnType<typeof setTimeout> | undefined

/** Whether there is nothing to wait for: all has come, or something is wrong already. */
export function settled(verdicts: readonly Verdict[]): boolean {
  const missing = verdicts.filter(({ ok }) => ok === null)
  if (missing.length === 0 || verdicts.some(({ ok }) => ok === false) || performance.now() > GIVE_UP_MS) return true
  watchdog?.refresh()
  console.log(`     waiting for: ${missing.map(({ what }) => what).join('; ')}`)
  return false
}

export function checkAll(verdicts: readonly Verdict[]): void {
  for (const { ok, what } of verdicts) check(ok === true, what)
}

/** `root` and all that came of it, among those running: each with who started it. */
export function familyOf(rows: readonly (readonly [pid: number, parent: number | null])[], root: number): Set<number> {
  const all = new Set([root])
  for (let grew = true; grew; ) {
    grew = false
    for (const [pid, parent] of rows) if (parent !== null && all.has(parent) && !all.has(pid)) grew = !!all.add(pid)
  }
  return all
}

/** Whether `value` is one of `ends` or between them, give or take a `share` of each and `least`. */
export function within(value: number | null | undefined, ends: readonly number[], share: number, least = 0): boolean {
  const margin = (end: number): number => Math.max(least, Math.abs(end) * share)
  return typeof value === 'number' && ends.some((end) => value >= end - margin(end)) && ends.some((end) => value <= end + margin(end))
}

/** What this process has used of a processor by now, by Node's own count, and when that is; in ms. */
export type Used = { cpu: number; at: number }
export function used(): Used {
  const { user, system } = process.cpuUsage()
  return { cpu: (user + system) / 1_000, at: performance.now() }
}

/** Works until it has used `ms` of a processor, however little of it a busy computer gives. */
export function work(ms: number): void {
  for (const until = used().cpu + ms; used().cpu < until; );
}

/** When something was asked for and when it had come: it was read between the two. */
export type Span = { asked: Used; come: Used }

/** The last two of what is asked for time after time, with none between them that did not come: what is
 *  counted is counted from the one before. */
export class LastTwo<T extends object> {
  private pair: (T & Span)[] = []
  private asked: Used | null = null

  /** What came of asking at `asked`, or null. One that does not come in time may be the next one given,
   *  so that one was asked for as early as this. */
  add(asked: Used, one: T | null): void {
    this.asked ??= asked
    this.pair = one ? [...this.pair.slice(-1), { ...one, asked: this.asked, come: used() }] : []
    if (one) this.asked = null
  }

  get both(): [before: T & Span, last: T & Span] | null {
    const [before, last] = this.pair
    return before && last ? [before, last] : null
  }
}

/** That `cpu` is what this process has used between two lists of processes, in percent. The only doubt
 *  is at which moment each was read, and the steps in which the system counts the time of a process. */
export function ownCpu(cpu: number | null | undefined, [before, last]: readonly [Span, Span]): Verdict {
  const step = process.platform === 'win32' ? 40 : 20
  const least = ((last.asked.cpu - before.come.cpu - step) / (last.come.at - before.asked.at + step)) * 100
  const most = ((last.come.cpu - before.asked.cpu + step) / (last.asked.at - before.come.at - step)) * 100
  return { ok: typeof cpu === 'number' ? cpu >= least && cpu <= most : null, what: `processes: its processor time (${cpu}%; by its own count, from ${least.toFixed(1)}% to ${most.toFixed(1)}%)` }
}

/** Whether this runs in Orca's program (in-orca.ts), and not in Node or in a Bun of its own. */
const inOrca = process.execPath.endsWith(PROGRAM)
/** What runs this. Bun says which Node it is like too. */
export const RUNTIME = process.versions.bun ? `Bun ${process.versions.bun}${inOrca ? ", in Orca's program" : ''}` : `Node ${process.version}`

/** Starts another process of this program, or of the Node in `file`, that is ended by whoever asks; and when
 *  that was: between those two seconds. */
export function startChild(file = process.execPath): { child: ChildProcess; started: [least: number, most: number] } {
  const before = Date.now() / 1000
  const child = spawn(file, [...(inOrca && file === process.execPath ? RUN_SCRIPT : []), path.join(import.meta.dirname, 'wait.ts')], { stdio: 'ignore', windowsHide: true })
  return { child, started: [before, Date.now() / 1000] }
}

/** When a process started, which comes in whole seconds, and is counted from another that does too. */
export function startOf(start: number | null | undefined, started: readonly number[]): Verdict {
  return { ok: within(start, started, 0, 2), what: `processes: when one started (${start}; here ${started.map((at) => at.toFixed(1)).join(' to ')})` }
}

/** A runner that waits for longer than the plugin does, for a figure not to be missing for that. */
export const patient = (exec: ExecFile): ExecFile => (file, args, options) => exec(file, args, { ...options, timeout: 60_000 })

/** That `mem` is near what Node says this process has. On Linux, that it is its memory without files and
 *  shared memory, as the kernel has it now: it has changed since it was read, so it has to be nearer to
 *  that than to all it has. */
export function ownMemory(mem: number | null | undefined): Verdict {
  const mb = (bytes: number): number => Math.round(bytes / 2 ** 20)
  if (typeof mem !== 'number') return { ok: null, what: `processes: the memory of this one (${mem})` }
  if (process.platform !== 'linux') {
    const { rss } = process.memoryUsage()
    return { ok: mem > rss / 8 && mem < rss * 4, what: `processes: the memory of this one is near what Node reports (${mb(mem)} MB; ${mb(rss)})` }
  }
  const pageBytes = parseAuxvPageSize(readFileSync(AUXV_PATH)) ?? FALLBACK_PAGE_BYTES
  const [, all, shared] = readFileSync('/proc/self/statm', 'utf8').split(' ').map((pages) => Number(pages) * pageBytes) as [number, number, number]
  return { ok: Math.abs(mem - (all - shared)) < shared / 2, what: `processes: the memory of this one without what it shares (${mb(mem)} MB; the kernel says ${mb(all - shared)}, and ${mb(all)} with it)` }
}

/** Runs `main`, then `after` whatever happened, and ends with 1 when a check failed. To be awaited
 *  at the top, with a timer Node has to wait for: the readers' own do not keep Node running, and a
 *  run that ended while a read was still out would otherwise exit 0 having checked nothing. A run
 *  that hangs fails. */
export async function run(main: () => Promise<void>, after: () => void): Promise<never> {
  watchdog = setTimeout(() => {
    console.log(`\nthe run has said nothing for ${HUNG_MS / 1000} s`)
    after()
    process.exit(1)
  }, HUNG_MS)
  try {
    await main()
  } catch (error) {
    console.log(error)
    failures.push('the script threw')
  }
  clearTimeout(watchdog)
  after()
  console.log(failures.length === 0 ? '\nall checks passed' : `\n${failures.length} check(s) failed:\n- ${failures.join('\n- ')}`)
  process.exit(failures.length === 0 ? 0 : 1)
}
