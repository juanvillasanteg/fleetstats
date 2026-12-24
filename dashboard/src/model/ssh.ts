// Reading a host over SSH, as the person sees it: how each host is read, the names there are to
// connect with, and what came of trying one, in words. Only what the worker says it is: what `ssh`
// or a host wrote never gets here.
import { isSshAlias } from '../../../src/bounds.ts'
import type { MachineView, SshProblem, SshSize, SshTest } from '../../../src/model.ts'
import { lasting, memorySize } from '../text/figures.ts'
import { compare, say } from '../text/index.ts'
import { label } from './fleet.ts'

type Named = Pick<MachineView, 'name' | 'host'>

/** Whether a host can be read over SSH, as far as is known: Windows cannot. */
export const canSsh = (machine: MachineView): boolean => machine.kind === 'remote' && machine.host.platform !== 'win32'

/** Whether its page offers it: there is little to see of it, and there would be more. */
export const offersSsh = (machine: MachineView): boolean => canSsh(machine) && machine.online && machine.tier === 'basic' && !machine.ssh

/** A host in the settings: what it is called and how it is read. */
export type HostRow = { id: string; name: string; how: string; red: boolean; can: boolean }

function howOf(machine: MachineView): string {
  if (machine.ssh?.problem) return say(`ssh.${machine.ssh.problem}`)
  if (machine.ssh) return say(machine.online ? 'ssh.how.ssh' : 'ssh.how.connecting')
  if (!machine.online) return say(machine.status === 'connecting' ? 'state.connecting' : 'state.offline')
  return say(machine.tier === 'basic' ? 'ssh.how.basic' : 'ssh.how.plugin')
}

export const rowsOf = (machines: readonly MachineView[]): HostRow[] =>
  machines.filter(({ kind }) => kind === 'remote').map((machine) => ({ id: machine.id, name: label(machine), how: howOf(machine), red: machine.ssh?.problem === 'key-changed', can: canSsh(machine) }))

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
 *  first. One that has been chosen leaves all of them in sight. */
export function offered(aliases: readonly string[], written: string, first: string | null): string[] {
  const found = aliases.includes(written) ? aliases : aliases.filter((alias) => alias.toLowerCase().includes(written.toLowerCase()))
  return [...found].sort((a, b) => Number(b === first) - Number(a === first) || compare(a, b))
}

export { isSshAlias }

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

const IN_A_TERMINAL: ReadonlySet<SshProblem> = new Set<SshProblem>(['key-unknown', 'denied', 'bad-config'])

/** Why a host cannot be read over SSH. `alias` is null where it is not known. */
export function problemSaid(problem: SshProblem, alias: string | null): Said {
  const text = [say(`ssh.${problem}.why`)]
  if (problem === 'key-unknown' || problem === 'key-changed' || problem === 'denied') text.push(say(`ssh.${problem}.more`))
  return { title: say(`ssh.${problem}`), text, command: alias !== null && IN_A_TERMINAL.has(problem) ? `ssh ${alias}` : null, tone: problem === 'key-changed' ? 'red' : 'plain', save: null, anyway: false, next: null }
}

const sizeOf = ({ cores, memory }: SshSize): string => say('ssh.size', { cores: say('note.cores', { count: cores }), memory: memorySize(memory) })

/** `host` is what the host is called, or null for one that Orca does not have. */
export function testSaid(test: SshTest, alias: string, host: string | null): Said {
  if (!test.ok) return problemSaid(test.problem, alias)
  const found = sizeOf(test.found)
  const plain = { command: null, tone: 'plain' as const, anyway: false, next: null }
  if (host === null || test.same === null) return { ...plain, title: say('ssh.answers'), text: [say('ssh.answers.new', { found })], tone: 'good', save: host === null ? say('ssh.save.new') : say('ssh.save', { host }) }
  if (test.same === 'yes') return { ...plain, title: say('ssh.same', { host }), text: [say('ssh.same.why', { found, host })], tone: 'good', save: say('ssh.save', { host }) }
  if (test.same === 'no' && test.known) return { ...plain, title: say('ssh.other'), text: [say('ssh.other.why', { host, known: sizeOf(test.known), found })], save: say('ssh.save.anyway'), anyway: true }
  return { ...plain, title: say('ssh.unsure'), text: [say('ssh.unsure.why', { host, found })], save: say('ssh.save.anyway'), anyway: true }
}

/** What is wrong with how a host is read over SSH now, and when it will be tried again; null when it
 *  is well. A host's page does not know its `alias`. */
export function troubleOf({ ssh }: MachineView, now: number, alias: string | null = null): Said | null {
  if (!ssh?.problem) return null
  const wait = ssh.retryAt === null ? null : ssh.retryAt - now
  const next = wait === null ? null : wait < 1_000 ? say('ssh.next.now') : say('ssh.next', { time: lasting(wait) })
  return { ...problemSaid(ssh.problem, alias), next }
}

/** The same in a sentence, for its card on the overview. */
export function troubleStory({ ssh, online }: MachineView): string | null {
  return ssh?.problem ? say(online ? 'story.ssh.less' : 'story.ssh', { problem: say(`ssh.${ssh.problem}`) }) : null
}
