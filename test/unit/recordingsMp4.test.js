import {describe, expect, it} from 'vitest'
import {FragmentWalker, playableMs} from '../../src/recordings/mp4.js'
import {box, file, fragment} from './mp4Boxes.js'

const cut = (bytes, size) =>
  Array.from({length: Math.ceil(bytes.length / size)}, (_part, index) =>
    bytes.slice(index * size, (index + 1) * size)
  )
const walk = pieces => {
  const walker = new FragmentWalker()
  return pieces.map(({buffer}) => walker.add(buffer))
}

describe('following the boxes of an MP4', () => {
  const start = [box('ftyp', 36), box('moov', 200)]
  const whole = file(...start, fragment(300), fragment(500))
  const ends = [236 + 360, 236 + 360 + 560]

  it('finds the end of each fragment, wherever the parts are cut', () => {
    for (let size = 1; size <= whole.length; size += 1) {
      const said = walk(cut(whole, size))
      const expected = said.map((_said, index) =>
        ends.some(end => end > index * size && end <= (index + 1) * size)
      )
      expect(said, `parts of ${size} bytes`).toEqual(expected)
    }
  })

  it('reads the long form of a size', () => {
    const long = file(
      ...start,
      box('moof', 60),
      box('mdat', 90, {isLong: true})
    )
    expect(walk(cut(long, 7)).at(-1)).toBe(true)
    expect(walk(cut(long, 7)).filter(Boolean)).toHaveLength(1)
  })

  it('knows a box that is only a header', () => {
    expect(walk([file(...start, box('free', 8), fragment())])).toEqual([true])
  })

  it('needs the index, and a moof before the data', () => {
    expect(walk([file(box('ftyp'), fragment())])).toEqual([false])
    expect(walk([file(...start, box('mdat'))])).toEqual([false])
  })

  it.each([
    ['text', new TextEncoder().encode('This is not a recording.')],
    ['a file without ftyp', file(box('moov'), fragment())],
    ['a size that is too small', file(...start, box('moof').fill(0, 0, 4))],
    ['a name of odd bytes', file(...start, box('moof').fill(1, 4, 8))],
  ])('gives up for good on %s', (_name, bytes) => {
    expect(walk([bytes, whole])).toEqual([null, null])
  })

  it('gives up on something that is not bytes', () => {
    const walker = new FragmentWalker()
    expect(walker.add(new Blob(['x']))).toBe(null)
    expect(walker.add(whole.buffer)).toBe(null)
  })
})

describe('how much of a take plays', () => {
  const parts = (...wholes) => wholes.map(whole => ({ms: 4000, whole}))

  it('credits up to where the part began in which a fragment ended', () => {
    expect(playableMs(parts(false, false))).toBe(0)
    expect(playableMs(parts(true))).toBe(0)
    expect(playableMs(parts(false, true, false))).toBe(4000)
    expect(playableMs(parts(true, false, true))).toBe(8000)
    expect(playableMs([])).toBe(0)
  })

  it('knows nothing when a part could not be read', () => {
    expect(playableMs(parts(true, null))).toBe(null)
  })

  it('counts a recording that is no MP4 as it is', () => {
    expect(playableMs(parts(undefined, undefined))).toBe(8000)
  })
})
