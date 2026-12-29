import {describe, expect, it, vi} from 'vitest'
import '../../src/components/GrampsjsStoryWords.js'
import {paragraphs, correctedSegments} from '../../src/recordings/transcript.js'

const part = (start, end, text) => ({start_ms: start, end_ms: end, text})

describe('words after a removal', () => {
  it.each([
    ['12:00:00', true],
    ['12:00:00.999', true],
    ['12:00:01', false],
    ['11:59:59', true],
  ])('offers earlier words for a removal at %s', async (time, offered) => {
    const take = {
      take: 'a',
      can_correct: true,
      corrected: {name: 'Rowan', at: '2026-12-28T12:00:00Z'},
      segments: [part(0, 1000, 'Hello.')],
      removals: [
        {kind: 'earlier', at: '2026-12-28T11:00:00Z'},
        {kind: 'earlier', at: `2026-12-28T${time}Z`},
        {kind: 'name', at: '2026-12-28T13:00:00Z'},
      ],
    }
    vi.stubGlobal('fetch', async () => Response.json({takes: [take]}))
    const reader = document.createElement('grampsjs-story-words')
    reader.appState = {
      i18n: {lang: 'en', strings: {}},
      permissions: {canEdit: true},
    }
    reader.story = {
      id: 'one',
      state: 'saved',
      takes: [{take: 'a', duration_ms: 5000}],
    }
    document.body.append(reader)
    try {
      await reader.updateComplete
      const root = reader.renderRoot
      root.querySelector('button').click()
      await vi.waitFor(() => expect(root.querySelector('section')).toBeTruthy())
      root.querySelector('button[aria-controls]').click()
      await reader.updateComplete
      expect(root.textContent.includes('Earlier words')).toBe(offered)
      expect(root.textContent).toContain('Removals')
    } finally {
      reader.remove()
      vi.unstubAllGlobals()
    }
  })

  const empty = {
    take: 'a',
    state: 'empty',
    version: 4,
    segments: [],
    corrected: null,
    automatic: true,
  }
  it.each([false, true])(
    'explains an empty take to an editor: %s',
    async editor => {
      const take = editor
        ? {...empty, can_correct: true, earlier_removed: true}
        : empty
      vi.stubGlobal('fetch', async () => Response.json({takes: [take]}))
      const reader = document.createElement('grampsjs-story-words')
      reader.appState = {i18n: {lang: 'en', strings: {}}}
      reader.story = {
        id: 'one',
        state: 'saved',
        takes: [{take: 'a', duration_ms: 5000}],
      }
      document.body.append(reader)
      try {
        await reader.updateComplete
        reader.renderRoot.querySelector('button').click()
        await vi.waitFor(() =>
          expect(reader.renderRoot.querySelector('section')).toBeTruthy()
        )
        const text = reader.renderRoot.textContent
        expect(text).toContain(
          editor
            ? 'No automatic text, because earlier words were removed. You can write it here.'
            : 'This part has no text.'
        )
        expect(text).not.toMatch(
          /waiting|ready yet|No words were heard|Remove earlier words/
        )
        expect(text.includes('Write it yourself')).toBe(editor)
      } finally {
        reader.remove()
        vi.unstubAllGlobals()
      }
    }
  )
})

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
