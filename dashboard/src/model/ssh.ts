// Reading a host over SSH, as the person sees it: how each host is read, the names there are to
// connect with, and what came of trying one, in words. Only what the worker says it is: what `ssh`
// or a host wrote never gets here.
import type { MachineView, SshProblem, SshSetup, SshSize, SshTest, SshTo } from '../../../src/model.ts'
import { isSure } from '../../../src/same-host.ts'
import { addressOf, commandOf, isSameTo } from '../../../src/ssh-to.ts'
import { lasting, memorySize } from '../text/figures.ts'
import { compare, say } from '../text/index.ts'
import { label, localSystem, ownName } from './fleet.ts'
import { sentences } from './view.ts'

type Named = Pick<MachineView, 'name' | 'host'>

/** Whether a host has Windows, as far as is known. Of one without the plugin Orca does not say, but
 *  only Windows has no load to tell of. */
const isWindows = ({ host, cpu, online }: MachineView): boolean => host.platform === 'win32' || (host.platform === null && online && cpu.source === 'load' && cpu.percent === null)

/** Whether a host can be read over SSH, as far as is known: Windows cannot. */
export const canSsh = (machine: MachineView): boolean => machine.kind === 'remote' && (machine.ssh !== undefined || !isWindows(machine))

/** Whether the readings of a host that was chosen are coming. What Orca tells of it is not one. */
export const isReadOver = ({ online, tier }: MachineView): boolean => online && tier === 'full'

/** A host in the settings: what it is called, the name it was given, if any, the one it has by itself and how it is
 *  read. */
export type HostRow = { id: string; name: string; called: string | undefined; own: string; how: string; red: boolean; can: boolean }

/** How it is read now, or what is wrong with that. */
export function readingOf(machine: MachineView): string {
  const problem = troubleTitle(machine)
  if (problem) return problem
  if (machine.ssh) return say(isReadOver(machine) ? 'ssh.how.ssh' : 'ssh.how.connecting')
  if (!machine.online) return say(machine.status === 'connecting' ? 'state.connecting' : 'state.offline')
  return say(machine.tier === 'basic' ? 'ssh.how.basic' : 'ssh.how.plugin')
}

/** What a host that was chosen is called when it is not there: what the person calls it, or what it is connected to. */
export const chosenName = (one: SshSetup['chosen'][number]): string => one.called ?? addressOf(one)

/** Every host, this computer too, and last those that were chosen and Orca does not have any more: one that is
 *  paired again is another for it. `chosen` is only given once Orca has said which it has. */
export function rowsOf(machines: readonly MachineView[], chosen: SshSetup['chosen'] = []): HostRow[] {
  const there = machines.map((machine): HostRow => ({ id: machine.id, name: label(machine), called: machine.called, own: ownName(machine), how: machine.kind === 'local' ? say('host.tag.local') : readingOf(machine), red: machine.ssh?.problem === 'key-changed', can: canSsh(machine) }))
  const gone = chosen.filter(({ id }) => !machines.some((machine) => machine.id === id)).map((one): HostRow => ({ id: one.id, name: chosenName(one), called: one.called, own: addressOf(one), how: say('ssh.how.gone'), red: false, can: true }))
  return [...there, ...gone]
}

/** A name in the pieces it is made of, without its user or its domain: "db", "02" of "DB-02.lan". */
const piecesOf = (name: string): string[] => name.replace(/^.*@/, '').split('.')[0]!.toLowerCase().match(/[a-z]+|\d+/g) ?? []
/** Shorter than this, what two names share says nothing. */
const TELLING = 3

/** How much an alias is like a name: 2 when they are the same but for how they are written, 1 when
 *  one has all the pieces of the other or begins with it, 0 when they are not alike. */
function likeness(alias: readonly string[], name: readonly string[]): number {
  const [short, long] = [alias.join(''), name.join('')].sort((a, b) => a.length - b.length) as [string, string]
  if (short && short === long) return 2
  const within = (some: readonly string[], all: readonly string[]): boolean => some.every((piece) => all.includes(piece))
  return short.length >= TELLING && (long.startsWith(short) || within(alias, name) || within(name, alias)) ? 1 : 0
}

/** The alias most like a host's name, to be offered first; null when none is, or several are as
 *  much. It is only what the person sees first: nothing is connected to for being like it. */
export function likeliest(machine: Named | null, aliases: readonly string[]): string | null {
  const names = [machine?.name, machine?.host.hostname].map((name) => piecesOf(name ?? ''))
  const scores = aliases.map((alias) => Math.max(...names.map((name) => likeness(piecesOf(alias), name))))
  const best = Math.max(0, ...scores)
  return best > 0 && scores.indexOf(best) === scores.lastIndexOf(best) ? aliases[scores.indexOf(best)]! : null
}

/** The aliases to choose from once something has been written: those that have it, the likeliest
 *  first. One that has been picked leaves all of them in sight. */
export function offered(aliases: readonly string[], written: string, first: string | null): string[] {
  const found = aliases.includes(written) ? aliases : aliases.filter((alias) => alias.toLowerCase().includes(written.toLowerCase()))
  return [...found].sort((a, b) => Number(b === first) - Number(a === first) || compare(a, b))
}

/** What came of a try, in words: what happened, what it means and what to do. */
export type Said = {
  title: string
  text: string[]
  /** What to write in a terminal, when that is what helps. */
  command: string | null
  tone: 'good' | 'plain' | 'red'
  /** The button that keeps it; null when there is nothing to keep. */
  save: string | null
  /** The person has to be told that it may not be the same computer. */
  anyway: boolean
  /** When it will be tried again. */
  next: string | null
}
const PLAIN: Omit<Said, 'title' | 'text'> = { command: null, tone: 'plain', save: null, anyway: false, next: null }

const IN_A_TERMINAL: ReadonlySet<SshProblem> = new Set<SshProblem>(['key-unknown', 'denied', 'key-denied', 'bad-config', 'bad-key', 'waiting', 'unclear'])

/** Whether this computer has Windows, where the terminal to use has to be said: WSL is another one. */
export const onWindows = (machines: readonly MachineView[]): boolean => localSystem(machines) === 'windows'

/** Why a host cannot be read over SSH. `to` is how it is connected to, null where that is not known;
 *  `windows`, whether it is this computer that has it. */
export function problemSaid(problem: SshProblem, to: SshTo | null, windows: boolean): Said {
  // The agent of Windows is a service, the same for everything that runs on it.
  const isDenied = problem === 'denied' || problem === 'key-denied'
  const text = [say(isDenied && windows ? `ssh.${problem}.why.windows` : `ssh.${problem}.why`)]
  if (problem === 'key-unknown' || problem === 'key-changed') text.push(say(`ssh.${problem}.more`))
  if (isDenied && !windows) text.push(say('ssh.denied.more'))
  const terminal = IN_A_TERMINAL.has(problem)
  if (terminal && windows) text.push(say('ssh.powershell'))
  return { ...PLAIN, title: say(`ssh.${problem}`), text, command: terminal && to ? commandOf(to) : null, tone: problem === 'key-changed' ? 'red' : 'plain' }
}

const sizeOf = ({ cores, memory }: SshSize): string => say('ssh.size', { cores: say('note.cores', { count: cores }), memory: memorySize(memory) })

/** `host` is what the host is called, or null for one that Orca does not have; `own`, its name
 *  without the one that the person gave it; `chosen`, how it is connected to already, if it is; `was`, the hostname it
 *  had when it was saved, if it has another now; and `problem`, why it cannot be read so, if it could not. That it matches is not
 *  that it is the same: two can have as much of everything, so its hostname is said too. Not when that is its own
 *  name and there is no doubt: the one it was given says nothing of which computer it is. */
export function testSaid(test: SshTest, { to, host, own, chosen, was, problem, windows }: { to: SshTo; host: string | null; own?: string | undefined; chosen: SshTo | null; was?: string | undefined; problem?: SshProblem | null | undefined; windows: boolean }): Said {
  if (!test.ok) return problemSaid(test.problem, to, windows)
  const { same, known, name } = test
  const sure = isSure(same)
  const what = same === 'yes' ? 'same' : same === null ? 'answers' : known ? 'other' : 'unsure'
  const called = host ?? addressOf(to)
  const text = [say(`ssh.${what}.why`, { host: called, found: sizeOf(test.found), known: known ? sizeOf(known) : '' })]
  if (name !== null && (!sure || was || name.toLowerCase() !== (own ?? called).toLowerCase())) text.push(sentences(say('ssh.hostname', { name }), sure && say('ssh.hostname.check')))
  // With a doubt, one that was failing is not read again until the person says that it is the same one.
  const isRead = isSameTo(to, chosen) && (sure || !problem)
  const save = isRead ? 'ssh.save.again' : !sure ? 'ssh.save.anyway' : host === null ? 'ssh.save.new' : 'ssh.save'
  return { ...PLAIN, title: say(`ssh.${what}`, { host: called }), text, tone: sure ? 'good' : 'plain', save: say(save), anyway: !sure }
}

/** What is wrong with how a host is read over SSH now, and when it will be tried again; null when it
 *  is well. A host's page does not know how it is connected to. */
export function troubleOf({ ssh }: MachineView, { now, windows, to = null }: { now: number; windows: boolean; to?: SshTo | null }): Said | null {
  if (!ssh?.problem) return null
  const wait = ssh.retryAt === null ? null : ssh.retryAt - now
  const next = wait === null ? null : wait < 1_000 ? say('ssh.next.now') : say('ssh.next', { time: lasting(wait) })
  return { ...problemSaid(ssh.problem, to, windows), next }
}

/** That a host has another hostname than when it was chosen. */
const renamed = ({ ssh, host }: MachineView): Said | null => (ssh?.was && host.hostname ? { ...PLAIN, title: say('ssh.was', { now: host.hostname }), text: [say('ssh.was.why', { was: ssh.was })] } : null)

/** What the person should know of a host that is read well: that it may be one that Orca has, or that
 *  its hostname is another one now. */
export function doubtOf(machine: MachineView, machines: readonly MachineView[]): (Said & { act: 'join' | 'check' }) | null {
  const like = machines.find(({ id }) => id === machine.ssh?.like)
  // It is its name in Orca that is like that of this one.
  if (like) return { ...PLAIN, title: say('ssh.like', { host: label(like) }), text: [say('ssh.like.why', { host: like.name })], act: 'join' }
  const said = renamed(machine)
  return said && { ...said, act: 'check' }
}

/** How a host is read now, which its sheet says before anything else, and what can be done with it:
 *  testing it `again` when there is something to look at, changing how it connects, and removing it, in
 *  words. Null for one that was not chosen, unless it has gone. `machine` is null when it is not there,
 *  because Orca does not have it any more or has not said yet which it has (`listed`). */
export function nowOf(machine: MachineView | null, { listed, ...at }: { now: number; windows: boolean; to: SshTo | null; listed: boolean }): Said & { again: boolean; change: boolean; remove: string | null } | null {
  const gone = !machine && listed
  const kept = machine?.ssh !== undefined || at.to !== null
  if (!kept && !gone) return null
  const wrong = machine && (troubleOf(machine, at) ?? renamed(machine))
  const well = machine !== null && isReadOver(machine)
  const how = gone ? 'ssh.how.gone' : well ? 'ssh.now' : machine ? 'ssh.how.connecting' : 'ssh.how.ssh'
  return {
    ...(wrong ?? { ...PLAIN, title: say(how), text: gone && kept ? [say('ssh.now.gone')] : [], tone: well ? 'good' : 'plain' }),
    again: wrong !== null && at.to !== null,
    change: machine !== null,
    remove: kept ? say(gone || machine?.ssh?.only ? 'ssh.remove.only' : 'ssh.remove') : null
  }
}

/** What is wrong with the connection of a host, in a few words. */
export const troubleTitle = ({ ssh }: MachineView): string | null => (ssh?.problem ? say(`ssh.${ssh.problem}`) : null)

/** The same in a sentence, for whoever points at how it is. */
export function troubleStory(machine: MachineView): string | null {
  const problem = troubleTitle(machine)
  return problem && say(machine.online ? 'story.ssh.less' : 'story.ssh', { problem })
}
