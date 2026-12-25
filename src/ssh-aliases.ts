// The names in the person's SSH configuration, to choose one from. Only that: of `~/.ssh/config`
// and the files it includes, the words after `Host` that `ssh` could be given, and nothing else is
// kept, shown or acted on. A `Match exec`, which has `ssh` run a program, is one more line that is
// skipped.
//
// It can be anything: a file that includes itself, one that never ends, a pipe. So there is a limit
// to how large each is, how many there are and how deep, and only files are opened.
import { realpath, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isSshAlias } from './bounds.ts'
import { listDir, readTextBounded } from './linux-system.ts'

export const ALIAS_LIMITS = {
  /** Larger than this, a file is not read at all: half of one could end in half of a name. */
  fileBytes: 256 * 1024,
  files: 64,
  /** `Include` lines followed, in all of them: each can look through many folders. */
  includes: 64,
  /** As many as `ssh` itself allows. */
  depth: 16,
  /** Entries looked at in one folder for a pattern such as `config.d/*`. */
  entries: 1_000,
  aliases: 300
}

/** The words of a line of the configuration, the first one in small letters: `Host = a "b c"`. */
export function wordsOf(line: string): string[] {
  const [, keyword, rest] = /^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*)$/.exec(line) ?? []
  if (!keyword) return []
  const words: string[] = []
  for (const [, quoted, plain] of rest!.matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    const word = quoted ?? plain!
    // What follows is a comment.
    if (quoted === undefined && word.startsWith('#')) break
    words.push(word)
  }
  return [keyword.toLowerCase(), ...words]
}

/** The files an `Include` names: `~` is the home, what is not absolute is beside the configuration,
 *  and `*` and `?` are any letters of a name. */
async function filesOf(pattern: string, home: string, folder: string): Promise<string[]> {
  const whole = path.resolve(folder, pattern.replace(/^~(?=[\\/]|$)/, () => home))
  const { root } = path.parse(whole)
  let found = [root]
  for (const part of whole.slice(root.length).split(path.sep).filter(Boolean)) {
    if (!/[*?]/.test(part)) {
      found = found.map((one) => path.join(one, part))
      continue
    }
    const like = new RegExp(`^${part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`)
    const inside = await Promise.all(
      found.map(async (one) => {
        const names = (await listDir(one)) ?? []
        // As a shell does: one that is hidden has to be asked for.
        return names.slice(0, ALIAS_LIMITS.entries).filter((name) => like.test(name) && (part.startsWith('.') || !name.startsWith('.'))).sort().map((name) => path.join(one, name))
      })
    )
    found = inside.flat().slice(0, ALIAS_LIMITS.files)
  }
  return found
}

/** The aliases in the configuration in `home`, in the order they are written. */
export async function sshAliases(home: string = os.homedir()): Promise<string[]> {
  const folder = path.join(home, '.ssh')
  const aliases = new Set<string>()
  const seen = new Set<string>()
  let includes = 0

  async function read(file: string, depth: number): Promise<void> {
    if (depth > ALIAS_LIMITS.depth || seen.size >= ALIAS_LIMITS.files) return
    const real = await realpath(file).catch(() => null)
    // Not even opened unless it is a file: a pipe would wait for somebody to write.
    if (real === null || seen.has(real) || !(await stat(real).catch(() => null))?.isFile()) return
    seen.add(real)
    const text = await readTextBounded(real, ALIAS_LIMITS.fileBytes)
    if (text === null) return
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const [keyword, ...words] = wordsOf(line)
      if (keyword === 'include') {
        for (const word of words) {
          includes += 1
          if (includes > ALIAS_LIMITS.includes) break
          for (const one of await filesOf(word, home, folder)) await read(one, depth + 1)
        }
      }
      // `*` and `?` are many hosts, and `!` one that is left out: `ssh` cannot be given any of them.
      if (keyword === 'host') for (const word of words) if (isSshAlias(word) && aliases.size < ALIAS_LIMITS.aliases) aliases.add(word)
    }
  }

  await read(path.join(folder, 'config'), 0)
  return [...aliases]
}
