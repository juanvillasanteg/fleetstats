// The address of the development page (dashboard/dev/address.ts). Every value is invented.
import { assert, test } from 'orca/testing'
import { readAddress, writeAddress } from '../dashboard/dev/address.ts'
import { DEFAULTS } from '../dashboard/src/data/prefs.ts'

test('an address that says nothing shows three invented hosts as the panel starts', () => {
  const start = { scene: 'three', theme: 'dark', width: 406, height: null, live: true, broken: undefined, prefs: DEFAULTS }
  assert.deepEqual(readAddress(''), start)
  assert.deepEqual(readAddress('?scene=toString&theme=blue&width=9999&height=0&broken=yes&style=pie&rate=3&part=cpu'), start, 'nor does one that makes no sense')
  assert.equal(writeAddress(readAddress('')), '?scene=three')
})

test('everything it says is written back', () => {
  for (const said of [
    '?scene=ten&theme=light&live=0&broken=silent',
    '?scene=real&width=540&height=300&page=a+b%26c&part=cpu',
    '?scene=one&style=lines&colors=heat&rate=500&minutes=5&scale=core&sort=memory&order=b&order=a'
  ]) assert.equal(writeAddress(readAddress(said)).split('&').sort().join('&'), said.split('&').sort().join('&'))
})

test('the reader of this computer is the real one, which nothing makes fail', () => {
  assert.equal(readAddress('?scene=real&broken=error').broken, undefined)
})

test('a component is over the page of its host, or over the overview', () => {
  const { prefs } = readAddress('?page=db&part=gpu')
  assert.deepEqual([prefs.page, prefs.panel], ['db', { host: 'db', part: 'gpu' }])
  const over = readAddress('?host=db&part=gpu')
  assert.deepEqual([over.prefs.page, over.prefs.panel], [null, { host: 'db', part: 'gpu' }])
  assert.equal(writeAddress(over), '?scene=three&host=db&part=gpu')
})
