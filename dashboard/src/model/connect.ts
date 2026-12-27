// How the person says that a host is connected to over SSH: what there is to begin from, what is understood of
// each field and of what is pasted in the address, and what is said of the rest. What may be given to `ssh` is in src/ssh-to.ts, and the worker looks
// at it again.
import { oneLine, unquoted } from '../../../src/bounds.ts'
import type { MachineView, SshSetup, SshTo } from '../../../src/model.ts'
import { hostAndUser, isKeyPath, isSameTo, isSshHost, isSshPort, isSshUser, oddInKey, WITH_A_KEY } from '../../../src/ssh-to.ts'
import { say } from '../text/index.ts'
import { likeliest } from './ssh.ts'

/** What is written in each field. `called`: the name for the host. */
export type Fields = { address: string; user: string; port: string; key: string; called: string }
export const EMPTY: Fields = { address: '', user: '', port: '', key: '', called: '' }

const COMMAND = /^ssh\s/

/** What an address says: `me@server:2222`, or as a link. An IPv6 address has colons of its own, so with a port it
 *  is in brackets. */
function fromAddress(text: string): Partial<Fields> | null {
  const { host, user } = hostAndUser(text.replace(/^ssh:\/\/([^/]*)\/?$/, '$1'))
  const [, six, name, port] = /^(?:\[([^\]:]*:[^\]]*)\]|([^:]*))(?::(\d+))?$/.exec(host) ?? []
  const address = six ?? name ?? host
  return isSshHost(address) && user !== '' ? { address, ...(user !== undefined && { user }), ...(port !== undefined && { port }) } : null
}

const FIELD = { p: 'port', l: 'user', i: 'key' } as const

/** What a command for a terminal says, when it has nothing but an address, a port, a username and a key, with
 *  what FleetStats itself puts beside one. */
function fromCommand(text: string): Partial<Fields> | null {
  const rest = text.slice('ssh'.length)
  const found = [...rest.matchAll(/\s+(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gy)]
  if (found.map(([all]) => all).join('') !== rest) return null
  const words = found.map(([, double, single, plain]) => double ?? single ?? plain!)
  const said: Partial<Fields> = {}
  const add = (more: Partial<Fields> | null): boolean => more !== null && Object.keys(more).every((field) => !(field in said)) && !!Object.assign(said, more)
  let ofKey = false
  while (words.length > 0) {
    const word = words.shift()!
    const [, letter, own] = /^-([pli])(.*)$/s.exec(word) ?? []
    if (letter) {
      const value = own || words.shift()
      if (!value || !add({ [FIELD[letter as keyof typeof FIELD]]: value })) return null
    } else if (word === '-o') {
      const option = words.shift()
      if (!WITH_A_KEY.some((one) => one === option)) return null
      ofKey = true
    } else if (word.startsWith('-') || !add(fromAddress(word))) return null
  }
  return said.address !== undefined && (!ofKey || said.key !== undefined) ? said : null
}

/** Each field as it is going to be used. Windows copies a path between quotes, and PowerShell completes one from
 *  `~\`, which `ssh` does not know. */
function tidy({ address, user, port, key, called }: Fields, windows: boolean): Fields {
  const path = unquoted(key)
  return { address: address.trim(), user: user.trim(), port: port.trim().replace(/^0+(?=\d)/, ''), key: windows ? path.replace(/^~\\/, '~/') : path, called: oneLine(called) }
}

/** What the fields show once the person is done with one of them, which is what is connected to. What the address
 *  says of the others goes to them, and has the last word: what it does not say stays as it is. One that is not
 *  understood stays whole, and is no address then. */
export function settled(fields: Fields, windows: boolean): Fields {
  const text = fields.address.trim()
  return tidy({ ...fields, ...(COMMAND.test(text) ? fromCommand(text) : fromAddress(text)) }, windows)
}

/** What is wrong with where a key is. */
function wrongKey(key: string, windows: boolean): string {
  const odd = oddInKey(key, windows)
  return odd.length ? say('ssh.new.key.chars', { chars: odd.join(' ') }) : say(windows ? 'ssh.new.key.whole.windows' : 'ssh.new.key.whole')
}

/** What is wrong in each field, in words. An empty one is not: without an address there is only nothing to do. */
export function wrongIn(fields: Fields, windows: boolean): Partial<Record<keyof Fields, string>> {
  const { address, user, port, key } = settled(fields, windows)
  return {
    ...(address && !isSshHost(address) && { address: say(COMMAND.test(address) ? 'ssh.new.address.command' : address.includes('%') ? 'ssh.new.address.zone' : 'ssh.new.address.wrong') }),
    ...(user && !isSshUser(user) && { user: say('ssh.new.user.wrong') }),
    ...(port && !(/^\d{1,5}$/.test(port) && isSshPort(Number(port))) && { port: say('ssh.new.port.wrong') }),
    ...(key && !isKeyPath(key, windows) && { key: wrongKey(key, windows) })
  }
}

/** What is given to `ssh`; null while anything is wrong. */
export function toOf(fields: Fields, windows: boolean): SshTo | null {
  const { address, user, port, key } = settled(fields, windows)
  if (!address || Object.keys(wrongIn(fields, windows)).length > 0) return null
  return { alias: user ? `${user}@${address}` : address, ...(port && { port: Number(port) }), ...(key && { key }) }
}

/** A host that is there, to be changed. */
export function fieldsOf({ alias, port, key = '', called = '' }: SshTo & { called?: string }): Fields {
  const { host, user = '' } = hostAndUser(alias)
  return { address: host, user, port: port === undefined ? '' : String(port), key, called }
}

/** A new host that is written, or a name of the person's SSH configuration. */
export type Tab = 'new' | 'config'
type Chosen = SshSetup['chosen'][number]

/** What there is to begin from: what the host has, or nothing yet; and which goes first, the names when it is
 *  read with one of them or one is like its own. Neither when it is read already and it is not known how: what is
 *  written then would take the place of what cannot be seen. */
export function beginning(machine: MachineView | null, chosen: Chosen | null, aliases: readonly string[]): { tab: Tab | null; searched: string; fields: Fields } {
  const name = aliases.find((alias) => isSameTo(chosen, { alias }))
  const first = (chosen ? name : likeliest(machine, aliases)) ? 'config' : 'new'
  return { tab: machine?.ssh && !chosen ? null : first, searched: name ?? '', fields: chosen ? fieldsOf(chosen) : EMPTY }
}

/** The name to keep for a host. An empty one takes out only the one that was there to see: a host that is new may
 *  be there already with its own, and then nothing is said of it. */
export const nameToKeep = (called: string, chosen: Chosen | null): string | undefined => (called || chosen ? called : undefined)
