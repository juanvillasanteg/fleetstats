// Reading a host over SSH, as the person sees it: how each host is read, also a WSL of this Windows, the names there are to
// connect with, and what came of trying one, in words. Only what the worker says it is: what `ssh`
// or a host wrote never gets here.
import type { MachineView, SshProblem, SshSize, SshTest, SshTo, WslProblem } from '../../../src/model.ts'
import { isSure, likeOf } from '../../../src/same-host.ts'
import { addressOf, commandOf, hostAndUser, isSameTo } from '../../../src/ssh-to.ts'
import { restOf, type Resting } from '../../../src/wsl-rest.ts'
import { lasting, memorySize } from '../text/figures.ts'
import { compare, say, type Key } from '../text/index.ts'
import { isAdded, isWslHere, label, localSystem } from './fleet.ts'
import type { Line, Mark, Note } from './view.ts'

type Named = Pick<MachineView, 'name' | 'host'>

/** Whether a host has Windows, as far as is known. Of one without the plugin Orca does not say, but
 *  only Windows has no load to tell of. */
const isWindows = ({ host, cpu, online }: MachineView): boolean => host.platform === 'win32' || (host.platform === null && online && cpu.source === 'load' && cpu.percent === null)

/** Whether a host can be read over SSH, as far as is known: Windows cannot, one that is read through its WSL has no
 *  connection of its own to choose, and a WSL of this Windows needs none. */
export const canSsh = (machine: MachineView): boolean => machine.kind === 'remote' && isAdded(machine) && !isWslHere(machine) && (machine.ssh !== undefined || !isWindows(machine))

/** Whether the readings of a host that was chosen are coming. What Orca tells of it is not one. */
export const isReadOver = ({ online, tier }: MachineView): boolean => online && tier === 'full'

/** How a host is read, in a word with its icon, and the whole of it for whoever points at that; `red` when it is a
 *  warning. */
export type Reading = Note & { icon: Mark; red?: boolean }

/** What is wrong with how it is read from here; null when nothing is. */
export function wrongReading(machine: MachineView): Reading | null {
  const wrong = wrongWith(machine, null, false)
  return wrong && { icon: 'warning', text: wrong.title, why: '', red: wrong.tone === 'red' }
}

/** How it is read now, or what is wrong with that. */
export function readingOf(machine: MachineView): Reading {
  const { online, status, tier, ssh } = machine
  const wrong = wrongReading(machine)
  if (wrong) return wrong
  if (isWslHere(machine)) {
    const rest = restOf(machine)
    return { icon: 'terminal', text: rest ? say(`state.${rest}`) : say('host.tag.wsl.alone'), why: say('wsl.how') }
  }
  if (ssh && !isReadOver(machine)) return { icon: 'terminal', text: say('state.connecting'), why: say('ssh.how.connecting') }
  if (ssh) return { icon: 'terminal', text: say('how.ssh'), why: say('ssh.how.ssh') }
  if (!online) return status === 'connecting' ? { icon: 'waiting', text: say('state.connecting'), why: '' } : { icon: 'silent', text: say('state.offline'), why: '' }
  return tier === 'basic' ? { icon: 'eye', text: say('how.orca'), why: say('ssh.how.basic') } : { icon: 'plug', text: say('how.plugin'), why: say('ssh.how.plugin') }
}

/** How a host is connected to, with the name that the person gave it, if any. */
type Called = SshTo & { called?: string | undefined }
/** What a host that was chosen is called when it is not there: what the person calls it, or what it is connected to. */
export const chosenName = (one: Called): string => one.called ?? addressOf(one)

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

/** What a computer has: its figures, and the same in words for who cannot see their icons. */
export type Size = { cores: string; memory: string; spoken: string }

/** What came of a try: in sight, what it is in a few words and what to look at first. */
export type Said = {
  icon: Mark
  title: string
  /** The title for a screen reader, where the icon says something that it does not. */
  spoken?: string | undefined
  /** After the title, smaller: that it is a WSL. */
  aside: string | null
  /** Under the title: what the computer has, or a few words more. */
  size: Size | null
  note: string | null
  /** The two computers, where they may not be the same one. */
  both: { name: string; /** Null when it is not known. */ size: Size | null }[]
  text: string[]
  /** What to write in a terminal, when that is what helps. */
  command: string | null
  /** What goes in its place when it would help and is not known: that it is not or, while that is asked, nothing. */
  missing: string | null
  look: Line[]
  /** What explains the rest, which opens under it. */
  more: string[]
  tone: 'good' | 'plain' | 'red'
  /** The button that keeps it; null when there is nothing to keep. */
  save: string | null
  /** The person has to be told that it may not be the same computer. */
  anyway: boolean
  /** When it will be tried again. */
  next: string | null
}
const PLAIN: Omit<Said, 'icon' | 'title'> = { aside: null, size: null, note: null, both: [], text: [], command: null, missing: null, look: [], more: [], tone: 'plain', save: null, anyway: false, next: null }

/** Whether this computer has Windows, where the terminal to use has to be said: WSL is another one. */
export const onWindows = (machines: readonly MachineView[]): boolean => localSystem(machines) === 'windows'

type Look = readonly (readonly [icon: Mark | null, text: Key, answer?: Key])[]
/** Its icon, whether a terminal says more of it, what to look at, the most likely first, and what there is to know
 *  besides. A `warning` explains itself in sight, in `text`. */
type Problem = { icon: Mark; terminal?: true; text?: readonly Key[]; look?: Look; more?: readonly Key[]; warning?: true }

/** What there is to say of each problem on a computer that has Windows, or not. */
function problemsOn(windows: boolean): Record<SshProblem, Problem> {
  // `ssh` ends the same way with a key that has a passphrase, with none and with one that is not taken: what it asks
  // for in a terminal tells them apart. The agent of Windows is a service, the same for all that runs on it, and it
  // comes turned off; that of the others is only seen by what starts where it is.
  const look: Look = [['lock', 'ssh.denied.passphrase', 'ssh.denied.passphrase.do'], ['key', 'ssh.denied.password', 'ssh.denied.password.do'], ...(windows ? [] : [['terminal', 'ssh.denied.nothing', 'ssh.denied.nothing.do'] as const])]
  const more: readonly Key[] = ['ssh.denied.more', 'ssh.denied.more.agent', ...(windows ? ['ssh.denied.more.windows' as const] : []), 'ssh.denied.more.host']
  return {
    'key-unknown': { icon: 'fingerprint', terminal: true, look: [['fingerprint', 'ssh.key-unknown.yes'], ['route', 'ssh.key-unknown.way']] },
    // It may be an attack.
    'key-changed': { icon: 'warning', warning: true, text: ['ssh.key-changed.why', 'ssh.key-changed.more'] },
    denied: { icon: 'key', terminal: true, look, more },
    'key-denied': { icon: 'key', terminal: true, look, more: ['ssh.key-denied.more', ...more] },
    'no-answer': { icon: 'silent', look: [['on', 'ssh.no-answer.on'], ['address', 'ssh.no-answer.address'], ['vpn', 'ssh.no-answer.vpn']], more: ['ssh.no-answer.more'] },
    refused: { icon: 'terminal', look: [['address', 'ssh.refused.port'], ['on', 'ssh.refused.mac'], ['server', 'ssh.refused.linux']], more: ['ssh.refused.more'] },
    'no-alias': { icon: 'search', look: [['vpn', 'ssh.no-alias.network'], ['address', 'ssh.no-alias.written']], more: ['ssh.no-alias.more'] },
    waiting: { icon: 'waiting', terminal: true, look: [['browser', 'ssh.waiting.page', 'ssh.waiting.page.do'], ['key', 'ssh.waiting.touch', 'ssh.waiting.touch.do'], ['vpn', 'ssh.waiting.nothing', 'ssh.waiting.nothing.do']], more: ['ssh.waiting.more'] },
    'no-ssh': { icon: 'terminal', look: [[null, windows ? 'ssh.no-ssh.install.windows' : 'ssh.no-ssh.install'], [null, 'ssh.no-ssh.restart']] },
    'bad-config': { icon: 'files', terminal: true, look: [['terminal', 'ssh.bad-config.says']] },
    'bad-key': { icon: 'key', terminal: true, look: [['files', 'ssh.bad-key.there'], ['security', 'ssh.bad-key.others'], ['key', 'ssh.bad-key.private']] },
    'not-supported': { icon: 'terminal', look: [['plug', 'ssh.not-supported.windows', 'ssh.not-supported.windows.do'], ['terminal', 'ssh.not-supported.unix', 'ssh.not-supported.unix.do']], more: ['ssh.not-supported.more'] },
    broken: { icon: 'network', look: [['network', 'ssh.broken.network'], ['cpu', 'ssh.broken.busy'], ['bug', 'ssh.broken.report']], more: ['ssh.broken.more'] },
    'no-windows': { icon: 'terminal', look: [['terminal', 'ssh.no-windows.interop'], ['files', 'ssh.no-windows.mount']] },
    'no-powershell': { icon: 'terminal', look: [['security', 'ssh.no-powershell.allowed']] },
    unclear: { icon: 'terminal', terminal: true, look: [['terminal', 'ssh.unclear.says']] }
  }
}

/** The same of a WSL of this Windows. One that rests has none. */
type WslTrouble = Exclude<WslProblem, Resting>
const WSL_PROBLEMS: Record<WslTrouble, Problem & { title: Key }> = {
  'wsl-gone': { title: 'wsl.gone', icon: 'search', text: ['wsl.gone.why'] },
  'wsl-forbidden': { title: 'wsl.forbidden', icon: 'lock', text: ['wsl.forbidden.why'] },
  'wsl-no-interop': { title: 'wsl.noPrograms', icon: 'plug', text: ['wsl.noPrograms.why'], look: [['files', 'wsl.noPrograms.file', 'wsl.noPrograms.file.do'], ['terminal', 'wsl.noPrograms.old', 'wsl.noPrograms.old.do']] },
  broken: { title: 'wsl.broken', icon: 'terminal', look: [['cpu', 'wsl.broken.busy'], ['bug', 'ssh.broken.report']] }
}

/** Why a host cannot be read over SSH. `to` is how it is connected to, null where that is not known: then nobody is sent
 *  to a terminal, because there is nothing to write in it. `windows`: this computer has it. */
export const problemSaid = (problem: SshProblem, to: SshTo | null, windows: boolean): Said => saidOf({ title: `ssh.${problem}`, ...problemsOn(windows)[problem] }, to, windows)

/** What is wrong with how a host is read, over SSH or as a WSL of this Windows; null when that is well, or it rests. */
function wrongWith(machine: MachineView, to: SshTo | null, windows: boolean): Said | null {
  const { ssh, wsl } = machine
  if (wsl?.problem) return restOf(machine) ? null : saidOf(WSL_PROBLEMS[wsl.problem as WslTrouble], null, windows)
  return ssh?.problem ? problemSaid(ssh.problem, to, windows) : null
}

function saidOf({ title, icon, terminal, text = [], look = [], more = [], warning }: Problem & { title: Key }, to: SshTo | null, windows: boolean): Said {
  return {
    ...PLAIN,
    icon,
    title: say(title),
    note: terminal && to ? say(windows ? 'ssh.try.windows' : 'ssh.try') : null,
    text: text.map((key) => say(key)),
    command: terminal && to ? commandOf(to) : null,
    missing: terminal && !to ? say('ssh.lost') : null,
    look: look.map(([icon, text, answer]) => ({ icon, text: say(text), answer: answer && say(answer) })),
    more: [...more.map((key) => say(key)), ...(terminal && windows ? [say('ssh.try.windows.more')] : [])],
    tone: warning ? 'red' : 'plain'
  }
}

const sizeOf = ({ cores, memory }: SshSize): Size => {
  const size = { cores: say('note.cores', { count: cores }), memory: memorySize(memory) }
  return { ...size, spoken: say('ssh.size', size) }
}

/** `test` is what came of a try, that it is still being tried, or that the worker did not say (`lost`). `machine` is
 *  the host, or null for one that is new (`isNew`) or has gone; and `chosen`, how it is connected to already, if it is.
 *  That it matches is not that it is the same: two can have as much of everything, so what is seen first is its
 *  hostname, and when that is another name the person is asked. */
export function testSaid(test: SshTest | 'trying' | 'lost', { to, machine, isNew, chosen, windows }: { to: SshTo; machine: MachineView | null; isNew: boolean; chosen: Called | null; windows: boolean }): Said {
  if (test === 'trying') return { ...PLAIN, icon: 'terminal', title: say('ssh.testing', { address: addressOf(to) }), note: isSameTo(to, chosen) ? null : say('ssh.testing.about') }
  if (test === 'lost') return { ...PLAIN, icon: 'warning', title: say('ssh.test.failed') }
  if (!test.ok) return problemSaid(test.problem, to, windows)
  const { same, known, name } = test
  const sure = isSure(same)
  const found = sizeOf(test.found)
  // With a doubt, one that was failing is not read again until the person says that it is the same one.
  const isRead = isSameTo(to, chosen) && (sure || !machine?.ssh?.problem)
  const save = say(isRead ? 'ssh.save.again' : !sure ? 'ssh.save.anyway' : isNew ? 'ssh.save.new' : 'ssh.save')
  if (!sure) {
    const both = [{ name: name ?? say('ssh.other.this'), size: found }, { name: say('host.inOrca', { name: machine?.name ?? chosenName(chosen ?? to) }), size: known && sizeOf(known) }]
    return { ...PLAIN, icon: 'warning', title: say(known ? 'ssh.other' : 'ssh.unsure'), both, save, anyway: true }
  }
  return {
    ...PLAIN,
    icon: 'check',
    title: name ?? say('ssh.answers'),
    spoken: name === null ? undefined : say('ssh.answers.name', { name }),
    aside: test.wsl ? say('host.tag.wsl.alone') : null,
    size: found,
    text: name === null ? [say('ssh.answers.nameless')] : isNew ? [] : asked(name, machine, chosen ?? to),
    tone: 'good',
    save
  }
}

/** Whether two names leave nothing to ask: they are the same, or one has no domain and is the other without its own. With
 *  two domains the person has to look twice: "db.prod" and "db.staging" are two computers. The worker goes by less
 *  (src/same-host.ts), because what it wants to know is whether one that it reads has another name than before. An
 *  address has no domain. */
function isAlike(one: string, other: string): boolean {
  const [short, long] = [one, other].map((name) => name.toLowerCase().replace(/\.$/, '')).sort((a, b) => a.length - b.length) as [string, string]
  return short === long || (!short.includes('.') && !/^[\d.]+$/.test(long) && long.startsWith(`${short}.`))
}

/** What the person is asked of a hostname, when it is another one than when the host was saved or, if that is not known,
 *  than its name in Orca. The one that the person gave it says nothing of which computer that is. Of a host that Orca
 *  does not have there is nothing but that and what it is connected to. */
function asked(name: string, machine: MachineView | null, to: Called): string[] {
  const was = machine?.ssh?.was
  if (was) return isAlike(name, was) ? [] : [say('ssh.answers.was', { was })]
  const names = machine && !machine.ssh?.only ? [machine.name] : [hostAndUser(to.alias).host, chosenName(to)]
  return names.some((one) => isAlike(name, one)) ? [] : [say('ssh.answers.called', { host: machine ? label(machine) : chosenName(to) })]
}

/** What is wrong with how a host is read from here now, and when it will be tried again; null when it
 *  is well. */
export function troubleOf(machine: MachineView, { now, windows, to = null }: { now: number; windows: boolean; to?: SshTo | null }): Said | null {
  const said = wrongWith(machine, to, windows)
  if (!said) return null
  const retryAt = machine.wsl?.retryAt ?? machine.ssh?.retryAt ?? null
  const wait = retryAt === null ? null : retryAt - now
  const next = wait === null ? null : wait < 1_000 ? say('ssh.next.now') : say('ssh.next', { time: lasting(wait) })
  return { ...said, next }
}

/** The same on the page of the host, which does not know how it is connected to: where that is missing, it leads to where
 *  it is known. `act`: what can be done with it there. A WSL that is not in Windows any more can only be taken out. */
export function troubleOnPage(machine: MachineView, at: { now: number; windows: boolean }): (Said & { act: 'retry' | 'remove' }) | null {
  const said = troubleOf(machine, at)
  if (!said) return null
  const act = machine.wsl?.problem === 'wsl-gone' ? 'remove' : 'retry'
  return { ...said, act, ...(said.missing !== null && { note: say('ssh.try.there'), missing: null, look: [], more: [] }) }
}

/** That a host has another hostname than when it was chosen. */
const renamed = ({ ssh, host }: MachineView): Said | null => (ssh?.was && host.hostname ? { ...PLAIN, icon: 'warning', title: say('ssh.was', { now: host.hostname }), text: [say('ssh.was.why', { was: ssh.was })] } : null)

/** What the person should know of a host that is read well: that it may be one that Orca has, or that
 *  its hostname is another one now. */
export function doubtOf(machine: MachineView, machines: readonly MachineView[]): (Said & { act: 'join' | 'check' }) | null {
  const like = machines.find(({ id }) => id === likeOf(machine))
  // It is its name in Orca that is like that of this one.
  if (like) return { ...PLAIN, icon: 'host', title: say('ssh.like', { host: label(like) }), text: [say('ssh.like.why', { host: like.name })], act: 'join' }
  const said = renamed(machine)
  return said && { ...said, act: 'check' }
}

/** How a host is read now, which its sheet says before anything else, and what can be done with it:
 *  testing it `again` when there is something to look at, changing how it connects, and removing it, in
 *  words. Null for one that was not chosen, unless it has gone. `machine` is null when it is not there,
 *  because Orca does not have it any more or has not said yet which it has (`listed`). `to` is null too while it is
 *  being asked for (`asking`). */
export function nowOf(machine: MachineView | null, { listed, asking, ...at }: { now: number; windows: boolean; to: SshTo | null; asking: boolean; listed: boolean }): Said & { again: boolean; change: boolean; remove: string | null } | null {
  const gone = !machine && listed
  const kept = machine?.ssh !== undefined || at.to !== null
  if (!kept && !gone) return null
  const wrong = machine && (troubleOf(machine, at) ?? renamed(machine))
  const well = machine !== null && isReadOver(machine)
  const how = gone ? 'ssh.how.gone' : well ? 'ssh.now' : machine ? 'ssh.how.connecting' : 'ssh.how.ssh'
  return {
    ...(wrong ?? { ...PLAIN, icon: well ? 'check' : gone ? 'warning' : 'terminal', title: say(how), text: gone && kept ? [say('ssh.now.gone')] : [] }),
    ...(asking && wrong?.missing && { missing: '' }),
    again: wrong !== null,
    change: machine !== null,
    remove: kept ? say(gone || machine?.ssh?.only ? 'ssh.remove.only' : 'ssh.remove') : null
  }
}

/** What is wrong with how a host is read from here, in a few words. */
export const troubleTitle = (machine: MachineView): string | null => wrongReading(machine)?.text ?? null

/** The same in a sentence, for whoever points at how it is. */
export function troubleStory(machine: MachineView): string | null {
  const problem = troubleTitle(machine)
  return problem && say(machine.online ? 'story.ssh.less' : 'story.ssh', { problem })
}
