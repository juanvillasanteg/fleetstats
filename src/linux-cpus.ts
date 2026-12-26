// How long each core of a Linux computer has worked, from /proc/stat, with every sample.
//
// Node reads the same file, and leaves out the time of software interrupts, where the traffic of a network
// goes. Its line of each core has, in clock ticks since the computer started:
//
//   user nice system idle iowait irq softirq steal guest guest_nice
//
// A core works in user, nice, system, irq and softirq, and no moment is in two of them. That is what `top`
// counts. In iowait it waits for the disk, and in steal a hypervisor had others work: time that passed, but
// not work of this computer. The last two are what virtual machines ran, which is in user and nice already.
//
// Cost: 0.03 ms with 16 cores, in WSL 2 on a desktop. `os.cpus()`, which also looks up the speed of each,
// takes ten times as long.
import { readFileSync } from 'node:fs'
import { CLOCK_TICKS_PER_SECOND, PROC_STAT_PATH } from './linux-processes.ts'
import type { CpuInfo } from './sampler.ts'

/** What /proc/stat says of each core, as `os.cpus()` gives it, in ms, with both kinds of interrupts in
 *  `irq`. */
export function parseCpus(text: string | null, model: string): CpuInfo[] {
  return [...(text ?? '').matchAll(/^cpu\d+ (\d+) (\d+) (\d+) (\d+) \d+ (\d+) ?(\d*)/gm)].map((found) => {
    const ms = (column: number): number => (Number(found[column]) * 1_000) / CLOCK_TICKS_PER_SECOND
    return { model, times: { user: ms(1), nice: ms(2), sys: ms(3), idle: ms(4), irq: ms(5) + ms(6) } }
  })
}

/** This computer's cores, with no name: src/cpu-name.ts knows it. */
export const linuxCpus = (): CpuInfo[] => parseCpus(readFileSync(PROC_STAT_PATH, 'utf8'), '')
