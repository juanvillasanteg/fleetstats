// The address of the development page (dashboard/dev/address.ts). Every value is invented.
import { assert, test } from 'orca/testing'
import { readAddress, writeAddress } from '../dashboard/dev/address.ts'
import { DEFAULTS } from '../dashboard/src/data/prefs.ts'

test('an address that says nothing shows three invented hosts as the panel starts', () => {
  const start = { scene: 'three', theme: 'dark', background: null, width: 406, height: null, live: true, power: null, broken: undefined, wait: undefined, over: null, write: null, try: null, aliases: null, wsls: null, settings: {}, refuses: false, links: true, prefs: DEFAULTS }
  assert.deepEqual(readAddress(''), start)
  assert.deepEqual(readAddress('?scene=toString&theme=blue&background=blue&width=9999&height=0&broken=yes&style=pie&rate=3&peaks=yes&part=cpu&over=all&try=toString&aliases=many&wsl=off&unit=kelvin&bar=some&others=some&power=wind&saving=now&save=maybe&links=all&set=memoryAlerts.no&set=cpuBusyPercent.0&set=nothing.1&set=language.auto&set=x'), start, 'nor does one that makes no sense')
  assert.equal(writeAddress(readAddress('')), '?scene=three')
})

test('everything it says is written back', () => {
  for (const said of [
    '?scene=ten&theme=light&live=0&broken=silent',
    '?scene=three&background=fdf6e3',
    '?scene=three&wait=always',
    '?scene=three&wait=2.5&page=wsl',
    '?scene=ssh&over=settings',
    '?scene=three&over=hosts',
    '?scene=three&over=statusBar&in=busiest',
    '?scene=real&page=a&part=cpu&over=appearance',
    '?scene=three&width=264&over=add',
    '?scene=three&over=settings&unit=fahrenheit&bar=off&save=refused&links=none',
    '?scene=ten&bar=all',
    '?scene=three&over=limits&set=cpuBusyPercent.60&set=ramUsedBusyPercent.81',
    '?scene=three&over=limits&set=beacon.false&set=language.zh-Hant&unit=fahrenheit',
    '?scene=three&over=settings&in=local&in=wsl+gpu+My+box&live=0',
    '?scene=three&in=wsl+My+box',
    '?scene=three&in=none&others=off',
    '?scene=three&in=busiest&in=local',
    '?scene=three&power=battery&saving=battery',
    '?scene=three&power=ac&saving=always&rate=500',
    '?scene=ssh&page=basic&over=ssh&try=key-changed&aliases=none',
    '?scene=wsls&page=ubuntu&wsl=off&wsl=free',
    '?scene=three&over=ssh&write=ssh+-p+2222+me%40server&try=denied',
    '?scene=real&width=540&height=300&page=a+b%26c&part=cpu',
    '?scene=one&style=lines&colors=heatmap&rate=500&minutes=5&peaks=1&cores=map&scale=core&sort=memory&order=b&order=a'
  ]) assert.equal(writeAddress(readAddress(said)).split('&').sort().join('&'), said.split('&').sort().join('&'))
})

test('the reader of this computer is the real one, which nothing makes fail', () => {
  assert.equal(readAddress('?scene=real&broken=error').broken, undefined)
  assert.equal(readAddress('?scene=real&wait=2').wait, undefined)
  assert.equal(readAddress('?scene=real&power=battery').power, null)
  assert.equal(readAddress('?scene=real&over=ssh').over, null, 'nor connects to anything')
})

test('a component is over the page of its host, or over the overview', () => {
  const { prefs } = readAddress('?page=db&part=gpu')
  assert.deepEqual([prefs.page, prefs.panel], ['db', { host: 'db', part: 'gpu' }])
  const over = readAddress('?host=db&part=gpu')
  assert.deepEqual([over.prefs.page, over.prefs.panel], [null, { host: 'db', part: 'gpu' }])
  assert.equal(writeAddress(over), '?scene=three&host=db&part=gpu')
  assert.deepEqual(readAddress('?page=db&part=vram').prefs.panel, { host: 'db', part: 'gpu' }, 'as an old address says it')
})
