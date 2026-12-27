// How the person connects to a host over SSH: what may be given to `ssh`, and how. The panel looks at it
// as it is written, and the worker again each time it is sent or taken from where it is kept.
//
// What is given is not only read by `ssh`. It hands the address, the port and the username to a shell, for
// a program of the person's configuration (`%h`, `%p` and `%r` in a `ProxyCommand` or a `Match exec`); it
// puts other things in the place of the `%` and `${}` that are in where a key is; and the person copies it
// all to a terminal. So there is a rule for each that says what it may have, and nothing in it means
// anything to any of them. Nor does any begin with a dash, which would be an option.
//
// Where a key is, is private, as an alias is (src/ssh-hosts.ts). Only `ssh` opens it, or looks whether it
// is there: here it is only text.
import type { SshTo } from './model.ts'

const WORD_MAX = 128
const KEY_MAX = 512

/** An IPv6 address, however it is shortened. Not with the adapter it goes through, after a `%`: that is for
 *  the configuration. */
function isIPv6(text: string): boolean {
  const halves = text.split('::')
  const groups = halves.flatMap((half) => (half === '' ? [] : half.split(':')))
  return (halves.length === 1 ? groups.length === 8 : halves.length === 2 && groups.length < 8) && groups.every((group) => /^[0-9A-Fa-f]{1,4}$/.test(group))
}

/** A name of the person's SSH configuration, or a name or an address of the network. */
export function isSshHost(host: unknown): boolean {
  return typeof host === 'string' && host.length <= WORD_MAX && (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(host) || isIPv6(host))
}

/** With an `@` or not: some are called as an email address is. */
export function isSshUser(user: unknown): boolean {
  return typeof user === 'string' && user.length <= WORD_MAX && user.split('@').every((part) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part))
}

/** What `ssh` is given in two: it takes the last `@` for the one between them. */
export function hostAndUser(alias: string): { host: string; user?: string } {
  const at = alias.lastIndexOf('@')
  return at < 0 ? { host: alias } : { host: alias.slice(at + 1), user: alias.slice(0, at) }
}

export function isSshAlias(alias: unknown): alias is string {
  if (typeof alias !== 'string') return false
  const { host, user } = hostAndUser(alias)
  return isSshHost(host) && (user === undefined || isSshUser(user))
}

export const isSshPort = (port: unknown): port is number => Number.isInteger(port) && (port as number) >= 1 && (port as number) <= 65_535

/** What the name of a file or a folder may have on the way to a key. A `~` means something only where the path
 *  begins: iCloud and the short names of Windows have it in the middle. */
const IN_KEY_PATH = "\\p{L}\\p{M}\\p{N} ._+@=,()~-"
/** Accents and marks apart from any letter. A program of Windows that does not know them reads some of them as
 *  quotes, which end an argument. */
const LOOSE_MARKS = '\\u02b0-\\u036f'
const KEY = new RegExp(`^~?(?:/[${IN_KEY_PATH}]+)+$`, 'u')
const WINDOWS_KEY = new RegExp(`^(?!.*[${LOOSE_MARKS}])(?:~(?=/)|[A-Za-z]:)(?:[\\\\/][${IN_KEY_PATH}]+)+$`, 'u')

/** Where a key is: its whole path, or from `~/`, which `ssh` itself knows. One with less would be looked for
 *  in the folder Orca was started from, which can be a repository. On Windows one that begins with two bars
 *  is on another computer, and only looking there would tell that one who the person is. */
export const isKeyPath = (key: unknown, windows: boolean): key is string => typeof key === 'string' && key.length <= KEY_MAX && (windows ? WINDOWS_KEY : KEY).test(key)

const ODD = new RegExp(`[^/${IN_KEY_PATH}]`, 'gu')
const WINDOWS_ODD = new RegExp(`[^\\\\/${IN_KEY_PATH}]|[${LOOSE_MARKS}]`, 'gu')
/** What a path has that none may, one of each. With nothing of that, one that is refused is not whole. */
export const oddInKey = (key: string, windows: boolean): string[] => [...new Set(windows ? key.replace(/^[A-Za-z]:/, '').match(WINDOWS_ODD) : key.match(ODD))].sort()

/** How to connect to a host, in what was sent or kept, and nothing else that comes with it. Null when
 *  anything of it is wrong: without that it would be another host. */
export function sshToIn(value: unknown, windows: boolean): SshTo | null {
  const { alias, port, key } = (value ?? {}) as Record<string, unknown>
  if (!isSshAlias(alias) || (port !== undefined && !isSshPort(port)) || (key !== undefined && !isKeyPath(key, windows))) return null
  return { alias, ...(port !== undefined && { port }), ...(key !== undefined && { key }) }
}

/** Whether both are the same way to connect, with the same key too. One that is missing is like none there is. */
export const isSameTo = (one: SshTo | null | undefined, other: SshTo | null | undefined): boolean => one?.alias === other?.alias && one?.port === other?.port && one?.key === other?.key

/** What tells a host from another: with another port or username it is another, and with another key the same.
 *  A mark of it is kept with what was moved each day (src/daily-traffic.ts), so it has to go on as it is. */
export const placeOf = ({ alias, port }: SshTo): string => (port === undefined ? alias : `${alias} ${port}`)

/** What the panel says that one connects to, and never with which key. */
export function addressOf({ alias, port }: SshTo): string {
  if (port === undefined) return alias
  const { host, user } = hostAndUser(alias)
  return `${user === undefined ? '' : `${user}@`}${host.includes(':') ? `[${host}]` : host}:${port}`
}

/** What a host is called that Orca does not have: the name that the person gave it or, with none, that. */
export const calledOf = (to: SshTo, called?: string): string => called || addressOf(to)

/** What goes with a key of its own, for that one to be used and no other. */
export const WITH_A_KEY = ['IdentityFile=none', 'IdentitiesOnly=yes'] as const

/** What `ssh` is given to connect to it, after SSH_ARGS (src/ssh.ts). src/programs.ts says why each. */
export const argsOf = ({ alias, port, key }: SshTo): string[] => [
  ...(port === undefined ? [] : ['-p', String(port)]),
  ...(key === undefined ? [] : ['-i', key, ...WITH_A_KEY.flatMap((option) => ['-o', option])]),
  alias
]

/** The same to be written in a terminal, for what happens there to be what happens here. Between double
 *  quotes nothing that a path may have means anything to Bash, Zsh, PowerShell or cmd.exe, and `ssh` is who
 *  knows what `~` is. */
export const commandOf = (to: SshTo): string => ['ssh', ...argsOf(to).map((arg) => (/^[\w.:@=-]+$/.test(arg) ? arg : `"${arg}"`))].join(' ')
