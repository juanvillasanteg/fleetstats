// What the tools that try the readers for real share (smoke-system.ts, smoke-ssh.ts): saying what
// is right and what is not, and how a run ends.
import { readFileSync } from 'node:fs'
import { AUXV_PATH, FALLBACK_PAGE_BYTES, parseAuxvPageSize } from '../src/linux-processes.ts'

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const failures: string[] = []

export function check(ok: boolean, what: string): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

/** On Linux, that `mem` is the memory of this process without files and shared memory, as the kernel has
 *  it now. It has changed since it was read, so it has to be nearer to that than to all it has. */
export function checkOwnMemory(mem: number | null | undefined): void {
  const pageBytes = parseAuxvPageSize(readFileSync(AUXV_PATH)) ?? FALLBACK_PAGE_BYTES
  const [, all, shared] = readFileSync('/proc/self/statm', 'utf8').split(' ').map((pages) => Number(pages) * pageBytes) as [number, number, number]
  const mb = (bytes: number): number => Math.round(bytes / 2 ** 20)
  check(typeof mem === 'number' && Math.abs(mem - (all - shared)) < shared / 2, `processes: its memory without what it shares (${mb(mem ?? 0)} MB; the kernel says ${mb(all - shared)}, and ${mb(all)} with it)`)
}

/** Runs `main`, then `after` whatever happened, and ends with 1 when a check failed. To be awaited
 *  at the top, with a timer Node has to wait for: the readers' own do not keep Node running, and a
 *  run that ended while a read was still out would otherwise exit 0 having checked nothing. A run
 *  that hangs fails. */
export async function run(main: () => Promise<void>, after: () => void): Promise<never> {
  const watchdog = setTimeout(() => {
    console.log('\nthe run did not finish in 120 s')
    after()
    process.exit(1)
  }, 120_000)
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
