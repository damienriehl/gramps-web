import {afterEach, expect, test, vi} from 'vitest'
import {mount, appState, reply} from './companionFixtures.js'
import {transcribeDictation} from '../../src/dictation.js'
import '../../src/components/GrampsjsSlotForm.js'

const privacy =
  "When you speak instead of typing, Damien's home computer turns your words into text. The sound is never stored and is gone within a minute."

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const open = async speaking => {
  const form = mount('grampsjs-slot-form', {
    appState: {...appState, companionFeatures: {picture: true, speaking}},
    person: {handle: 'NORA', profile: {name_given: 'Nora'}},
    slot: {kind: 'birth', person: 'NORA', parentAlone: true},
  })
  await form.updateComplete
  return form
}

test('speaking off omits the microphone and speaking on shows the exact privacy sentence', async () => {
  mediaRecorder()
  vi.stubGlobal('fetch', () => reply({outcome: 'applied'}))
  const form = await open(false)
  expect(form.shadowRoot.querySelector('grampsjs-dictation')).toBeNull()
  form.appState = {
    ...form.appState,
    companionFeatures: {picture: true, speaking: true},
  }
  await form.updateComplete
  const microphone = form.shadowRoot.querySelector('grampsjs-dictation')
  expect(microphone).toBeTruthy()
  await microphone.updateComplete
  expect(
    microphone.shadowRoot.querySelector('#dictation-privacy').textContent.trim()
  ).toBe(privacy)
  expect(
    microphone.shadowRoot
      .querySelector('#speak')
      .getAttribute('aria-describedby')
  ).toBe('dictation-privacy')
})

test('keeps the typing form available when the browser cannot record a supported format', async () => {
  mediaRecorder()
  vi.spyOn(MediaRecorder, 'isTypeSupported').mockReturnValue(false)
  vi.stubGlobal('fetch', () => reply({outcome: 'applied'}))
  const form = await open(true)
  const microphone = form.shadowRoot.querySelector('grampsjs-dictation')
  await microphone.updateComplete

  expect(microphone.shadowRoot.querySelector('#speak')).toBeNull()
  expect(form.shadowRoot.querySelector('[name="fullName"]').disabled).toBe(
    false
  )
})

function mediaRecorder() {
  const stoppedTrack = vi.fn()
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [{stop: stoppedTrack}],
      })),
    },
  })
  class FakeRecorder extends EventTarget {
    static isTypeSupported(type) {
      return type.startsWith('audio/webm')
    }

    constructor(_stream, {mimeType}) {
      super()
      this.mimeType = mimeType
    }

    start() {
      this.state = 'recording'
    }

    stop() {
      this.state = 'inactive'
      const event = new Event('dataavailable')
      event.data = new Blob(['synthetic audio'], {type: this.mimeType})
      this.dispatchEvent(event)
      this.dispatchEvent(new Event('stop'))
    }
  }
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  return stoppedTrack
}

test('stops listening at 20 seconds, polls, fills the form and deletes the result', async () => {
  vi.useFakeTimers()
  const stoppedTrack = mediaRecorder()
  let reads = 0
  const fetch = vi.fn((url, options) => {
    if (url.endsWith('/items/outcome')) return reply({outcome: 'applied'})
    if (url.endsWith('/dictations')) return reply({id: 'SYNTHETIC'}, 201)
    if (options.method === 'DELETE') return new Response(null, {status: 204})
    reads++
    return reply(
      reads === 1
        ? {state: 'waiting'}
        : {
            state: 'done',
            text: 'My son Lucas Daniel, born May 3, 2012.',
          }
    )
  })
  vi.stubGlobal('fetch', fetch)
  const form = await open(true)
  const microphone = form.shadowRoot.querySelector('grampsjs-dictation')
  await microphone.updateComplete
  microphone.shadowRoot.querySelector('#speak').click()
  await vi.advanceTimersByTimeAsync(19999)
  expect(stoppedTrack).not.toHaveBeenCalled()
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/dictations'))).toBe(
    false
  )
  await vi.advanceTimersByTimeAsync(1)
  expect(stoppedTrack).toHaveBeenCalledOnce()
  expect(
    microphone.shadowRoot.querySelector('[role="status"]')?.textContent
  ).toContain('Turning your words into text')
  await vi.advanceTimersByTimeAsync(700)
  const requests = fetch.mock.calls.filter(([url]) =>
    url.startsWith('/recordings/api/')
  )
  expect(requests.map(([url, options]) => [url, options.method])).toEqual([
    ['/recordings/api/dictations', 'POST'],
    ['/recordings/api/dictations/SYNTHETIC', 'GET'],
    ['/recordings/api/dictations/SYNTHETIC', 'GET'],
    ['/recordings/api/dictations/SYNTHETIC', 'DELETE'],
  ])
  expect(requests[0][1].headers['Content-Type']).toBe('audio/webm;codecs=opus')
  expect(requests[0][1].body).toBeInstanceOf(Blob)
  expect(form.shadowRoot.querySelector('[name="fullName"]').value).toBe(
    'Lucas Daniel'
  )
  expect(form.shadowRoot.querySelector('[name="date"]').value).toBe(
    'May 3, 2012'
  )
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/items'))).toBe(false)
  for (const storage of [localStorage, sessionStorage]) {
    expect(JSON.stringify({...storage})).not.toMatch(
      /Lucas|synthetic audio|SYNTHETIC/
    )
  }
})

test('keeps typing after microphone permission is refused', async () => {
  mediaRecorder()
  navigator.mediaDevices.getUserMedia.mockRejectedValue(
    new DOMException('refused', 'NotAllowedError')
  )
  const fetch = vi.fn(() => reply({outcome: 'applied'}))
  vi.stubGlobal('fetch', fetch)
  const form = await open(true)
  const microphone = form.shadowRoot.querySelector('grampsjs-dictation')
  await microphone.updateComplete
  microphone.shadowRoot.querySelector('#speak').click()
  await vi.waitFor(() =>
    expect(
      microphone.shadowRoot.querySelector('[role="status"]')?.textContent
    ).toContain('The microphone couldn’t be opened. You can keep typing.')
  )
  expect(
    fetch.mock.calls.some(([url]) => url.startsWith('/recordings/api/'))
  ).toBe(false)
  const input = form.shadowRoot.querySelector('[name="fullName"]')
  input.value = 'Lark Reed'
  input.dispatchEvent(new Event('input', {bubbles: true, composed: true}))
  await form.updateComplete
  expect(input.value).toBe('Lark Reed')
  expect(input.disabled).toBe(false)
})

test('uploads a clip and acknowledges the received words', async () => {
  const fetch = vi.fn((url, {method}) => {
    if (method === 'POST') return reply({id: 'SYNTHETIC'}, 201)
    if (method === 'DELETE') return new Response(null, {status: 204})
    return reply({state: 'done', text: 'Lark Reed'})
  })
  vi.stubGlobal('fetch', fetch)
  const clip = new Blob(['sound'], {type: 'audio/webm;codecs=opus'})
  await expect(
    transcribeDictation(appState.auth, clip, new AbortController().signal)
  ).resolves.toBe('Lark Reed')
  expect(fetch.mock.calls.map(([, {method}]) => method)).toEqual([
    'POST',
    'GET',
    'DELETE',
  ])
})
