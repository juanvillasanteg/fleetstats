/// <reference types="vite/client" />
// The `window.orca` of the frame when it shows this computer: what the panel asks goes to the real
// worker (real-readings.ts) through the connection Vite already has with the page.
import type { FrameOrca } from '../src/data/feed.ts'
import type { FrameShell } from '../src/data/links.ts'
import type { Answer, Ask, Post } from './real-readings.ts'
import { fakeSettings, type FakeSettings } from './settings.ts'

/** Opens a page as Orca would, which never says no. */
export const shell: FrameShell = {
  async openExternal(url) {
    open(url, '_blank', 'noopener')
    return { opened: true }
  }
}

/** The settings are of the page alone: the worker outside Orca has none (tools/local-worker.ts). */
export function realOrca(settings: Record<string, unknown>): FrameOrca & { settings: FakeSettings } {
  const hot = import.meta.hot!
  const waiting = new Map<number, (answer: Answer) => void>()
  let last = 0
  hot.on('fleetstats:answer', (answer: Answer) => waiting.get(answer.id)?.(answer))
  return {
    locale: 'en',
    settings: fakeSettings(settings),
    shell,
    plugin: {
      request: (name, input, { timeoutMs = 30_000 } = {}) =>
        new Promise((resolve, reject) => {
          const id = (last += 1)
          const fail = ({ code, message }: NonNullable<Answer['error']>): void => reject(Object.assign(new Error(message), { code }))
          const late = setTimeout(() => {
            waiting.delete(id)
            fail({ code: 'timeout', message: `${name} was not answered` })
          }, timeoutMs)
          waiting.set(id, ({ result, error }) => {
            waiting.delete(id)
            clearTimeout(late)
            if (error) fail(error)
            else resolve(result)
          })
          hot.send('fleetstats:ask', { id, name, input } satisfies Ask)
        }),
      on(event, handler) {
        const hear = (post: Post): void => {
          if (post.event === event) handler(post.payload)
        }
        hot.on('fleetstats:post', hear)
        return { dispose: () => hot.off('fleetstats:post', hear) }
      }
    }
  }
}
