// The local addresses of this computer, and of the hosts read over SSH. They are private, and are kept by
// nobody: they are not in a sample, a machine's state or anything else that is passed around, only in the
// answer to the panel that asks for them (`fleet.addresses` in src/monitor.ts), while it shows them. So
// they are always those of now, whichever Wi-Fi or cable that is, and cost nothing the rest of the time.
//
// They never go in the log, which paired computers read, nor in a message, an error or an alert. A paired
// host is not asked: there would be no other way for it to answer than its log. test/addresses.test.ts
// looks for them everywhere else.
//
// Only IPv4: an IPv6 address can have the adapter's own (MAC) inside it.
//
// Cost, every ten seconds while they are on screen: `os.networkInterfaces()` starts nothing, and takes 1 ms in
// WSL and 5 on Windows 11, with a Ryzen 7. It gives the MAC address of each adapter too, which is left there
// and then: only a name and addresses come out of ownAdapters. Over SSH it is one `ip` on Linux and one
// `scutil` on a Mac, which do not say it.
import os from 'node:os'
import type { Adapter } from './model.ts'
import { interfaceLabel } from './mac-system.ts'
import { oneLineName } from './processes.ts'

/** How many are told of, and how many addresses of each. */
const MAX_ADAPTERS = 12
const MAX_EACH = 4
const NAME_MAX = 48
/** More adapters than any computer has. */
const MOST_READ = 256

/** One that a computer gives itself when nobody has given it any leads nowhere, nor does its own loop. */
const isUseful = (address: string): boolean => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(address) && address.split('.').every((part) => Number(part) <= 255) && !/^(?:127|0|169\.254)\./.test(address)
/** Those that lead nowhere either: the loop, which WSL gives another address, and what containers make for
 *  themselves, by the dozen, and call by a number at random. */
const isPassing = (name: string): boolean => /^(?:lo\d?$|veth|cali|cni|br-[\da-f]{12}$)/.test(name)

/** The adapters that have an address, each once, from pairs of a name and one of its addresses. */
function adaptersOf(pairs: Iterable<readonly [name: string, address: string]>): Adapter[] {
  const all = new Map<string, string[]>()
  for (const [called, address] of pairs) {
    // On Linux a second address can have a label, which Node takes for a name: "eth0:1".
    const name = called.replace(/:.*$/, '')
    if (!isUseful(address) || isPassing(name)) continue
    const own = all.get(name) ?? []
    if (own.length < MAX_EACH && !own.includes(address) && (own.length > 0 || all.size < MOST_READ)) all.set(name, [...own, address])
  }
  return [...all].map(([name, addresses]) => ({ name, addresses }))
}

/** This computer's. */
export function ownAdapters(interfaces: typeof os.networkInterfaces = os.networkInterfaces): Adapter[] {
  try {
    return adaptersOf(Object.entries(interfaces()).flatMap(([name, all = []]) => all.flatMap(({ family, internal, address }) => (family === 'IPv4' && !internal ? [[name, address] as const] : []))))
  } catch {
    return []
  }
}

/** Those in `ip -o -4 addr`, `2: eth0    inet 192.0.2.7/24 brd …`, that are up. It has the others too: a
 *  cable that is not plugged in keeps its address, and so does what Docker leaves behind. How each one is
 *  comes beside it, `=/sys/class/net/eth0/operstate<tab>up`. Node, which this computer's come from, gives
 *  only the ones in these two states. */
export function parseIpAddr(text: string): Adapter[] {
  const states = new Map([...text.matchAll(/\/([^/\s]{1,64})\/operstate\t(\w{1,20})$/gm)].map((found) => [found[1]!, found[2]!]))
  const isUp = (name: string): boolean => ['up', 'unknown'].includes(states.get(name) ?? 'unknown')
  return adaptersOf([...text.matchAll(/^\d{1,9}: ([^\s@]{1,64})(?:@\S{1,64})? {1,16}inet ([\d.]{7,15})[/ ]/gm)].filter((found) => isUp(found[1]!)).map((found) => [found[1]!, found[2]!]))
}

/** Those in `scutil --nwi`: `     en0 : flags      : 0x5 (IPv4,DNS)`, and on a line after it
 *  `           address    : 192.0.2.7`. */
export function parseNwi(text: string): Adapter[] {
  const pairs: [string, string][] = []
  let name = ''
  for (const line of text.split('\n')) {
    const found = /^ {1,20}(?:(\w{2,16}) : flags|address {1,8}: ([\d.]{7,15})$)/.exec(line)
    if (found?.[1]) name = found[1]
    else if (found?.[2] && name) pairs.push([name, found[2]])
  }
  return adaptersOf(pairs)
}

/** Windows calls those of its virtual machines "vEthernet (WSL (Hyper-V firewall))". */
const shownName = (name: string): string => oneLineName(name.replace(/^vEthernet \((.{1,200})\)$/, '$1').replace(/ \(Hyper-V firewall\)$/, ''), NAME_MAX)

/** As they are shown, the one that is in use first: `inUse` is the name it has in a reading. */
export function adaptersToShow(adapters: readonly Adapter[], inUse: string | null | undefined): Adapter[] {
  const isInUse = ({ name }: Adapter): boolean => interfaceLabel(name) === inUse
  return [...adapters.filter(isInUse), ...adapters.filter((adapter) => !isInUse(adapter))].slice(0, MAX_ADAPTERS).map(({ name, addresses }) => ({ name: shownName(name), addresses }))
}
