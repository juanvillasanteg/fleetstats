// The real panel on invented hosts, without Orca: `npm run dev:panel`, then
// http://127.0.0.1:4196/dev/?scene=ten&theme=light
//
//   scene   one, three, macs, linux, sparse, ten, odd, restarted, full, none (samples.ts); three
//           when absent
//   theme   dark (when absent) or light
//   live=0  no new readings
//   broken  error or silent: the worker fails, or never answers
import { fakeOrca, type FakeOptions } from './fake-orca.ts'
import { SCENES, type Scene } from './samples.ts'

const query = new URLSearchParams(location.search)
const scene = query.get('scene') as Scene | null
document.documentElement.classList.add(query.get('theme') === 'light' ? 'light' : 'dark')
const fake = fakeOrca({
  scene: scene && scene in SCENES ? scene : 'three',
  live: query.get('live') !== '0',
  broken: (query.get('broken') as FakeOptions['broken']) ?? undefined
})
Object.assign(window, { orca: fake.orca, fake })
await import('../src/main.ts')
