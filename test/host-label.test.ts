// What a host is called (src/host-label.ts): the name that the person gives it, which can be anything they write, or
// the one it has by itself.
import { assert, describe, test } from 'orca/testing'
import { SCENES } from '../dashboard/dev/samples.ts'
import { nameToKeep } from '../dashboard/src/model/fleet.ts'
import { givenName, label, ownName } from '../src/host-label.ts'

test('a host is called as the person says, whatever it is, and else by its own name', () => {
  const said = SCENES.three(1_800_000_000_000).map((one) => [label(one), label({ ...one, called: 'Attic' }), ownName({ ...one, called: 'Attic' })])
  assert.deepEqual(said, [['Windows', 'Attic', 'Windows'], ['desk-wsl', 'Attic', 'desk-wsl'], ['render-box', 'Attic', 'render-box']])
})

describe('the name that a person writes', () => {
  test('is kept in one line, with no spaces to spare and up to a length', () => {
    assert.deepEqual(['  My \t NAS\n ', 'a\u2028b', 'x'.repeat(500), '👩‍💻 Ana’s', 'سرور', '工作站 2', '{name} | <b>&amp;'].map(givenName), ['My NAS', 'a b', 'x'.repeat(64), '👩‍💻 Ana’s', 'سرور', '工作站 2', '{name} | <b>&amp;'])
    // One that is cut has no half of a letter, nor a space at its end.
    assert.deepEqual([givenName(`${'x'.repeat(63)}🖥`), givenName(`${'x'.repeat(63)} y`), givenName('a\ud83db')], ['x'.repeat(63), 'x'.repeat(63), 'ab'])
  })

  test('is kept without what turns the text around or cannot be seen', () => {
    for (const mark of ['\u202e', '\u202a', '\u2066', '\u2069', '\u200e', '\u200f', '\u061c', '\u200b', '\u2060', '\ufeff', '\u00ad', '\u3164', '\u115f', '\u{e0041}']) assert.equal(givenName(`${mark}na${mark}s${mark}`), 'nas', mark.codePointAt(0)!.toString(16))
  })

  test('is none when there is nothing to see in it, or it is not text', () => {
    for (const none of ['', '   ', '\u00a0\u3000\t\n', '\u200b\u200d', '\u200c', '\u202e \u202c', '\u3164', '\u2800\u2800', '\ufe0f', '\ud83d', undefined, null, 7, {}, ['nas']]) assert.equal(givenName(none), '', JSON.stringify(none))
  })

  test('is the same when it is taken again', () => {
    for (const name of ['  My \t NAS\n ', `${'x'.repeat(63)} y`, `${'x'.repeat(62)}\u200b 🖥`, '👩‍💻'.repeat(30), 'a\u202eb']) assert.equal(givenName(givenName(name)), givenName(name))
  })
})

test('what is written in the place of a name is kept only when it is another, and its own is no name', () => {
  /** The name it was given, its own, what is written, and what is kept: null for nothing to do. */
  const cases: [string | undefined, string, string, string | null][] = [
    [undefined, 'nas', ' Attic ', 'Attic'],
    [undefined, 'nas', ' nas ', null],
    [undefined, 'nas', '  ', null],
    ['Attic', 'nas', 'Attic\u202e', null],
    ['Attic', 'nas', '', ''],
    ['Attic', 'nas', '\u200b', ''],
    ['Attic', 'nas', 'nas', ''],
    ['Attic', 'nas', 'Cellar', 'Cellar'],
    [undefined, 'nas', '0', '0'],
    // The one in Orca has come to be the same as the one it was given.
    ['nas', 'nas', '', ''],
    ['nas', 'nas', 'Cellar', 'Cellar']
  ]
  for (const [called, own, written, kept] of cases) assert.equal(nameToKeep(written, called, own), kept, JSON.stringify([called, own, written]))
})
