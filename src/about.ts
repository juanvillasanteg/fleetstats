// What a computer is: its system, its model and its memory, which do not change while it is on. The
// readers of each system (src/win-about.ts, src/linux-about.ts, src/mac-about.ts) say where it comes
// from. Here is what they share: what of it is worth telling, and reading it once.
//
// Makers fill in what a computer says of itself by hand, and many do not: "To be filled by O.E.M.",
// "System Product Name", a row of zeros. What says nothing is left out, and never passed on.
//
// Never read, by any of them: a serial number, the computer's UUID, or anything of its person. Where a
// file or a program gives those beside what is wanted, only that is asked for.
import { clipText } from './bounds.ts'
import { createRunBounded, type ExecFile } from './mac-memory.ts'
import type { About, MemoryKind, MemoryKit } from './model.ts'
import { oneLineName } from './processes.ts'

/** The longest of each that is kept, here and from another machine's beacon. */
export const ABOUT_MAX = { system: 64, model: 96, type: 16, maker: 32, part: 32, kinds: 8, slots: 128 } as const

/** What is written where there is nothing to say. */
const FILLERS = [
  /^(?:to be filled|default string|unknown|undefined|unspecified|not? (?:specified|available|applicable|provided|present|populated|dimm|module)|<?out of spec|\[?<?bad index)/i,
  /^(?:default|invalid|empty|other|none|null|n\/?a|oem|o\.e\.m\.?)$/i,
  /^(?:system|base ?board|board|product|chassis|module|part|array\d*[ _]?part)[ _-]?(?:product[ _-]?)?(?:manufacturer|name|version|part ?number|num(?:ber)?|serial)[\s\d]*$/i,
  /^(?:manufacturer|all series|super ?server|type1productconfigid|x\.x)[\s\d]*$/i,
  // Nothing but signs, zeros or one letter over and over; a count from one up.
  /^(?:0x|[^\p{L}1-9])*$/iu,
  /^(\w)\1{3,}$/,
  /^0?1234567\d*$/
]

/** Text a computer says of itself, in one line and of at most `max` letters; null when it says nothing. */
export function saidOf(text: unknown, max: number): string | null {
  // As much as is looked at: what comes from elsewhere can be of any length.
  const said = typeof text === 'string' ? oneLineName(text.slice(0, 512), max).replace(/\s+/g, ' ').trim() : ''
  return FILLERS.some((filler) => filler.test(said)) ? null : said
}

/** Makers that people know by another name than the one they sign with. */
const KNOWN_AS: readonly (readonly [RegExp, string])[] = [
  [/^asustek/i, 'ASUS'],
  [/^micro-?star/i, 'MSI'],
  [/^hewlett[ -]packard/i, 'HP'],
  [/^lenovo$/i, 'Lenovo'],
  [/^g[ .]?skill/i, 'G.Skill'],
  [/^hynix/i, 'SK hynix']
]
const COMPANY = /(?:[\s,]+(?:inc|corp|corporation|co|company|ltd|limited|gmbh|llc|international|intl|technology|technologies|electronics|semiconductor|computers?)\.?)+[.,]*$/i

/** Who made something, without what makes a name a company's; null for a filler, or for a number in the
 *  place of the name ("80CE000080CE"). */
export function makerOf(text: unknown): string | null {
  const signed = saidOf(text, 64)
  if (signed === null || /^(?=.*\d)(?:0x)?[\da-f]{4,}$/i.test(signed)) return null
  const name = signed.replace(COMPANY, '')
  const known = KNOWN_AS.find(([sign]) => sign.test(name))
  return known ? known[1] : clipText(name, ABOUT_MAX.maker).trim()
}

/** What the firmware of a PC says of it (SMBIOS), as it says it. */
export type Firmware = { maker?: unknown; product?: unknown; version?: unknown; boardMaker?: unknown; board?: unknown; /** The kind of case it is in, by SMBIOS's number. */ enclosure?: unknown }

/** Desktops and towers, which are what is built from parts. */
const DESKTOPS: ReadonlySet<number> = new Set([3, 4, 5, 6, 7])

const same = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** A maker and what it made, once: many models begin with the name. */
const withMaker = (maker: string | null, name: string): string => clipText(maker === null || same(name).includes(same(maker)) ? name : `${maker} ${name}`, ABOUT_MAX.model).trim()

/**
 * Which computer it is, or else which board it has. One built from parts gives a filler as its model or,
 * on many boards, the board's own name or its number ("MS-7D75"): neither is a computer anybody sells.
 * Microsoft's virtual machines and its Surfaces are called the same as their boards, and are no such thing.
 */
export function modelOf({ maker, product, version, boardMaker, board, enclosure }: Firmware): Pick<About, 'model' | 'board'> {
  const by = makerOf(maker)
  // Lenovo has a number where the others have the name, and the name in the version.
  const model = (by === 'Lenovo' && saidOf(version, ABOUT_MAX.model)) || saidOf(product, ABOUT_MAX.model)
  const onBoard = saidOf(board, ABOUT_MAX.model)
  const isBoards = model !== null && onBoard !== null && by !== 'Microsoft' && DESKTOPS.has(Number(enclosure)) && same(onBoard).includes(same(model))
  // One that only says who made it says no more than nothing.
  if (model !== null && !isBoards && same(model) !== same(by ?? '')) return { model: withMaker(by, model) }
  return onBoard === null ? {} : { model: withMaker(makerOf(boardMaker) ?? by, onBoard), board: true }
}

/** One module as its computer tells of it, whichever system that has. */
export type Module = {
  /** Its place among all there are, the ones with nothing in them too; null when that is not known. */
  place: number | null
  bytes: number
  type: string | null
  /** The most it can run at, and what it runs at. */
  rated: number | null
  running: number | null
  maker: unknown
  part: unknown
  fixed: boolean
}

/** Whether a module cannot be taken out, by its type or by where it says it is: what is made for phones and
 *  thin laptops (LPDDR) is soldered, but for a few that come on a board of their own. */
export const isBuiltIn = (type: string | null, where: unknown): boolean => type?.startsWith('LP') === true || (typeof where === 'string' && /\bon.?board\b|\bmotherboard\b|\bsystem board\b/i.test(where.slice(0, 256)))

/** What memory that can be bought is called. */
const TYPE = /^(?:(?:LP)?DDR\d?X?|HBM\d?E?)$/
export const memoryTypeOf = (value: unknown): string | null => (typeof value === 'string' && TYPE.test(value) ? value : null)
export const plausibleSpeed = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 50_000 ? value : null)

/** The least that each type runs at, by its standard. What is made for phones (LPDDR) slows down by itself,
 *  and has none. */
const LEAST: Readonly<Record<string, number>> = { DDR: 200, DDR2: 400, DDR3: 800, DDR4: 1_600, DDR5: 3_200 }

/** What a module runs at, and the most it can if that is more, or if only that is known. Older firmware
 *  gives its clock, which is half of its transfers. That is known only of what is less than its type can run
 *  at: half of the most is also what many do run at, until somebody sets them up. */
function speedsOf({ type, rated, running }: Module): Pick<MemoryKind, 'speed' | 'top'> {
  const [most, now] = [rated, running].map((said) => {
    const speed = plausibleSpeed(said)
    return speed !== null && speed < (LEAST[type ?? ''] ?? 0) ? speed * 2 : speed
  }) as [number | null, number | null]
  if (now === null) return most === null ? {} : { top: most }
  // The half of an odd one has been rounded.
  if (most !== null && Math.abs(most - now) <= 4) return { speed: most }
  return most === null || most < now ? { speed: now } : { speed: now, top: most }
}

/**
 * The memory of a computer from its modules and how many places there are for them (`places`), the ones of
 * what is built in too; null when they say nothing that is worth telling. The "modules" of a virtual machine
 * are none: some have no more than a size, and VMware's a maker and a part too, but no type that is sold.
 */
export function kitOf(places: number | null, modules: readonly Module[]): MemoryKit | null {
  const there = modules.filter(({ bytes }) => Number.isSafeInteger(bytes) && bytes > 0)
  if (there.length === 0 || there.length > ABOUT_MAX.slots || there.some(({ type }) => type === 'DRAM' || type === 'RAM')) return null
  const fixed = there.filter((module) => module.fixed)
  const loose = there.filter((module) => !module.fixed)
  const total = places !== null && places >= there.length && places <= ABOUT_MAX.slots ? places : null
  const known = total !== null && loose.every(({ place }) => place !== null && place >= 0 && place < total) && new Set(there.map(({ place }) => place)).size === there.length
  /** Its place among those where a module can be put. */
  const slotOf = (module: Module, i: number): number => (known ? module.place! - fixed.filter(({ place }) => place! < module.place!).length : i)
  const kinds = new Map<string, MemoryKind>()
  const add = (module: Module, at: number): void => {
    const maker = makerOf(module.maker)
    const part = saidOf(module.part, ABOUT_MAX.part)
    const type = memoryTypeOf(module.type)
    const kind = { bytes: module.bytes, ...(type && { type }), ...speedsOf(module), ...(maker && { maker }), ...(part && { part }), ...(module.fixed && { fixed: true as const }) }
    const key = JSON.stringify(kind)
    const before = kinds.get(key)
    if (before) before.at.push(at)
    else kinds.set(key, { at: [at], ...kind })
  }
  loose.map((module, i) => [module, slotOf(module, i)] as const).sort(([, a], [, b]) => a - b).forEach(([module, at]) => add(module, at))
  fixed.forEach(add)
  const all = [...kinds.values()]
  if (all.length > ABOUT_MAX.kinds || !all.some(({ type, part }) => type ?? part)) return null
  return { slots: total === null ? (loose.length === 0 ? 0 : null) : total - fixed.length, kinds: all }
}

/** The bounded runner of whichever of these readers there is, apart from the other readers'. */
export const aboutRunBounded: ExecFile = createRunBounded()

/** What one try gave, and whether that was all: a part that could not be read may be the next time. */
export type Read = { about: About; whole: boolean }

/** What is said of `word` where an answer has to be short: in pieces, each `<word> <how many> <base64>`, asked for by its
 *  number. Null when one of them does not come: what fails there gives the question back, and no number is that of how
 *  many there are. */
export async function inPieces<Word extends string>(word: Word, ask: (question: `${Word} ${number}`) => Promise<string | null>): Promise<string | null> {
  let text = ''
  for (let i = 0, count = 1; i < count; i += 1) {
    const [said, many = '', piece = ''] = ((await ask(`${word} ${i}`)) ?? '').replace(/\r$/, '').split(' ')
    if (said !== word || !/^[1-9]\d?$/.test(many) || !/^[\w+/=]{0,512}$/.test(piece) || (i > 0 && Number(many) !== count)) return null
    count = Number(many)
    text += piece
  }
  return Buffer.from(text, 'base64').toString('utf8')
}

/** How long after a try that did not give all the next one is. After those there are no more. */
export const ABOUT_RETRY_MS = [60_000, 10 * 60_000] as const

/** A reader of what a computer is. With `tell` it says what it has before the rest, which may take seconds. */
type ReadAbout = (tell: (about: About) => void) => Promise<Read | null>

/**
 * Reads what a computer is, once. `look` goes with every reading of the rest, once that is over, and
 * nothing waits for it: it starts what is due, and `value` has it when it comes. What has been read stays
 * if a later try gives less.
 */
export class AboutReader {
  value: About | null = null
  private readonly read: ReadAbout
  private readonly mono: () => number
  private tries = 0
  private due = Number.NEGATIVE_INFINITY

  constructor(read: ReadAbout, mono: () => number = () => performance.now()) {
    this.read = read
    this.mono = mono
  }

  look(): void {
    if (this.mono() < this.due) return
    // Until it is known what came of this one.
    this.due = Number.POSITIVE_INFINITY
    const wait = ABOUT_RETRY_MS[this.tries++]
    const tell = (about: About): void => {
      if (Object.keys(about).length > 0) this.value = { ...this.value, ...about }
    }
    void this.read(tell).catch(() => null).then((got) => {
      if (got) tell(got.about)
      if (!got?.whole && wait !== undefined) this.due = this.mono() + wait
    })
  }
}
