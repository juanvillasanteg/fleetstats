// A Mac that is not there, but for its shell: `sh` runs the real script (MAC_SCRIPT), and what that starts are
// programs made up here. Each says that it has started and waits to be told what to print, which it is after as long
// as `takes` says, by the clock of this process: with the time stopped (inStoppedTime) nothing depends on how fast
// this computer is. Every figure is invented (fake-hosts.ts).
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PROGRAMS as LISTED } from '../src/programs.ts'
import type { SshProcess, StartSsh } from '../src/ssh.ts'
import { INTEL_MAC, intelMacHost } from './fake-hosts.ts'
import { flush, signal, until } from './helpers.ts'

/** All that a Mac may be asked to run, and what the script runs by its name alone. */
const PROGRAMS = [...new Set(LISTED.filter(({ on }) => on === 'Mac').flatMap(({ files }) => files)), '/bin/df']

/** What each does. `osascript` is told by its script which it is: the helper asks what to say to each question, and says it in a frame.
 *  A pipe with the number of each brings it what to print. */
const program = (folder: string, name: string): string => `#!/bin/sh
exec 2>/dev/null
says() { printf '%s %s %s\\n' $$ "$N" "$1" >'${folder}/asked'; }
mkfifo '${folder}/'$$
q="${name}\${*:+ $*}"
case $q in
  */osascript*mach_host_self*)
    says 'the helper'
    cat <'${folder}/'$$ >/dev/null
    while IFS= read -r q; do
      says "helper $q"
      printf '\\001%s %s\\002' "$N" "$(cat <'${folder}/'$$)"
    done
    exit 1 ;;
  */osascript*IOAccelerator*) q=gpus ;;
  */osascript*dimm-types*) q=modules ;;
  */osascript*) q=name ;;
  */df*) q="df $2" ;;
  */top*) q="top $4" ;;
esac
says "$q"
exec cat <'${folder}/'$$
`

/** One `ssh` to it: how many questions it has been sent and has answered, and the same of its helper, once that has begun to start. */
type Line = { child: ChildProcess; mark: string; asked: number; answered: number; helped: boolean; handed: number; framed: number; over: boolean }

export function slowMac(takes: (question: string) => number) {
  const from = performance.now()
  // In whole figures, and even: half of it is one too.
  const { answers } = intelMacHost({ get at() { return 1_799_005_000_000 + 2 * Math.round((performance.now() - from) / 2) } })
  const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-mac-'))
  for (const file of PROGRAMS) writeFileSync(path.join(folder, path.basename(file)), program(folder, file), { mode: 0o755 })
  const lines: Line[] = []
  /** The programs that wait for their time to come, by their number. */
  const waiting = new Map<number, { question: string; line: Line }>()
  const asked: string[] = []
  // Holds both ends, or it would end with the first of them.
  const ears = spawn('/bin/sh', ['-c', `mkfifo '${folder}/asked'; exec 3<>'${folder}/asked'; echo; exec cat <&3`], { stdio: ['ignore', 'pipe', 'ignore'] })
  let hears = false
  let held = ''
  ears.stdout!.setEncoding('utf8').on('data', (text: string) => {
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
    const line: Line = { child, mark: '', asked: 0, answered: 0, helped: false, handed: 0, framed: 0, over: false }
    lines.push(line)
    const write = child.stdin.write.bind(child.stdin)
    /** Whether each question that has been sent and not answered is for the helper. */
    const sent: boolean[] = []
    let started = false
    child.stdin.write = ((text: string) => {
      if (!line.mark) line.mark = /^N=(\w+)/.exec(text)![1]!
      else if (!started) started = true
      else {
        line.asked += 1
        sent.push(text.startsWith('helper '))
      }
      const here = PROGRAMS.reduce((all, file) => all.replaceAll(file, path.join(folder, path.basename(file))), text)
      return write(here.replaceAll('PATH=/usr/bin:', `PATH=${folder}:/usr/bin:`).replace('"$(uname -snrm)"', `'${INTEL_MAC}'`))
    }) as typeof child.stdin.write
    let seen = ''
    child.stdout.on('data', (chunk) => {
      seen += String(chunk)
      const whole = new RegExp(`\u0001${line.mark} (?!top )[^\u0002]*\u0002|\\n${line.mark} \\d+\\n`, 'g')
      let last = 0
      for (const found of seen.matchAll(whole)) {
        last = found.index + found[0].length
        if (found[0].startsWith('\u0001')) line.framed += 1
        else if (started) {
          line.answered += 1
          if (sent.shift()) line.handed += 1
        }
      }
      seen = seen.slice(last)
    })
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
    const own = [...waiting.values()].filter((one) => one.line === line).map(({ question }) => question)
    const helper = own.some((question) => /^(the )?helper\b/.test(question))
    const shell = own.some((question) => !/^(the helper|helper .*|top .*)$/.test(question))
    // The helper starts with the script.
    return line.helped && (line.answered === line.asked || shell) && (helper || line.framed >= line.handed)
  }

  /** For `inStoppedTime`: until the time has to pass for it to go on. */
  const settled = async (): Promise<void> => {
    await flush()
    if (!(await until(waits, 2))) throw new Error(`the Mac does not go on: ${[...waiting.values()].map(({ question }) => question).join('; ')}`)
  }

  return {
    start, asked, settled,
    opened: () => lines.length,
    ready: () => until(() => hears),
    end: () => {
      for (const { child } of lines) signal(-child.pid!, 'SIGKILL')
      ears.kill('SIGKILL')
      rmSync(folder, { recursive: true, force: true })
    }
  }
}
