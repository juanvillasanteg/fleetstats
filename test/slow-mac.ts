// A Mac that is not there, but for its shell: `sh` runs the real script (MAC_SCRIPT), and what that starts are
// programs made up here. Each says that it has started and waits to be told what to print, which it is after as long
// as `takes` says, by the clock of this process: with the time stopped (inStoppedTime) nothing depends on how fast
// this computer is. Every figure is invented (fake-hosts.ts).
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { PROGRAMS as LISTED } from '../src/programs.ts'
import type { SshProcess, StartSsh } from '../src/ssh.ts'
import { INTEL_MAC, intelMacHost } from './fake-hosts.ts'
import { come, flush, until } from './helpers.ts'

/** All that a Mac may be asked to run, and what the script runs by its name alone. */
const PROGRAMS = [...new Set(LISTED.filter(({ on }) => on === 'Mac').flatMap(({ files }) => files)), '/bin/df']

/** What each does. `osascript` is the helper: it asks what to say to each question, and says it in a frame. A pipe with
 *  the number of each brings it what to print. */
const program = (folder: string, name: string): string => `#!/bin/sh
exec 2>/dev/null
says() { printf '%s %s %s\\n' $$ "$N" "$1" >'${folder}/asked'; }
mkfifo '${folder}/'$$
q="${name}\${*:+ $*}"
case $q in
  */osascript*)
    says 'the helper'
    cat <'${folder}/'$$ >/dev/null
    while IFS= read -r q; do
      says "helper $q"
      printf '\\001%s %s\\002' "$N" "$(cat <'${folder}/'$$)"
    done
    exit 1 ;;
  */df*) q="df $2" ;;
  */top*) q="top $4" ;;
esac
says "$q"
exec cat <'${folder}/'$$
`

/** How the script ends an answer. The `sh` of a Mac is bash, which writes that in two times, a line in each; so here there
 *  is always something else between the two, as there is now and then when the helper or `top` says something just then. */
const ENDS = `printf '\\n%s %s\\n' "$N" $?;`
const ENDS_IN_TWO = `set -- $?; printf '\\n'; printf '\\001%s top \\002' "$N"; printf '%s %s\\n' "$N" $1;`

/** Says what each program asks, and is told the group of processes of each `ssh`. It ends those and takes the folder
 *  away once nobody tells it anything: when the test has ended, or has been killed. */
const EARS = `mkfifo "$1/asked"
# Both ends, or it would end with the first of them.
exec 3<>"$1/asked"
cat <&3 &
groups=
echo
while read -r group; do groups="$groups $group"; done
for group in $groups; do kill -s KILL -- "-$group"; done
kill "$!"
rm -rf "$1"`

/** One `ssh` to it: how many questions it has been sent and has answered, and the same of its helper, once that has begun to start; and
 *  how much of what it has said is on its way. */
type Line = { coming: number; mark: string; asked: number; answered: number; helped: boolean; handed: number; framed: number; over: boolean }

/** `lag`: how long what it says takes to come, in ms. */
export function slowMac(takes: (question: string) => number, lag = 0) {
  const from = performance.now()
  // In whole figures, and even: half of it is one too.
  const { answers } = intelMacHost({ get at() { return 1_799_005_000_000 + 2 * Math.round((performance.now() - from) / 2) } })
  const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-mac-'))
  for (const file of PROGRAMS) writeFileSync(path.join(folder, path.basename(file)), program(folder, file), { mode: 0o755 })
  const lines: Line[] = []
  /** The programs that wait for their time to come, by their number. */
  const waiting = new Map<number, { question: string; line: Line }>()
  const asked: string[] = []
  const ears = spawn('/bin/sh', ['-c', EARS, 'sh', folder], { stdio: ['pipe', 'pipe', 'ignore'], detached: true })
  let hears = false
  let held = ''
  ears.stdout.setEncoding('utf8').on('data', (text: string) => {
    hears = true
    const all = (held + text).split('\n')
    held = all.pop()!
    for (const one of all.filter((one) => one !== '')) {
      const [, pid, mark, question] = /^(\d+) (\w+) (.*)$/.exec(one)!
      const line = lines.find((line) => line.mark === mark)!
      if (question === 'the helper') line.helped = true
      asked.push(question!)
      waiting.set(Number(pid), { question: question!, line })
      const ms = takes(question!)
      // What never ends.
      if (ms === Infinity) continue
      setTimeout(() => {
        waiting.delete(Number(pid))
        // It has ended with its connection, and a pipe that nobody reads would be waited for.
        if (line.over) return
        const said = (question === 'the helper' ? '' : answers(question!)) ?? ''
        const text = said.replace(/^\u0001/, '')
        void writeFile(path.join(folder, pid!), question!.startsWith('top ') ? text.replace(/^top /gm, '').concat('\n') : text).catch(() => undefined)
      }, ms)
    }
  })

  const start: StartSsh = (args) => {
    const child = spawn('/bin/sh', ['-c', args.at(-1)!], { stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    const line: Line = { coming: 0, mark: '', asked: 0, answered: 0, helped: false, handed: 0, framed: 0, over: false }
    lines.push(line)
    ears.stdin.write(`${child.pid}\n`)
    const write = child.stdin.write.bind(child.stdin)
    /** Whether each question that has been sent and not answered is for the helper. */
    const sent: boolean[] = []
    let started = false
    child.stdin.write = ((text: string) => {
      if (!line.mark) line.mark = /^N=(\w+)/.exec(text)![1]!
      else if (!started) {
        started = true
        if (!text.includes(ENDS)) throw new Error('the script ends an answer in another way')
      } else {
        line.asked += 1
        sent.push(text.startsWith('helper '))
      }
      const here = PROGRAMS.reduce((all, file) => all.replaceAll(file, path.join(folder, path.basename(file))), text)
      return write(here.replace(ENDS, () => ENDS_IN_TWO).replaceAll('PATH=/usr/bin:', `PATH=${folder}:/usr/bin:`).replace('"$(uname -snrm)"', `'${INTEL_MAC}'`))
    }) as typeof child.stdin.write
    let seen = ''
    child.stdout.on('data', (chunk) => {
      // The frames first, as src/ssh.ts does: one can be in the middle of anything.
      seen = (seen + String(chunk)).replace(new RegExp(`\u0001${line.mark} (top )?[^\u0002]*\u0002`, 'g'), (_, top?: string) => {
        if (!top) line.framed += 1
        return ''
      })
      const ends = new RegExp(`\\n${line.mark} \\d+\\n`, 'g')
      let last = 0
      while (ends.test(seen)) {
        last = ends.lastIndex
        if (!started) continue
        line.answered += 1
        if (sent.shift()) line.handed += 1
      }
      seen = seen.slice(last)
    })
    if (lag > 0) {
      const late = new PassThrough()
      child.stdout.on('data', (chunk) => {
        line.coming += 1
        setTimeout(() => {
          line.coming -= 1
          late.write(chunk)
        }, lag)
      })
      child.stdout = late
    }
    child.on('exit', () => (line.over = true))
    // As when an `ssh` ends: what is on the host has no more to read.
    child.kill = () => {
      line.over = true
      return !!child.stdin.end()
    }
    return child as unknown as SshProcess
  }

  /** Whether all that it is doing is waiting for the time to pass. */
  const waits = (): boolean => {
    const line = lines.at(-1)
    if (!hears || !line || line.over) return hears
    // The helper starts with the script, which is not sent before its greeting has come.
    if (!line.helped) return line.coming > 0
    const own = [...waiting.values()].filter((one) => one.line === line).map(({ question }) => question)
    const helper = own.some((question) => /^(the )?helper\b/.test(question))
    const shell = own.some((question) => !/^(the helper|helper .*|top .*)$/.test(question))
    return (line.answered === line.asked || shell) && (helper || line.framed >= line.handed)
  }

  /** For `inStoppedTime`: until the time has to pass for it to go on. */
  const settled = async (): Promise<void> => {
    await flush()
    if (!(await until(waits, 2))) throw new Error(`the Mac does not go on: ${[...waiting.values()].map(({ question }) => question).join('; ')}`)
  }

  return {
    start, asked, settled, folder,
    opened: () => lines.length,
    ready: () => until(() => hears),
    end: async (): Promise<void> => {
      ears.stdin.end()
      await come(once(ears, 'exit'))
    }
  }
}
