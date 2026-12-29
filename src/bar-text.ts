// What the status bar item says of the hosts that the person has chosen for it. The item (src/status-bar.ts) and its
// sample in the settings of the panel are both written here, so the sample is what comes. No words of any language are
// here: these need them all, and the panel does not.
//
// Orca takes so many units of text and no more (TEXT_MAX). Figures are never cut. Names are, as much as it takes: in the
// middle, because what tells a host from another is often at the end, and never within what is seen as one character. Two
// are never the same once cut.
import { label, type Named } from './host-label.ts'
import type { BarHost } from './status-bar-shows.ts'

/** What Orca takes. When it is longer it refuses the whole update, and the item goes on saying what it said before.
 *  It counts UTF-16 units, as `length` does. */
export const TEXT_MAX = 64
/** Between hosts, here and in the tooltip. */
export const BETWEEN = ' | '
/** The status bar has more than this in it, so a name is no longer even where there is room. */
export const BAR_NAME_MAX = 22

/** A name without its domain, and with it. */
export type BarName = { short: string; whole: string }
export type InBar = {
  /** Null for this computer, unless the person has given it one for the bar. */
  name: BarName | null
  /** Its figures, or a word in their place. */
  says: string
  /** Whether its GPU is one of them when it is known. */
  gpu: boolean
}

/** A name of the network without its domain. An address has none, and is as it was. */
export const withoutDomain = (name: string): string => name.replace(/^((?:[^@\s]+@)?[A-Za-z0-9][A-Za-z0-9_-]*)(?:\.[A-Za-z0-9_-]+)*\.(?=[^.:]*[A-Za-z])[A-Za-z0-9_-]+(:\d+)?$/, '$1$2')

/** What a host goes by in the bar: `given`, the name that the person gave it only for that, the one it has in the panel or,
 *  for this computer, none. */
export function barNameOf(machine: Named, given = ''): BarName | null {
  if (given) return { short: given, whole: given }
  if (machine.kind === 'local') return null
  const whole = label(machine)
  return { whole, short: machine.called === undefined ? withoutDomain(whole) : whole }
}

/** The same where each has to have one: this computer too. */
export const barNameIn = (machine: Named & { id: string }, chosen: readonly BarHost[]): string => barNameOf(machine, chosen.find(({ id }) => id === machine.id)?.name)?.short ?? label(machine)

/** Figures as one text, without those that are not known. */
export const joined = (figures: readonly (string | null | undefined | false)[]): string => figures.filter(Boolean).join(' · ')
export const gpuText = (percent: string): string => `GPU ${percent}`

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** As many of these as fit in `room`, from the first one on. */
function within(all: readonly string[], room: number): string[] {
  let taken = 0
  const past = all.findIndex((one) => (taken += one.length) > room)
  return past < 0 ? [...all] : all.slice(0, past)
}

/** A name in `max` units, cut in the middle or `further` on. */
export function cutName(name: string, max: number, further = 0): string {
  if (name.length <= max) return name
  const all = [...characters.segment(name)].map(({ segment }) => segment)
  const head = within(all, Math.min(max - 1, Math.ceil((max - 1) / 2) + further)).join('')
  const tail = within(all.reverse(), max - 1 - head.length).reverse().join('')
  return `${head.trimEnd()}…${tail.trimStart()}`
}

/** What `write` makes of the name of a host, cut for all of it to fit. */
export const withName = (name: string, write: (name: string) => string): string => write(cutName(name, Math.min(BAR_NAME_MAX, TEXT_MAX - write('').length)))

/** Where else to cut two names that come to the same: the nearest to the middle first. */
const FURTHER = Array.from({ length: 2 * BAR_NAME_MAX }, (_, i) => (i % 2 ? (i + 1) / 2 : -i / 2))

/** How much of `room` is for each name: half, and what the other does not need. */
const roomsOf = (names: readonly string[], room: number): number[] =>
  names.map((_, i) => Math.min(BAR_NAME_MAX, names.length === 1 ? room : Math.max(Math.floor(room / 2), room - names[1 - i]!.length)))

/** The names of one host, or of two, cut to be in `room` together. */
function fitted(names: readonly BarName[], room: number): string[] {
  const all = (['short', 'whole'] as const).map((which) => names.map((name) => name[which]))
  for (const some of all) {
    const rooms = roomsOf(some, room)
    for (const further of FURTHER) {
      const cut = some.map((name, i) => cutName(name, rooms[i]!, further))
      if (new Set(cut).size === cut.length) return cut
    }
  }
  // They have the same name, or what tells them apart is too deep in it: by their place, then.
  const left = Math.min(BAR_NAME_MAX, Math.floor(room / 2)) - ' #1'.length
  return names.map(({ short }, i) => `${left > 1 ? `${cutName(short, left)} ` : ''}#${i + 1}`)
}

/** The room of the figures as they usually are, for a name not to change with each reading. A CPU or a memory that is at
 *  100% is over its limit, which takes the place of all this. A GPU has no limit. */
const usualOf = (gpu: boolean): number => joined(['99%', '99%', gpu && gpuText('100%')]).length

/** Scripts that are written from right to left. */
const FROM_THE_RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u
/** Figures right after a name in one of those would be drawn in the other order, the memory in the place of the CPU, and
 *  Orca takes out the marks that are for that. A word between them does the same. */
const led = ({ name, says }: InBar): string => (name && FROM_THE_RIGHT.test(name.whole) && /^[~\d]/.test(says) ? `CPU ${says}` : says)

/** What the item says of each host, of one or of two: with BETWEEN them, it is its text. */
export function barParts(hosts: readonly InBar[]): string[] {
  const said = hosts.map(led)
  const names = hosts.flatMap(({ name }) => name ?? [])
  const taken = hosts.reduce((sum, { says, gpu }, i) => sum + said[i]!.length + Math.max(0, usualOf(gpu) - says.length), BETWEEN.length * (hosts.length - 1) + names.length)
  const cut = names.length ? fitted(names, TEXT_MAX - taken) : []
  return hosts.map(({ name }, i) => (name ? `${cut.shift()} ${said[i]}` : said[i]!))
}
