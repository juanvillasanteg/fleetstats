// The room on each disk, and what is read and written on all of them.
import type { DiskReading, VolumeReading } from '../../../../src/model.ts'
import { diskSize, inWords, percent, speed, speedFull, split, traffic } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { label, parentOf, seriesOf } from '../fleet.ts'
import { toldOf, totalOf } from '../history.ts'
import { chartOf, graph, note, oldNote, sentences, some, table, type Block, type PartView, type Tube } from '../view.ts'

/** Traffic from here up is told, bytes per second. */
const BUSY = 1e7

const fullness = ({ usedBytes, totalBytes }: { usedBytes: number; totalBytes: number }): number => (usedBytes / totalBytes) * 100

/** The other disks: those with the main one's figures are it under another name. */
const othersOf = ({ volumes = [] }: DiskReading): VolumeReading[] => volumes.filter((volume) => !volume.main && volume.totalBytes > 0)

/** Every disk by its name, or the only figure there is. */
function volumesOf({ volumes, totalBytes, usedBytes }: DiskReading): VolumeReading[] {
  if (volumes?.length) return volumes
  return totalBytes && usedBytes !== null ? [{ name: say('part.disk'), totalBytes, usedBytes, main: true }] : []
}

function sayDisk({ readBytesPerSec: read, writeBytesPerSec: written, spaceAgeMs }: DiskReading, others: readonly VolumeReading[]): string {
  let moving: string | null = null
  if (read !== null && written !== null) moving = read + written >= BUSY ? say('say.disk.busy', { read: speedFull(read), write: speedFull(written) }) : say('say.disk.quiet', { speed: speedFull(read + written) })
  const fullest = Math.max(0, ...others.map(fullness))
  return sentences(moving, others.length > 0 && say('say.disk.more', { count: others.length, full: percent(fullest) }), oldNote(spaceAgeMs))
}

const tubeOf = (volume: VolumeReading): Tube => ({ name: volume.name, full: fullness(volume), value: say('note.free', { size: diskSize(volume.totalBytes - volume.usedBytes) }) })

export const disk: PartView = {
  tone: 'rest',
  name: () => say('part.disk'),
  has: ({ machine }) => Boolean(machine.system?.disk) || seriesOf(machine, 'dr') !== null,

  card({ machine, guest }) {
    const disk = machine.system?.disk
    if (!disk) return { figure: null, note: '', say: say('say.notNow'), blocks: [] }
    const { totalBytes: total, usedBytes: used } = disk
    const words = sayDisk(disk, guest ? [] : othersOf(disk))
    // Its traffic is read more often than its room.
    if (!total || used === null) return { figure: null, note: '', say: words, blocks: [] }
    // A WSL's disk is a file on its computer's: how much room it has says nothing.
    if (guest) return { figure: split(diskSize(used)), note: say('note.usedRoom'), say: words, blocks: [] }
    const full = fullness({ usedBytes: used, totalBytes: total })
    return { figure: split(diskSize(total - used)), note: say('note.freeRoom'), say: words, blocks: [{ kind: 'fill', full, left: say('note.fullness', { value: percent(full) }), right: diskSize(total), red: false, flip: false }] }
  },

  panel(host) {
    const { machine, fleet, guest } = host
    const disk = machine.system?.disk
    const told = toldOf(seriesOf(machine, 'dr'), fleet.period, fleet.now)
    const time = told ? inWords(told.ms) : ''
    const axis = (value: number): string => (value ? say('unit.perSecond', { value: speed(value) }) : '0')
    const flow = (name: 'dr' | 'dw', title: string, now: number | null | undefined): Block[] => graph(chartOf(host, name, { title, show: speedFull, axis, least: 1e5, now }))
    const moved = (name: 'dr' | 'dw'): string | null => told && some(seriesOf(machine, name), (series) => traffic(totalOf(series, told.ms, fleet.now)))
    const parent = guest ? parentOf(machine, fleet.machines) : null
    const volumes = disk ? volumesOf(disk) : []
    return {
      say: disk ? sayDisk(disk, guest ? [] : othersOf(disk)) : say('say.notNow'),
      blocks: [
        ...flow('dr', say('block.read'), disk?.readBytesPerSec),
        ...flow('dw', say('block.written'), disk?.writeBytesPerSec),
        ...(volumes.length && !guest ? [{ kind: 'tubes', title: say('block.room'), note: '', tubes: volumes.map(tubeOf) } as const] : []),
        table([
          ...volumes.map((volume) => [volume.name, say('reading.usedOf', { used: diskSize(volume.usedBytes), total: diskSize(volume.totalBytes) })] as const),
          [say('reading.readIn', { time }), moved('dr')],
          [say('reading.writtenIn', { time }), moved('dw')]
        ]),
        ...(parent ? [note(say('about.wslDisk', { host: label(parent) }))] : [])
      ]
    }
  }
}
