// The connection to a host read over SSH; which hosts those are is in src/ssh-hosts.ts. One `ssh`
// is kept open for each host while it is being read, because opening one costs about a second over
// a slow network and a question over one already open, a few hundredths. (OpenSSH can share a
// connection by itself, but not the one that comes with Windows.)
//
// What the host runs is in src/ssh-scripts.ts, and what is done with its answers in
// src/ssh-host.ts. Nothing a host says is run, here or there: it is text, with a limit to its
// size, that the readers take figures from. What `ssh` says of its errors is only looked at to tell
// which of a few it was (problemIn), and goes no further.
import type { ChildProcessByStdio } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { BEACON_INTERVAL_MS, encodeBeacon } from './beacon.ts'
import { isRunnable, pathFolders } from './cli.ts'
import { withDeadline } from './mac-system.ts'
import type { Adapter, Counted, SshProblem, SshTo } from './model.ts'
import { encodeProcessLine } from './process-line.ts'
import type { Watched } from './sampler.ts'
import { hostFor, type Answer, type AskOptions, type Host, type HostLink, type WindowsBeside } from './ssh-host.ts'
import { FIRST_COMMAND, greeting } from './ssh-scripts.ts'
import { argsOf, placeOf, sshToIn } from './ssh-to.ts'
import { killTree, spawn } from './start.ts'
import { readEnv, systemRoot } from './win-host.ts'

/** `counted`, beside a beacon: what its network adapter had counted, which is in no line. */
export type ReadLine = { line: string; counted?: Counted }

export interface RemoteReader {
  /** One reading: its beacon, and before it the machine's process list unless `processes` is
   *  false (listing every process costs the machine far more than the rest of a reading). */
  read(processes?: boolean, watched?: Watched): Promise<ReadLine[]>
  /** The addresses it has now, asked over the connection there is; none without one, or when it does not
   *  say. They are not in what `read` gives. */
  adapters(): Promise<Adapter[]>
  /** The person does not want to wait for the next reading: there may be more that it waits for by itself. */
  hurry?(): void
  close(): void
}

/** Why a host could not be read. Its message can end up in the log, which paired computers read, so
 *  it never has how it is connected to, or anything that `ssh` or the host wrote. */
export class SshFailure extends Error {
  readonly problem: SshProblem

  constructor(problem: SshProblem, message: string) {
    super(message)
    this.problem = problem
  }
}

/** Which problem an error of a reading is. */
export const problemOf = (error: unknown): SshProblem => (error instanceof SshFailure ? error.problem : 'broken')

/** Where a mistake of the configuration is, as `ssh` says it: a file by its whole path, which can have
 *  spaces and be of Windows, or what it was started with. A shell and the scripts it runs say where
 *  theirs is in nearly the same way, but with a colon somewhere before the line. */
const MISTAKE = /^(?:command-line|__PROGRAMDATA__[^:\r\n]*|(?:[a-z]:)?[\\/][^:\r\n]*) line \d{1,9}: /im
/** The rest of the ways it has to say it: the first is of a word that is not an option, and the second
 *  is what the newer ones end with, whatever the mistake. */
const MISTAKES = /: line \d{1,9}: Bad configuration option: |: terminating, \d{1,9} bad configuration options|^Bad owner or permissions on /im

/** What OpenSSH says of each, which is in English on every computer: only the reason the system
 *  gives after it can be in another language. The first that is found is the one: a key that has
 *  changed also ends as one that could not be checked.
 *
 *  A program that the configuration starts (ProxyCommand) writes to the same place, and so does the
 *  person's shell, which `ssh` has start it: what they say is their own, and is `unclear`. So each of
 *  these has enough of what `ssh` says not to be theirs. */
const SAID: readonly (readonly [SshProblem, RegExp])[] = [
  ['key-changed', /HOST IDENTIFICATION HAS CHANGED|POSSIBLE DNS SPOOFING|REVOKED HOST KEY|host key .{0,300} revoked/i],
  ['key-unknown', /Host key verification failed|host key is known for/i],
  // With the ways there were to get in. Some programs give the system's number there.
  ['denied', /Permission denied \([\w@.,-]*\)|Too many authentication failures|No supported authentication methods/i],
  ['no-alias', /Could not resolve hostname/i],
  // An address to open in a browser: from a program of the person's configuration, to log in, which then
  // waits until `ssh` does no more. One that ends at once only says where to read more, as OpenSSH does
  // too; and a shell may repeat the whole command, with any address in it.
  ['waiting', /^(?=[^]*timed out during banner exchange)[^]*?https:\/\/(?!(?:www\.)?openssh\.com)/i],
  // The host on the way is there and does not reach it, or whatever is on the way says nothing.
  ['no-answer', /\bchannel \d{1,9}: open failed: |timed out during banner exchange/i],
  ['refused', /connect to (?:host|address) .{1,300} port \d{1,5}: Connection refused/i],
  ['no-answer', /connect to (?:host|address) .{1,300} port \d{1,5}: /i],
  // After the others: with some of these `ssh` goes on, and then says why it could not connect.
  ['bad-config', MISTAKE],
  ['bad-config', MISTAKES]
]

/** An option that `ssh` knows of and was built without. It only says so, and goes on. */
const WARNING = /^.*\bline \d{1,9}: Unsupported option .*\n?/gm
/** After these comes what the other side wrote, as it wrote it, with its own line breaks; and before
 *  its key has been checked, which is when anybody on the way can be the other side. */
const THEIRS = /Received disconnect from|Unable to negotiate with|Bad remote protocol version/

/** That it cannot use a key, and which: it is not there, others can read it, or it is not one. It goes on with
 *  any other there is, so it is only what was wrong when nobody has let it in. */
const BAD_KEY = /^(?:Warning: Identity file |Load key ")(.{1,1000})(?: not accessible: |": )/gm

/** Whether the path that it says is that of `key`, which can have a `~` for the person's own folder. In some
 *  lines it writes each byte that is not plain text by its number, and a `\` twice. */
function isOfKey(path: string, key: string): boolean {
  const plain = path.replace(/\\(\\|[0-7]{3})/g, (_, code: string) => (code === '\\' ? code : String.fromCharCode(parseInt(code, 8))))
  return [path, plain].some((one) => utf8(one).endsWith(key.replace(/^~/, '')))
}

/** What was wrong, from what `ssh` wrote before it gave up. What the other side wrote tells nothing but
 *  that it lets nobody in: it could have the person open an address, or accept a key. `key`: where the one is
 *  that the host was given, which is then what does not do. */
export function problemIn(said: string, key?: string): SshProblem {
  const [first = '', theirs] = said.split(THEIRS)
  const own = first.replace(WARNING, '')
  const problem = whyIn(said, own, theirs)
  if (problem !== 'denied' || key === undefined) return problem
  return [...own.matchAll(BAD_KEY)].some(([, path]) => isOfKey(path!, key)) ? 'bad-key' : 'key-denied'
}

function whyIn(said: string, own: string, theirs: string | undefined): SshProblem {
  const problem = SAID.find(([, words]) => words.test(own))?.[0]
  // What was lost was a host on the way: this one was never spoken to.
  const onTheWay = /UNKNOWN port \d/.test(own)
  if (problem && !(problem === 'refused' && onTheWay)) return problem
  if (theirs !== undefined) return /Too many authentication failures/.test(said) ? 'denied' : 'unclear'
  return problem || (onTheWay && own.split('\n').every((line) => HANGS_UP.test(line))) ? 'no-answer' : 'unclear'
}

/** A line that only says that the connection ended. */
const HANGS_UP = /^\s*$|^(?:kex_exchange_identification|ssh_exchange_identification|Connection (?:closed|reset|to)\b)/

export type SshProcess = ChildProcessByStdio<Writable, Readable, Readable>
/** Starts `ssh` (a test seam). */
export type StartSsh = (args: readonly string[]) => SshProcess

/** The `ssh` to run: the first one in the PATH, by its full path, and after those the system's own.
 *  src/programs.ts says why that one. Null when there is none. */
export function findSsh(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, runnable = isRunnable): string | null {
  const windows = platform === 'win32'
  const { join } = windows ? path.win32 : path.posix
  return sshFolders(env, platform).map((folder) => join(folder, windows ? 'ssh.exe' : 'ssh')).find((file) => runnable(file, platform)) ?? null
}

/** The folders it is looked for in: never the one Orca was started from. */
function sshFolders(env: NodeJS.ProcessEnv, platform: string = process.platform): string[] {
  const windows = platform === 'win32'
  return [...pathFolders(windows ? readEnv(env, 'PATH') : env.PATH, platform), windows ? path.win32.join(systemRoot(env), 'System32', 'OpenSSH') : '/usr/bin']
}

/** The `ssh` of this computer, as the plugin starts it. */
export const startSsh: StartSsh = (args) => {
  const env = { ...process.env }
  if (process.platform === 'win32' && !env.ProgramData && !env.PROGRAMDATA) {
    env.ProgramData = `${env.SystemDrive || env.SYSTEMDRIVE || 'C:'}\\ProgramData`
  }
  // A host on the way to another (ProxyJump) is another `ssh`, which SSH_ARGS does not reach and
  // would ask for a password: in a window, or in the terminal Orca was started from, which it does
  // not have when it is `detached`. On Windows that would open a console instead.
  env.SSH_ASKPASS_REQUIRE = 'never'
  // For the reasons the system gives, which problemIn looks at, to be in English too.
  env.LC_ALL = 'C'
  const file = findSsh(env)
  if (!file) throw new SshFailure('no-ssh', 'there is no ssh')
  // For a host on the way `ssh` has a shell start what it was itself started as, with no quotes, so a
  // folder with a space would break it: it is told only its name, and the shell looks in the same folders.
  const unix = process.platform !== 'win32'
  if (unix) env.PATH = sshFolders(env).join(':')
  // That other one would wait for as long as its host says nothing, so they end together.
  return whole(spawn(file, args, { argv0: unix ? 'ssh' : undefined, env, windowsHide: true, detached: unix, stdio: ['pipe', 'pipe', 'pipe'] }))
}

/** Has `kill` end `child` with whatever that has started. One that has ended by itself has ended the others, and its number
 *  may already be somebody else's. */
export function whole(child: SshProcess): SshProcess {
  const alone = { pid: child.pid, kill: child.kill.bind(child) }
  child.kill = () => {
    if (child.exitCode === null && child.signalCode === null) killTree(alone, process.platform, { signal: 'SIGTERM' })
    return true
  }
  return child
}

/** How to connect to a host, in what the panel sent or what was kept, for the `ssh` of this computer; null
 *  when it is not that. */
export const sshToHere = (value: unknown): SshTo | null => sshToIn(value, process.platform === 'win32')

/** How a host is come into, whatever does it: `ssh`, or `wsl.exe` for a WSL of this computer (src/wsl-reader.ts). */
export type Way = {
  /** What tells the host from another (placeOf in src/ssh-to.ts). It goes nowhere but where that does. */
  place: string
  /** The key that `ssh` was given, if any: what is wrong can be that. */
  key?: string
  /** Has the host's own shell run FIRST_COMMAND. */
  start: () => SshProcess
  /** It is a WSL of this computer (hostFor in src/ssh-host.ts). */
  isGuest?: boolean
  /** Before anything is read over a connection, looks whether to stay: what it throws ends that. */
  check?: () => Promise<void>
  /** A connection has ended, and why. */
  onEnd?: (why: Error) => void
}

/** Reads the host the person connects to so. Making it connects to nothing. */
export function sshReader(to: SshTo, version: string | null = null, { start = startSsh, patience = {} }: { start?: StartSsh; patience?: Partial<Patience> } = {}): RemoteReader {
  const own = sshToHere(to)
  if (!own) throw new Error('Not a way to connect over SSH')
  return new SshReader({ place: placeOf(own), key: own.key, start: () => start([...SSH_ARGS, ...argsOf(own), FIRST_COMMAND]) }, version, patience)
}

/** What `ssh` is started with, before what each host has of its own (argsOf, src/ssh-to.ts). It asks nothing,
 *  takes no key it does not know, forwards nothing, and shares no connection; src/programs.ts says why each. */
export const SSH_ARGS = [
  '-T',
  '-o', 'LogLevel=ERROR',
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=yes',
  '-o', 'UpdateHostKeys=no',
  '-o', 'ControlPath=none',
  '-o', 'ConnectTimeout=6',
  '-o', 'ServerAliveInterval=15',
  '-o', 'ClearAllForwardings=yes',
  '-o', 'ForwardAgent=no',
  '-o', 'ForwardX11=no',
  '-o', 'RemoteCommand=none',
  '-o', 'PermitLocalCommand=no'
] as const

/** How long each thing is waited for, in ms. */
export const PATIENCE = {
  /** A reading that has not come after this long has failed. */
  readMs: 12_000,
  /** A question with nothing more of its answer for this long is stuck (a disk that does not
   *  answer, say), and every other waits behind it: the connection is ended, and opened again. */
  stuckMs: 8_000,
  /** One that has had no answer twice in a row is not asked again for this long. */
  holdMs: 10 * 60_000,
  /** A connection nobody asks anything for this long is closed. */
  idleMs: 90_000,
  /** How long an `ssh` that has ended is waited for to say why: one that it started itself may keep
   *  that open. */
  lastWordsMs: 1_000,
  /** The host is told to stay this often: well within STAY_SECONDS (src/ssh-scripts.ts). */
  stayMs: 60_000
}
export type Patience = typeof PATIENCE

/** A helper that has ended, or does not answer, is started again with a new connection after this
 *  long. */
const HELPER_RETRY_MS = 10 * 60_000
/** The most one answer may hold, unless it says otherwise. */
const ANSWER_MAX = 1024 * 1024
/** What the host's own start-up files may print before the script answers. */
const NOISE_MAX = 64 * 1024
/** What helpers and `top` say comes without being asked for. More than this since the last
 *  question is not from them: `top` says some 400 KB of 8,000 processes. */
const UNASKED_MAX = 16 * 1024 * 1024
const FRAME_MAX = 4_096
/** What is kept of what `ssh` says of its errors, and what ends a connection where it does not end. */
const SAID_MAX = 16 * 1024
const ERRORS_MAX = 1024 * 1024

/** A host that takes this long to say what a reading needs is slow, without what the network takes: some hundredths of a
 *  second is usual. */
const SLOW_MS = 1_000
/** How much before its limit a reading is told with what has come, for what that takes. */
const MARGIN_MS = 500

/** The most questions with no answer that are kept: a host chooses what some of them are about. */
const HELD_MAX = 64

type Question = { text: string; topic: string; max: number; ms?: number; resolve: (answer: Answer | null) => void; reject: (error: Error) => void }

/** What the script answers by itself (src/ssh-scripts.ts), at once also on a host where no program does any longer. */
const OF_SHELL = /^(?:ping|stay|helper|top|windows)\b/

/** The first question of a connection, which nobody writes: greeting() answers it. */
const HELLO = 'hello'

/** The host gave no answer to `question` that is of use. */
class Unanswered extends SshFailure {
  readonly topic: string

  constructor({ text, topic }: Question, what: string) {
    super('broken', `the host ${what} ${text.split(' ')[0]}`)
    this.topic = topic
  }
}

/** One `ssh` and the conversation over it (src/ssh-scripts.ts). Questions are answered in order.
 *
 *  Whatever comes costs what it takes to look at it once, however small the pieces: a host that
 *  could make this take longer would hold up everything else, the other hosts too. */
export class SshConnection {
  /** What the host says it is: the answer of `uname -snrm`. */
  readonly greeted: Promise<string>
  /** The host has its script: before that, a question would be taken for a part of it. */
  started = false
  readonly mark = randomBytes(9).toString('hex')
  /** The line that ends an answer, and the most letters it can have. */
  private readonly closing = new RegExp(`\\n${this.mark} (\\d{1,3})\\n`)
  private readonly closingMax = this.mark.length + 6
  /** Why it ended, once it has. */
  ended: Error | null = null
  private readonly child: SshProcess
  private readonly onFrame: (text: string) => void
  private readonly onEnd: (why: Error) => void
  private readonly onText: ((text: string) => void) | undefined
  private readonly stuckMs: number
  private readonly key: string | undefined
  private readonly questions: Question[] = []
  /** Running while the host is busy with the first of them. */
  private patience?: ReturnType<typeof setTimeout>
  /** The same, for one that has its own. */
  private limit?: ReturnType<typeof setTimeout>
  /** When the last of any answer came, but for those of the shell alone. */
  private heardAt = Number.NEGATIVE_INFINITY
  /** How much of what an answer takes is the network's: 0 until that matters, and SshReader asks. */
  lag = 0
  /** It has answered all that it was asked. */
  onIdle = (): void => undefined
  /** What has come of the answer under way, and its last letters, where its closing line can have
   *  begun; and of a frame whose end has not come. Bytes, a character each: a frame can fall in the
   *  middle of a letter. */
  private parts: string[] = []
  private size = 0
  private tail = ''
  private cut = ''
  private unasked = 0
  /** What `ssh` has said of its errors, and how much that is in all. */
  private errors = ''
  private errorsSize = 0

  /** `key`: the one that `ssh` was given, if any: what is wrong can be that. `onText`: takes what comes without
   *  being asked for with `ask`, and is in no frame. */
  constructor(child: SshProcess, onFrame: (text: string) => void, onEnd: (why: Error) => void, stuckMs = PATIENCE.stuckMs, key?: string, onText?: (text: string) => void) {
    this.onFrame = onFrame
    this.onEnd = onEnd
    this.onText = onText
    this.stuckMs = stuckMs
    this.key = key
    this.child = child
    child.on('error', () => this.end(new SshFailure('no-ssh', 'ssh could not be started')))
    child.stdout.on('error', () => this.end(new SshFailure('broken', 'the connection could not be read')))
    // One that has ended before it was written to: why, it says as it closes.
    child.stdin.on('error', () => undefined)
    child.on('close', (code) => this.end(this.whyEnded(code)))
    child.on('exit', (code) => setTimeout(() => this.end(this.whyEnded(code)), PATIENCE.lastWordsMs).unref())
    child.stderr.setEncoding('latin1')
    child.stderr.on('error', () => undefined)
    child.stderr.on('data', (chunk: string) => {
      if (this.errors.length < SAID_MAX) this.errors += chunk.slice(0, SAID_MAX - this.errors.length)
      this.errorsSize += chunk.length
      if (this.errorsSize > ERRORS_MAX) this.end(new SshFailure('broken', 'the host keeps saying errors'))
    })
    child.stdout.setEncoding('latin1')
    child.stdout.on('data', (chunk: string) => {
      if (this.ended) return
      try {
        this.take(chunk)
      } catch {
        this.end(new SshFailure('broken', 'what the host said could not be read'))
      }
    })
    const start = `\n${this.mark} hello `
    this.greeted = this.await(HELLO, HELLO, NOISE_MAX).then((answer) => answer!.text.slice(answer!.text.lastIndexOf(start) + start.length).trimEnd())
    this.greeted.catch(() => undefined)
    child.stdin.write(`${greeting(this.mark)}\n`)
  }

  /** 255 is `ssh`'s own: it did not get as far as the host's shell, or lost it. */
  private whyEnded(code: number | null): SshFailure {
    const greeting = this.questions[0]?.text === HELLO
    if (code === 255) return new SshFailure(greeting ? problemIn(this.errors, this.key) : 'no-answer', 'ssh ended (255)')
    // With no code, something ended it here, and the host has said nothing.
    if (greeting && code === null) return new SshFailure('unclear', 'ssh was ended by a signal')
    if (greeting) return new SshFailure('not-supported', `the host could not run /bin/sh (${code}): only Linux and Macs can be read over SSH`)
    return new SshFailure('broken', `ssh ended (${code})`)
  }

  /** Has the host run `script` from now on. */
  start(script: string): void {
    this.child.stdin.write(`${script}\n${this.mark}\n`)
    this.started = true
  }

  /** Null: it has not come in `ms`, from when the one before it was answered. The host goes on with it all the same, and
   *  what it says in the end is for nobody. */
  ask(text: string, { max = ANSWER_MAX, topic = text, ms }: Pick<AskOptions, 'max' | 'topic' | 'ms'> = {}): Promise<Answer | null> {
    if (this.ended) return Promise.reject(this.ended)
    // A question is one line.
    if (/[\r\n\0]/.test(text)) return Promise.reject(new Error('not a question'))
    this.unasked = 0
    this.child.stdin.write(`${text}\n`)
    return this.await(text, topic, max, ms)
  }

  /** Sends a line that has no answer of its own. */
  tell(text: string): void {
    if (this.ended || !this.started || /[\r\n\0]/.test(text)) return
    this.unasked = 0
    this.child.stdin.write(`${text}\n`)
  }

  /** It has nothing to answer. */
  get isIdle(): boolean {
    return this.questions.length === 0
  }

  /** Whether anything of an answer has come after `since` that is not only of its shell. */
  hasSpoken(since: number): boolean {
    return this.heardAt > since
  }

  /** What the host is busy with, as a question it is not going to answer. */
  unanswered(): Error | null {
    const first = this.questions[0]
    return first && first.text !== HELLO ? new Unanswered(first, 'did not finish its answer to') : null
  }

  end(why: Error): void {
    if (this.ended) return
    this.ended = why
    clearTimeout(this.patience)
    clearTimeout(this.limit)
    for (const question of this.questions.splice(0)) question.reject(why)
    this.child.kill()
    this.onEnd(why)
  }

  private await(text: string, topic: string, max: number, ms?: number): Promise<Answer | null> {
    return new Promise((resolve, reject) => {
      this.questions.push({ text, topic, max, ms, resolve, reject })
      if (this.questions.length === 1) this.next()
    })
  }

  /** The turn of another has come, if there is one. */
  private next(): void {
    this.wait()
    clearTimeout(this.limit)
    const first = this.questions[0]
    if (first?.ms !== undefined) this.limit = setTimeout(() => first.resolve(null), first.ms)
    if (!first) this.onIdle()
  }

  /** For the first of the questions, from now. What it takes to connect has its own limit. */
  private wait(): void {
    clearTimeout(this.patience)
    const first = this.questions[0]
    if (first && first.text !== HELLO) this.patience = setTimeout(() => this.end(new Unanswered(first, 'did not answer')), this.stuckMs)
  }

  private take(chunk: string): void {
    let text = this.withoutFrames(this.cut + chunk)
    this.unasked += chunk.length - text.length
    if (text !== '') this.wait()
    for (let question = this.questions[0]; question && text !== ''; question = this.questions[0]) {
      if (!OF_SHELL.test(question.text)) this.heardAt = performance.now()
      const seen = this.tail + text
      const found = this.closing.exec(seen)
      // Where the answer ends, as far as is known.
      const end = this.size + (found ? found.index - this.tail.length : text.length)
      if (end > question.max) return this.end(new Unanswered(question, 'said too much to'))
      if (!found) {
        this.parts.push(text)
        this.size += text.length
        this.tail = seen.slice(-this.closingMax)
        return
      }
      const all = this.parts.join('') + text
      this.parts = []
      this.size = 0
      this.tail = ''
      text = all.slice(end + found[0].length)
      this.questions.shift()
      this.next()
      question.resolve({ text: utf8(all.slice(0, end)), status: Number(found[1]) })
    }
    // Nobody asked for what is left: something else that the host's own files start.
    this.unasked += text.length
    if (this.unasked > UNASKED_MAX) this.end(new SshFailure('broken', 'the host keeps talking and nobody asked'))
    else if (text !== '') this.onText?.(text)
  }

  /** `text` with its frames taken out and handed on; one that is not whole yet waits in `cut`. */
  private withoutFrames(text: string): string {
    const start = `\u0001${this.mark} `
    let rest = ''
    let from = 0
    for (let at = text.indexOf(start); at >= 0; at = text.indexOf(start, from)) {
      const end = text.indexOf('\u0002', at)
      if (end < 0) break
      // One that was cut short has the next one after it.
      const own = text.lastIndexOf(start, end)
      rest += text.slice(from, own)
      this.onFrame(utf8(text.slice(own + start.length, end)).replace(/\r$/, ''))
      from = end + 1
    }
    const last = text.slice(from)
    const at = last.lastIndexOf('\u0001')
    const begun = at >= 0 && last.length - at < FRAME_MAX && (last.startsWith(start, at) || start.startsWith(last.slice(at)))
    this.cut = begun ? last.slice(at) : ''
    return rest + (begun ? last.slice(0, at) : last)
  }
}

const utf8 = (bytes: string): string => Buffer.from(bytes, 'latin1').toString('utf8')

/** Puts what is read of a host in the lines that a paired one writes in its log. */
export class Lines {
  private readonly version: string | null
  private seq = 0
  /** Whether the last list of processes asked for came: what a reading without one says. */
  private listable = true

  constructor(version: string | null) {
    this.version = version
  }

  /** `run`: another each time that its readers begin with nothing. `processes`: a list was asked for. `who`: what it was
   *  reached as. */
  of(run: string, { sample, table }: Awaited<ReturnType<Host['read']>>, processes: boolean, who: string): ReadLine[] {
    const meta = { run, seq: ++this.seq, intervalMs: BEACON_INTERVAL_MS }
    const list = table && encodeProcessLine(table, { ...meta, full: true })
    if (processes && table !== undefined) this.listable = !!list
    const beacon = encodeBeacon(sample, { ...meta, version: this.version, processes: this.listable ? true : 'unavailable' })
    if (!beacon) throw new Error('the reading does not fit')
    return [...(list ? [{ line: list }] : []), { line: beacon, counted: { who: `${who} ${sample.hostname}`, netCount: sample.netCount, uptimeSec: sample.uptimeSec } }]
  }
}

/** Reads one host, for as long as it is asked to. What it knows of the host (the last counters,
 *  which rates are worked out from) outlives each connection. */
export class SshReader implements RemoteReader, HostLink {
  /** That of a WSL, when the person has asked for it too. */
  windows: WindowsBeside | null = null
  readonly way: Way
  readonly version: string | null
  readonly patience: Patience
  private readonly lines: Lines
  private connection: SshConnection | null = null
  private host: Host | null = null
  /** What `host` said it was, to know another by. */
  private about = ''
  private reading = false
  private idle?: ReturnType<typeof setTimeout>
  private stayedAt = 0
  /** Questions with no answer: how many times in a row, and until when they are not asked. */
  private readonly held = new Map<string, { times: number; until: number }>()
  /** What waits to be asked, by when it may be (AskOptions). */
  private readonly waiting: Record<'after' | 'idle', (() => void)[]> = { after: [], idle: [] }
  /** What a reading needs took SLOW_MS the last time. */
  private isSlow = false
  /** How many of those questions have not been answered yet. */
  private firsts = 0
  /** What takes each answer that the helper has not given yet, also those that nobody waits for any more. */
  private readonly helperAsked: ((answer: string | null) => void)[] = []
  /** The last thing it was asked: another waits for that to be over. */
  private helperTurn: Promise<unknown> = Promise.resolve()
  private helperLostAt: number | null = null
  /** Why the last connection ended, when it did while reading. */
  private lastEnd: Error | null = null
  private onTop: ((line: string) => void) | null = null
  /** Its helper is a PowerShell of its Windows, that comes and goes. */
  private lends = false
  /** It has been told to start, and not to end; and the one before it has been told to, and has not said that it has. */
  private hasPowerShell = false
  private ending = false

  constructor(way: Way, version: string | null, patience: Partial<Patience> = {}) {
    this.way = way
    this.version = version
    this.lines = new Lines(version)
    this.patience = { ...PATIENCE, ...patience }
  }

  /** There is a connection, over which it can be asked. */
  get isConnected(): boolean {
    return this.connection?.started === true && this.host !== null
  }

  async read(processes = true, watched: Watched = {}): Promise<ReadLine[]> {
    if (this.reading) throw new Error('SSH reading already in progress')
    this.reading = true
    clearTimeout(this.idle)
    let over = false
    try {
      const by = performance.now() + this.patience.readMs - MARGIN_MS
      const reading = this.readNow(processes, watched, by).catch((error) => {
        // This reading was waiting behind something else that had no answer: once more, unless
        // nobody is waiting for it any longer.
        if (!over && this.lastEnd instanceof Unanswered) return this.readNow(processes, watched, by)
        // Why the connection ended says more than what was missed for it.
        throw this.lastEnd ?? error
      })
      const got = await withDeadline(reading, this.patience.readMs)
      if (!got.done) throw this.connection?.unanswered() ?? (this.connection?.started ? new SshFailure('broken', 'the reading did not end in time') : new SshFailure('waiting', 'ssh was still connecting'))
      return got.value
    } catch (error) {
      this.disconnect(error instanceof Error ? error : new Error(String(error)))
      throw error
    } finally {
      over = true
      this.reading = false
      this.askWaiting()
      this.idle = setTimeout(() => this.close(), this.patience.idleMs)
      this.idle.unref?.()
    }
  }

  async adapters(): Promise<Adapter[]> {
    return this.isConnected ? this.host!.adapters() : []
  }

  close(): void {
    clearTimeout(this.idle)
    this.disconnect(new Error('SSH reading stopped'))
  }

  private async readNow(processes: boolean, watched: Watched, by: number): Promise<ReadLine[]> {
    if (this.helperLostAt !== null && performance.now() - this.helperLostAt >= HELPER_RETRY_MS) this.disconnect(new Error('starting again'))
    this.lastEnd = null
    const host = this.isConnected ? this.host! : await this.connect()
    if (performance.now() - this.stayedAt >= this.patience.stayMs) {
      this.stayedAt = performance.now()
      void this.askNow('stay')
    }
    const { connection } = this
    const read = await host.read(processes, watched, by)
    // One that went with its connection may come with the next: that is not to have none.
    const table = read.table === null && this.connection !== connection ? undefined : read.table
    return this.lines.of(host.run, { ...read, table }, processes, this.way.place)
  }

  /** Connects to the host once more. */
  open(onFrame: (text: string) => void, onEnd: (why: Error) => void, onText?: (text: string) => void): SshConnection {
    return new SshConnection(this.way.start(), onFrame, onEnd, this.patience.stuckMs, this.way.key, onText)
  }

  private async connect(): Promise<Host> {
    const connection = this.open((text) => this.takeFrame(text), (why) => {
      if (this.connection === connection) this.disconnect(why)
    })
    this.connection = connection
    connection.onIdle = () => this.askWaiting()
    const about = await connection.greeted
    const kind = hostFor(about, this.way.isGuest)
    if (!kind) throw new SshFailure('not-supported', 'only Linux and Macs can be read over SSH')
    connection.start(kind.script)
    this.lends = kind.lends
    this.stayedAt = performance.now()
    await this.way.check?.()
    if (!this.host || this.about !== about) this.host = kind.host(this)
    this.about = about
    return this.host
  }

  private disconnect(why: Error): void {
    const connection = this.connection
    this.connection = null
    this.lastEnd = why
    // Once can be the network.
    if (why instanceof Unanswered) {
      const times = (this.held.get(why.topic)?.times ?? 0) + 1
      this.held.set(why.topic, { times, until: times > 1 ? performance.now() + this.patience.holdMs : 0 })
      if (this.held.size > HELD_MAX) this.held.delete(this.held.keys().next().value!)
    }
    connection?.end(why)
    this.helperLost()
    this.hasPowerShell = false
    this.ending = false
    this.helperLostAt = null
    this.askWaiting()
    this.host?.disconnected()
    if (connection) this.way.onEnd?.(why)
  }

  // --- what the host is asked through (HostLink) ------------------------------------------------

  ask(question: string, { when, ...options }: AskOptions = {}): Promise<Answer | null> {
    if (when === 'at once') return this.askNow(question, options)
    return when === 'first' ? this.askFirst(question, options) : this.inItsTime(when, () => this.askNow(question, options))
  }

  /** What a reading needs. All of it is asked at the same time, so the last of them has taken what they all do. */
  private async askFirst(question: string, options: AskOptions): Promise<Answer | null> {
    const from = performance.now()
    this.firsts += 1
    const answer = await this.askNow(question, options)
    this.firsts -= 1
    const took = performance.now() - from
    // One is enough to know that it is, and it takes them all to know that it is not.
    const isSlow = took - (this.connection?.lag ?? 0) >= SLOW_MS
    if (isSlow || this.firsts === 0) this.isSlow = isSlow
    if (isSlow && this.firsts === 0) void this.askLag(took)
    this.askWaiting()
    return answer
  }

  /** One that is only far away seems slow too. What costs the host nothing tells how much of what it `took` is the network's. */
  private async askLag(took: number): Promise<void> {
    const { connection } = this
    if (!connection?.isIdle) return
    const from = performance.now()
    const answer = await this.askNow('ping')
    if (!answer || this.connection !== connection) return
    connection.lag = performance.now() - from
    this.isSlow = took - connection.lag >= SLOW_MS
    this.askWaiting()
  }

  private inItsTime<T>(when: 'idle' | undefined, ask: () => Promise<T>): Promise<T> {
    return new Promise((resolve) => {
      this.waiting[when ?? 'after'].push(() => resolve(ask()))
      this.askWaiting()
    })
  }

  hasSpoken(since: number): boolean {
    return this.connection?.hasSpoken(since) === true
  }

  /** It has been left unanswered twice, and is not asked for a while. */
  private isHeld(topic: string): boolean {
    return performance.now() < (this.held.get(topic)?.until ?? 0)
  }

  private async askNow(question: string, { needed = false, topic = question, ...options }: Omit<AskOptions, 'when'> = {}): Promise<Answer | null> {
    if (!this.connection?.started || (!needed && this.isHeld(topic))) return null
    try {
      const answer = await this.connection.ask(question, { ...options, topic })
      if (answer) this.held.delete(topic)
      return answer
    } catch {
      return null
    }
  }

  /** Asks what is waiting, for as long as it is its time. One that is not asked after all gives its turn to the next; and
   *  with no connection there is none that is. */
  private askWaiting(): void {
    const { after, idle } = this.waiting
    for (;;) {
      const { connection } = this
      const isIdle = !connection || connection.isIdle
      const go = after.length > 0 ? (isIdle || !this.isSlow) && after.shift() : isIdle && (!connection || !this.reading) && idle.shift()
      if (!go) return
      go()
    }
  }

  askHelper(question: string, deadlineMs: number, when?: 'idle'): Promise<string | null> {
    const ask = (): Promise<string | null> => this.askHelperNow(question, deadlineMs)
    // The shell is idle as soon as it has handed a question on, and the helper only once it has answered it.
    return when ? this.helperTurn.then(() => this.inItsTime(when, ask)) : ask()
  }

  private async askHelperNow(question: string, deadlineMs: number): Promise<string | null> {
    const connection = this.connection
    if (!connection?.started) return null
    if (this.windows?.isWell) return this.windows.tell(question)
    if (this.helperLostAt !== null) return null
    if (this.lends && !this.hasPowerShell) {
      // Its shell would wait for the one of before to end, with all that a reading asks behind. And one that is not told to
      // start would never say that it has ended.
      if (this.ending || this.isHeld('windows on')) return null
      this.hasPowerShell = true
      void this.askNow('windows on')
    }
    const before = this.helperTurn
    const answer = new Promise<string | null>((resolve) => this.helperAsked.push(resolve))
    this.helperTurn = answer
    // The shell only hands it on: when that has no answer, it is not for what is asked.
    const handed = await this.askNow(`helper ${question}`, { ms: deadlineMs, needed: true })
    if (handed?.status !== 0 && this.connection === connection) this.helperLost(!!handed)
    // Its time begins when its turn comes: it has been handed on, and those before it have been answered.
    await before
    const got = await withDeadline(answer, deadlineMs)
    // Others wait behind it, for no longer than behind a question that is stuck.
    if (!got.done) void withDeadline(answer, Math.max(0, this.patience.stuckMs - deadlineMs)).then(({ done }) => {
      if (!done && this.connection === connection) this.helperLost(false)
    })
    if (got.done && got.value !== null) return got.value
    // That of its Windows may have taken its place meanwhile.
    return this.windows?.isWell ? this.windows.tell(question) : null
  }

  /** The PowerShell of its Windows answers, so a WSL does not need its own: it is ended, and what it was asked is asked
   *  there. If that one fails there is another as soon as this has ended, whatever was wrong with it. */
  handOver(): void {
    this.helperLost()
    this.helperLostAt = null
    if (!this.hasPowerShell) return
    this.hasPowerShell = false
    this.ending = true
    void this.askNow('windows off', { needed: true })
  }

  listenTop(listener: ((line: string) => void) | null): void {
    this.onTop = listener
  }

  private takeFrame(text: string): void {
    if (text.startsWith('top ')) this.onTop?.(text.slice(4))
    else if (text === 'gone') this.helperLost()
    else if (this.ending) {
      // Of one that nobody asks any more: it ends before another is started (src/ssh-scripts.ts).
      if (text === 'ended' || text === 'none') this.ending = false
    } else if (text === 'ended' || text === 'none') {
      // One that is not there cannot end: a host that goes on saying so would have a question each time.
      if (!this.hasPowerShell) return
      // By itself, or it could not be started.
      this.hasPowerShell = false
      this.helperLost()
      void this.askNow('windows off')
    } else {
      const asked = this.helperAsked.shift()
      asked?.(text)
      // It was only slow, and has given all the answers that it owed.
      if (asked && this.helperAsked.length === 0) this.helperLostAt = null
    }
  }

  /** It is asked nothing more: for good, or until it has given the answers that it owes. */
  private helperLost(forGood = true): void {
    this.helperLostAt ??= performance.now()
    for (const resolve of forGood ? this.helperAsked.splice(0) : this.helperAsked) resolve(null)
  }
}
