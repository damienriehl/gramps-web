import {describe, expect, it} from 'vitest'
import {paragraphs, correctedSegments} from '../../src/recordings/transcript.js'

const part = (start, end, text) => ({start_ms: start, end_ms: end, text})

describe('paragraphs of a take', () => {
  const a = part(10, 500, 'One')
  const b = part(1999, 2500, 'two')
  const c = part(4000, 5000, 'Three')
  const d = part(5000, 6000, 'End.')
  const groups = [
    [a, b],
    [c, d],
  ]

  it('breaks at 1.5 seconds or after reaching 400 characters', () => {
    expect(paragraphs([a, b, c, d])).toEqual(groups)
    const long = part(0, 10, 'a'.repeat(400))
    expect(paragraphs([long, a, b])).toEqual([[long], [a, b]])
  })

  it('keeps every untouched segment and replaces only the changed paragraph', () => {
    expect(
      correctedSegments(groups, ['One two', 'A new ending.'], 6000)
    ).toEqual([a, b, part(4000, 6000, 'A new ending.')])
    expect(correctedSegments(groups, ['  ', 'Three End.'], 6000)).toEqual([
      c,
      d,
    ])
  })

  it('uses the duration of an empty take', () => {
    expect(correctedSegments([], ['The bell.'], 5000)).toEqual([
      part(0, 5000, 'The bell.'),
    ])
    expect(correctedSegments([], [''], 5000)).toEqual([])
  })

  it.each([
    ['A'.repeat(1500) + '. ' + 'B'.repeat(1200), 1501],
    ['A'.repeat(1800) + ' ' + 'B'.repeat(1100), 1800],
    ['🌊'.repeat(2100), 2000],
  ])('splits a long change and apportions the time', (text, at) => {
    const segments = correctedSegments([[c, d]], [text], 6000)
    expect(segments).toHaveLength(2)
    const [first, second] = segments
    expect(Array.from(first.text)).toHaveLength(at)
    expect(first.start_ms).toBe(4000)
    expect(first.end_ms).toBe(
      4000 + Math.round((2000 * at) / Array.from(text).length)
    )
    expect(second.start_ms).toBe(first.end_ms)
    expect(second.end_ms).toBe(6000)
    expect([first.text, second.text].join(text.includes(' ') ? ' ' : '')).toBe(
      text
    )
  })
})
