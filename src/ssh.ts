// Hosts read over SSH: which ones (ssh-hosts.json), and the connection to each. One `ssh` is kept
// open for each host while it is being read, because opening one costs about a second over a slow
// network and a question over one already open, a few hundredths. (OpenSSH can share a connection
// by itself, but not the one that comes with Windows.)
//
// What the host runs is in src/ssh-scripts.ts, and what is done with its answers in
// src/ssh-host.ts. Nothing a host says is run, here or there: it is text, with a limit to its
// size, that the readers take figures from.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { BEACON_INTERVAL_MS, encodeBeacon } from './beacon.ts'
import { isEnvironmentId } from './bounds.ts'
import { withDeadline } from './mac-system.ts'
import { encodeProcessLine } from './process-line.ts'
import { hostFor, type Answer, type Host, type HostLink } from './ssh-host.ts'
import { FIRST_COMMAND, greeting } from './ssh-scripts.ts'
import { spawn } from './start.ts'

export interface RemoteReader {
  /** One reading: its beacon, and before it the machine's process list unless `processes` is
   *  false (listing every process costs the machine far more than the rest of a reading). */
  read(processes?: boolean, watched?: boolean): Promise<{ line: string }[]>
  close(): void
}

/** Starts `ssh` (a test seam). */
export type StartSsh = (args: readonly string[]) => ChildProcessWithoutNullStreams

const startSsh: StartSsh = (args) => {
  const env = { ...process.env }
  if (process.platform === 'win32' && !env.ProgramData && !env.PROGRAMDATA) {
    env.ProgramData = `${env.SystemDrive || env.SYSTEMDRIVE || 'C:'}\\ProgramData`
  }
  return spawn('ssh', args, { env, windowsHide: true, stdio: 'pipe' })
}

export function sshReaders(config: unknown, version: string | null = null, start = startSsh, stuckMs = STUCK_MS): Map<string, RemoteReader> {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Expected an SSH alias map')
  const readers = new Map<string, RemoteReader>()
  for (const [id, alias] of Object.entries(config)) {
    if (!isEnvironmentId(id) || typeof alias !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(alias)) {
      throw new Error('Invalid environment ID or SSH alias in ssh-hosts.json')
    }
    readers.set(id, new SshReader(alias, version, start, stuckMs))
  }
  return readers
}

/** The hosts the person has chosen, and no other: with no such file, none. That a host is paired
 *  with Orca is not a choice, and its name there is not an SSH alias. */
export function loadSshReaders(version: string | null, file: string | URL = new URL('../ssh-hosts.json', import.meta.url)): Map<string, RemoteReader> {
  try {
    return sshReaders(JSON.parse(readFileSync(file, 'utf8')), version)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return new Map()
    throw error
  }
}

/** What `ssh` is started with, before the host's alias. It never asks anything, never takes a key
 *  it does not know, and forwards nothing. ControlMaster=no: were this the connection others
 *  share, ending it would end theirs. RemoteCommand=none: ours is the command. */
export const SSH_ARGS = [
  '-T',
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=yes',
  '-o', 'ConnectTimeout=6',
  '-o', 'ServerAliveInterval=15',
  '-o', 'ClearAllForwardings=yes',
  '-o', 'ForwardAgent=no',
  '-o', 'ForwardX11=no',
  '-o', 'ControlMaster=no',
  '-o', 'RemoteCommand=none'
] as const

/** A reading that has not come after this long has failed. */
const READ_DEADLINE_MS = 12_000
/** What the host has been busy with for this long is stuck (a disk that does not answer, say), and
 *  every other question waits behind it: the connection is ended, and opened again. */
const STUCK_MS = 8_000
/** A question that got stuck twice in a row is not asked again for this long. */
const HOLD_MS = 10 * 60_000
/** A connection nobody asks anything for this long is closed. */
const IDLE_MS = 90_000
/** The host is told to stay this often: well within STAY_SECONDS (src/ssh-scripts.ts). */
const STAY_MS = 60_000
/** A helper that has ended, or does not answer, is started again with a new connection after this
 *  long. */
const HELPER_RETRY_MS = 10 * 60_000
/** The most one answer may hold, unless it says otherwise. */
const ANSWER_MAX = 1024 * 1024
/** What the host's own start-up files may print before the script answers. */
const NOISE_MAX = 64 * 1024
const FRAME_MAX = 4_096

type Question = { text: string; max: number; resolve: (answer: Answer) => void; reject: (error: Error) => void }

/** The host was busy with `question` for too long. */
class Stuck extends Error {
  readonly question: string

  constructor(question: string) {
    super(`the host did not answer ${question.split(' ')[0]}`)
    this.question = question
  }
}

/** One `ssh` and the conversation over it (src/ssh-scripts.ts). Questions are answered in order. */
export class SshConnection {
  /** What the host says it is: the answer of `uname -snrm`. */
  readonly greeted: Promise<string>
  /** The host has its script: before that, a question would be taken for a part of it. */
  started = false
  readonly mark = randomBytes(9).toString('hex')
  /** Why it ended, once it has. */
  private ended: Error | null = null
  private readonly child: ChildProcessWithoutNullStreams
  private readonly onFrame: (text: string) => void
  private readonly onEnd: (why: Error) => void
  private readonly stuckMs: number
  private readonly questions: Question[] = []
  /** Running while the host is busy with the first of them. */
  private patience?: ReturnType<typeof setTimeout>
  /** What has come of the answer under way, and of a frame whose end has not come. Bytes, a
   *  character each: a frame can fall in the middle of a letter. */
  private text = ''
  private cut = ''
  private greet!: { resolve: (about: string) => void; reject: (error: Error) => void } | null

  constructor(child: ChildProcessWithoutNullStreams, onFrame: (text: string) => void, onEnd: (why: Error) => void, stuckMs = STUCK_MS) {
    this.onFrame = onFrame
    this.onEnd = onEnd
    this.stuckMs = stuckMs
    this.greeted = new Promise((resolve, reject) => (this.greet = { resolve, reject }))
    this.greeted.catch(() => undefined)
    this.child = child
    for (const part of [child, child.stdin, child.stdout]) part.on('error', (error: Error) => this.end(error))
    child.stderr.resume()
    // 255 is ssh's own: it did not get as far as the host's shell.
    child.on('close', (code) => this.end(new Error(this.greet && code !== 255 ? `the host could not run /bin/sh (${code}): only Linux and Macs can be read over SSH` : `ssh ended (${code})`)))
    child.stdout.setEncoding('latin1')
    child.stdout.on('data', (chunk: string) => {
      if (!this.ended) this.take(chunk)
    })
    child.stdin.write(`${greeting(this.mark)}\n`)
  }

  /** Has the host run `script` from now on. */
  start(script: string): void {
    this.child.stdin.write(`${script}\n${this.mark}\n`)
    this.started = true
  }

  ask(text: string, max = ANSWER_MAX): Promise<Answer> {
    if (this.ended) return Promise.reject(this.ended)
    // A question is one line.
    if (/[\r\n\0]/.test(text)) return Promise.reject(new Error('not a question'))
    return new Promise((resolve, reject) => {
      this.questions.push({ text, max, resolve, reject })
      if (this.questions.length === 1) this.wait()
      this.child.stdin.write(`${text}\n`)
    })
  }

  private wait(): void {
    clearTimeout(this.patience)
    const first = this.questions[0]
    if (first) this.patience = setTimeout(() => this.end(new Stuck(first.text)), this.stuckMs)
  }

  end(why: Error): void {
    if (this.ended) return
    this.ended = why
    clearTimeout(this.patience)
    this.greet?.reject(why)
    this.greet = null
    for (const question of this.questions.splice(0)) question.reject(why)
    this.child.kill()
    this.onEnd(why)
  }

  private take(chunk: string): void {
    // Only what is new can have the end of the answer in it.
    let from = Math.max(0, this.text.length - this.mark.length - 8)
    this.text += this.withoutFrames(this.cut + chunk)
    if (this.greet) {
      const hello = new RegExp(`\\n${this.mark} hello (.*)\\n`).exec(this.text)
      if (!hello) {
        if (this.text.length > NOISE_MAX) this.end(new Error('the host says too much before it answers'))
        return
      }
      this.text = this.text.slice(hello.index + hello[0].length)
      this.greet.resolve(utf8(hello[1]!))
      this.greet = null
      from = 0
    }
    for (let question = this.questions[0]; question; question = this.questions[0]) {
      const end = new RegExp(`\\n${this.mark} (\\d{1,3})\\n`, 'g')
      end.lastIndex = from
      const found = end.exec(this.text)
      if ((found?.index ?? this.text.length) > question.max + this.mark.length + 8) return this.end(new Error(`the host said too much to ${question.text.split(' ')[0]}`))
      if (!found) return
      const text = this.text.slice(0, found.index)
      this.text = this.text.slice(found.index + found[0].length)
      from = 0
      this.questions.shift()
      this.wait()
      question.resolve({ text: utf8(text), status: Number(found[1]) })
    }
    // Nothing was asked: something else that the host's own files start.
    this.text = ''
  }

  /** `text` with its frames taken out and handed on; one that is not whole yet waits in `cut`. */
  private withoutFrames(text: string): string {
    const start = `\u0001${this.mark} `
    const frames: string[] = []
    const rest = text.replace(new RegExp(`${start}([^\u0002]*)\u0002`, 'g'), (_, said: string) => {
      frames.push(utf8(said))
      return ''
    })
    const open = rest.lastIndexOf('\u0001')
    const tail = open < 0 ? '' : rest.slice(open)
    this.cut = tail && tail.length < FRAME_MAX && (tail.startsWith(start) || start.startsWith(tail)) ? tail : ''
    for (const frame of frames) this.onFrame(frame.replace(/\r$/, ''))
    return this.cut ? rest.slice(0, open) : rest
  }
}

const utf8 = (bytes: string): string => Buffer.from(bytes, 'latin1').toString('utf8')

/** Reads one host, for as long as it is asked to. What it knows of the host (the last counters,
 *  which rates are worked out from) outlives each connection. */
class SshReader implements RemoteReader, HostLink {
  private readonly alias: string
  private readonly version: string | null
  private readonly startSsh: StartSsh
  private readonly stuckMs: number
  private readonly run = randomBytes(4).toString('hex')
  private seq = 0
  private connection: SshConnection | null = null
  private host: Host | null = null
  /** What `host` said it was, to know another by. */
  private about = ''
  private reading = false
  private idle?: ReturnType<typeof setTimeout>
  private stayedAt = 0
  /** Questions that got stuck: how many times in a row, and until when they are not asked. */
  private readonly held = new Map<string, { times: number; until: number }>()
  private readonly helperAsked: ((answer: string | null) => void)[] = []
  private helperLostAt: number | null = null
  /** Why the last connection ended, when it did while reading. */
  private lastEnd: Error | null = null
  private onTop: ((line: string) => void) | null = null
  /** Whether the last list of processes asked for came: what a reading without one says. */
  private listable = true

  constructor(alias: string, version: string | null, start: StartSsh, stuckMs: number) {
    this.alias = alias
    this.version = version
    this.startSsh = start
    this.stuckMs = stuckMs
  }

  async read(processes = true, watched = false): Promise<{ line: string }[]> {
    if (this.reading) throw new Error('SSH reading already in progress')
    this.reading = true
    clearTimeout(this.idle)
    try {
      const reading = this.readNow(processes, watched).catch((error) => {
        // Something else got stuck and this reading was waiting behind it: once more, without it.
        if (this.lastEnd instanceof Stuck) return this.readNow(processes, watched)
        // Why the connection ended says more than what was missed for it.
        throw this.lastEnd ?? error
      })
      const got = await withDeadline(reading, READ_DEADLINE_MS)
      if (!got.done) throw new Error('the host did not answer in time')
      return got.value
    } catch (error) {
      this.disconnect(error instanceof Error ? error : new Error(String(error)))
      throw error
    } finally {
      this.reading = false
      this.idle = setTimeout(() => this.close(), IDLE_MS)
      this.idle.unref?.()
    }
  }

  close(): void {
    clearTimeout(this.idle)
    this.disconnect(new Error('SSH reading stopped'))
  }

  private async readNow(processes: boolean, watched: boolean): Promise<{ line: string }[]> {
    if (this.helperLostAt !== null && performance.now() - this.helperLostAt >= HELPER_RETRY_MS) this.disconnect(new Error('starting again'))
    this.lastEnd = null
    const host = this.connection?.started && this.host ? this.host : await this.connect()
    if (performance.now() - this.stayedAt >= STAY_MS) {
      this.stayedAt = performance.now()
      void this.ask('stay')
    }
    const { sample, table } = await host.read(processes, watched)
    const meta = { run: this.run, seq: ++this.seq, intervalMs: BEACON_INTERVAL_MS }
    const list = table && encodeProcessLine(table, { ...meta, full: true })
    if (processes) this.listable = !!list
    const beacon = encodeBeacon(sample, { ...meta, version: this.version, processes: this.listable ? true : 'unavailable' })
    if (!beacon) throw new Error('the reading does not fit')
    return [...(list ? [{ line: list }] : []), { line: beacon }]
  }

  private async connect(): Promise<Host> {
    const connection = new SshConnection(this.startSsh([...SSH_ARGS, this.alias, FIRST_COMMAND]), (text) => this.takeFrame(text), (why) => {
      if (this.connection === connection) this.disconnect(why)
    }, this.stuckMs)
    this.connection = connection
    const about = await connection.greeted
    const kind = hostFor(about)
    if (!kind) throw new Error(`it runs ${about.split(' ')[0]?.slice(0, 32) || 'an unknown system'}: only Linux and Macs can be read over SSH`)
    connection.start(kind.script)
    this.stayedAt = performance.now()
    if (!this.host || this.about !== about) this.host = kind.host(this)
    this.about = about
    return this.host
  }

  private disconnect(why: Error): void {
    const connection = this.connection
    this.connection = null
    this.lastEnd = why
    // Once can be the network. Without `now` there is no reading, so it is always asked.
    if (why instanceof Stuck && why.question !== 'now') {
      const times = (this.held.get(why.question)?.times ?? 0) + 1
      this.held.set(why.question, { times, until: times > 1 ? performance.now() + HOLD_MS : 0 })
    }
    connection?.end(why)
    this.helperLost()
    this.helperLostAt = null
    this.host?.disconnected()
  }

  // --- what the host is asked through (HostLink) ------------------------------------------------

  async ask(question: string, max?: number): Promise<Answer | null> {
    const held = this.held.get(question)
    if (!this.connection?.started || (held && performance.now() < held.until)) return null
    try {
      const answer = await this.connection.ask(question, max)
      this.held.delete(question)
      return answer
    } catch {
      return null
    }
  }

  async askHelper(question: string, deadlineMs: number): Promise<string | null> {
    const connection = this.connection
    if (!connection?.started || this.helperLostAt !== null) return null
    const answer = new Promise<string | null>((resolve) => this.helperAsked.push(resolve))
    void this.ask(`helper ${question}`).then((sent) => {
      if (sent?.status !== 0 && this.connection === connection) this.helperLost()
    })
    const got = await withDeadline(answer, deadlineMs)
    if (got.done) return got.value
    if (this.connection === connection) this.helperLost()
    return null
  }

  listenTop(listener: ((line: string) => void) | null): void {
    this.onTop = listener
  }

  private takeFrame(text: string): void {
    if (text.startsWith('top ')) this.onTop?.(text.slice(4))
    else if (text === 'gone') this.helperLost()
    else this.helperAsked.shift()?.(text)
  }

  private helperLost(): void {
    this.helperLostAt ??= performance.now()
    for (const resolve of this.helperAsked.splice(0)) resolve(null)
  }
}
