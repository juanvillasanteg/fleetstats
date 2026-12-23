// The real readings of this computer on the development page. The first time the page asks for
// them, the worker is started outside Orca in a process of its own (tools/local-worker.ts), and it
// ends with the server. After a change to src/ it starts again, so that the change is seen.
//
// They are private: only a server on 127.0.0.1 gives them, and only to its own pages. They go through
// the connection Vite keeps with each page, and a browser says which site opened it: another one on
// this computer, on another port, is not answered even if it has got hold of Vite's key.
import { fork, type ChildProcess } from 'node:child_process'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'

export type Ask = { id: number; name: string; input: unknown }
export type Answer = { id: number; result?: unknown; error?: { code?: string; message: string } }
export type Post = { event: string; payload: unknown }

const LOOPBACK = ['127.0.0.1', '::1']

export function realReadings(): Plugin {
  return {
    name: 'real-readings',
    apply: 'serve',
    configureServer({ config, httpServer, watcher, ws }) {
      const root = resolve(config.root, '..')
      const source = join(root, 'src')
      /** The connections of its own pages. */
      const own = new WeakSet<object>()
      let worker: ChildProcess | null = null
      let last = 0
      const waiting = new Map<number, (answer: Omit<Answer, 'id'>) => void>()

      function stop(): void {
        if (worker?.connected) worker.disconnect()
        worker = null
        for (const answer of waiting.values()) answer({ error: { code: 'unavailable', message: 'The worker is not running' } })
        waiting.clear()
      }

      function start(): ChildProcess {
        const child = fork(join(root, 'tools/local-worker.ts'), { cwd: root })
        child.on('message', (said: Answer | Post) => {
          if (child !== worker) return
          if ('event' in said) {
            for (const client of ws.clients) if (own.has(client.socket)) client.send('fleetstats:post', said)
            return
          }
          waiting.get(said.id)?.(said)
          waiting.delete(said.id)
        })
        // Its own words about it are in the terminal already.
        child.on('error', () => {})
        child.on('exit', () => child === worker && stop())
        return child
      }

      ws.on('connection', (socket, { headers: { origin, host } }) => {
        if (origin && URL.parse(origin)?.host === host) own.add(socket)
      })
      ws.on('fleetstats:ask', ({ id, name, input }: Ask, client) => {
        if (!own.has(client.socket)) return
        const answer = (what: Omit<Answer, 'id'>): void => client.send('fleetstats:answer', { ...what, id })
        const at = httpServer?.address()
        if (!at || typeof at === 'string' || !LOOPBACK.includes(at.address)) return answer({ error: { message: 'real readings are only shown by a server on 127.0.0.1' } })
        worker ??= start()
        last += 1
        waiting.set(last, answer)
        worker.send({ id: last, name, input } satisfies Ask)
      })
      // The panel asks again by itself in a moment, and that starts it.
      watcher.add(source)
      watcher.on('all', (_, file) => resolve(file).startsWith(source) && stop())
      httpServer?.once('close', stop)
    }
  }
}
