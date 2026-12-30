// The room on each disk, and what is read and written on all of them.
import { disksOf, fullnessOf, lowOf, type Disk } from '../../../../src/disk-room.ts'
import { diskSize, longestTo, percent, split } from '../../text/figures.ts'
import { figure, say } from '../../text/index.ts'
import { label, parentOf, seriesOf } from '../fleet.ts'
import { chartOf, noteOf, notNow, oldOf, pairGraph, pairOf, table, type Block, type Figure, type Host, type Note, type Pair, type PartView, type Tube } from '../view.ts'
import { RATE } from './network.ts'

const nameOf = ({ name }: Disk): string => name ?? say('part.disk')

function flow(host: Host): Pair | null {
  const disk = host.machine.system?.disk
  const read = chartOf(host, 'dr', { ...RATE, title: say('block.read'), now: disk?.readBytesPerSec ?? null })
  const written = chartOf(host, 'dw', { ...RATE, title: say('block.written'), now: disk?.writeBytesPerSec ?? null })
  return pairOf('disk', [read, written], [{ tone: 'disk', mark: say('mark.read') }, { tone: 'disk', mark: say('mark.written') }], {
    title: say('block.activity'),
    note: noteOf(oldOf(disk?.ioAgeMs))
  })
}

/** Another disk this full, in %, is said on the card too, which is only of the one the host runs from. */
const TOLD_FROM = 90
/** Which of the others: the one with the least room of those that are nearly full or, with none, the fullest. That one
 *  has much room still, or is always full (src/disk-room.ts). */
function otherOf(disks: readonly Disk[]): Disk | null {
  const others = disks.filter(({ isMain }) => !isMain)
  return lowOf(others)[0] ?? others.filter((disk) => fullnessOf(disk) >= TOLD_FROM).sort((a, b) => fullnessOf(b) - fullnessOf(a))[0] ?? null
}

const tubeOf = (disk: Disk): Tube => ({ name: nameOf(disk), full: fullnessOf(disk), value: say('note.freeOf', { free: diskSize(disk.free), total: diskSize(disk.total) }), red: disk.low })

const roomOf = (bytes: number): Figure => ({ ...split(diskSize(bytes)), most: figure(longestTo()) })

export const disk: PartView = {
  name: () => say('part.disk'),
  has: ({ machine }) => Boolean(machine.system?.disk) || seriesOf(machine, 'dr') !== null,

  card(host) {
    const { machine } = host
    const disk = machine.system?.disk
    const disks = disksOf(machine)
    const own = disk?.totalBytes && disk.usedBytes !== null ? disks[0] : null
    const moves = (height?: number): Block[] => pairGraph(flow(host), { height, under: 'now' })
    const other = otherOf(disks)
    // Its traffic is read more often than its room. Another disk can have been read, and be nearly full.
    if (!own) return { figure: null, note: disk ? noteOf(say('note.noRoom')) : notNow(), blocks: [...(other?.low ? [{ kind: 'tubes' as const, tubes: [tubeOf(other)] }] : []), ...moves()] }
    const old = oldOf(disk?.spaceAgeMs)
    // A WSL's disk is a file on its computer's: how much room it has says nothing, until there is hardly any.
    const file = asFile(host)
    if (file && !own.low) return { figure: roomOf(own.total - own.free), note: noteOf([say('note.usedRoom'), file], old), blocks: moves() }
    const full = fullnessOf(own)
    const also = other && { name: nameOf(other), value: say('note.free', { size: diskSize(other.free) }), red: other.low }
    return {
      figure: { ...roomOf(own.free), red: own.low },
      note: noteOf([say('note.freeRoom'), file], old),
      blocks: [{ kind: 'fill', full, left: say('note.fullness', { value: percent(full) }), right: diskSize(own.total), also, red: own.low }, ...moves(34)]
    }
  },

  panel(host) {
    const { machine } = host
    const disks = disksOf(machine)
    const file = asFile(host)
    const title: Note = noteOf([say('block.disks'), file])
    const isUsed = file !== '' && !disks.some(({ low }) => low)
    const blocks: Block[] = [
      ...pairGraph(flow(host), { height: 150 }),
      ...(disks.length && !isUsed ? [{ kind: 'tubes' as const, title, note: noteOf(oldOf(machine.system?.disk?.spaceAgeMs)), tubes: disks.map(tubeOf) }] : []),
      ...(isUsed ? table(disks.map((disk) => [nameOf(disk), say('note.used', { size: diskSize(disk.total - disk.free) })]), title) : [])
    ]
    return blocks.length ? { blocks } : null
  }
}

/** What there is to know of the disk of a WSL whose Windows is there, a file on one of that; nothing of any other. */
function asFile({ machine, fleet }: Host): string {
  const parent = parentOf(machine, fleet.machines)
  return parent ? say('why.wslDisk', { host: label(parent) }) : ''
}
