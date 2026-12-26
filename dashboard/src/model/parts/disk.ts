// The room on each disk, and what is read and written on all of them.
import type { DiskReading, VolumeReading } from '../../../../src/model.ts'
import { diskSize, percent, split } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { label, parentOf, seriesOf } from '../fleet.ts'
import { chartOf, noteOf, notNow, oldOf, pairGraph, pairOf, table, type Block, type Host, type Note, type Pair, type PartView, type Row, type Tube } from '../view.ts'
import { RATE } from './network.ts'

const fullness = ({ usedBytes, totalBytes }: { usedBytes: number; totalBytes: number }): number => (usedBytes / totalBytes) * 100

/** Every disk by its name, or the only figure there is. */
function volumesOf({ volumes, totalBytes, usedBytes }: DiskReading): VolumeReading[] {
  if (volumes?.length) return volumes
  return totalBytes && usedBytes !== null ? [{ name: say('part.disk'), totalBytes, usedBytes, main: true }] : []
}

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
const NEARLY_FULL = 90
/** The fullest of the others, if there is hardly any room on it. */
function fullestOf({ volumes = [] }: DiskReading): Row | null {
  const [fullest] = volumes.filter((volume) => !volume.main && volume.totalBytes > 0 && fullness(volume) >= NEARLY_FULL).sort((a, b) => fullness(b) - fullness(a))
  return fullest ? { name: fullest.name, value: say('note.fullness', { value: percent(fullness(fullest)) }) } : null
}

const tubeOf = (volume: VolumeReading): Tube => ({ name: volume.name, full: fullness(volume), value: say('note.freeOf', { free: diskSize(volume.totalBytes - volume.usedBytes), total: diskSize(volume.totalBytes) }) })

export const disk: PartView = {
  name: () => say('part.disk'),
  has: ({ machine }) => Boolean(machine.system?.disk) || seriesOf(machine, 'dr') !== null,

  card(host) {
    const { machine, guest } = host
    const disk = machine.system?.disk
    const { totalBytes: total, usedBytes: used } = disk ?? { totalBytes: null, usedBytes: null }
    const moves = (height?: number): Block[] => pairGraph(flow(host), { height, under: 'now' })
    // Its traffic is read more often than its room.
    if (!total || used === null) return { figure: null, note: disk ? noteOf(say('note.noRoom')) : notNow(), blocks: moves() }
    const old = oldOf(disk?.spaceAgeMs)
    // A WSL's disk is a file on its computer's: how much room it has says nothing.
    if (guest) return { figure: split(diskSize(used)), note: noteOf([say('note.usedRoom'), virtual(host)], old), blocks: moves() }
    const full = fullness({ usedBytes: used, totalBytes: total })
    return {
      figure: split(diskSize(total - used)),
      note: noteOf(say('note.freeRoom'), old),
      blocks: [{ kind: 'fill', full, left: say('note.fullness', { value: percent(full) }), right: diskSize(total), also: fullestOf(disk!) }, ...moves(34)]
    }
  },

  panel(host) {
    const { machine, guest } = host
    const disk = machine.system?.disk
    const volumes = disk ? volumesOf(disk) : []
    const title: Note = noteOf([say('block.disks'), guest ? virtual(host) : ''])
    const blocks: Block[] = [
      ...pairGraph(flow(host), { height: 150 }),
      ...(volumes.length && !guest ? [{ kind: 'tubes', title, note: noteOf(oldOf(disk?.spaceAgeMs)), tubes: volumes.map(tubeOf) } as const] : []),
      ...(guest ? table(volumes.map((volume) => [volume.name, say('note.used', { size: diskSize(volume.usedBytes) })]), title) : [])
    ]
    return blocks.length ? { blocks } : null
  }
}

function virtual({ machine, fleet }: Host): string {
  const parent = parentOf(machine, fleet.machines)
  return parent ? say('why.wslDisk', { host: label(parent) }) : ''
}
