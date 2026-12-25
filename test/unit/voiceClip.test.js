import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {storyClip} from '../../src/stories.js'
import '../../src/components/GrampsjsMapStory.js'
import {appState, mount} from './companionFixtures.js'

// A recording that plays, stops and fails when the test says so
class FakeAudio extends EventTarget {
  static made = []

  constructor() {
    super()
    this.paused = true
    this.duration = NaN
    this.currentTime = 0
    FakeAudio.made.push(this)
  }

  play() {
    this.paused = false
    return new Promise(() => {})
  }

  pause() {
    if (this.paused) return
    this.paused = true
    this.tell('pause')
  }

  load() {}

  removeAttribute() {
    this.src = ''
  }

  tell(name) {
    this.dispatchEvent(new Event(name))
  }
}

const clip = {
  handle: 'c1',
  mime: 'audio/mp4',
  private: true,
  attribute_list: [
    {type: 'Speaker', value: 'Wren Finch'},
    {type: 'Seconds', value: '34'},
  ],
}

beforeEach(() => {
  FakeAudio.made = []
  vi.stubGlobal('Audio', FakeAudio)
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const text = element => element.textContent.replace(/\s+/g, ' ').trim()
const button = element => element.renderRoot.querySelector('button')
async function show(properties = {}) {
  const element = mount('grampsjs-voice-clip', {
    handle: 'c1',
    speaker: 'Wren Finch',
    seconds: 34,
    ...properties,
  })
  await element.updateComplete
  return element
}

it('finds the private sound file of a story', () => {
  expect(storyClip([{mime: 'image/jpeg', private: true}, clip])).toEqual({
    handle: 'c1',
    speaker: 'Wren Finch',
    seconds: 34,
  })
  expect(storyClip([{...clip, private: false}])).toBeNull()
  expect(storyClip([{...clip, attribute_list: []}])).toEqual({
    handle: 'c1',
    speaker: '',
    seconds: 0,
  })
  expect(storyClip(undefined)).toBeNull()
})

it('shows one button in a story with a clip, and none without', async () => {
  const data = media => ({
    description: 'The kite field',
    extended: {notes: [], media},
    profile: {date: '1923'},
  })
  const story = async media => {
    const element = mount('grampsjs-map-story', {
      handle: 'sod',
      appState: {...appState, apiGet: async () => ({data: data(media)})},
    })
    await vi.waitFor(() =>
      expect(element.renderRoot.querySelector('.date')).not.toBeNull()
    )
    return element.renderRoot.querySelectorAll('grampsjs-voice-clip')
  }
  const [element] = await story([clip, {...clip, handle: 'c2'}])
  await element.updateComplete
  expect(element.handle).toBe('c1')
  expect(text(button(element))).toBe('Hear Wren Finch 0:34')
  // nothing loads before the click
  expect(FakeAudio.made).toEqual([])
  // An account that may not see the clip gets the story without it.
  expect((await story([])).length).toBe(0)
})

it('loads, plays, pauses and starts again', async () => {
  const element = await show()
  button(element).click()
  await element.updateComplete
  const [audio] = FakeAudio.made
  expect(audio.src).toContain('/api/media/c1/file')
  // a slow network shows
  expect(button(element).getAttribute('aria-busy')).toBe('true')
  expect(text(element.renderRoot.querySelector('[role=status]'))).toBe(
    'Loading...'
  )
  audio.tell('playing')
  audio.currentTime = 7
  audio.tell('timeupdate')
  await element.updateComplete
  expect(button(element).getAttribute('aria-label')).toBe('Pause')
  expect(text(button(element))).toContain('0:07 / 0:34')
  button(element).click()
  await element.updateComplete
  expect(audio.paused).toBe(true)
  expect(button(element).getAttribute('aria-label')).toBe('Hear Wren Finch')
  button(element).click()
  expect(FakeAudio.made.length).toBe(1)
  audio.tell('playing')
  audio.tell('ended')
  await element.updateComplete
  expect(text(button(element))).toBe('Hear Wren Finch 0:34')
})

it('lets only one voice speak', async () => {
  const [first, second] = [await show(), await show({handle: 'c2'})]
  button(first).click()
  FakeAudio.made[0].tell('playing')
  button(second).click()
  expect(FakeAudio.made.map(({paused}) => paused)).toEqual([true, false])
})

it('falls silent when its story closes, also while it loads', async () => {
  const element = await show()
  button(element).click()
  element.remove()
  const [audio] = FakeAudio.made
  expect(audio.paused).toBe(true)
  expect(audio.src).toBe('')
  audio.tell('playing')
  expect(element._state).toBe('idle')
})

it('tries once more with a new token, then says that it failed', async () => {
  const getValidAccessToken = vi.fn(async () => 'new-token')
  const element = await show({
    appState: {...appState, auth: {getValidAccessToken}},
  })
  button(element).click()
  FakeAudio.made[0].tell('error')
  await vi.waitFor(() => expect(FakeAudio.made.length).toBe(2))
  expect(getValidAccessToken).toHaveBeenCalledWith(true)
  FakeAudio.made[1].tell('error')
  await element.updateComplete
  expect(FakeAudio.made.length).toBe(2)
  expect(text(element.renderRoot.querySelector('[role=status]'))).toBe(
    'This recording could not be played.'
  )
  // another click tries again
  button(element).click()
  await element.updateComplete
  expect(FakeAudio.made.length).toBe(3)
})
