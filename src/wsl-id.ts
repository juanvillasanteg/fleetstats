// What tells a WSL from any other. All those of a Windows are in one virtual machine, so they say the same of nearly
// everything: its name, its processors, its memory, its kernel and since when it is on. What each has of its own is the
// space that its processes are in, by the number that the kernel gives it; and the virtual machine is told by the id that
// it takes each time that it starts.
//
// Both are other ones once the WSL has been turned off, so this only says that two hosts that are read now are the same
// one: it is no name to keep. A paired host that is a WSL says it in its beacon (`wi`), one over SSH is asked, and so is a
// WSL of this Windows: that is how one that is in the fleet in two ways is shown once (src/poller.ts).
//
// It is a mark of both and not them: whoever reads the log needs no more than to compare it.
import { readFileSync, readlinkSync } from 'node:fs'
import { isUuid } from './bounds.ts'
import { markOf } from './kept.ts'

/** Another with each start of the computer. */
export const BOOT_ID_PATH = '/proc/sys/kernel/random/boot_id'
export const PID_SPACE_PATH = '/proc/self/ns/pid'

/** Null without either of the two, as they are in those files. */
export function wslIdOf(boot: string | null | undefined, space: string | null | undefined): string | null {
  const [id, number] = [boot?.trim() ?? '', space?.trim() ?? '']
  if (!isUuid(id) || !/^pid:\[\d{1,20}\]$/.test(number)) return null
  return markOf(`${id} ${number}`, 16)
}

export const isWslId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{16}$/.test(value)

/** That of the WSL that this runs in. */
export function ownWslId(): string | null {
  try {
    return wslIdOf(readFileSync(BOOT_ID_PATH, 'utf8'), readlinkSync(PID_SPACE_PATH))
  } catch {
    return null
  }
}
