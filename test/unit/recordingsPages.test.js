import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {clearReadingBlock} from '../../src/api.js'
import * as pageCounts from '../../src/pageCounts.js'
import {
  forgetRecordingsConfig,
  isConfigRetrying,
  loadStories,
  LONG_PATIENCE,
  recordingsConfig,
  recordingsVisit,
  reportOutcome,
} from '../../src/recordings/api.js'
import {readSpark, savedWords} from '../../src/recordings/format.js'
import {policyDate, privacyPolicy} from '../../src/recordings/privacyPolicy.js'
import {
  canOpenPage,
  LOADING_STATE_NO_TREE,
  LOADING_STATE_READY,
  LOADING_STATE_UNAUTHORIZED,
  selectPreReadyView,
} from '../../src/routing.js'
import '../../src/components/GrampsjsRecordButton.js'
import '../../src/components/GrampsjsRecordingPages.js'
import '../../src/components/GrampsjsStories.js'
import {permissionHelp} from '../../src/views/GrampsjsViewRecord.js'
import '../../src/views/GrampsjsViewDashboard.js'
import {mayPlay} from '../../src/recordings/playback.js'
import {sharedOutbox} from '../../src/recordings/outbox.js'
import {fakeIndexedDb, FakeKeyRange} from './fakeIndexedDb.js'
import {restRecordings} from './recordingsRest.js'
import {recordingStrings} from './recordingsStrings.js'

const strings = JSON.parse(readFileSync('lang/en.json', 'utf8'))
const on = {enabled: true, features: {}, part_ms: 4000}
const story = {
  id: 's1',
  state: 'saved',
  visibility: 'shared',
  recorder: {person: 'p9', name: 'Wren Finch', you: false},
  storyteller: {person: 'p2', name: 'Aster Finch'},
  subjects: [{person: 'p1', name: 'Rowan Finch'}],
  spark: null,
  takes: [{take: 't1', kind: 'audio', mime: 'audio/webm', duration_ms: 65000}],
  created_at: '2026-12-20T12:00:00Z',
  duration_ms: 65000,
  can: [],
}

let answers
let sent
let account = 0
const reply = (data, status = 200) =>
  new Response(JSON.stringify(data), {status})
const state = (extra = {}) => ({
  auth: {
    claims: {sub: `reader-${account}`},
    getValidAccessToken: async () =>
      `e30.${btoa(JSON.stringify({sub: `reader-${account}`}))}.x`,
  },
  i18n: {strings, lang: 'en'},
  permissions: {canEdit: false, canViewPrivate: true},
  settings: {},
  linkedPerson: {handle: 'p9'},
  dbInfo: {object_counts: {people: 3}},
  path: {page: 'record'},
  apiGet: vi.fn(async () => ({data: []})),
  ...extra,
})

const settle = async () => {
  for (let turn = 0; turn < 12; turn += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => {
      setTimeout(resolve)
    })
  }
}

async function mount(tag, properties = {}) {
  const element = document.createElement(tag)
  Object.assign(element, {appState: state()}, properties)
  document.body.append(element)
  await settle()
  return element
}

const words = element =>
  element.renderRoot.textContent.replace(/\s+/g, ' ').trim()

beforeEach(() => {
  account += 1
  sessionStorage.clear()
  sent = []
  answers = {'/config': () => reply(on), '/stories': () => reply({stories: []})}
  vi.stubGlobal('fetch', async (url, {method, body, headers} = {}) => {
    const path = url.replace('/recordings/api', '')
    sent.push({
      path,
      method,
      headers,
      body: typeof body === 'string' ? JSON.parse(body) : null,
    })
    const answer = answers[path] ?? answers[path.split('?')[0]]
    return answer ? answer() : reply({}, 404)
  })
  vi.stubGlobal('indexedDB', fakeIndexedDb())
  vi.stubGlobal('IDBKeyRange', FakeKeyRange)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  await restRecordings(state().auth)
  window.dispatchEvent(new Event('user:loggedout'))
  forgetRecordingsConfig()
  vi.unstubAllGlobals()
})

describe('while recording is off', () => {
  const ways = {
    'the service is missing': () => reply({}, 404),
    'the service is broken': () => reply({}, 502),
    'the answer is not from the service': () => new Response('<html></html>'),
    'the network is gone': () => Promise.reject(new TypeError('offline')),
    'the service says so': () => reply({enabled: false}),
    'the answer only looks like yes': () => reply({enabled: 'true'}),
  }
  it.each(Object.entries(ways))('shows nothing when %s', async (_name, way) => {
    answers['/config'] = way
    const button = await mount('grampsjs-record-button')
    const stories = await mount('grampsjs-stories', {person: 'p1'})
    for (const element of [button, stories]) {
      expect(element.hidden).toBe(true)
      expect(element.renderRoot.childElementCount).toBe(0)
    }
    expect(sent.every(({path}) => path === '/config')).toBe(true)
  })

  it('stops waiting after two seconds', async () => {
    vi.useFakeTimers()
    answers['/config'] = () => new Promise(() => {})
    const asked = recordingsConfig(state().auth)
    await vi.advanceTimersByTimeAsync(2001)
    expect(await asked).toBe(null)
  })

  it('says so on the page itself, and asks nothing else', async () => {
    answers['/config'] = () => reply({enabled: false})
    const page = await mount('grampsjs-view-record', {active: true})
    expect(words(page)).toContain("Recording isn't available right now.")
    expect(page.renderRoot.querySelector('button')).toBe(null)
  })
})

describe('on a slow line', () => {
  const asked = () => sent.filter(({path}) => path === '/config').length
  const go = path => window.history.replaceState({}, '', path)
  const after = ms => vi.advanceTimersByTimeAsync(ms)
  const openPage = async () => {
    const page = document.createElement('grampsjs-view-record')
    Object.assign(page, {appState: state(), active: true})
    document.body.append(page)
    await after(50)
    return page
  }
  const slow = (ms, answer) => () =>
    new Promise(resolve => {
      setTimeout(() => resolve(answer()), ms)
    })

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => go('/'))

  it('asks again on the next page, and not twice on the same', async () => {
    const {auth} = state()
    answers['/config'] = () => Promise.reject(new TypeError('offline'))
    go('/a')
    expect(await recordingsConfig(auth)).toBe(null)
    expect(await recordingsConfig(auth)).toBe(null)
    expect(asked()).toBe(1)
    answers['/config'] = () => reply(on)
    expect(await recordingsConfig(auth)).toBe(null)
    go('/b')
    const both = [recordingsConfig(auth), recordingsConfig(auth)]
    expect(await Promise.all(both)).toEqual([on, on])
    expect(asked()).toBe(2)
  })

  it('keeps an answer that came late for the next page', async () => {
    const {auth} = state()
    answers['/config'] = slow(5000, () => reply(on))
    go('/a')
    const first = recordingsConfig(auth)
    await after(2001)
    expect(await first).toBe(null)
    await after(4000)
    // Nothing appears on a page that did without it.
    expect(await recordingsConfig(auth)).toBe(null)
    go('/b')
    expect(await recordingsConfig(auth)).toEqual(on)
    expect(asked()).toBe(1)
  })

  it('uses the answer on the finish page after a short wait missed it', async () => {
    const appState = state()
    const config = {...on, features: {transcripts: true}}
    answers['/config'] = slow(5000, () => reply(config))
    answers['/stories/s1'] = () => reply(story)
    go('/record?story=s1')
    const short = recordingsConfig(appState.auth)
    const long = recordingsConfig(appState.auth, {patience: LONG_PATIENCE})
    await after(2100)
    expect(await short).toBeNull()

    const finish = document.createElement('grampsjs-story-finish')
    Object.assign(finish, {appState, storyId: story.id})
    document.body.append(finish)
    await after(3000)
    expect(await long).toEqual(config)
    expect(
      finish.renderRoot.querySelector('grampsjs-story-player').transcripts
    ).toBe(true)
    expect(asked()).toBe(1)
  })

  it('remembers a clean off answer', async () => {
    const answer = () => reply({enabled: false})
    const {auth} = state()
    answers['/config'] = answer
    for (const path of ['/a', '/b', '/a']) {
      go(path)
      // eslint-disable-next-line no-await-in-loop
      expect(await recordingsConfig(auth)).toBe(null)
    }
    expect(asked()).toBe(1)
    const page = await openPage()
    expect(words(page)).toContain("Recording isn't available right now.")
    expect(page.renderRoot.querySelector('#ask-again')).toBe(null)
    expect(asked()).toBe(1)
  })

  it.each([401, 404, 502])(
    'rechecks HTTP %s on another visit',
    async status => {
      const {auth} = state()
      answers['/config'] = () => reply({}, status)
      go('/a')
      expect(await recordingsConfig(auth)).toBeNull()
      expect(await recordingsConfig(auth)).toBeNull()
      expect(asked()).toBe(1)
      go('/b')
      answers['/config'] = () => reply(on)
      expect(await recordingsConfig(auth)).toEqual(on)
      expect(asked()).toBe(2)
    }
  )

  it('refreshes a usable provisional answer on retry and on a return visit', async () => {
    const {auth} = state()
    const provisional = {...on, retry: true}
    answers['/config'] = () => reply(provisional)
    go('/a')
    expect(await recordingsConfig(auth)).toEqual(provisional)
    expect(await recordingsConfig(auth)).toEqual(provisional)
    expect(asked()).toBe(1)
    expect(await recordingsConfig(auth, {again: true})).toEqual(provisional)
    expect(asked()).toBe(2)
    recordingsVisit('/b')
    // The router observed the departure without any config consumers there.
    answers['/config'] = () => reply(on)
    expect(await recordingsConfig(auth)).toEqual(on)
    expect(asked()).toBe(3)
  })

  it('shares three retries, each timed from the previous answer', async () => {
    const auth = state().auth
    answers['/config'] = slow(1000, () => reply({...on, retry: true}))
    const options = {patience: LONG_PATIENCE}
    const first = [
      recordingsConfig(auth, options),
      recordingsConfig(auth, options),
    ]
    await after(1000)
    await Promise.all(first)
    expect(asked()).toBe(1)
    for (const [index, delay] of [20000, 40000, 80000].entries()) {
      // eslint-disable-next-line no-await-in-loop
      await after(delay - 1)
      expect(asked()).toBe(index + 1)
      // eslint-disable-next-line no-await-in-loop
      await after(1001)
      expect(asked()).toBe(index + 2)
    }
    await after(180000)
    expect(asked()).toBe(4)
  })

  it('stops the schedule if an automatic request fails without a retry answer', async () => {
    const {auth} = state()
    answers['/config'] = () => reply({enabled: false, retry: true})
    await recordingsConfig(auth)
    answers['/config'] = () => reply({}, 503)
    await after(180000)
    expect(asked()).toBe(2)
    answers['/config'] = () => reply(on)
    expect(await recordingsConfig(auth, {again: true})).toEqual(on)
    expect(asked()).toBe(3)
  })

  it.each(['Try again', 'navigation'])(
    'joins an in-flight retry on %s and restarts the delay',
    async action => {
      const {auth} = state()
      answers['/config'] = () => reply({enabled: false, retry: true})
      await recordingsConfig(auth)
      answers['/config'] = slow(1000, answers['/config'])
      await after(20000)
      expect(asked()).toBe(2)
      if (action === 'navigation') go('/new')
      const retry = recordingsConfig(auth, {again: action === 'Try again'})
      await after(1000)
      expect(await retry).toBeNull()
      expect(asked()).toBe(2)
      answers['/config'] = () => reply({enabled: false})
      await after(19999)
      expect(asked()).toBe(2)
      await after(1)
      expect(asked()).toBe(3)
      await after(180000)
      expect(asked()).toBe(3)
    }
  )

  it.each(['sign-out', 'account switch', 'reading block', 'session abort'])(
    'cancels automatic config requests on %s',
    async stop => {
      const {auth} = state()
      const session = new AbortController()
      auth.session = {signal: session.signal}
      answers['/config'] = () => reply({enabled: false, retry: true})
      await recordingsConfig(auth)
      let expected = 1
      if (stop === 'sign-out') window.dispatchEvent(new Event('user:loggedout'))
      if (stop === 'account switch') {
        account += 1
        answers['/config'] = () => reply(on)
        await recordingsConfig(state().auth)
        expected += 1
      }
      if (stop === 'reading block') {
        auth.readingBlock = {code: 'member_break'}
        window.dispatchEvent(
          new CustomEvent('reading:blocked', {detail: {auth}})
        )
        clearReadingBlock(auth)
      }
      if (stop === 'session abort') session.abort()
      await after(180000)
      expect(asked()).toBe(expected)
    }
  )

  it('reveals a waiting Record button and page from one automatic answer', async () => {
    const appState = state()
    answers['/config'] = () => reply({enabled: false, retry: true})
    const button = document.createElement('grampsjs-record-button')
    button.appState = appState
    const page = document.createElement('grampsjs-view-record')
    Object.assign(page, {appState, active: true})
    document.body.append(button, page)
    await after(100)
    const placeholder = button.renderRoot.querySelector('a')
    expect(placeholder.hasAttribute('href')).toBe(false)
    expect(page.renderRoot.querySelector('#ask-again')).not.toBeNull()
    answers['/config'] = () => reply(on)
    await after(20000)
    expect(button.renderRoot.querySelector('a[href]')).toBe(placeholder)
    expect(words(page)).not.toContain("Recording isn't available right now.")
    expect(page.renderRoot.querySelector('#ask-again')).toBeNull()
    await after(180000)
    expect(asked()).toBe(2)
  })

  it('discards an automatic config answer from before a reading block', async () => {
    const {auth} = state()
    const provisional = () => reply({enabled: false, retry: true})
    answers['/config'] = provisional
    await recordingsConfig(auth)
    const stale = Promise.withResolvers()
    answers['/config'] = () => stale.promise
    await after(20000)
    expect(asked()).toBe(2)
    auth.readingBlock = {code: 'member_break'}
    window.dispatchEvent(new CustomEvent('reading:blocked', {detail: {auth}}))
    expect(isConfigRetrying(auth)).toBe(false)
    clearReadingBlock(auth)
    answers['/config'] = provisional
    window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
    await after(0)
    expect(asked()).toBe(3)
    expect(isConfigRetrying(auth)).toBe(true)
    stale.resolve(provisional())
    answers['/config'] = () => reply(on)
    await after(19999)
    expect(asked()).toBe(3)
    await after(1)
    await after(180000)
    expect(asked()).toBe(4)
    expect(await recordingsConfig(auth)).toEqual(on)
    expect(isConfigRetrying(auth)).toBe(false)
  })

  it('uses a late config on the next visit to a person page', async () => {
    answers['/config'] = slow(3000, () => reply(on))
    go('/person/I1')
    const page = document.createElement('grampsjs-stories')
    Object.assign(page, {person: 'p1', appState: state()})
    document.body.append(page)
    await after(3100)
    expect(page.hidden).toBe(true)
    recordingsVisit('/people')
    page.appState = {...page.appState, path: {page: 'person', pageId: 'I1'}}
    await after(100)
    expect(page.hidden).toBe(false)
    expect(page.renderRoot.querySelector('grampsjs-record-button').hidden).toBe(
      false
    )
    expect(asked()).toBe(1)
  })

  it('asks again for a mounted button on navigation after an outage', async () => {
    answers['/config'] = () => reply({}, 503)
    const button = document.createElement('grampsjs-record-button')
    button.appState = state()
    document.body.append(button)
    await after(100)
    expect(button.hidden).toBe(true)
    expect(asked()).toBe(1)
    answers['/config'] = () => reply(on)
    go('/next')
    button.appState = {...button.appState, path: {page: 'next'}}
    await after(100)
    expect(button.hidden).toBe(false)
    expect(asked()).toBe(2)
  })

  it.each([true, false])(
    'reserves a standalone button while config is slow (enabled: %s)',
    async enabled => {
      answers['/config'] = slow(3000, () => reply({enabled}))
      const button = document.createElement('grampsjs-record-button')
      button.appState = state()
      let top = 10
      button.getBoundingClientRect = () => ({top, bottom: top + 56})
      document.body.append(button)
      await after(1)
      const placeholder = button.renderRoot.querySelector('a')
      expect(button.hidden).toBe(false)
      expect(placeholder.hasAttribute('href')).toBe(false)
      await after(3000)
      expect(button.hidden).toBe(false)
      expect(button.renderRoot.querySelector('a[href]')).toBe(
        enabled ? placeholder : null
      )
      if (!enabled) {
        top = -60
        window.dispatchEvent(new Event('scroll'))
        await after(0)
        expect(button.hidden).toBe(true)
        go('/next')
        forgetRecordingsConfig()
        const next = document.createElement('grampsjs-record-button')
        next.appState = button.appState
        document.body.append(next)
        await next.updateComplete
        expect(next.hidden).toBe(true)
        expect(asked()).toBe(2)
        account += 1
        const other = document.createElement('grampsjs-record-button')
        other.appState = state()
        document.body.append(other)
        await other.updateComplete
        expect(other.hidden).toBe(false)
      } else expect(asked()).toBe(1)
    }
  )

  it('skips a config send if its token arrives after the retry', async () => {
    const {auth} = state()
    const token = await auth.getValidAccessToken()
    let release
    auth.getValidAccessToken = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            release = resolve
          })
      )
      .mockResolvedValue(token)
    const first = recordingsConfig(auth, {patience: LONG_PATIENCE})
    await after(LONG_PATIENCE + 1)
    expect(await first).toBeNull()
    expect(await recordingsConfig(auth, {again: true})).toEqual(on)
    release(token)
    await after(50)
    expect(asked()).toBe(1)
  })

  it.each([true, false])(
    'places a late button safely (below: %s)',
    async below => {
      answers['/config'] = slow(3000, () => reply(on))
      const button = document.createElement('grampsjs-record-button')
      button.appState = state()
      const parent = document.createElement('div')
      parent.getBoundingClientRect = () => ({
        top: below ? window.innerHeight : 0,
      })
      parent.append(button)
      document.body.append(parent)
      await after(3100)
      expect(button.renderRoot.querySelector('a')?.getAttribute('href')).toBe(
        '/record'
      )
      go('/next')
      button.appState = {...button.appState, path: {page: 'next'}}
      await after(100)
      expect(button.renderRoot.querySelector('a')?.getAttribute('href')).toBe(
        '/record'
      )
      expect(asked()).toBe(1)
    }
  )

  it('waits longer on the record page', async () => {
    answers['/config'] = slow(8000, () => reply(on))
    const page = await openPage()
    await after(7000)
    expect(words(page)).toBe('Loading…')
    await after(1500)
    expect(page.renderRoot.querySelector('h1').textContent).toBe('Tell a story')
    expect(words(page)).not.toContain("isn't available")
    expect(asked()).toBe(1)
  })

  it('offers another try there, and asks only then', async () => {
    answers['/config'] = () => new Promise(() => {})
    const page = await openPage()
    await after(9000)
    expect(words(page)).toBe('Loading…')
    await after(1500)
    expect(words(page)).toContain("Recording isn't available right now.")
    await after(60000)
    expect(asked()).toBe(1)
    answers['/config'] = slow(3000, () => reply(on))
    page.renderRoot.querySelector('#ask-again').click()
    await after(100)
    expect(words(page)).toBe('Loading…')
    await after(3500)
    expect(asked()).toBe(2)
    expect(words(page)).not.toContain("isn't available")
    expect(page._config).toEqual(on)
  })

  it('changes nothing with an answer after the person left', async () => {
    answers['/config'] = slow(5000, () => reply(on))
    const page = await openPage()
    page.active = false
    await after(6000)
    expect(page._config).toBe(undefined)
    expect(page._recorder).toBe(null)
    page.active = true
    await after(100)
    expect(page._config).toEqual(on)
    expect(asked()).toBe(1)
  })
})

describe('the Record button', () => {
  it('opens the recorder as a full page load, from this item', async () => {
    const button = await mount('grampsjs-record-button', {from: 'person:p1'})
    const link = button.renderRoot.querySelector('a')
    expect(link.getAttribute('href')).toBe('/record?from=person%3Ap1')
    expect(link.getAttribute('rel')).toBe('external')
    expect(link.textContent.trim()).toBe('Record')
  })

  it('goes away on a kind of phone that is paused', async () => {
    answers['/config'] = () => reply({...on, can_record: false})
    expect((await mount('grampsjs-record-button')).hidden).toBe(true)
  })

  const shown = view =>
    [...view.renderRoot.querySelectorAll('grampsjs-record-button')].filter(
      button => !button.hidden
    )
  const readers = [
    ['a linked reader', {handle: 'p9'}, true],
    ['a reader who may be linked', undefined, true],
    ['a reader without a link', null, false],
  ]
  it.each(readers)('stands once on Home for %s', async (_n, linked, inside) => {
    const appState = state({linkedPerson: linked})
    const home = await mount('grampsjs-view-dashboard', {
      active: true,
      appState,
    })
    const buttons = shown(home)
    expect(buttons).toHaveLength(1)
    const [button] = buttons
    const {parentElement: around} = button.parentElement
    expect(around.localName).toBe('grampsjs-personal-home')
    expect(around.slot).toBe(inside ? 'welcome' : '')
    expect(!!button.closest('grampsjs-member-home')).toBe(inside)
  })

  it.each(readers)(
    'leaves Home alone while off, for %s',
    async (_n, linked) => {
      answers['/config'] = () => reply({enabled: false})
      const appState = state({linkedPerson: linked})
      const home = await mount('grampsjs-view-dashboard', {
        active: true,
        appState,
      })
      expect(shown(home)).toHaveLength(0)
    }
  )

  // Home as it is while its pictures are on their way, and once they are there
  const onHome = async ({isOnItsWay}) => {
    const home = document.createElement('grampsjs-personal-home')
    Object.defineProperty(home, 'isOnItsWay', {get: () => isOnItsWay})
    const button = document.createElement('grampsjs-record-button')
    button.appState = state()
    home.append(button)
    document.body.append(home)
    await settle()
    return button
  }
  const link = button => button.renderRoot.querySelector('a')
  const answerLate = () => {
    let answer
    answers['/config'] = () =>
      new Promise(resolve => {
        answer = config => resolve(reply(config))
      })
    return config => answer(config)
  }

  it('comes while the pictures of Home are on their way', async () => {
    const button = await onHome({isOnItsWay: true})
    expect(button.hidden).toBe(false)
    expect(link(button).getAttribute('href')).toBe('/record')
  })

  it('waits for the next visit when Home stands already', async () => {
    const button = await onHome({isOnItsWay: false})
    expect(button.hidden).toBe(true)
    expect(link(button)).toBe(null)
    button.visit += 1
    await settle()
    expect(button.hidden).toBe(false)
    expect(link(button).getAttribute('href')).toBe('/record')
  })

  it.each([
    ['scroll', false],
    ['navigation', false],
    ['scroll', true],
    ['navigation', true],
  ])(
    'shows a first Home link on %s (automatic repeat: %s)',
    async (action, repeats) => {
      vi.useFakeTimers()
      if (repeats)
        answers['/config'] = () => reply({enabled: false, retry: true})
      else
        answers['/config'] = () =>
          new Promise(resolve => {
            setTimeout(() => resolve(reply(on)), 3000)
          })
      const home = document.createElement('grampsjs-personal-home')
      Object.defineProperty(home, 'isOnItsWay', {value: false})
      let top = 10
      home.getBoundingClientRect = () => ({top, bottom: top + 56})
      const button = document.createElement('grampsjs-record-button')
      button.appState = state()
      home.append(button)
      document.body.append(home)
      await vi.advanceTimersByTimeAsync(0)
      answers['/config'] = () => reply(on)
      await vi.advanceTimersByTimeAsync(repeats ? 20000 : 3000)
      expect(link(button)).toBeNull()
      window.dispatchEvent(new Event('scroll'))
      await button.updateComplete
      expect(link(button)).toBeNull()
      if (action === 'scroll') {
        top = -60
        window.dispatchEvent(new Event('scroll'))
      } else {
        window.history.replaceState({}, '', '/people')
        recordingsVisit()
        window.history.replaceState({}, '', '/')
        button.visit += 1
      }
      await vi.advanceTimersByTimeAsync(0)
      expect(link(button)?.getAttribute('href')).toBe('/record')
      expect(sent.filter(({path}) => path === '/config')).toHaveLength(
        repeats ? 2 : 1
      )
    }
  )

  it('keeps its place from the start when it was there before', async () => {
    await onHome({isOnItsWay: true})
    document.body.replaceChildren()
    forgetRecordingsConfig()
    const answer = answerLate()
    const button = await onHome({isOnItsWay: false})
    expect(button.hidden).toBe(false)
    expect(link(button).className).toContain('waits')
    expect(link(button).hasAttribute('href')).toBe(false)
    answer(on)
    await settle()
    expect(link(button).className).not.toContain('waits')
    expect(link(button).getAttribute('href')).toBe('/record')
  })

  it('leaves no gap with the visit after the service went off', async () => {
    await onHome({isOnItsWay: true})
    document.body.replaceChildren()
    forgetRecordingsConfig()
    const answer = answerLate()
    const button = await onHome({isOnItsWay: false})
    button.getBoundingClientRect = () => ({top: 10, bottom: 66})
    answer({enabled: false})
    await settle()
    // Nothing moves under the reader's eyes.
    expect(button.hidden).toBe(false)
    expect(link(button).hasAttribute('href')).toBe(false)
    button.visit += 1
    await settle()
    expect(button.hidden).toBe(true)
    document.body.replaceChildren()
    expect((await onHome({isOnItsWay: true})).hidden).toBe(true)
  })

  it('needs no pictures in the tree', async () => {
    const appState = state({dbInfo: {object_counts: {people: 0}}})
    const home = await mount('grampsjs-view-dashboard', {
      active: true,
      appState,
    })
    expect(shown(home)).toHaveLength(1)
  })
})

describe('the recorder’s page', () => {
  const stream = kinds => ({
    getAudioTracks: () => kinds.filter(({kind}) => kind === 'audio'),
    getVideoTracks: () => kinds.filter(({kind}) => kind === 'video'),
  })
  const track = kind => ({
    kind,
    readyState: 'live',
    getSettings: () => ({}),
    stop() {},
  })
  class Recorder {
    static isTypeSupported = type => /webm/.test(type)

    constructor() {
      this.state = 'inactive'
    }

    start() {
      this.state = 'recording'
    }

    stop() {
      this.state = 'inactive'
      queueMicrotask(() => this.onstop?.())
    }

    requestData() {}
  }
  let getUserMedia
  beforeEach(() => {
    getUserMedia = vi.fn(async ({video}) =>
      stream([track('audio'), ...(video ? [track('video')] : [])])
    )
    vi.stubGlobal('MediaRecorder', Recorder)
    vi.stubGlobal('MediaStream', function Stream(tracks) {
      return stream(tracks)
    })
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Linux; Android 16)',
      maxTouchPoints: 5,
      mediaDevices: {getUserMedia, enumerateDevices: async () => []},
    })
  })
  const open = () => mount('grampsjs-view-record', {active: true})
  const press = async (page, selector) => {
    page.renderRoot.querySelector(selector).click()
    await settle()
  }
  const outcomes = () =>
    sent.filter(({path}) => path === '/outcome').map(({body}) => body)

  it('names two browsers when this one cannot record', async () => {
    vi.stubGlobal('MediaRecorder', undefined)
    const page = await open()
    const note = page.renderRoot.querySelector('#unable')
    expect(note.textContent.replace(/\s+/g, ' ').trim()).toBe(
      "Recording doesn't work in this browser yet. Try Safari on an iPhone, or Chrome on Android."
    )
    expect(page.renderRoot.querySelector('.record')).toBe(null)
    expect(outcomes()).toEqual([{step: 'start', result: 'unsupported'}])
  })

  it('says that it gets ready as soon as Record is tapped', async () => {
    const wait = {}
    const until = name =>
      new Promise(resolve => {
        wait[name] = resolve
      })
    const page = await open()
    answers['/stories'] = async () => {
      await until('service')
      return reply({id: 's7'}, 201)
    }
    getUserMedia.mockImplementation(async () => {
      await until('camera')
      return stream([track('audio')])
    })
    const button = () => page.renderRoot.querySelector('.record')
    const said = () =>
      page.renderRoot.querySelector('.hidden-words[role=status]').textContent
    button().click()
    await page.updateComplete
    // First while the service is asked, then while the camera opens
    for (const name of ['service', 'camera']) {
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(wait[name]).toBeTruthy())
      // eslint-disable-next-line no-await-in-loop
      await page.updateComplete
      expect(button().textContent.trim()).toBe('Getting ready…')
      expect(button().disabled).toBe(true)
      expect(said()).toBe('Getting ready…')
      wait[name]()
    }
    await vi.waitFor(() => expect(said()).toBe('Recording audio'))
  })

  it('explains a refusal and offers to try again', async () => {
    getUserMedia.mockRejectedValue(
      Object.assign(new Error('no'), {name: 'NotAllowedError'})
    )
    const page = await open()
    await press(page, '.record')
    const said = words(page)
    expect(said).toContain("Recording didn't start. Nothing was recorded.")
    expect(said).toContain('The microphone isn’t allowed on this site yet.')
    expect(said).toContain('On Android:')
    expect(said).not.toContain("doesn't work in this browser")
    expect(outcomes()).toEqual([{step: 'permission', result: 'refused'}])
    getUserMedia.mockImplementation(async () => stream([track('audio')]))
    await press(page, '#try-again')
    expect(page.renderRoot.querySelector('.stop')).toBeTruthy()
    expect(page.renderRoot.querySelector('#problem')).toBe(null)
  })

  it.each([
    [429, 'daily_limit'],
    [409, 'storage_full'],
  ])('shows the words of %s %s before the camera', async (status, error) => {
    answers['/stories'] = () =>
      reply({error, message: 'Come back tomorrow.'}, status)
    const page = await open()
    await press(page, '.record')
    expect(words(page)).toContain('Come back tomorrow.')
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it.each(['closed', 'too_late'])(
    'says when the service takes no more of an earlier story: %s',
    async code => {
      const page = await open()
      const detail = {key: 'earlier', status: 409, code, words: 'In words.'}
      page._uploader.refused.set('earlier', 409)
      page._uploader.dispatchEvent(new CustomEvent('refused', {detail}))
      await settle()
      const note = page.renderRoot.querySelector('#refusal').textContent
      expect(note.replace(/\s+/g, ' ').trim()).toBe(
        'In words. This device keeps what isn’t saved yet.'
      )
      page._uploader.refused.clear()
    }
  )

  it('keeps the notice of a full phone after Stop, and promises nothing', async () => {
    const page = await open()
    page._voiceOnly = true
    await press(page, '.record')
    const recorder = page._recorder
    recorder.full = true
    page.requestUpdate()
    await settle()
    const notice =
      'This phone is almost full. Keep this page open until your story is sent.'
    const notes = element =>
      element.renderRoot.querySelector('#full-device')?.textContent.trim()
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome Mobile',
    })
    page.requestUpdate()
    await settle()
    expect(notes(page)).toBe(notice)
    await sharedOutbox().addPart({
      story: recorder.key,
      take: 0,
      seq: 0,
      data: new ArrayBuffer(3),
      ms: 4000,
    })
    page._waiting = true
    await settle()
    expect(words(page)).not.toContain('is on this device')
    page._finishing = {key: recorder.key, full: true}
    await settle()
    const finish = page.renderRoot.querySelector('grampsjs-story-finish')
    finish._waiting = true
    await settle()
    expect(notes(finish)).toBe(notice)
    expect(words(finish)).toContain('No connection.')
    expect(words(finish)).not.toMatch(/keeps|on this device/)
  })

  it('asks once more before a story leaves the device for good', async () => {
    await sharedOutbox().addStory({key: 'gone', account: `reader-${account}`})
    await sharedOutbox().addPart({
      story: 'gone',
      take: 0,
      seq: 0,
      data: new ArrayBuffer(3),
      ms: 4000,
    })
    const page = await open()
    const discard = page.renderRoot.querySelector('grampsjs-story-discard')
    await press(discard, '#discard')
    expect(words(discard)).toContain(
      "Delete this recording? It hasn't been sent, so nobody can restore it."
    )
    await press(discard, '#no')
    expect(await sharedOutbox().story('gone')).toBeTruthy()
    await press(discard, '#discard')
    await press(discard, '#yes')
    expect(await sharedOutbox().story('gone')).toBe(undefined)
    expect(words(page)).toContain('Deleted from this device.')
    expect(page.renderRoot.querySelector('.unfinished')).toBe(null)
  })

  it('offers to delete a story that is over and still waits here', async () => {
    const key = 'stuck'
    const page = await open()
    await sharedOutbox().addStory({
      key,
      account: `reader-${account}`,
      remoteId: 's5',
      finished: true,
    })
    const part = {story: key, take: 0, data: new ArrayBuffer(3), ms: 4000}
    await sharedOutbox().addPart({...part, seq: 0})
    await sharedOutbox().addPart({...part, seq: 1})
    await sharedOutbox().markSent({...part, seq: 0})
    page._uploader.refused.set(key, 409)
    await page._refresh()
    await settle()
    expect(words(page)).toContain('Your last story is waiting on this device.')
    expect(page.renderRoot.querySelector('.go-on')).toBe(null)
    await press(page, '.unfinished .finish')
    const finish = page.renderRoot.querySelector('grampsjs-story-finish')
    const discard = finish.renderRoot.querySelector('grampsjs-story-discard')
    await press(discard, '#discard')
    expect(words(discard)).toContain(
      'For 30 days, a family admin can restore the part that was sent.'
    )
    await press(discard, '#yes')
    expect(words(finish)).toContain('It’s no longer on this device.')
    expect(await sharedOutbox().takes(key)).toEqual([])
  })

  it('says that a story waits for its owner to be online and signed in', async () => {
    const page = await open()
    page._finishing = {key: 'waits'}
    await settle()
    const finish = page.renderRoot.querySelector('grampsjs-story-finish')
    finish._waiting = true
    finish._choice = 'share'
    await settle()
    expect(words(finish)).toContain(
      "No connection. Your story is on this device, and it's sent when you're online and signed in here."
    )
    expect(words(finish)).toContain(
      "Your choice is on this device, and it counts when you're online and signed in here."
    )
  })

  it('asks again under the same key after a lost answer', async () => {
    let asked = 0
    answers['/stories'] = () => {
      asked += 1
      return asked === 1
        ? Promise.reject(new TypeError('offline'))
        : reply({id: 's7'}, 201)
    }
    const page = await open()
    page._voiceOnly = true
    asked = 0
    await press(page, '.record')
    page._recorder._addData(page._recorder._take, new Blob(['one']))
    const posts = () =>
      sent.filter(({path, method}) => path === '/stories' && method === 'POST')
    await vi.waitFor(() => expect(posts()).toHaveLength(2))
    const [first, second] = posts().map(
      ({headers}) => headers['Idempotency-Key']
    )
    expect(first).toBe(page._recorder.key)
    expect(second).toBe(first)
    await vi.waitFor(() =>
      expect(sent.some(({path}) => /takes$/.test(path))).toBe(true)
    )
    const take = sent.find(({path}) => /takes$/.test(path))
    // The service allows no other characters.
    expect(take.headers['Idempotency-Key']).toMatch(/^[A-Za-z0-9._~-]{1,128}$/)
    expect(take.headers['Idempotency-Key']).toBe(`${first}.0`)
  })

  // The service refuses a key that comes back with other words.
  it('repeats the request word for word after a reload', async () => {
    window.history.replaceState({}, '', '/record?from=person:p1')
    let isDown = true
    answers['/stories'] = () =>
      isDown ? Promise.reject(new TypeError('offline')) : reply({id: 's7'}, 201)
    getUserMedia.mockRejectedValue(
      Object.assign(new Error('no'), {name: 'NotAllowedError'})
    )
    const posts = () =>
      sent.filter(({path, method}) => path === '/stories' && method === 'POST')
    const first = await open()
    await press(first, '.record')
    const [plan] = await sharedOutbox().stories(`reader-${account}`)
    expect(plan.key).toBe(posts()[0].headers['Idempotency-Key'])
    first.remove()

    const page = await open()
    // The name of the person arrives between the tries.
    page._spark.title = 'Rowan Finch'
    getUserMedia.mockImplementation(async () => stream([track('audio')]))
    await press(page, '.record')
    page._recorder._addData(page._recorder._take, new Blob(['one']))
    isDown = false
    page._uploader.wake()
    await vi.waitFor(() =>
      expect(sent.some(({path}) => /s7.takes$/.test(path))).toBe(true)
    )
    const all = posts().map(({headers, body}) => [
      headers['Idempotency-Key'],
      JSON.stringify(body),
    ])
    expect(all.length).toBeGreaterThan(2)
    expect(new Set(all.map(String)).size).toBe(1)
    expect(posts()[0].body.spark).toMatchObject({type: 'person', handle: 'p1'})
    window.history.replaceState({}, '', '/')
    // The next story is another one.
    expect(page._planned).toBe(null)
  })

  it('leaves nothing behind when the service wants no story', async () => {
    answers['/stories'] = () =>
      reply({error: 'daily_limit', message: 'Come back tomorrow.'}, 429)
    await press(await open(), '.record')
    expect(await sharedOutbox().stories(`reader-${account}`)).toEqual([])
  })

  it('warns before the longest story and then saves it', async () => {
    getUserMedia.mockImplementation(async () => stream([track('audio')]))
    const page = await open()
    await press(page, '.record')
    const minutes = vi.spyOn(page._recorder, 'elapsedMs', 'get')
    minutes.mockReturnValue(109 * 60000)
    page.requestUpdate()
    await page.updateComplete
    expect(page.renderRoot.querySelector('#ends-soon')).toBe(null)
    minutes.mockReturnValue(110 * 60000)
    page.requestUpdate()
    await page.updateComplete
    expect(words(page)).toContain('10 minutes left in this recording.')
    minutes.mockReturnValue(120 * 60000)
    await vi.waitFor(() =>
      expect(
        page.renderRoot.querySelector('grampsjs-story-finish')?.longest
      ).toBe(7200000)
    )
  })

  it('says that it records the voice only when there is no camera', async () => {
    getUserMedia.mockImplementation(async ({video}) => {
      if (video) throw Object.assign(new Error(''), {name: 'NotFoundError'})
      return stream([track('audio')])
    })
    const page = await open()
    await press(page, '.record')
    expect(words(page)).toContain(
      'No camera found, so this records your voice only.'
    )
  })

  it('pauses recording but not the rest when the service says so', async () => {
    answers['/config'] = () => reply({...on, can_record: false})
    answers['/stories'] = () => reply({stories: [{...story, can: ['share']}]})
    const page = await open()
    expect(words(page)).toContain(
      'Recording is paused on this kind of phone for now. Your saved stories are safe.'
    )
    expect(page.renderRoot.querySelector('.record')).toBe(null)
    expect(page.renderRoot.querySelector('grampsjs-story-card')).toBeTruthy()
  })

  it('always links to the privacy policy, and says nothing of it', async () => {
    for (const isFirst of [false, true]) {
      forgetRecordingsConfig()
      answers['/config'] = () => reply({...on, first_notice: isFirst})
      // eslint-disable-next-line no-await-in-loop
      const page = await open()
      const link = page.renderRoot.querySelector('#policy')
      expect(link.getAttribute('href')).toBe('/privacy')
      // The recorder stays open behind it.
      expect(link.getAttribute('target')).toBe('_blank')
      expect(words(page)).not.toMatch(/admins|near you/)
    }
  })
})

describe('a story that this device cannot play yet', () => {
  const notReady =
    "This story isn't ready for this device yet. Please try again in a few minutes."
  const ask = canPlay => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue(canPlay)
    answers['/stories/s1/media'] = () =>
      reply({take: 't1', mime: 'video/webm;codecs=vp8', parts: ['https://b/1']})
    answers['https://b/1'] = () => new Response('part')
  }
  afterEach(() => vi.restoreAllMocks())

  it('says so before it gets the parts', async () => {
    ask('')
    const player = await mount('grampsjs-story-player', {story, eager: true})
    await vi.waitFor(() => expect(words(player)).toContain(notReady))
    expect(sent.some(({path}) => path === 'https://b/1')).toBe(false)
    expect(player.renderRoot.querySelector('video').hidden).toBe(true)
  })

  it('passes over a take without anything in it', async () => {
    ask('maybe')
    const takes = [
      {take: 't0', kind: 'video', duration_ms: 3000, parts: 0},
      {...story.takes[0], parts: 16},
    ]
    await mount('grampsjs-story-player', {
      story: {...story, takes},
      eager: true,
    })
    await vi.waitFor(() =>
      expect(sent.some(({path}) => path === 'https://b/1')).toBe(true)
    )
    expect(sent.some(({path}) => /take=t0/.test(path))).toBe(false)
  })

  it('does not play silence when a take turns out to be empty', async () => {
    ask('maybe')
    answers['/stories/s1/media'] = () => reply({take: 't1', parts: []})
    const player = await mount('grampsjs-story-player', {story, eager: true})
    await vi.waitFor(() =>
      expect(words(player)).toContain("This recording doesn't play yet.")
    )
  })

  it('does not turn away what Chrome recorded itself', () => {
    const media = {canPlayType: type => (/vp09/.test(type) ? 'probably' : '')}
    expect(mayPlay('video/mp4;codecs=vp9,opus', media)).toBe(true)
    expect(mayPlay('video/webm;codecs=vp8,opus', media)).toBe(false)
    expect(mayPlay('', media)).toBe(true)
  })

  it('plays the file that the home computer made meanwhile', async () => {
    ask('')
    const player = await mount('grampsjs-story-player', {story, eager: true})
    await vi.waitFor(() => expect(words(player)).toContain(notReady))
    answers['/stories/s1/media'] = () => reply({processed: 'https://b/all.mp4'})
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue()
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
    player.renderRoot.querySelector('.play').click()
    await vi.waitFor(() => expect(play).toHaveBeenCalled())
    expect(words(player)).not.toContain(notReady)
  })

  it('says so when the player gives up on the file', async () => {
    ask('maybe')
    const player = await mount('grampsjs-story-player', {story})
    const media = player.renderRoot.querySelector('video')
    Object.defineProperty(media, 'error', {get: () => ({code: 4})})
    player._shown = 0
    player._retriedAt = 0
    media.dispatchEvent(new Event('error'))
    await settle()
    expect(words(player)).toContain(notReady)
    expect(media.hidden).toBe(true)
  })
})

describe('what a story allows', () => {
  const labels = card =>
    [
      ...card.renderRoot
        .querySelector('grampsjs-story-actions')
        .renderRoot.querySelectorAll('button'),
    ].map(button => button.textContent.trim())

  it('shows only the actions that the service names', async () => {
    const card = await mount('grampsjs-story-card', {story})
    expect(labels(card)).toEqual([])
    expect(card.renderRoot.querySelector('#credits')).toBe(null)
    card.story = {...story, can: ['hide']}
    await settle()
    expect(labels(card)).toContain('Hide this story about me')
    expect(labels(card)).not.toContain('Delete')
    card.story = {...story, can: ['edit']}
    await settle()
    expect(card.renderRoot.querySelector('#credits')).toBeTruthy()
  })

  const told = {storyteller: {person: 'p9', name: 'Wren Finch'}}
  const quiet = card => card.renderRoot.querySelector('#ask')

  it('sends a storyteller to an admin when only that is left', async () => {
    const card = await mount('grampsjs-story-card', {
      story: {...story, ...told, can: ['hide']},
    })
    expect(quiet(card).textContent.trim()).toBe(
      'Is this your story? Ask a family admin to change who can hear it.'
    )
    expect(labels(card)).toEqual(['Hide this story about me'])
  })

  it('says nothing of it to a recorder, or to others', async () => {
    const card = await mount('grampsjs-story-card', {
      story: {...story, ...told, can: ['private', 'delete']},
    })
    expect(quiet(card)).toBe(null)
    const recorder = {...story.recorder, you: true}
    card.story = {...story, ...told, recorder, can: []}
    await settle()
    expect(quiet(card)).toBe(null)
    card.story = {...story, can: ['hide']}
    await settle()
    expect(quiet(card)).toBe(null)
  })

  it('says who can hear a private story, by whose story it is', async () => {
    const mine = 'Only you and family admins can hear it.'
    const theirs = `${mine} The storyteller can too, once an admin has confirmed who they are.`
    const after = async teller => {
      const told = {...story, storyteller: teller, can: ['private']}
      const card = await mount('grampsjs-story-card', {story: told})
      const actions = card.renderRoot.querySelector('grampsjs-story-actions')
      actions.renderRoot.querySelector('#private').click()
      await settle()
      answers['/stories/s1'] = () => reply(told)
      const finish = await mount('grampsjs-story-finish', {storyId: story.id})
      await settle()
      finish._chosen({action: 'private'})
      await settle()
      return [words(actions), words(finish)]
    }
    const [asked, done] = await after({person: 'p9', name: 'Wren Finch'})
    expect(asked).toContain(`${mine} After the storyteller’s death`)
    expect(done).toContain(mine)
    expect(done).not.toContain('The storyteller can too')
    for (const said of await after({person: 'p2', name: 'Aster Finch'}))
      expect(said).toContain(theirs)
  })

  it('says that an admin looks first when the service holds it', async () => {
    const card = await mount('grampsjs-story-card', {
      story: {...story, visibility: 'held', can: ['private', 'delete']},
    })
    const sentence =
      'A family admin will look at this before the family hears it.'
    expect(words(card)).toContain(sentence)
    card.story = {...story, visibility: 'shared'}
    await settle()
    expect(words(card)).not.toContain(sentence)

    const finish = await mount('grampsjs-story-finish', {storyId: story.id})
    finish._chosen({action: 'held'})
    await settle()
    expect(words(finish)).toContain(sentence)
    expect(words(finish)).not.toContain('can hear this story now')
  })

  it('tells an admin what the service found for a story', async () => {
    const card = extra =>
      mount('grampsjs-story-card', {story: {...story, ...extra}})
    const found = {pieces: 2, bytes: 10, notice: 'Two pieces were found.'}
    expect(words(await card({found}))).toContain('Two pieces were found.')
    const none = await card({found: null})
    expect(none.renderRoot.querySelector('#found')).toBe(null)
  })

  it('tells an admin who hid a story, and what to know first', async () => {
    const card = await mount('grampsjs-story-card', {
      story: {
        ...story,
        visibility: 'hidden',
        hides: [
          {
            at: '2026-12-22T10:00:00Z',
            person: 'p1',
            name: 'Rowan Finch',
            hidden_as: 'subject',
            person_confirmed: false,
          },
        ],
        notice: 'Somebody may have hidden this story before.',
        can: ['share'],
      },
    })
    expect(words(card)).toContain('Hidden by Rowan Finch')
    expect(words(card)).toContain('Not confirmed yet')
    expect(words(card)).toContain('Somebody may have hidden this story before.')
  })

  it('takes a hidden story off the page of the person', async () => {
    answers['/stories'] = () => reply({stories: [{...story, can: ['hide']}]})
    const page = await mount('grampsjs-stories', {person: 'p1'})
    const card = page.renderRoot.querySelector('grampsjs-story-card')
    answers['/stories/s1/hide'] = () => reply({id: 's1', can: []})
    card.renderRoot.querySelector('grampsjs-story-actions').dispatchEvent(
      new CustomEvent('story:action', {
        bubbles: true,
        composed: true,
        detail: {action: 'hide'},
      })
    )
    await settle()
    expect(sent.map(({headers: _headers, ...call}) => call)).toContainEqual({
      path: '/stories/s1/hide',
      method: 'POST',
      body: {},
    })
    expect(page.renderRoot.querySelector('grampsjs-story-card')).toBe(null)
  })
})

describe('New stories usage', () => {
  const notice =
    "Transcripts are hidden for now. The service is checking which words were removed. This ends by itself once Damien's home computer answers."
  const open = (transcripts, canEdit = true) => {
    answers['/config'] = () => reply({...on, features: {transcripts: false}})
    answers['/usage'] = () => reply({hours: 1, transcripts})
    return mount('grampsjs-view-new-stories', {
      active: true,
      appState: state({permissions: {canEdit}}),
    })
  }

  it('shows one quiet removal notice beside the usage totals', async () => {
    const page = await open({blocked: 'missing_removals'})
    const line = page.renderRoot.querySelector('#usage + p.quiet')
    expect(line?.textContent.trim()).toBe(notice)
    expect(words(page).split(notice)).toHaveLength(2)
  })

  it.each([
    ['another reason', {blocked: 'checking_removals'}, true],
    ['no reason', {}, true],
    ['no transcript usage', undefined, true],
    ['a non-admin', {blocked: 'missing_removals'}, false],
  ])('omits the removal notice for %s', async (_name, transcripts, canEdit) => {
    const page = await open(transcripts, canEdit)
    expect(words(page)).not.toContain(notice)
  })
})

describe('the words', () => {
  const say = (text, ...values) =>
    values.reduce((all, value) => all.replace('%s', value), text)

  it('claims as saved only what the service has', () => {
    expect(savedWords({savedMs: 241000, recordedMs: 241000}, say)).toBe(
      'The first 4 minutes are saved.'
    )
    expect(savedWords({savedMs: 119000, recordedMs: 150000}, say)).toBe(
      'The first minute is saved. The rest is still sending.'
    )
    expect(savedWords({savedMs: 0, recordedMs: 9000}, say)).toBe(
      'Your story is still sending.'
    )
  })

  it('are all in the file for translators', () => {
    const missing = recordingStrings().filter(text => !(text in strings))
    expect(missing).toEqual([])
  })

  it('fit the device in hand', () => {
    expect(permissionHelp('iPhone')).toMatch(/^On an iPhone/)
    expect(permissionHelp('Macintosh', 5)).toMatch(/^On an iPhone/)
    expect(permissionHelp('Macintosh', 0)).toMatch(/^On a computer/)
  })

  it('read where the recording began', () => {
    expect(readSpark('?from=person:p1')).toMatchObject({
      type: 'person',
      handle: 'p1',
    })
    expect(readSpark('?from=media:m1')?.type).toBe('photo')
    expect(readSpark('?from=family:f1')).toBe(null)
    expect(readSpark('?from=person:../x')).toBe(null)
  })
})

describe('the report of how a step went', () => {
  it.each([
    ['an iPad that says it is a Mac', 'Mozilla/5.0 (Macintosh)', 5, 'touch'],
    ['a Mac', 'Mozilla/5.0 (Macintosh)', 0, undefined],
    ['an Android phone', 'Mozilla/5.0 (Linux; Android 16)', 5, undefined],
  ])('names the device with every request: %s', async (_name, ...device) => {
    const [userAgent, maxTouchPoints, expected] = device
    vi.stubGlobal('navigator', {userAgent, maxTouchPoints})
    const {auth} = state()
    await recordingsConfig(auth)
    await loadStories(auth, {mine: 1})
    reportOutcome(auth, 'finish', 'ok')
    await settle()
    expect(sent.map(({path}) => path.split('?')[0])).toEqual([
      '/config',
      '/stories',
      '/outcome',
    ])
    for (const {headers} of sent)
      expect(headers['Recordings-Device']).toBe(expected)
    expect(sent[2].body).toEqual({step: 'finish', result: 'ok'})
  })
})

describe('the privacy policy', () => {
  // The version that its owner approved. A new text needs a new approval.
  // Four approved versions stand together: birth dates, what the site counts, recordings as text, and photos.
  // The paragraph about reading limits waits for them. The day of a release is no new text.
  const approved =
    'ecb029fc4ffcbb5383cd92b1aa7ca4c25bf561cc5d2f806be08d058a9fcdde18'

  it('is the approved text', () => {
    const text = privacyPolicy.replace(policyDate, 'THE DAY')
    expect(createHash('sha256').update(text).digest('hex')).toBe(approved)
  })

  it('shows every word, with real headings and lists', async () => {
    answers['/config'] = () => reply({enabled: false})
    const page = await mount('grampsjs-view-privacy', {active: true})
    const article = page.renderRoot.querySelector('article')
    const plain = text => text.replace(/\s+/g, ' ').trim()
    const expected = privacyPolicy
      .replace(/^#+ |^- |^\d+\. |\*\*/gm, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    expect(plain(article.textContent)).toBe(plain(expected))
    const count = pattern => privacyPolicy.match(pattern)?.length ?? 0
    // happy-dom loses the first heading's tag; the browser tests look for it.
    expect(article.querySelectorAll('h2')).toHaveLength(count(/^## /gm))
    expect(article.querySelectorAll('li')).toHaveLength(count(/^(- |\d+\. )/gm))
    expect(sent.some(({path}) => path === '/config')).toBe(false)
  })

  it('opens signed out, for a visitor, and inside the app', () => {
    const view = loading => selectPreReadyView(loading, {page: 'privacy'}).view
    expect(view(LOADING_STATE_UNAUTHORIZED)).toBe('privacy')
    expect(view(LOADING_STATE_NO_TREE)).toBe('privacy')
    expect(view(LOADING_STATE_READY)).toBe('continue')
    const guest = state({permissions: {}, guest: true})
    expect(canOpenPage(guest, 'privacy')).toBe(true)
  })
})

describe('reading a story', () => {
  const path = '/stories/s1/transcript'
  const recorded = {...story, transcript: {state: 'ready'}}
  const removals = [
    {kind: 'name', day: '2026-12-28', admin: 'Bea Finch'},
    {kind: 'earlier', day: '2026-12-27'},
  ]
  const withRemovals = {
    ...recorded,
    transcript: {...recorded.transcript, removals},
  }
  const take = {
    take: 't1',
    state: 'ready',
    automatic: true,
    version: 1,
    segments: [{start_ms: 0, end_ms: 1500, text: 'A little mill.'}],
  }
  const open = async (value = recorded) => {
    const card = await mount('grampsjs-story-card', {story: value})
    const reader = card.renderRoot.querySelector('grampsjs-story-words')
    expect(sent.some(({path: url}) => url.endsWith('/transcript'))).toBe(false)
    reader.renderRoot.querySelector('button').click()
    await settle()
    return {card, reader}
  }

  it('does not ask for config on a plain story without a transcript field', async () => {
    const card = await mount('grampsjs-story-card', {
      story: {...story, takes: [{...story.takes[0], parts: 1}]},
    })
    expect(card.renderRoot.querySelector('grampsjs-story-player')).toBeTruthy()
    expect(sent.some(({path}) => path === '/config')).toBe(false)
  })

  it('leaves the player alone with the switch off', async () => {
    const card = await mount('grampsjs-story-card', {
      appState: state({linkedPerson: {handle: 'p2'}}),
      story: withRemovals,
    })
    expect(words(card)).not.toContain('An admin removed')
    expect(card.renderRoot.querySelector('grampsjs-story-player')).toBeTruthy()
    expect(card.renderRoot.querySelector('grampsjs-story-words')).toBeNull()
    expect(sent.some(({path: url}) => url.endsWith('/transcript'))).toBe(false)
  })

  it.each([true, false])(
    'leaves out a hidden photo with the story words switched on: %s',
    async transcripts => {
      answers['/config'] = () => reply({...on, features: {transcripts}})
      answers[path] = () => reply({takes: [take]})
      const card = await mount('grampsjs-story-card', {
        story: {
          ...recorded,
          transcript: {state: 'ready', changed_by: []},
          spark: {type: 'photo', handle: 'm1', title: 'Old mill'},
        },
      })
      const picture = () => card.renderRoot.querySelector('.spark grampsjs-img')
      const reader = () => card.renderRoot.querySelector('grampsjs-story-words')
      expect(picture().getAttribute('handle')).toBe('m1')
      expect(Boolean(reader())).toBe(transcripts)

      // Waiting and taken-down photos both reach the site in this list.
      card.appState = state({
        hiddenPhotos: {handles: ['m1'], checksums: []},
      })
      await settle()
      expect(picture()).toBeNull()
      expect(card.renderRoot.querySelector('.spark')).toBeNull()
      expect(words(card)).not.toContain('Old mill')
      expect(
        card.renderRoot.querySelector('grampsjs-story-player')
      ).toBeTruthy()
      expect(Boolean(reader())).toBe(transcripts)
      if (!transcripts)
        expect(sent.some(({path: url}) => url.endsWith('/transcript'))).toBe(
          false
        )
    }
  )

  describe('with transcripts', () => {
    beforeEach(() => {
      answers['/config'] = () => reply({...on, features: {transcripts: true}})
      answers[path] = () => reply({takes: [take]})
    })

    it('offers Read along on a card first opened during a break', async () => {
      const appState = state()
      const {auth} = appState
      auth.readingBlock = {code: 'member_break', until: Date.now() + 90000}
      const card = await mount('grampsjs-story-card', {
        appState,
        story: recorded,
      })
      const reader = card.renderRoot.querySelector('grampsjs-story-words')
      expect(words(reader)).toContain('Read along')
      reader.renderRoot.querySelector('button').click()
      await settle()
      expect(words(reader)).toContain(
        'Please take a short break. You can read again at'
      )
      expect(sent.some(item => item.path === path)).toBe(false)
      clearReadingBlock(auth)
      window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
      await settle()
      expect(words(reader)).toContain('A little mill.')
      expect(sent.filter(item => item.path === '/config')).toHaveLength(1)
    })

    it('has no words button without parts', async () => {
      const card = await mount('grampsjs-story-card', {
        story: {...recorded, takes: [{...story.takes[0], parts: 0}]},
      })
      expect(card.renderRoot.querySelector('grampsjs-story-words')).toBeNull()
    })

    // These timestamps fall on the same local day in all three test zones.
    const changes = [
      {person: 'p1', name: 'Rowan Finch', at: '2026-12-24T12:00:00Z'},
      {person: 'p9', name: 'Wren Finch', at: '2026-12-28T06:00:00Z'},
    ]

    it.each([
      ['America/Chicago', false],
      ['Pacific/Auckland', true],
      ['UTC', false],
    ])(
      'shows removal days in service order in %s with canEdit %s',
      async (timeZone, canEdit) => {
        vi.stubEnv('TZ', timeZone)
        expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timeZone)
        const card = await mount('grampsjs-story-card', {
          appState: state({
            linkedPerson: {handle: 'p2'},
            permissions: {canEdit},
          }),
          story: withRemovals,
        })
        const lines = [...card.renderRoot.querySelectorAll('p.quiet')]
          .map(line => line.textContent.trim())
          .filter(line => line.includes('removed'))
        expect(lines).toEqual([
          'An admin removed a name on December 28, 2026.',
          'An admin removed earlier words on December 27, 2026.',
        ])
        expect(words(card)).not.toContain('Bea Finch')
        expect(sent.some(item => item.path === path)).toBe(false)
      }
    )

    it('hides removals from another reader even when the summary includes them', async () => {
      const card = await mount('grampsjs-story-card', {story: withRemovals})
      expect(words(card)).not.toContain('removed')
    })

    it('skips empty removal lists, unknown kinds, invalid days and old timestamps', async () => {
      const card = await mount('grampsjs-story-card', {
        appState: state({linkedPerson: {handle: 'p2'}}),
        story: {...recorded, transcript: {state: 'ready', removals: []}},
      })
      expect(words(card)).not.toContain('removed')
      card.story = {
        ...recorded,
        transcript: {
          state: 'ready',
          removals: [
            {kind: 'other', day: removals[0].day},
            {kind: 'name', day: '2026-02-30'},
            {kind: 'name', day: '2026-12-28T12:00:00Z'},
            {kind: 'earlier', at: '2026-12-28T12:00:00Z'},
            {kind: 'earlier'},
            removals[0],
          ],
        },
      }
      await settle()
      expect(words(card).split('removed')).toHaveLength(2)
      expect(words(card)).toContain(
        'An admin removed a name on December 28, 2026.'
      )
    })

    it('names a single other editor on the storyteller’s card before reading', async () => {
      const own = {...story.storyteller, at: '2026-12-29T12:00:00Z'}
      const summary = changedBy => ({
        ...recorded,
        transcript: {state: 'ready', changed_by: changedBy},
      })
      const card = await mount('grampsjs-story-card', {
        appState: state({linkedPerson: {handle: 'p2'}}),
        story: summary([changes[1], own]),
      })
      expect(words(card)).toContain(
        'Wren Finch changed the words on December 28, 2026.'
      )
      expect(sent.some(item => item.path === path)).toBe(false)
      card.story = summary([own])
      await settle()
      expect(words(card)).not.toContain('changed the words')
      card.story = summary(changes)
      card.appState = state()
      await settle()
      expect(words(card)).not.toContain('changed the words')
    })

    it('names every other editor in order and dates their latest change', async () => {
      const changedBy = [
        changes[0],
        {...story.storyteller, at: '2026-12-29T12:00:00Z'},
        changes[1],
        {person: 'p3', name: 'Ada Finch', at: '2026-12-26T12:00:00Z'},
      ]
      const card = await mount('grampsjs-story-card', {
        appState: state({linkedPerson: {handle: 'p2'}}),
        story: {
          ...recorded,
          transcript: {state: 'ready', changed_by: changedBy},
        },
      })
      expect(words(card)).toContain(
        'Rowan Finch, Wren Finch, and Ada Finch changed the words, last on December 28, 2026.'
      )
    })

    it.each([
      [true, 'Written automatically'],
      [false, 'Corrected by a person'],
      [undefined, undefined],
    ])(
      'labels a search excerpt with automatic set to %s',
      async (automatic, label) => {
        const card = await mount('grampsjs-story-card', {
          story: recorded,
          query: 'mill',
          excerpt: {take: 't1', start_ms: 0, text: 'A mill.', automatic},
        })
        const excerpt = card.renderRoot.querySelector('mark').closest('p')
        expect(
          excerpt.nextElementSibling.querySelector('small')?.textContent.trim()
        ).toBe(label)
      }
    )

    it('only shows a search excerpt on an empty card if another take can match', async () => {
      const empty = {...recorded, transcript: {state: 'empty'}}
      const card = await mount('grampsjs-story-card', {
        story: empty,
        query: 'mill',
        excerpt: {take: 't1', start_ms: 0, text: 'A little mill.'},
      })
      expect(card.renderRoot.querySelector('mark')).toBeNull()
      card.story = {
        ...empty,
        takes: [...story.takes, {...story.takes[0], take: 't2'}],
      }
      await settle()
      expect(card.renderRoot.querySelector('mark').textContent).toBe('mill')
    })

    it('lists all editors in order and keeps their names as text', async () => {
      const changedBy = [...changes, {name: '<b>Mira</b>'}]
      answers[path] = () =>
        reply({
          takes: [{...take, changed_by: changedBy, automatic_segments: null}],
        })
      const {reader} = await open()
      expect(words(reader)).toContain(
        'Changed by Rowan Finch, Wren Finch, and <b>Mira</b>.'
      )
      expect(reader.renderRoot.querySelector('b')).toBeNull()
      expect(words(reader)).not.toContain('Show the automatic words')
    })

    it('shows the words in playing order, as text, with each answer’s source', async () => {
      answers['/config'] = () =>
        reply({...on, features: {interview: true, transcripts: true}})
      const takes = ['t1', 't2', 't3', 't4'].map((id, index) => ({
        take: id,
        parts: 1,
        duration_ms: 84000,
        question_index: index,
        question_text: 'Question ' + index,
      }))
      const second = {
        ...take,
        take: 't2',
        automatic: false,
        corrected: {name: 'Mira'},
        outdated: true,
        segments: [
          {start_ms: 0, end_ms: 500, text: '<b>Lake</b>'},
          {start_ms: 2000, end_ms: 3000, text: 'Water.'},
        ],
      }
      answers[path] = () =>
        reply({
          takes: [
            {...take, take: 't4', state: 'failed', segments: []},
            {...take, take: 't3', state: 'waiting', segments: []},
            {...take, segments: []},
            second,
          ].map(item => ({...item, ...takes.find(t => t.take === item.take)})),
        })
      const {reader} = await open({...recorded, mode: 'interview', takes})
      const root = reader.renderRoot
      const questions = [...root.querySelectorAll('h4')].map(h =>
        h.textContent.trim()
      )
      expect(questions).toEqual(takes.map(t => t.question_text))
      expect(root.querySelector('b')).toBeNull()
      expect(words(reader)).toContain('<b>Lake</b>')
      expect(words(reader)).toContain('Changed by Mira.')
      expect(words(reader)).toContain('More of this recording arrived')
      expect(words(reader)).toContain('No words were heard here.')
      expect(words(reader)).toContain("The words aren't ready yet.")
      expect(words(reader)).toContain(
        "This recording couldn't be written down automatically."
      )
      expect(
        [...root.querySelectorAll('.time')].map(button =>
          button.getAttribute('aria-label')
        )
      ).toEqual(['Play from 1:24', 'Play from 1:26'])
    })

    const checkingWords =
      'The words are being checked. Please try again in a few minutes.'

    it.each([
      ['missing_removals', checkingWords],
      ['upstream_unavailable', "The words didn't load."],
    ])(
      'restores retry focus after transcript errors with code %s',
      async (error, message) => {
        answers[path] = () =>
          reply({error, message: 'Service unavailable.'}, 503)
        const {reader} = await open()
        const root = reader.renderRoot
        const alert = () => root.querySelector('[role=alert]')
        const retry = () => {
          const button = root.querySelector('[role=alert] + button')
          expect(button.textContent.trim()).toBe('Try again')
          button.focus()
          button.click()
          return settle()
        }
        expect(alert().textContent.trim()).toBe(message)
        expect(root.activeElement).not.toBe(alert())
        await retry()
        expect(root.activeElement).toBe(alert())
        await retry()
        expect(root.activeElement).toBe(alert())
        answers[path] = () => reply({takes: [take]})
        await retry()
        expect(alert()).toBeNull()
        expect(root.activeElement).toBe(root.querySelector('#words'))
        expect(words(reader)).toContain('A little mill.')
      }
    )

    it('shows the check message when an open reader reloads', async () => {
      const {card, reader} = await open()
      expect(words(reader)).toContain('A little mill.')
      const toggle = reader.renderRoot.querySelector('button')
      toggle.focus()
      answers[path] = () => reply({error: 'missing_removals'}, 503)
      card.story = {...card.story, visibility: 'hidden'}
      await settle()
      expect(words(reader)).toContain(checkingWords)
      expect(words(reader)).not.toContain('A little mill.')
      expect(reader.renderRoot.activeElement).toBe(toggle)
    })

    it('retries a failed read and refreshes on changes to the same story', async () => {
      answers[path] = () => reply({}, 500)
      const {card, reader} = await open()
      expect(words(reader)).toContain("The words didn't load.")
      answers[path] = () => reply({takes: [take]})
      reader.renderRoot.querySelectorAll('button')[1].click()
      await settle()
      expect(words(reader)).toContain('Written automatically')
      for (const change of [
        {takes: [{...story.takes[0], left_out: true}]},
        {takes: story.takes},
        {visibility: 'hidden'},
      ]) {
        answers[path] = () => reply({takes: []})
        card.story = {...card.story, ...change}
        // eslint-disable-next-line no-await-in-loop
        await settle()
        expect(words(reader)).not.toContain('A little mill.')
      }
      expect(sent.filter(item => item.path === path)).toHaveLength(5)
    })

    describe('playback while loading', () => {
      const playerFor = async (
        takes = story.takes,
        eager = true,
        id = recorded.id
      ) => {
        const player = await mount('grampsjs-story-player', {
          story: {...recorded, id, takes},
          eager,
          transcripts: true,
        })
        const media = player.renderRoot.querySelector('video')
        const play = vi.spyOn(media, 'play').mockResolvedValue()
        const paused = vi.spyOn(media, 'paused', 'get').mockReturnValue(false)
        return {player, media, play, paused}
      }
      const next = {take: 't2', parts: 1, duration_ms: 5000}
      beforeEach(() => {
        answers['/stories/s1/media'] = () => reply({processed: 'https://b/one'})
        answers['/stories/s1/media?take=t2'] = () =>
          reply({processed: 'https://b/two'})
      })

      it('counts explicit plays, including an answer, through seek and continuation', async () => {
        const count = vi
          .spyOn(pageCounts, 'countPage')
          .mockImplementation(() => {})
        const {player, media} = await playerFor([...story.takes, next])
        vi.spyOn(media, 'readyState', 'get').mockReturnValue(2)
        const play = () => player.renderRoot.querySelector('button').click()
        play()
        await settle()
        media.dispatchEvent(new Event('playing'))
        expect(count).toHaveBeenCalledTimes(1)
        expect(count).toHaveBeenCalledWith(
          player.appState,
          'recording',
          story.id
        )
        const range = player.renderRoot.querySelector('input')
        range.value = '1000'
        range.dispatchEvent(new Event('input'))
        media.dispatchEvent(new Event('ended'))
        await settle()
        expect(media.src).toBe('https://b/two')
        expect(count).toHaveBeenCalledTimes(1)
        await player.playFrom('t1', 1000)
        expect(count).toHaveBeenCalledTimes(1)
        await player.playTake('t2')
        media.dispatchEvent(new Event('playing'))
        play()
        play()
        expect(count).toHaveBeenCalledTimes(3)
      })

      it.each(['tap', 'seek'])(
        'keeps a later %s through eager metadata',
        async action => {
          const {player, media} = await playerFor()
          expect(media.src).toBe('https://b/one')
          if (action === 'tap') player.playFrom('t1', 1800)
          else {
            const range = player.renderRoot.querySelector('input')
            range.value = '2000'
            range.dispatchEvent(new Event('input'))
          }
          media.dispatchEvent(new Event('loadedmetadata'))
          await settle()
          expect(media.currentTime).toBe(action === 'tap' ? 1.8 : 2)
        }
      )

      it.each(['tap', 'seek', 'pause'])(
        'finishes an unknown duration probe after %s',
        async action => {
          const {player, media} = await playerFor()
          Object.defineProperty(media, 'duration', {value: Infinity})
          media.dispatchEvent(new Event('loadedmetadata'))
          await settle()
          expect(media.currentTime).toBe(1e10)
          // The browser cannot seek until it has measured the recording.
          let time = media.currentTime
          let measured = false
          Object.defineProperty(media, 'currentTime', {
            get: () => time,
            set: value => {
              if (measured) time = value
            },
          })
          if (action === 'tap') player.playFrom('t1', 1800)
          if (action === 'seek') {
            const range = player.renderRoot.querySelector('input')
            range.value = '2000'
            range.dispatchEvent(new Event('input'))
          }
          if (action === 'pause')
            player.renderRoot.querySelector('.play').click()
          measured = true
          media.dispatchEvent(new Event('durationchange'))
          await settle()
          expect(media.currentTime).toBe({tap: 1.8, seek: 2, pause: 0}[action])
        }
      )

      it.each([false, true])(
        'resumes from media controls after Pause with transcripts %s',
        async transcripts => {
          const {player, media, play, paused} = await playerFor([
            ...story.takes,
            next,
          ])
          player.transcripts = transcripts
          const other = await playerFor()
          const stop = vi.spyOn(other.media, 'pause')
          const button = player.renderRoot.querySelector('.play')
          media.dispatchEvent(new Event('loadedmetadata'))
          await settle()
          await player.playTake('t1')
          media.dispatchEvent(new Event('playing'))
          await settle()
          button.click()
          paused.mockReturnValue(true)
          await other.player.playTake('t1')
          media.dispatchEvent(new Event('playing'))
          await settle()
          expect(button.getAttribute('aria-label')).toBe('Play')
          expect(stop).not.toHaveBeenCalled()

          paused.mockReturnValue(false)
          media.dispatchEvent(new Event('playing'))
          await settle()
          expect(button.getAttribute('aria-label')).toBe('Pause')
          expect(stop).toHaveBeenCalledOnce()
          expect(play).toHaveBeenCalledOnce()

          paused.mockReturnValue(true)
          media.dispatchEvent(new Event('pause'))
          await settle()
          expect(button.getAttribute('aria-label')).toBe('Play')
          paused.mockReturnValue(false)
          media.dispatchEvent(new Event('playing'))
          media.dispatchEvent(new Event('ended'))
          await settle()
          expect(media.src).toBe('https://b/two')
          media.dispatchEvent(new Event('loadedmetadata'))
          await settle()
          expect(play).toHaveBeenCalledTimes(2)
        }
      )

      it('pauses a resumed old take without taking playback from another story', async () => {
        const {player, media, paused} = await playerFor([...story.takes, next])
        const stop = vi.spyOn(media, 'pause').mockImplementation(() => {
          paused.mockReturnValue(true)
          media.dispatchEvent(new Event('pause'))
        })
        let finish
        answers['/stories/s1/media?take=t2'] = () =>
          new Promise(resolve => {
            finish = resolve
          })
        answers['/stories/s2/media'] = () =>
          reply({processed: 'https://b/other'})
        const other = await playerFor(story.takes, true, 's2')
        const stopOther = vi.spyOn(other.media, 'pause')
        media.dispatchEvent(new Event('loadedmetadata'))
        other.media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        await player.playTake('t1')
        media.dispatchEvent(new Event('playing'))
        const range = player.renderRoot.querySelector('input')
        range.value = '67000'
        range.dispatchEvent(new Event('input'))
        media.dispatchEvent(new Event('playing'))
        await settle()
        expect(media.paused).toBe(true)
        expect(
          player.renderRoot.querySelector('.play').getAttribute('aria-label')
        ).toBe('Pause')

        await other.player.playTake('t1')
        other.media.dispatchEvent(new Event('playing'))
        stop.mockClear()
        media.dispatchEvent(new Event('playing'))
        expect(stop).not.toHaveBeenCalled()
        paused.mockReturnValue(false)
        media.dispatchEvent(new Event('playing'))
        expect(media.paused).toBe(true)
        expect(stopOther).not.toHaveBeenCalled()
        expect(other.media.paused).toBe(false)
        expect(range.value).toBe('67000')
        finish(reply({processed: 'https://b/two'}))
        await settle()
        player.renderRoot.querySelector('.play').click()
        await settle()
        expect(media.src).toBe('https://b/two')
        expect(media.currentTime).toBe(2)
      })

      it('keeps the playing controls during a cross-take seek', async () => {
        const {player, media, play} = await playerFor([...story.takes, next])
        media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        await player.playTake('t1')
        media.dispatchEvent(new Event('playing'))
        const range = player.renderRoot.querySelector('input')
        range.value = '67000'
        range.dispatchEvent(new Event('input'))
        await settle()
        expect(
          player.renderRoot.querySelector('.play').getAttribute('aria-busy')
        ).toBe('false')
        play.mockImplementationOnce(() => new Promise(() => {}))
        media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        expect(words(player)).not.toContain("It's ready. Tap Play.")
        expect(
          player.renderRoot.querySelector('.play').getAttribute('aria-label')
        ).toBe('Pause')
      })

      it.each(['known', 'unknown'])(
        'keeps a seek into a cold take with %s duration through the source reset',
        async duration => {
          const {player, media, play} = await playerFor([
            {...story.takes[0], duration_ms: 9000},
            {...next, duration_ms: 9000},
            {...next, take: 't3', duration_ms: 12000},
          ])
          player.transcripts = false
          answers['/stories/s1/media?take=t3'] = () =>
            reply({parts: ['https://b/part']})
          answers['https://b/part'] = () => new Response('recorded audio')
          media.dispatchEvent(new Event('loadedmetadata'))
          await settle()
          await player.playTake('t1')
          media.dispatchEvent(new Event('playing'))
          expect(
            sent.some(item => item.path === '/stories/s1/media?take=t3')
          ).toBe(false)

          const range = player.renderRoot.querySelector('input')
          range.value = '28000'
          range.dispatchEvent(new Event('input'))
          await settle()
          expect(media.src).toMatch(/^blob:/)
          expect(play).toHaveBeenCalledOnce()
          media.currentTime = 0
          media.dispatchEvent(new Event('timeupdate'))
          Object.defineProperty(media, 'duration', {
            value: duration === 'unknown' ? Infinity : 12,
            writable: true,
          })
          media.dispatchEvent(new Event('loadedmetadata'))
          if (duration === 'unknown') {
            await settle()
            expect(media.currentTime).toBe(1e10)
            media.dispatchEvent(new Event('timeupdate'))
            media.duration = 12
            media.dispatchEvent(new Event('durationchange'))
          }
          await settle()
          expect(media.currentTime).toBe(10)
          expect(play).toHaveBeenCalledTimes(2)

          media.currentTime = 11
          media.dispatchEvent(new Event('timeupdate'))
          await settle()
          expect(range.value).toBe('29000')
        }
      )

      const seekIntoSlowTake = async () => {
        let finish
        answers['/stories/s1/media?take=t2'] = () =>
          new Promise(resolve => {
            finish = resolve
          })
        const first = await playerFor([...story.takes, next])
        const {player, media, paused} = first
        const button = player.renderRoot.querySelector('.play')
        vi.spyOn(media, 'pause').mockImplementation(() => {
          if (media.paused) return
          paused.mockReturnValue(true)
          setTimeout(() => media.dispatchEvent(new Event('pause')))
        })
        media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        await player.playTake('t1')
        media.dispatchEvent(new Event('playing'))
        const range = player.renderRoot.querySelector('input')
        range.value = '67000'
        range.dispatchEvent(new Event('input'))
        await settle()
        expect(media.src).toBe('https://b/one')
        return {
          ...first,
          button,
          finish: () => finish(reply({processed: 'https://b/two'})),
        }
      }

      it('ignores buffering from a stale take after another story starts', async () => {
        const {media, paused, play, button, finish} = await seekIntoSlowTake()
        answers['/stories/s2/media'] = () =>
          reply({processed: 'https://b/other'})
        const other = await playerFor(story.takes, true, 's2')
        other.media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        await other.player.playTake('t1')
        other.media.dispatchEvent(new Event('playing'))
        await settle()

        paused.mockReturnValue(false)
        media.dispatchEvent(new Event('waiting'))
        await settle()
        expect(button.getAttribute('aria-busy')).toBe('false')
        media.dispatchEvent(new Event('playing'))
        finish()
        await settle()
        expect(media.paused).toBe(true)
        expect(other.media.paused).toBe(false)
        expect(button.getAttribute('aria-label')).toBe('Play')
        expect(play).toHaveBeenCalledOnce()
      })

      it('shows an external pause during a slow seek and keeps the pending turn', async () => {
        const {media, paused, play, button, finish} = await seekIntoSlowTake()
        media.dispatchEvent(new Event('playing'))
        await settle()
        expect(media.paused).toBe(true)
        expect(button.getAttribute('aria-label')).toBe('Pause')

        // The old source resumes and stops again before reaching playing.
        paused.mockReturnValue(false)
        media.dispatchEvent(new Event('play'))
        paused.mockReturnValue(true)
        media.dispatchEvent(new Event('pause'))
        await settle()
        expect(button.getAttribute('aria-label')).toBe('Play')

        finish()
        await settle()
        expect(media.src).toBe('https://b/two')
        media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        expect(play).toHaveBeenCalledTimes(2)
      })

      it.each(['next take', 'expired link'])(
        'keeps playing until the new source starts after %s with transcripts off',
        async action => {
          const {player, media} = await playerFor([...story.takes, next])
          player.transcripts = false
          media.dispatchEvent(new Event('loadedmetadata'))
          await settle()
          await player.playTake('t1')
          media.dispatchEvent(new Event('playing'))
          media.dispatchEvent(
            new Event(action === 'next take' ? 'ended' : 'error')
          )
          await settle()
          media.dispatchEvent(new Event('loadedmetadata'))
          await settle()
          expect(words(player)).not.toContain("It's ready. Tap Play.")
          expect(
            player.renderRoot.querySelector('.play').getAttribute('aria-label')
          ).toBe('Pause')
        }
      )

      it('does not prompt on an eager tap before playing', async () => {
        const {player, media} = await playerFor()
        await player.playTake('t1')
        media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        expect(words(player)).not.toContain("It's ready. Tap Play.")
      })

      it('ignores an interrupted start', async () => {
        const {player, media, play} = await playerFor()
        media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        play.mockRejectedValueOnce(
          new DOMException('Interrupted', 'AbortError')
        )
        await player.playTake('t1')
        await settle()
        expect(words(player)).not.toContain("doesn't play")
      })

      it('uses a single source cache with the words open or closed', async () => {
        const {card, reader} = await open()
        const player = card.renderRoot.querySelector('grampsjs-story-player')
        expect(player._sources.size).toBe(1)
        reader.renderRoot.querySelector('button').click()
        await settle()
        expect(player._ready).toBeUndefined()
        const plain = await mount('grampsjs-story-player', {story, eager: true})
        expect(plain._ready).toBeUndefined()
      })

      it('keeps the last target while an earlier take is still coming', async () => {
        let finish
        answers['/stories/s1/media'] = () =>
          new Promise(resolve => {
            finish = resolve
          })
        const {player, media, play} = await playerFor([...story.takes, next])
        player.playFrom('t2', 1800)
        await settle()
        expect(media.src).toBe('https://b/two')
        media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        finish(reply({processed: 'https://b/one'}))
        await settle()
        expect(media.src).toBe('https://b/two')
        expect(media.currentTime).toBe(1.8)
        expect(play).toHaveBeenCalledOnce()
      })

      it('does not restart the first card after another card takes over', async () => {
        const first = await playerFor([...story.takes, next])
        const second = await playerFor()
        first.media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        await first.player.playFrom('t1', 0)
        first.media.dispatchEvent(new Event('ended'))
        await settle()
        expect(first.media.src).toBe('https://b/two')
        await second.player.playFrom('t1', 0)
        first.media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        expect(second.play).toHaveBeenCalledOnce()
        expect(first.play).toHaveBeenCalledOnce()
      })

      it('ignores a late play rejection from a previous tap', async () => {
        const {player, media, play} = await playerFor()
        let fail
        play.mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              fail = reject
            })
        )
        player.playFrom('t1', 1000)
        await player.playFrom('t1', 1800)
        media.dispatchEvent(new Event('playing'))
        fail(new DOMException('Blocked', 'NotAllowedError'))
        await settle()
        expect(words(player)).not.toContain("It's ready. Tap Play.")
        expect(
          player.renderRoot.querySelector('.play').getAttribute('aria-label')
        ).toBe('Pause')
      })

      it('says when a cold source needs a new tap', async () => {
        const {player, media, play} = await playerFor(story.takes, false)
        play.mockRejectedValueOnce(
          new DOMException('Blocked', 'NotAllowedError')
        )
        player.playFrom('t1', 1800)
        await settle()
        media.dispatchEvent(new Event('loadedmetadata'))
        await settle()
        expect(words(player)).toContain("It's ready. Tap Play.")
        expect(media.currentTime).toBe(1.8)
      })
    })

    describe('interview playback', () => {
      const takes = [0, 1, 2, 2].map((index, i) => ({
        take: 't' + (i + 1),
        question_index: index,
        question_text: 'Question ' + index,
        parts: 1,
        duration_ms: 5000,
        left_out: index === 1,
        processed: true,
      }))
      const interview = {...recorded, mode: 'interview', can: ['edit'], takes}
      const excerpt = {take: 't3', start_ms: 1000, text: 'mill'}
      beforeEach(() => {
        answers['/config'] = () =>
          reply({...on, features: {interview: true, transcripts: true}})
        answers[path] = () =>
          reply({
            takes: takes.map(item => ({
              ...take,
              ...item,
              segments: [{start_ms: 1000, end_ms: 1500, text: 'mill'}],
            })),
          })
        takes.forEach(({take: id}) => {
          answers['/stories/s1/media?take=' + id] = () =>
            reply({processed: 'https://b/' + id})
        })
      })

      it('uses the plain player clock when the interview switch is off', async () => {
        answers['/config'] = () => reply({...on, features: {transcripts: true}})
        const {reader, card} = await open({...interview, excerpt})
        card.query = 'mill'
        await settle()
        const player = card.renderRoot.querySelector('grampsjs-story-player')
        expect(words(player)).toContain('0:00 / 0:20')
        expect(
          [...reader.renderRoot.querySelectorAll('.time')].map(button =>
            button.textContent.trim()
          )
        ).toEqual(['0:01', '0:06', '0:11', '0:16'])
        expect(words(card)).toContain('Play from 0:11')
      })

      it('labels only the left-out answer for a reader who can hear it', async () => {
        const {reader} = await open(interview)
        const sections = [...reader.renderRoot.querySelectorAll('section')]
        expect(
          sections.map(section =>
            section.textContent.includes('Left out of the story.')
          )
        ).toEqual([false, true, false, false])
        reader.story = {...interview, can: []}
        await settle()
        expect(words(reader)).not.toContain('Question 1')
        expect(words(reader)).not.toContain('Left out of the story.')
      })

      it('uses the clock of the whole playlist or the isolated answer for each target', async () => {
        const {reader, card} = await open({...interview, excerpt})
        card.query = 'mill'
        await settle()
        const times = [...reader.renderRoot.querySelectorAll('.time')].map(
          button => button.textContent.trim()
        )
        expect(times).toEqual(['0:01', '0:01', '0:06', '0:11'])
        expect(words(card)).toContain('Play from 0:06')
        card.story = {...interview, excerpt: {...excerpt, take: 't2'}}
        await settle()
        expect(words(card)).toContain('Play from 0:01')
      })

      it('prepares an isolated answer and starts it in the tap, then returns to the playlist', async () => {
        const {reader, card} = await open(interview)
        const answers = card.renderRoot.querySelector(
          'grampsjs-interview-answers'
        )
        const player = () =>
          answers.renderRoot.querySelector('grampsjs-story-player')
        const media = () => player().renderRoot.querySelector('video')
        const times = reader.renderRoot.querySelectorAll('.time')
        const play = vi
          .spyOn(HTMLMediaElement.prototype, 'play')
          .mockResolvedValue()
        try {
          expect(sent.some(item => item.path.endsWith('media?take=t2'))).toBe(
            true
          )
          times[1].click()
          expect(play).toHaveBeenCalledOnce()
          await settle()
          expect(media().src).toBe('https://b/t2')
          expect(words(player())).toContain('0:01 / 0:05')
          times[2].click()
          expect(play).toHaveBeenCalledTimes(2)
          await settle()
          expect(media().src).toBe('https://b/t3')
          expect(words(player())).toContain('0:06 / 0:15')
          expect(
            sent.filter(item => item.path.includes('/media?'))
          ).toHaveLength(4)
        } finally {
          play.mockRestore()
        }
      })

      it('lets the later tap win during an interview playlist switch', async () => {
        const {reader, card} = await open(interview)
        const answers = card.renderRoot.querySelector(
          'grampsjs-interview-answers'
        )
        const play = vi
          .spyOn(HTMLMediaElement.prototype, 'play')
          .mockResolvedValue()
        try {
          const times = reader.renderRoot.querySelectorAll('.time')
          times[1].click()
          times[2].click()
          await settle()
          const player = answers.renderRoot.querySelector(
            'grampsjs-story-player'
          )
          expect(player.renderRoot.querySelector('video').src).toBe(
            'https://b/t3'
          )
          expect(words(player)).toContain('0:06 / 0:15')
        } finally {
          play.mockRestore()
        }
      })
    })

    it('prepares a target with parts before its first tap', async () => {
      const takes = [story.takes[0], {take: 't2', parts: 1, duration_ms: 5000}]
      answers['/stories/s1/media'] = () => reply({processed: 'https://b/one'})
      answers['/stories/s1/media?take=t2'] = () =>
        reply({processed: 'https://b/two'})
      answers[path] = () => reply({takes: [take, {...take, take: 't2'}]})
      const {card, reader} = await open({...recorded, takes})
      const player = card.renderRoot.querySelector('grampsjs-story-player')
      const play = vi
        .spyOn(player.renderRoot.querySelector('video'), 'play')
        .mockResolvedValue()
      reader.renderRoot.querySelectorAll('.time')[1].click()
      expect(play).toHaveBeenCalledOnce()
    })

    it('starts a later processed take on the first tap without waiting for another request', async () => {
      const takes = [
        story.takes[0],
        {take: 't2', parts: 1, processed: true, duration_ms: 5000},
      ]
      answers['/stories/s1/media'] = () => reply({processed: 'https://b/one'})
      answers['/stories/s1/media?take=t2'] = () =>
        reply({processed: 'https://b/two'})
      answers[path] = () => reply({takes: [take, {...take, take: 't2'}]})
      const {card, reader} = await open({...recorded, takes})
      const player = card.renderRoot.querySelector('grampsjs-story-player')
      const media = player.renderRoot.querySelector('video')
      const play = vi.spyOn(media, 'play').mockResolvedValue()
      reader.renderRoot.querySelectorAll('.time')[1].click()
      expect(play).toHaveBeenCalledOnce()
      expect(media.src).toBe('https://b/two')
      expect(player._position).toBe(65000)
    })

    it('starts from a time in the tap and follows only inside the words', async () => {
      answers['/stories/s1/media'] = () => reply({processed: 'https://b/one'})
      answers[path] = () =>
        reply({
          takes: [
            {
              ...take,
              segments: [
                {start_ms: 1000, end_ms: 2000, text: 'A mill.'},
                {start_ms: 3500, end_ms: 4500, text: 'A boat.'},
              ],
            },
          ],
        })
      const {card, reader} = await open()
      const player = card.renderRoot.querySelector('grampsjs-story-player')
      const media = player.renderRoot.querySelector('video')
      const play = vi.spyOn(media, 'play').mockResolvedValue()
      const area = reader.renderRoot.querySelector('#words')
      const [a, b] = area.querySelectorAll('.text > span')
      const [first, second] = area.querySelectorAll('.time')
      expect(first.parentElement).toBe(a.closest('.paragraph'))
      expect(first.nextElementSibling).toBe(a.parentElement)
      expect(area.tabIndex).toBe(0)
      first.click()
      expect(play).toHaveBeenCalledOnce()
      expect(media.currentTime).toBe(1)
      vi.spyOn(media, 'paused', 'get').mockReturnValue(false)
      media.dispatchEvent(new Event('playing'))
      await settle()
      expect(a.hasAttribute('aria-current')).toBe(true)
      vi.spyOn(b, 'getBoundingClientRect').mockReturnValue({
        top: 300,
        height: 20,
      })
      area.scrollTop = 50
      area.dispatchEvent(new Event('scroll'))
      media.currentTime = 4
      media.dispatchEvent(new Event('timeupdate'))
      await settle()
      expect(a.hasAttribute('aria-current')).toBe(false)
      expect(b.hasAttribute('aria-current')).toBe(true)
      expect(area.scrollTop).toBe(50)
      second.click()
      await settle()
      expect(area.scrollTop).toBeGreaterThan(50)
      media.dispatchEvent(new Event('pause'))
      await settle()
      expect(b.hasAttribute('aria-current')).toBe(false)
    })

    it.each([
      [80, 20],
      [150, 0],
    ])(
      'keeps a marked passage of height %i in view',
      async (height, offset) => {
        answers[path] = () => reply({takes: [take]})
        const {reader} = await open()
        const area = reader.renderRoot.querySelector('#words')
        Object.defineProperty(area, 'clientHeight', {value: 100})
        vi.spyOn(area, 'getBoundingClientRect').mockReturnValue({top: 50})
        const segment = area.querySelector('.text > span')
        vi.spyOn(segment, 'getBoundingClientRect').mockReturnValue({
          top: 200,
          height,
        })
        reader.hear({playing: true, take: 't1', ms: 100})
        expect(area.scrollTop).toBe(150 - offset)
      }
    )

    it('releases kept space when playback scrolls back within the words', async () => {
      const {card, reader} = await open()
      card.addEventListener(
        'story-words:play',
        event => event.stopPropagation(),
        {
          capture: true,
        }
      )
      const area = reader.renderRoot.querySelector('#words')
      const spacer = area.querySelector('#words-space')
      spacer.style.height = '50px'
      const space = () => Number.parseFloat(spacer.style.height) || 0
      let top = 150
      Object.defineProperty(spacer, 'offsetHeight', {get: space})
      Object.defineProperties(area, {
        clientHeight: {value: 120},
        scrollHeight: {get: () => 220 + space()},
        scrollTop: {
          get: () => Math.min(top, 100 + space()),
          set: value => {
            top = value
          },
        },
      })
      vi.spyOn(area, 'getBoundingClientRect').mockReturnValue({top: 0})
      vi.spyOn(
        area.querySelector('.text > span'),
        'getBoundingClientRect'
      ).mockReturnValue({top: -10, height: 20})
      area.dispatchEvent(new Event('scroll'))
      area.querySelector('.time').click()
      reader.hear({playing: true, take: 't1', ms: 100})
      area.dispatchEvent(new Event('scroll'))
      expect(area.scrollTop).toBe(100)
      expect(spacer.style.height).toBe('')
    })

    it('reveals a clipped control when it gets keyboard focus', async () => {
      const {reader} = await open()
      const area = reader.renderRoot.querySelector('#words')
      Object.defineProperty(area, 'clientHeight', {value: 100})
      Object.defineProperty(area, 'scrollHeight', {value: 200})
      vi.spyOn(area, 'getBoundingClientRect').mockReturnValue({top: 50})
      const button = area.querySelector('.time')
      vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({
        top: 130,
        bottom: 182,
      })
      area.dispatchEvent(new Event('scroll'))
      expect(button.hasAttribute('data-clipped')).toBe(true)
      const reveal = vi.spyOn(button, 'scrollIntoView')
      button.focus()
      await settle()
      expect(button.hasAttribute('data-clipped')).toBe(false)
      expect(reveal).toHaveBeenCalledWith({block: 'nearest'})
    })

    it('signals more words and conceals only a button cut at the bottom', async () => {
      answers[path] = () => reply({takes: [{...take, can_correct: true}]})
      const {reader} = await open()
      const area = reader.renderRoot.querySelector('#words')
      Object.defineProperty(area, 'clientHeight', {value: 100})
      Object.defineProperty(area, 'scrollHeight', {value: 200})
      vi.spyOn(area, 'getBoundingClientRect').mockReturnValue({top: 50})
      const button = area.querySelector('.correct')
      const bounds = vi.spyOn(button, 'getBoundingClientRect')
      bounds.mockReturnValue({top: 130, bottom: 182})
      area.dispatchEvent(new Event('scroll'))
      expect(area.hasAttribute('data-more')).toBe(true)
      expect(button.hasAttribute('data-clipped')).toBe(true)
      expect(area.querySelector('.time').hasAttribute('data-clipped')).toBe(
        false
      )
      area.scrollTop = 100
      bounds.mockReturnValue({top: 80, bottom: 132})
      area.dispatchEvent(new Event('scroll'))
      expect(area.hasAttribute('data-more')).toBe(false)
      expect(button.hasAttribute('data-clipped')).toBe(false)
    })

    describe('correcting', () => {
      const patch = '/stories/s1/takes/t1/transcript'
      const editable = {...take, can_correct: true}
      const theirs = {
        ...editable,
        version: 2,
        segments: [{start_ms: 0, end_ms: 1500, text: 'A lake.'}],
      }
      const click = async (reader, text) => {
        const button = [
          ...reader.renderRoot.querySelectorAll('button:not([hidden])'),
        ].find(b => b.textContent.trim() === text)
        button.click()
        await settle()
      }
      const edit = async (item = editable) => {
        answers[path] = () => reply({takes: [item]})
        const {reader} = await open()
        await click(
          reader,
          item.segments.length ? 'Correct the words' : 'Write it yourself'
        )
        return reader
      }
      const input = (reader, text) => {
        const field = reader.renderRoot.querySelector('textarea')
        field.value = text
        field.dispatchEvent(new Event('input'))
      }
      const draft = reader => reader.renderRoot.querySelector('textarea').value

      const warned = () =>
        !window.dispatchEvent(new Event('beforeunload', {cancelable: true}))

      it('reopens the words after a break interrupts the first read', async () => {
        answers[path] = () => reply({error: 'member_break'}, 429)
        const {reader} = await open()
        const {auth} = reader.appState
        expect(auth.readingBlock?.code).toBe('member_break')
        expect(words(reader)).not.toContain("The words didn't load.")
        const message = reader.renderRoot.querySelector('p')
        expect(message.textContent).toBe('Please take a short break.')
        expect(message.hasAttribute('role')).toBe(false)
        expect(sent.filter(item => item.path === path)).toHaveLength(1)
        answers[path] = () => reply({takes: [take]})
        clearReadingBlock(auth)
        window.dispatchEvent(
          new CustomEvent('reading:resumed', {detail: {auth}})
        )
        await settle()
        expect(words(reader)).toContain('A little mill.')
        expect(words(reader)).not.toContain('Please take a short break.')
        expect(sent.filter(item => item.path === path)).toHaveLength(2)
      })

      it('shows the break time beside Save and keeps the draft until it can be saved', async () => {
        const reader = await edit()
        const {auth} = reader.appState
        input(reader, 'A blue mill.')
        answers[patch] = () =>
          new Response(JSON.stringify({error: 'member_break'}), {
            status: 429,
            headers: {'Retry-After': '90'},
          })
        await click(reader, 'Save')
        const time = new Date(auth.readingBlock.until).toLocaleTimeString(
          'en',
          {
            hour: 'numeric',
            minute: '2-digit',
            second: '2-digit',
          }
        )
        const actions = reader.renderRoot.querySelector('.actions')
        expect(actions.querySelector('p').textContent).toBe(
          `Please take a short break. You can read again at ${time}.`
        )
        expect(actions.querySelector('p').hasAttribute('role')).toBe(false)
        expect(draft(reader)).toBe('A blue mill.')
        clearReadingBlock(auth)
        window.dispatchEvent(
          new CustomEvent('reading:resumed', {detail: {auth}})
        )
        await settle()
        expect(actions.textContent).not.toContain('Please take a short break.')
        expect(draft(reader)).toBe('A blue mill.')
        answers[patch] = () =>
          reply({
            ...take,
            version: 2,
            segments: [{...take.segments[0], text: 'A blue mill.'}],
          })
        await click(reader, 'Save')
        expect(words(reader)).toContain('Saved.')
        expect(sent.filter(item => item.path === patch)).toHaveLength(2)
      })

      it('keeps unsaved words across a blocked save and same-account session change', async () => {
        const reader = await edit()
        const {auth} = reader.appState
        input(reader, 'A blue mill.')
        answers[patch] = () =>
          reply(
            {error: {type: 'member_paused', message: 'Account paused.'}},
            403
          )
        await click(reader, 'Save')
        expect(auth.readingBlock?.code).toBe('member_paused')
        expect(words(reader)).not.toContain('Account paused.')
        expect(words(reader)).not.toContain('Please take a short break.')
        expect(draft(reader)).toBe('A blue mill.')
        clearReadingBlock(auth)
        window.dispatchEvent(
          new CustomEvent('reading:resumed', {detail: {auth}})
        )
        await settle()
        expect(sent.filter(item => item.path === patch)).toHaveLength(1)

        auth.session = new AbortController()
        reader.appState = {...reader.appState}
        await settle()
        expect(sent.filter(item => item.path === path)).toHaveLength(2)
        expect(draft(reader)).toBe('A blue mill.')
        answers[patch] = () =>
          reply({
            ...take,
            version: 2,
            segments: [{...take.segments[0], text: 'A blue mill.'}],
          })
        await click(reader, 'Save')
        expect(words(reader)).toContain('Saved.')
        expect(sent.filter(item => item.path === patch)).toHaveLength(2)
      })

      it('keeps an in-flight draft when the old session answers after a session change', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        let answer
        answers[patch] = () =>
          new Promise(resolve => {
            answer = resolve
          })
        await click(reader, 'Save')
        expect(reader.renderRoot.querySelector('textarea').readOnly).toBe(true)
        reader.appState.auth.session = new AbortController()
        reader.appState = {...reader.appState}
        await settle()
        answer(reply({...take, version: 2}))
        await settle()
        expect(draft(reader)).toBe('A blue mill.')
        expect(reader.renderRoot.querySelector('textarea').readOnly).toBe(false)
        expect(words(reader)).not.toContain('Saved.')
        expect(sent.filter(item => item.path === patch)).toHaveLength(1)
      })

      describe('removing words or a name', () => {
        const trigger = 'Remove something…'
        const choice = 'Name: Jo %s $& <b>'
        const earlier = 'Remove earlier words'
        const name = 'Remove name'
        const automatic = 'Show the automatic words'
        const earlierText = take.segments[0].text
        const changeHint =
          'To remove something from the words shown now, change them first.'
        const copiesHint =
          'Copies made before a removal can still hold the words or the name.'
        const writer = {
          ...changes[1],
          name: 'Jo %s $& <b>',
          user_id: '00000000-0000-4000-8000-000000000001',
        }
        const corrected = {
          ...theirs,
          automatic: false,
          corrected: writer,
          changed_by: [writer, changes[0]],
          automatic_segments: take.segments,
          removals: [],
        }
        const event = {
          kind: 'earlier',
          user_id: null,
          admin: 'Rowan Finch',
          at: writer.at,
          state: 'pending',
        }
        const removed = {
          ...corrected,
          automatic_segments: null,
          removals: [event],
        }
        const pending = 'The other copies still have to be removed.'
        const notRemoved = "It wasn't removed. You can try again."
        const earlierLine =
          'Rowan Finch removed earlier words on December 28, 2026.'
        const read = async (
          item = corrected,
          admin = true,
          transcript = {state: 'ready', changed_by: [writer]}
        ) => {
          answers[path] = () => reply({takes: [item]})
          const appState = state({
            permissions: {canEdit: admin},
            linkedPerson: {handle: 'p2'},
          })
          appState.auth.claims.sub = writer.user_id
          appState.auth.getValidAccessToken = async () =>
            `e30.${btoa(JSON.stringify(appState.auth.claims))}.x`
          const card = await mount('grampsjs-story-card', {
            appState,
            story: {
              ...recorded,
              transcript,
            },
          })
          const reader = card.renderRoot.querySelector('grampsjs-story-words')
          await click(reader, 'Read along')
          return {reader, card, root: reader.renderRoot}
        }

        const confirm = async (reader, label = 'Earlier words') => {
          await click(reader, trigger)
          await click(reader, label)
        }

        const rendered = element =>
          [
            words(element),
            ...[...element.renderRoot.querySelectorAll('*')].flatMap(node => [
              ...[...node.attributes].map(attr => attr.value),
              ...(node.renderRoot ? rendered(node) : []),
            ]),
          ].join(' ')

        const expectHidden = (reader, card) => {
          const output = rendered(card)
          expect(output).not.toContain(writer.name)
          expect(output).not.toContain(earlierText)
          expect(output).not.toContain(automatic)
          expect(output).not.toContain('Hide the automatic words')
          expect(words(reader)).toContain('A lake.')
        }

        it.each([
          [corrected, false],
          [{...corrected, removals: undefined}, true],
          [{...take, removals: []}, true],
        ])(
          'hides actions without admin rights, support or a correction',
          async (item, admin) => {
            const {reader} = await read(item, admin)
            expect(words(reader)).not.toMatch(
              /Remove something|Remove earlier words|Remove name/
            )
            expect(words(reader)).not.toContain(changeHint)
            expect(words(reader)).not.toContain(copiesHint)
          }
        )

        it('shows no history to listeners and offers no removal on a deleted story', async () => {
          const {reader, card} = await read(removed, false)
          expect(words(reader)).not.toContain(earlierLine)
          expect(words(reader)).not.toContain(pending)
          card.appState = {...card.appState, permissions: {canEdit: true}}
          card.story = {...card.story, state: 'deleted'}
          await settle()
          await click(reader, trigger)
          expect(words(reader)).toContain(pending)
          expect(words(reader)).not.toMatch(/Earlier words|Name: /)
        })

        it('asks in place, keeps on Escape and hides actions during editing', async () => {
          const {reader, root} = await read()
          const box = root.querySelector('#words')
          const button = box.querySelector('button[aria-controls]')
          expect(button.previousElementSibling.textContent.trim()).toBe(
            'Correct the words'
          )
          expect(button.getAttribute('aria-expanded')).toBe('false')
          const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
          await click(reader, trigger)
          const panel = root.getElementById(
            button.getAttribute('aria-controls')
          )
          expect(box.nextElementSibling).toBe(panel)
          expect(button.getAttribute('aria-expanded')).toBe('true')
          expect(root.activeElement.textContent.trim()).toBe(
            'What should be removed?'
          )
          expect(scroll).toHaveBeenCalledWith(
            expect.objectContaining({block: 'nearest'})
          )
          expect(box.textContent).not.toContain(changeHint)
          expect(box.textContent).not.toContain(copiesHint)
          expect(
            [...panel.querySelectorAll('button')].map(b => b.textContent.trim())
          ).toEqual(['Earlier words', choice, 'Close'])
          expect(
            [...panel.querySelectorAll('p.quiet')].map(p =>
              p.textContent.trim()
            )
          ).toEqual([changeHint, copiesHint])
          expect(strings[copiesHint]).toBe(copiesHint)
          expect(panel.textContent).not.toContain('Removals')
          expect(words(reader)).toContain(writer.name)
          expect(root.querySelector('b')).toBeNull()
          await click(reader, choice)
          expect(panel.textContent).not.toContain(changeHint)
          expect(panel.textContent).not.toContain(copiesHint)
          expect(panel.textContent).not.toContain('What should be removed?')
          expect(panel.textContent).not.toContain(choice)
          expect(root.activeElement.textContent.trim()).toBe(
            "Remove the name Jo %s $& <b>? It will say “Someone”. The recording stays, and the name can still appear in other places. This can't be undone."
          )
          expect(root.activeElement.querySelector('b')).toBeNull()
          root.activeElement.dispatchEvent(
            new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})
          )
          await settle()
          expect(root.activeElement.textContent.trim()).toBe(choice)
          await click(reader, 'Earlier words')
          expect(panel.textContent).not.toContain(changeHint)
          expect(panel.textContent).not.toContain(copiesHint)
          expect(root.activeElement.textContent.trim()).toBe(
            "Remove the earlier words? The words shown now stay. The recording stays. This can't be undone."
          )
          await click(reader, 'Keep them')
          expect(root.activeElement.textContent.trim()).toBe('Earlier words')
          root.activeElement.dispatchEvent(
            new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})
          )
          await settle()
          expect(root.activeElement).toBe(button)
          expect(button.getAttribute('aria-expanded')).toBe('false')
          expect(panel.isConnected).toBe(false)
          await click(reader, trigger)
          await click(reader, 'Close')
          expect(root.activeElement).toBe(button)
          await click(reader, trigger)
          scroll.mockRestore()
          expect(sent.some(item => item.method === 'POST')).toBe(false)
          await click(reader, 'Correct the words')
          input(reader, 'My draft.')
          expect(words(reader)).not.toMatch(
            /Remove something|What should be removed/
          )
          expect(draft(reader)).toBe('My draft.')
          await click(reader, 'Go back')
          await click(reader, 'Leave')
        })

        it('shows the top of a tall panel first and reveals a distant choice on return', async () => {
          const {reader, root} = await read()
          await click(reader, trigger)
          const panel = root.querySelector('.sure')
          const scroll = vi.spyOn(panel, 'scrollIntoView')
          vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({
            height: window.innerHeight + 100,
          })
          await click(reader, choice)
          expect(scroll).toHaveBeenCalledWith({
            block: 'start',
            behavior: 'instant',
          })
          const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
          const bounds = vi.spyOn(
            HTMLElement.prototype,
            'getBoundingClientRect'
          )
          bounds.mockReturnValue({
            top: window.innerHeight,
            bottom: window.innerHeight + 52,
            height: 52,
          })
          try {
            await click(reader, 'Keep it')
            expect(root.activeElement.textContent.trim()).toBe(choice)
            expect(reveal).toHaveBeenCalledWith({
              block: 'nearest',
              behavior: 'instant',
            })
          } finally {
            bounds.mockRestore()
            reveal.mockRestore()
          }
        })

        it('opens just the chosen interview take below the words', async () => {
          const takes = [1, 2].map(index => ({
            ...corrected,
            take: 't' + index,
            question_index: index,
            question_text: 'Question ' + index,
            duration_ms: 5000,
            parts: 1,
          }))
          const {card, root} = await read()
          answers[path] = () => reply({takes})
          card.story = {...recorded, mode: 'interview', takes}
          await settle()
          const buttons = root.querySelectorAll('#words button[aria-controls]')
          expect(buttons).toHaveLength(2)
          buttons[0].click()
          await settle()
          expect(root.querySelector('.sure').textContent).toContain(
            'Question 1'
          )
          buttons[1].click()
          await settle()
          expect(root.querySelectorAll('.sure')).toHaveLength(1)
          expect(root.querySelector('.sure').textContent).toContain(
            'Question 2'
          )
          expect(buttons[0].getAttribute('aria-expanded')).toBe('false')
          expect(buttons[1].getAttribute('aria-expanded')).toBe('true')
        })

        it('lists removed writers once and last, keeping a real Someone', async () => {
          const hidden = {...writer, person: null, name: 'Someone'}
          const real = {
            ...writer,
            person: 'p3',
            name: 'Someone',
            user_id: 'other',
          }
          const changedBy = [
            hidden,
            changes[0],
            {...hidden, at: '2026-12-30T06:00:00Z'},
            real,
          ]
          const {reader, card} = await read({
            ...corrected,
            changed_by: changedBy,
          })
          card.story = {
            ...recorded,
            transcript: {state: 'ready', changed_by: changedBy},
          }
          await settle()
          expect(words(card)).toContain(
            'Rowan Finch, Someone, and Someone changed the words, last on December 30, 2026.'
          )
          expect(words(reader)).toContain(
            'Changed by Rowan Finch, Someone, and Someone.'
          )
          await click(reader, trigger)
          expect(words(reader).match(/Name: Someone/g)).toHaveLength(1)
        })

        it.each([
          ['longer than the box', 160, 0],
          ['shorter than the box', 80, 0],
          ['with leftover space', 80, 180],
        ])(
          'keeps the removal panel in place and shows the remaining words (%s)',
          async (_, remaining, leftover) => {
            const {reader, root} = await read()
            const area = root.querySelector('#words')
            const spacer = area.querySelector('#words-space')
            if (leftover) spacer.style.height = `${leftover}px`
            else await click(reader, automatic)
            const space = () => Number.parseFloat(spacer.style.height) || 0
            const height = () =>
              remaining +
              (area.querySelector('.source [aria-expanded="true"]') ? 440 : 0) +
              (leftover && area.querySelector('.source') ? 40 : 0) +
              space()
            const clientHeight = () => Math.min(height(), 100)
            const maxScroll = () => height() - clientHeight()
            let top = 120
            Object.defineProperty(spacer, 'offsetHeight', {get: space})
            Object.defineProperties(area, {
              clientHeight: {get: clientHeight},
              scrollHeight: {get: height},
              scrollTop: {
                get: () => (top = Math.min(top, maxScroll())),
                set: value => {
                  top = Math.min(value, maxScroll())
                },
              },
            })
            const expectView = (content = remaining) => {
              expect(area.clientHeight).toBe(100)
              expect(area.scrollTop).toBe(Math.max(0, content - 100))
              expect(space()).toBe(Math.max(0, 100 - content))
            }
            const removal = Promise.withResolvers()
            answers[`${patch}/remove-earlier`] = () => removal.promise
            await confirm(reader)
            await click(reader, earlier)
            expect(words(reader)).toContain('Removing…')
            expectView()
            if (leftover) {
              const offline = new TypeError('offline')
              answers[path] = () => Promise.reject(offline)
              removal.reject(offline)
              await settle()
              expect(words(reader)).toContain('No connection.')
              expectView()
              const retry = Promise.withResolvers()
              answers[path] = () => retry.promise
              await click(reader, 'Try again')
              expectView()
              retry.resolve(reply({takes: [corrected]}))
              await settle()
              expect(words(reader)).toContain(notRemoved)
              expectView(remaining + 40)
            } else {
              removal.resolve(reply(removed))
              await settle()
              expect(words(reader)).toContain(earlierLine)
              expectView()
            }
            await click(reader, 'Close')
            expect(root.querySelector('#removal')).toBeNull()
            expect(space()).toBe(0)
          }
        )

        it('removes earlier words once and refreshes pending history on reopening', async () => {
          const {reader, root} = await read()
          await click(reader, 'Show the automatic words')
          await confirm(reader)
          const url = `${patch}/remove-earlier`
          answers[url] = () =>
            reply({
              ...removed,
              removals: [event, {...event, kind: 'name', admin: 'Bea Finch'}],
            })
          const button = root.querySelector('button.risky')
          button.click()
          button.click()
          await settle()
          expect(sent.filter(item => item.path === url)).toEqual([
            expect.objectContaining({method: 'POST', body: {}}),
          ])
          expect(words(reader)).toContain('A lake.')
          expect(words(reader)).not.toContain('A little mill.')
          expect(words(reader)).toContain(earlierLine)
          const panel = root.querySelector('#removal')
          expect(root.activeElement.getAttribute('role')).toBe('status')
          expect(root.activeElement.textContent.trim()).toBe(earlierLine)
          const notice = panel.querySelector(
            `#${root.activeElement.getAttribute('aria-describedby')}`
          )
          expect(notice?.textContent.trim()).toBe(pending)
          expect(notice?.previousElementSibling.textContent.trim()).toBe(
            'Bea Finch removed a name on December 28, 2026.'
          )
          expect(words(reader).split(pending)).toHaveLength(2)
          expect(panel.querySelectorAll('[role=status]')).toHaveLength(1)
          expect(words(reader)).toContain('What should be removed?')
          expect(words(reader)).toContain('Removals')
          expect(root.querySelector('#words').textContent).not.toContain(
            pending
          )
          answers[path] = () =>
            reply({
              takes: [
                {
                  ...removed,
                  removals: [
                    {...event, state: 'removed'},
                    {...event, state: 'removed'},
                  ],
                },
              ],
            })
          await click(reader, 'Hide the words')
          await click(reader, 'Read along')
          await click(reader, trigger)
          expect(words(reader).match(/removed earlier words on/g)).toHaveLength(
            2
          )
          expect(words(reader)).not.toContain('Removed.')
          expect(words(reader)).not.toContain(pending)
          expect(root.querySelector('#removal [role=status]')).toBeNull()
        })

        it.each([
          'success',
          'scrolled',
          'typed',
          'focus moved',
          'unchanged',
          'failed',
        ])(
          'preserves removal lines and handles a delayed card reload (%s)',
          async outcome => {
            const initial = {...recorded.transcript, removals: [removals[0]]}
            const {reader, card, root} = await read(corrected, true, {
              ...initial,
              changed_by: [writer],
            })
            card.query = 'mill'
            card.excerpt = {take: take.take, start_ms: 0, text: earlierText}
            await settle()
            expect(rendered(card)).toContain(earlierText)
            const lines = () => words(card).match(/An admin removed/g) ?? []
            const reload = Promise.withResolvers()
            answers['/stories/s1'] = () => reload.promise
            const removal = Promise.withResolvers()
            answers[`${patch}/remove-earlier`] = () => removal.promise
            await click(reader, automatic)
            await confirm(reader)
            const panel = root.querySelector('#removal')
            const reveals = []
            const scroll = vi
              .spyOn(panel, 'scrollIntoView')
              .mockImplementation(() => reveals.push(lines().length))
            const top = window.scrollY
            try {
              await click(reader, earlier)
              expectHidden(reader, card)
              expect(lines()).toHaveLength(1)
              removal.resolve(reply(removed))
              await settle()
              expect(sent.some(item => item.path === '/stories/s1')).toBe(true)
              expect(lines()).toHaveLength(1)
              expect(rendered(card)).not.toContain(earlierText)
              expect(words(card)).not.toContain(writer.name)
              expect(reveals).toEqual([1, 1]) // Busy and result, before the reload.
              const focus = root.activeElement
              if (outcome === 'scrolled') window.scrollTo(0, top + 100)
              if (outcome === 'typed')
                focus.dispatchEvent(
                  new KeyboardEvent('keydown', {
                    key: 'a',
                    bubbles: true,
                    composed: true,
                  })
                )
              if (outcome === 'focus moved') {
                root.querySelector('button').focus()
                focus.focus()
              }
              reload.resolve(
                outcome === 'failed'
                  ? reply({}, 400)
                  : reply(
                      outcome === 'unchanged'
                        ? {...recorded, transcript: initial}
                        : withRemovals
                    )
              )
              await settle()
              expect(lines()).toHaveLength(
                outcome === 'failed' || outcome === 'unchanged' ? 1 : 2
              )
              expect(reveals).toEqual(
                outcome === 'success' ? [1, 1, 2] : [1, 1]
              )
              expect(root.activeElement).toBe(focus)
              expect(rendered(card)).not.toContain(earlierText)
              expect(words(card)).not.toContain(writer.name)
            } finally {
              scroll.mockRestore()
              window.scrollTo(0, top)
            }
          }
        )

        it('clears the removed name from the card when its summary reload fails', async () => {
          const {reader, card} = await read(corrected, true, {
            ...withRemovals.transcript,
            changed_by: [writer],
          })
          const reload = Promise.withResolvers()
          const someone = {...writer, person: null, name: 'Someone'}
          answers[`${patch}/remove-name`] = () =>
            reply({
              ...corrected,
              corrected: someone,
              changed_by: [someone, changes[0]],
              removals: [{...event, kind: 'name', user_id: writer.user_id}],
            })
          answers['/stories/s1'] = () => reload.promise
          await confirm(reader, choice)
          await click(reader, name)

          expect(rendered(card)).not.toContain(writer.name)
          reload.resolve(reply({}, 400))
          await settle()

          expect(rendered(card)).not.toContain(writer.name)
          expect(words(card)).not.toContain('changed the words')
          expect(words(card)).toContain(
            'An admin removed a name on December 28, 2026.'
          )
          expect(words(card)).toContain(
            'An admin removed earlier words on December 27, 2026.'
          )
          await click(reader, 'Close')
          answers[`${patch}/remove-earlier`] = () => reply({}, 403)
          await confirm(reader)
          await click(reader, earlier)
          expect(rendered(card)).not.toContain(writer.name)
        })

        it('removes the admin’s own name, refreshes the card and signals search', async () => {
          const {reader, card, root} = await read()
          const refresh = vi.fn()
          card.addEventListener('story-words:corrected', refresh)
          expect(words(card)).toContain(
            `${writer.name} changed the words on December 28, 2026.`
          )
          const someone = {...writer, person: null, name: 'Someone'}
          const url = `${patch}/remove-name`
          answers[url] = () =>
            reply({
              ...corrected,
              corrected: someone,
              changed_by: [someone, changes[0]],
              removals: [
                {
                  ...event,
                  kind: 'name',
                  user_id: writer.user_id,
                  admin: 'An admin',
                },
              ],
            })
          answers['/stories/s1'] = () =>
            reply({
              ...recorded,
              transcript: {
                state: 'ready',
                changed_by: [someone],
                removals: [removals[0]],
              },
            })
          await confirm(reader, choice)
          expect(words(reader)).toContain('Keep it')
          await click(reader, name)
          expect(sent.find(item => item.path === url)).toMatchObject({
            method: 'POST',
            body: {user_id: writer.user_id},
          })
          expect(words(reader)).toContain(
            'An admin removed a name on December 28, 2026.'
          )
          expect(words(reader)).toContain('Changed by Rowan Finch and Someone')
          expect(words(reader)).not.toMatch(/Jo %s|Remove name/)
          expect(words(card)).toContain(
            'Someone changed the words on December 28, 2026.'
          )
          expect(words(card)).toContain(
            'An admin removed a name on December 28, 2026.'
          )
          expect(words(card)).not.toContain('Bea Finch')
          expect(words(card)).not.toContain('Jo %s')
          expect(root.activeElement.textContent.trim()).toBe(
            'An admin removed a name on December 28, 2026.'
          )
          expect(refresh).toHaveBeenCalledTimes(1)
          const reload = Promise.withResolvers()
          answers['/stories/s1'] = () => reload.promise
          answers[patch] = () => reply({...theirs, version: 3})
          await click(reader, 'Correct the words')
          input(reader, 'A blue lake.')
          await click(reader, 'Save')
          expect(words(card)).toContain('Someone changed the words')
          expect(words(card)).toContain(
            'An admin removed a name on December 28, 2026.'
          )
          reload.resolve(reply(withRemovals))
          await settle()
          expect(words(card)).toContain(
            'An admin removed earlier words on December 27, 2026.'
          )
          expect(words(card)).not.toContain('changed the words')
        })

        it('refreshes the search and drops the old excerpt when the match is gone', async () => {
          const search = '/stories/search'
          answers[search] = () =>
            reply({
              stories: [
                {
                  ...recorded,
                  excerpt: {take: 't1', start_ms: 0, text: 'A little mill.'},
                },
              ],
            })
          answers[path] = () => reply({takes: [corrected]})
          answers[`${patch}/remove-earlier`] = () => reply(removed)
          answers['/stories/s1'] = () => reply(recorded)
          const page = await mount('grampsjs-view-stories', {
            active: true,
            appState: state({permissions: {canEdit: true}}),
          })
          const input = page.renderRoot.querySelector('#query')
          input.value = 'mill'
          input.dispatchEvent(new Event('input'))
          input.form.dispatchEvent(new Event('submit', {cancelable: true}))
          await settle()
          const card = page.renderRoot.querySelector('grampsjs-story-card')
          expect(card.renderRoot.querySelector('mark')).toBeTruthy()
          const reader = card.renderRoot.querySelector('grampsjs-story-words')
          answers[search] = () => reply({stories: []})
          await click(reader, 'Read along')
          await confirm(reader)
          await click(reader, earlier)
          expect(sent.filter(item => item.path === search)).toHaveLength(2)
          expect(card.renderRoot.querySelector('mark')).toBeNull()
          expect(words(page)).toContain('No stories found')
          expect(words(reader)).toContain(pending)
        })

        it.each([0, 502, 409])(
          'reloads before reporting a removal answer of %s',
          async status => {
            const {reader, root} = await read()
            let finish
            answers[path] = () =>
              new Promise(resolve => {
                finish = resolve
              })
            answers[`${patch}/remove-earlier`] = () =>
              status
                ? reply(
                    {
                      error:
                        status === 409 ? 'changed' : 'upstream_unavailable',
                      message: 'Please check.',
                    },
                    status
                  )
                : Promise.reject(new TypeError('offline'))
            await confirm(reader)
            await click(reader, earlier)
            expect(root.querySelector('.sure [role=status]')?.textContent).toBe(
              'Removing…'
            )
            expect(root.querySelectorAll('.sure button:disabled')).toHaveLength(
              2
            )
            expect(words(reader)).not.toMatch(
              /Removed|Please check|No connection/
            )
            finish(reply({takes: [status === 409 ? take : removed]}))
            await settle()
            expect(words(reader)).toContain(
              status === 409 ? 'Please check.' : pending
            )
            expect(words(reader)).not.toContain('Removed.')
          }
        )

        it.each([0, 502])(
          'focuses one retry message after a %s response with only old matching history',
          async status => {
            const item = {...corrected, removals: [event]}
            const {reader, root} = await read(item)
            answers[`${patch}/remove-earlier`] = () =>
              status
                ? reply({error: 'upstream_unavailable'}, status)
                : Promise.reject(new TypeError('offline'))
            await confirm(reader)
            await click(reader, earlier)
            const panel = root.querySelector('#removal')
            expect(root.activeElement.textContent.trim()).toBe(notRemoved)
            expect(root.activeElement).toBe(panel.querySelector('[role=alert]'))
            expect(root.activeElement.nextElementSibling).toBe(
              panel.querySelector('.choice')
            )
            expect(panel.textContent).toContain(earlierLine)
            expect(panel.querySelectorAll('[role=alert]')).toHaveLength(1)
          }
        )

        it('reports a refusal without changing the text or claiming removal', async () => {
          const {reader, root, card} = await read()
          answers[`${patch}/remove-name`] = () =>
            reply(
              {error: 'forbidden', message: 'Only admins may do this.'},
              403
            )
          await confirm(reader, choice)
          await click(reader, name)
          expect(root.activeElement.textContent).toContain(
            'Only admins may do this.'
          )
          expect(words(reader)).toContain(writer.name)
          expect(words(card)).toContain(writer.name)
          expect(words(reader)).not.toContain(pending)
          expect(sent.filter(item => item.path === path)).toHaveLength(1)
        })

        it.each(['matching writer', 'different writer', 'conflict'])(
          'checks for a name removal on retry with a %s',
          async outcome => {
            const {reader, root, card} = await read({
              ...corrected,
              removals: [{...event, admin: writer.name}],
            })
            const area = root.querySelector('#words')
            const offline = () => Promise.reject(new TypeError('offline'))
            const check = Promise.withResolvers()
            answers[`${patch}/remove-name`] =
              outcome === 'conflict'
                ? () => reply({error: 'changed', message: 'Please check.'}, 409)
                : offline
            answers[path] = () => check.promise
            answers['/stories/s1'] =
              outcome === 'conflict' ? () => reply(card.story) : offline
            await click(reader, automatic)
            await confirm(reader, choice)
            await click(reader, name)
            expectHidden(reader, card)
            check.reject(new TypeError('offline'))
            await settle()
            expectHidden(reader, card)
            expect(root.querySelector('#words')).toBe(area)
            expect(root.querySelectorAll('[role=alert]')).toHaveLength(1)
            expect(root.activeElement.textContent.trim()).toBe(
              'No connection. Please check again whether it was removed.'
            )
            expect(card.renderRoot.querySelector('[role=alert]')).toBeNull()
            expect(root.querySelector('.sure button.risky')).toBeNull()
            await click(reader, 'Close')
            expectHidden(reader, card)
            await click(reader, trigger)
            expectHidden(reader, card)
            await click(reader, 'Hide the words')
            expect(rendered(card)).not.toContain(writer.name)
            await click(reader, 'Read along')
            expectHidden(reader, card)
            const added = {
              ...event,
              kind: 'name',
              user_id:
                outcome === 'different writer' ? 'another' : writer.user_id,
              admin: 'Bea Finch',
            }
            const someone = {...writer, person: null, name: 'Someone'}
            const result =
              outcome === 'different writer'
                ? corrected
                : {...corrected, corrected: someone, changed_by: [someone]}
            answers['/stories/s1'] = () =>
              reply({
                ...recorded,
                transcript: {
                  ...recorded.transcript,
                  changed_by: result.changed_by,
                },
              })
            const retry = Promise.withResolvers()
            answers[path] = () => retry.promise
            const button = [...root.querySelectorAll('#removal button')].find(
              item => item.textContent.trim() === 'Try again'
            )
            button.focus()
            await click(reader, 'Try again')
            expectHidden(reader, card)
            expect(root.activeElement).toBe(button)
            await click(reader, 'Hide the words')
            await click(reader, 'Read along')
            expectHidden(reader, card)
            retry.resolve(
              reply({takes: [{...result, removals: [event, added]}]})
            )
            await settle()
            expect(words(reader)).toContain(automatic)
            if (outcome === 'different writer') {
              expect(rendered(reader)).toContain(writer.name)
              expect(words(card)).toContain(writer.name)
            } else expect(rendered(card)).not.toContain(writer.name)
            await click(reader, automatic)
            expect(words(reader)).toContain(earlierText)
            expect(words(reader)).toContain(pending)
            expect(root.activeElement.getAttribute('role')).toBe(
              outcome === 'matching writer' ? 'status' : 'alert'
            )
            expect(root.activeElement.textContent.trim()).toBe(
              {
                'matching writer':
                  'Bea Finch removed a name on December 28, 2026.',
                'different writer': notRemoved,
                conflict: 'Please check.',
              }[outcome]
            )
            expect(sent.filter(item => item.method === 'POST')).toHaveLength(1)
            expect(sent.filter(item => item.path === path)).toHaveLength(3)
          }
        )

        it('keeps the removal message while removals are checked', async () => {
          const {reader, root} = await read()
          const blocked = () => reply({error: 'missing_removals'}, 503)
          answers[`${patch}/remove-earlier`] = blocked
          answers[path] = blocked
          await confirm(reader)
          await click(reader, earlier)
          expect(root.activeElement.textContent.trim()).toBe(
            'No connection. Please check again whether it was removed.'
          )
          expect(words(reader)).toContain('Try again')
        })

        it('ignores a late removal after the same story has changed', async () => {
          const {reader, card} = await read()
          let finish
          answers[`${patch}/remove-earlier`] = () =>
            new Promise(resolve => {
              finish = resolve
            })
          await confirm(reader)
          await click(reader, earlier)
          answers[path] = () => reply({takes: [take]})
          card.story = {...card.story, visibility: 'private'}
          await settle()
          finish(reply(removed))
          await settle()
          expect(words(reader)).toContain('A little mill.')
          expect(words(reader)).not.toContain(pending)
        })

        it.each(['removal', 'check'])(
          'keeps an unanswered %s masked across a new session and retries by reading',
          async phase => {
            const {reader, card} = await read()
            const old = Promise.withResolvers()
            const route = `${patch}/remove-name`
            answers[route] = () =>
              phase === 'removal' ? old.promise : reply({error: 'changed'}, 409)
            answers[path] = () => old.promise
            await confirm(reader, choice)
            await click(reader, name)
            const {auth} = card.appState
            auth.session = new AbortController()
            card.appState = {...card.appState}
            await settle()

            old.resolve(reply({takes: [corrected]}))
            await settle()
            expect(rendered(card)).not.toContain(writer.name)
            expect(words(reader)).toContain('Try again')
            const someone = {...writer, person: null, name: 'Someone'}
            const result = {
              ...corrected,
              changed_by: [someone],
              corrected: someone,
              removals: [{...event, kind: 'name', user_id: writer.user_id}],
            }
            answers[path] = () => reply({takes: [result]})
            answers['/stories/s1'] = () =>
              reply({...card.story, transcript: {changed_by: [someone]}})
            await click(reader, 'Try again')
            expect(rendered(card)).not.toContain(writer.name)
            expect(words(reader)).toContain('Changed by Someone.')
            expect(words(reader)).not.toContain('Try again')
            expect(sent.filter(item => item.method === 'POST')).toHaveLength(1)
            expect(sent.some(item => item.path === '/stories/s1')).toBe(true)
          }
        )

        it('keeps an unanswered name removal hidden from a different signed-in admin', async () => {
          const {reader, card} = await read()
          const previous = card.appState
          const old = Promise.withResolvers()
          answers[`${patch}/remove-name`] = () => old.promise
          await confirm(reader, choice)
          await click(reader, name)
          card.appState = state({
            permissions: {canEdit: true},
            linkedPerson: {handle: 'p2'},
          })
          const otherStory = {
            ...card.story,
            transcript: {state: 'ready', changed_by: []},
          }
          card.story = otherStory
          answers[path] = () => reply({takes: [removed]})
          await settle()
          const other = card.renderRoot.querySelector('grampsjs-story-words')
          await click(other, 'Read along')
          old.resolve(reply(corrected))
          await settle()
          expect(rendered(card)).not.toContain(writer.name)
          expect(words(other)).not.toMatch(/Try again|Remove name/)
          expect(sent.filter(item => item.path === path)).toHaveLength(2)
          expect(sent.filter(item => item.method === 'POST')).toHaveLength(1)
          expect(sent.some(item => item.path === '/stories/s1')).toBe(false)

          card.appState = previous
          card.story = {...card.story}
          await settle()
          const again = card.renderRoot.querySelector('grampsjs-story-words')
          await click(again, 'Read along')
          expect(words(again)).toContain('Try again')
          expect(rendered(card)).not.toContain(writer.name)
        })

        it('ignores a late removal after a change of account', async () => {
          const {reader, card} = await read()
          let finish
          answers[`${patch}/remove-earlier`] = () =>
            new Promise(resolve => {
              finish = resolve
            })
          await confirm(reader)
          await click(reader, earlier)
          card.appState = state()
          await settle()
          finish(reply(removed))
          await settle()
          expect(words(card)).not.toMatch(/Jo %s|Removed|Rowan Finch removed/)
          expect(sent.some(item => item.path === '/stories/s1')).toBe(false)
        })

        it('lets an editor write on an empty take with its current version', async () => {
          const empty = {
            ...editable,
            version: 5,
            state: 'empty',
            earlier_removed: true,
            corrected: null,
            segments: [],
            removals: [event],
          }
          const {reader} = await read(empty)
          await click(reader, 'Write it yourself')
          expect(words(reader)).toContain(
            'No automatic text, because earlier words were removed.'
          )
          expect(words(reader)).not.toContain(earlier)
          input(reader, 'The bell.')
          answers[patch] = () => reply({...removed, version: 6})
          await click(reader, 'Save')
          expect(sent.find(item => item.path === patch).body).toEqual({
            version: 5,
            segments: [{start_ms: 0, end_ms: 65000, text: 'The bell.'}],
          })
          expect(words(reader)).not.toContain('No automatic text')
        })

        it('clears the editor’s outdated note after a correction', async () => {
          const {reader} = await read({
            ...removed,
            outdated: true,
            earlier_removed: true,
          })
          const note =
            "The recording changed after this text was written. New words aren't added automatically, because earlier words were removed. You can add them here."
          expect(words(reader)).toContain(note)
          await click(reader, 'Correct the words')
          input(reader, 'New words.')
          answers[patch] = () =>
            reply({
              ...removed,
              version: 3,
              segments: [{...take.segments[0], text: 'New words.'}],
            })
          await click(reader, 'Save')
          expect(words(reader)).not.toContain(note)
          await click(reader, trigger)
          expect(words(reader)).toContain('Earlier words')
        })
      })

      it('shows the first words below the changed ones and closes them for editing', async () => {
        answers[path] = () =>
          reply({
            takes: [
              {
                ...theirs,
                changed_by: changes,
                corrected: changes[1],
                automatic_segments: take.segments,
              },
            ],
          })
        const {reader} = await open()
        const root = reader.renderRoot
        const toggle = root.querySelector('#words [aria-expanded]')
        expect(words(reader)).toContain(
          'Changed by Rowan Finch and Wren Finch.'
        )
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
        expect(words(reader)).not.toContain('A little mill.')
        await click(reader, 'Show the automatic words')
        expect(toggle.getAttribute('aria-expanded')).toBe('true')
        expect(words(reader)).toContain(
          'Written automatically, before anyone changed it. A little mill.'
        )
        expect(root.querySelector('textarea')).toBeNull()
        await click(reader, 'Hide the automatic words')
        expect(words(reader)).not.toContain('A little mill.')
        await click(reader, 'Show the automatic words')
        await click(reader, 'Correct the words')
        expect(draft(reader)).toBe('A lake.')
        expect(root.querySelector('#words [aria-expanded]')).toBeNull()
        expect(words(reader)).not.toContain('A little mill.')
        await click(reader, 'Go back')
        expect(words(reader)).toContain('Show the automatic words')
        expect(words(reader)).not.toContain('A little mill.')
      })

      it.each([80, 160, 260])(
        'holds the automatic words toggle in place when closed content is %i px tall',
        async closedHeight => {
          answers[path] = () =>
            reply({takes: [{...theirs, automatic_segments: take.segments}]})
          const {reader} = await open()
          const root = reader.renderRoot
          const area = root.querySelector('#words')
          const toggle = area.querySelector('[aria-expanded]')
          const spacer = area.querySelector('[aria-hidden="true"]')
          const space = () => Number.parseFloat(spacer?.style.height) || 0
          const height = () =>
            closedHeight +
            (toggle.getAttribute('aria-expanded') === 'true' ? 440 : 0) +
            space()
          const clientHeight = () => Math.min(height(), 100)
          const maxScroll = () => height() - clientHeight()
          let top = 0
          Object.defineProperties(area, {
            clientHeight: {get: clientHeight},
            scrollHeight: {
              get: () => {
                top = Math.min(top, maxScroll())
                return height()
              },
            },
            scrollTop: {
              get: () => {
                top = Math.min(top, maxScroll())
                return top
              },
              set: value => {
                top = Math.min(value, maxScroll())
              },
            },
          })
          if (spacer)
            Object.defineProperty(spacer, 'offsetHeight', {get: space})

          toggle.click()
          await reader.updateComplete
          area.scrollTop = 120
          toggle.focus()
          toggle.click()
          await reader.updateComplete
          expect(area.scrollTop).toBe(120)
          expect(root.activeElement).toBe(toggle)
          expect(space()).toBe(Math.max(0, 220 - closedHeight))

          const rest = Math.max(0, closedHeight - 100)
          if (rest < 120) {
            area.dispatchEvent(new Event('scroll'))
            area.scrollTop = 119
            area.dispatchEvent(new Event('scroll'))
            expect(space()).toBe(220 - closedHeight)
            area.scrollTop = rest
            area.dispatchEvent(new Event('scroll'))
            expect(space()).toBe(0)
            expect(area.scrollTop).toBe(rest)
          }

          toggle.click()
          await reader.updateComplete
          area.scrollTop = 120
          toggle.click()
          await reader.updateComplete
          toggle.click()
          await reader.updateComplete
          expect(space()).toBe(0)
          expect(area.scrollTop).toBe(120)
        }
      )

      it('returns to the first visible paragraph after Go back', async () => {
        const segments = [
          ...editable.segments,
          {start_ms: 5000, end_ms: 6000, text: 'A boat.'},
        ]
        answers[path] = () => reply({takes: [{...editable, segments}]})
        const {reader} = await open()
        const root = reader.renderRoot
        const area = root.querySelector('#words')
        vi.spyOn(area, 'getBoundingClientRect').mockReturnValue({top: 100})
        vi.spyOn(
          area.querySelector('.paragraph'),
          'getBoundingClientRect'
        ).mockReturnValue({bottom: 160})
        await click(reader, 'Correct the words')
        expect(root.activeElement.value).toBe('A little mill.')
        const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
        try {
          await click(reader, 'Go back')
          expect(reveal.mock.contexts).toContain(
            area.querySelector('.paragraph')
          )
          expect(reveal.mock.contexts).not.toContain(
            area.querySelector('.paragraph:last-of-type')
          )
        } finally {
          reveal.mockRestore()
        }
      })

      it('opens on the visible paragraph and reveals the leave prompt and return point', async () => {
        const segments = [
          ...editable.segments,
          {start_ms: 5000, end_ms: 6000, text: 'A boat.'},
        ]
        answers[path] = () => reply({takes: [{...editable, segments}]})
        const {reader} = await open()
        const root = reader.renderRoot
        const area = root.querySelector('#words')
        vi.spyOn(area, 'getBoundingClientRect').mockReturnValue({top: 100})
        const [first, second] = area.querySelectorAll('.paragraph')
        vi.spyOn(first, 'getBoundingClientRect').mockReturnValue({bottom: 80})
        vi.spyOn(second, 'getBoundingClientRect').mockReturnValue({bottom: 160})
        await click(reader, 'Correct the words')
        expect(area.classList.contains('editing')).toBe(true)
        expect(root.activeElement.value).toBe('A boat.')
        expect(
          root.querySelector('.actions button.main').textContent.trim()
        ).toBe('Save')
        input(reader, 'A blue mill.')
        const actions = root.querySelector('.actions')
        const reveal = vi.spyOn(actions, 'scrollIntoView')
        await click(reader, 'Go back')
        expect(root.activeElement).toBe(actions.querySelector('[role=alert]'))
        expect(reveal).toHaveBeenCalledWith({block: 'nearest'})
        expect(actions.querySelector('.main').textContent.trim()).toBe(
          'Keep writing'
        )
        const revealReturn = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
        await click(reader, 'Leave')
        expect(area.classList.contains('editing')).toBe(false)
        expect(root.activeElement).toBe(root.querySelector('.correct'))
        expect(revealReturn.mock.contexts).toContain(
          area.querySelector('.paragraph:last-of-type')
        )
        expect(revealReturn.mock.contexts.at(-1)).toBe(root.activeElement)
        revealReturn.mockRestore()
      })

      it('restores the original version after waiting and a fresh story', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        answers[path] = () => reply({takes: [{...take, state: 'waiting'}]})
        reader.story = {...recorded}
        await settle()
        expect(reader.renderRoot.querySelector('textarea')).toBeNull()
        expect(words(reader)).not.toContain('A blue mill.')
        expect(warned()).toBe(true)
        answers[path] = () => reply({takes: [theirs]})
        reader.story = {...recorded}
        await settle()
        expect(draft(reader)).toBe('A blue mill.')
        answers[patch] = () => reply(theirs)
        await click(reader, 'Save')
        expect(sent.find(item => item.path === patch).body).toEqual({
          version: 1,
          segments: [{start_ms: 0, end_ms: 1500, text: 'A blue mill.'}],
        })
      })

      it('keeps the warning across removal and restores only the right story and take', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        reader.getRootNode().host.remove()
        expect(warned()).toBe(true)
        const other = await mount('grampsjs-story-words', {
          story: {...recorded, id: 's2'},
        })
        expect(words(other)).toBe('Read along')
        const next = await mount('grampsjs-story-words', {story: recorded})
        expect(draft(next)).toBe('A blue mill.')
        window.dispatchEvent(new Event('user:loggedout'))
        await settle()
        expect(warned()).toBe(false)
        expect(words(next)).toBe('Read along')
      })

      it('drops old words and ignores an outstanding read on account change', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        let finish
        answers[path] = () =>
          new Promise(resolve => {
            finish = resolve
          })
        reader.story = {...recorded}
        await settle()
        account += 1
        reader.appState = state()
        await settle()
        finish(reply({takes: [editable]}))
        await settle()
        expect(words(reader)).toBe('Read along')
        expect(warned()).toBe(false)
        answers[path] = () => reply({takes: [theirs]})
        await click(reader, 'Read along')
        expect(words(reader)).toContain('A lake.')
        expect(words(reader)).not.toContain('A blue mill.')
      })

      it('reloads New stories and ignores an older queue after changing readers', async () => {
        const held = {...recorded, visibility: 'held'}
        answers['/stories'] = () => reply({stories: [held]})
        answers[path] = () => reply({takes: [editable]})
        const page = await mount('grampsjs-view-new-stories', {active: true})
        const card = () => page.renderRoot.querySelector('grampsjs-story-card')
        const reader = card().renderRoot.querySelector('grampsjs-story-words')
        await click(reader, 'Read along')
        await click(reader, 'Correct the words')
        input(reader, 'A blue mill.')
        let finish
        answers['/stories'] = () =>
          new Promise(resolve => {
            finish = resolve
          })
        page._load()
        await settle()
        account += 1
        page.appState = state()
        await settle()
        expect(card()).toBeNull()
        expect(warned()).toBe(false)
        answers['/stories'] = () => reply({stories: [{...held, id: 's2'}]})
        await page._load()
        finish(reply({stories: [held]}))
        await settle()
        expect(card().story.id).toBe('s2')
        expect(sent.filter(item => item.path.includes('queue=1'))).toHaveLength(
          4
        )
      })

      it('restores a correction after sharing removes a held card', async () => {
        const held = {...recorded, visibility: 'held', can: ['share']}
        answers['/stories'] = () => reply({stories: [held]})
        answers[path] = () => reply({takes: [editable]})
        const page = await mount('grampsjs-view-new-stories', {active: true})
        const card = page.renderRoot.querySelector('grampsjs-story-card')
        const reader = card.renderRoot.querySelector('grampsjs-story-words')
        await click(reader, 'Read along')
        await click(reader, 'Correct the words')
        input(reader, 'A blue mill.')
        answers['/stories/s1/share'] = () => reply({})
        answers['/stories/s1'] = () => reply(recorded)
        card.renderRoot.querySelector('grampsjs-story-actions').dispatchEvent(
          new CustomEvent('story:action', {
            bubbles: true,
            composed: true,
            detail: {action: 'share'},
          })
        )
        await settle()
        expect(page.renderRoot.querySelector('grampsjs-story-card')).toBeNull()
        expect(warned()).toBe(true)
        const next = await mount('grampsjs-story-card', {story: recorded})
        expect(
          draft(next.renderRoot.querySelector('grampsjs-story-words'))
        ).toBe('A blue mill.')
      })

      it('keeps a draft for its take when only a different take is editable', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        const another = {...recorded, takes: [{...story.takes[0], take: 't2'}]}
        answers[path] = () => reply({takes: [{...editable, take: 't2'}]})
        reader.story = another
        await settle()
        expect(words(reader)).not.toContain('A blue mill.')
        expect(words(reader)).toContain('Correct the words')
        reader.story = recorded
        answers[path] = () => reply({takes: [editable]})
        await settle()
        expect(draft(reader)).toBe('A blue mill.')
      })

      it('ignores a previous reader’s late story details on a reused card', async () => {
        let finish
        answers['/stories/s1'] = () =>
          new Promise(resolve => {
            finish = resolve
          })
        const short = {...recorded, takes: undefined}
        const card = await mount('grampsjs-story-card', {story: short})
        account += 1
        card.appState = state()
        await settle()
        finish(reply(recorded))
        await settle()
        expect(words(card)).not.toContain('Aster Finch')
      })

      it.each(['Go back', 'Leave', 'Save', 'Use theirs'])(
        'returns focus to correction after %s',
        async action => {
          const reader = await edit()
          if (action !== 'Go back') input(reader, 'A blue mill.')
          if (action === 'Leave') await click(reader, 'Go back')
          if (action === 'Save') answers[patch] = () => reply(theirs)
          if (action === 'Use theirs') {
            answers[patch] = () => reply({error: 'changed'}, 409)
            await click(reader, 'Save')
            answers[path] = () => reply({takes: [theirs]})
          }
          await click(reader, action)
          expect(reader.renderRoot.activeElement?.textContent.trim()).toBe(
            'Correct the words'
          )
        }
      )

      it('clears a draft when the account changes away from Stories', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        reader.getRootNode().host.remove()
        const pages = await mount('grampsjs-recording-pages', {
          appState: state({path: {page: 'home'}}),
        })
        expect(warned()).toBe(true)
        pages.appState = state({auth: {claims: {}}, path: {page: 'home'}})
        await settle()
        expect(warned()).toBe(true)
        account += 1
        pages.appState = state({path: {page: 'home'}})
        await settle()
        expect(warned()).toBe(false)
      })

      it('returns to the other changed take when the first draft ends', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        const other = {...editable, take: 't2'}
        const both = {
          ...recorded,
          takes: [...recorded.takes, {...story.takes[0], take: 't2'}],
        }
        answers[path] = () => reply({takes: [take, other]})
        reader.story = both
        await settle()
        await click(reader, 'Correct the words')
        input(reader, 'A boat.')
        answers[path] = () => reply({takes: [editable, other]})
        reader.story = {...both}
        await settle()
        expect(draft(reader)).toBe('A blue mill.')
        await click(reader, 'Go back')
        await click(reader, 'Leave')
        expect(warned()).toBe(true)
        expect(draft(reader)).toBe('A boat.')
        await click(reader, 'Go back')
        await click(reader, 'Leave')
        expect(warned()).toBe(false)
      })

      it('offers correction only by permission', async () => {
        const {reader} = await open()
        expect(words(reader)).not.toContain('Correct the words')
      })

      it.each(['failed', 'ready'])(
        'writes a %s take with no segments',
        async state => {
          const reader = await edit({...editable, state, segments: []})
          expect(draft(reader)).toBe('')
          input(reader, 'A bell.')
          answers[patch] = () => reply({...theirs, corrected: {name: 'Mira'}})
          await click(reader, 'Save')
          expect(sent.find(item => item.path === patch)).toMatchObject({
            method: 'PATCH',
            body: {
              version: 1,
              segments: [{start_ms: 0, end_ms: 65000, text: 'A bell.'}],
            },
          })
          expect(words(reader)).toContain('Changed by Mira.')
          const saved = reader.renderRoot.querySelectorAll('[role=status]')
          expect(saved).toHaveLength(1)
          expect(saved[0].textContent.trim()).toBe('Saved.')
          expect(saved[0].previousElementSibling).toBe(
            reader.renderRoot.activeElement
          )
        }
      )

      it('keeps a draft when the words are hidden during a save', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        answers[patch] = () => new Promise(() => {})
        await click(reader, 'Save')
        expect(reader.renderRoot.querySelector('textarea').readOnly).toBe(true)
        await click(reader, 'Hide the words')
        await click(reader, 'Read along')
        expect(draft(reader)).toBe('A blue mill.')
        expect(reader.renderRoot.querySelector('textarea').readOnly).toBe(false)
      })

      it('asks once before leaving and warns on unload only for changes', async () => {
        const reader = await edit()
        const warn = () =>
          !window.dispatchEvent(new Event('beforeunload', {cancelable: true}))
        expect(warn()).toBe(false)
        input(reader, 'A blue mill.')
        expect(warn()).toBe(true)
        await click(reader, 'Go back')
        expect(words(reader)).toContain('Leave without saving?')
        await click(reader, 'Keep writing')
        expect(draft(reader)).toBe('A blue mill.')
        await click(reader, 'Go back')
        await click(reader, 'Leave')
        expect(warn()).toBe(false)
        expect(words(reader)).toContain('A little mill.')
      })

      it.each([403, 500, 409, 503, 0])(
        'keeps text on a failed save (%s)',
        async status => {
          const reader = await edit()
          input(reader, 'A blue mill.')
          answers[patch] = () =>
            status
              ? reply(
                  {
                    error: status === 503 ? 'missing_removals' : undefined,
                    message: 'Please wait.',
                  },
                  status
                )
              : Promise.reject(new TypeError('offline'))
          await click(reader, 'Save')
          expect(draft(reader)).toBe('A blue mill.')
          expect(words(reader)).toContain(
            status ? 'Please wait.' : 'No connection.'
          )
        }
      )

      it.each(['before Save', 'during authorization'])(
        'does not send a draft after an account change %s',
        async when => {
          const reader = await edit()
          input(reader, 'A blue mill.')
          if (when === 'before Save') {
            account += 1
            reader.appState = state()
          } else {
            reader.appState.auth.getValidAccessToken = async () => {
              account += 1
              return state().auth.getValidAccessToken()
            }
          }
          await click(reader, 'Save')
          expect(sent.some(item => item.path === patch)).toBe(false)
        }
      )

      it('shares one draft between two already open editors', async () => {
        const first = await edit()
        const second = await mount('grampsjs-story-words', {story: recorded})
        await click(second, 'Read along')
        await click(second, 'Correct the words')
        input(first, 'A blue mill.')
        await settle()
        expect(draft(second)).toBe('A blue mill.')
        input(second, 'A blue mill. A boat.')
        await settle()
        expect(draft(first)).toBe('A blue mill. A boat.')
        answers[patch] = () =>
          reply({
            ...theirs,
            segments: [{...theirs.segments[0], text: draft(first)}],
          })
        await click(second, 'Save')
        expect(first.renderRoot.querySelector('textarea')).toBeNull()
        expect(words(first)).toContain('A blue mill. A boat.')
        expect(warned()).toBe(false)
      })

      it.each([
        'first send',
        'answered failure',
        'changed draft',
        'different timing',
        'empty automatic take',
      ])('keeps a conflict on identical words after %s', async reason => {
        const reader = await edit()
        const text = reason === 'empty automatic take' ? '' : 'A blue mill.'
        input(reader, reason === 'changed draft' ? 'A boat.' : text)
        if (!['first send', 'empty automatic take'].includes(reason)) {
          answers[patch] = () =>
            reason === 'answered failure'
              ? reply({}, 500)
              : Promise.reject(new TypeError('offline'))
          await click(reader, 'Save')
        }
        if (reason === 'changed draft') input(reader, text)
        answers[patch] = () => reply({error: 'changed'}, 409)
        const end = reason === 'different timing' ? 1200 : 1500
        answers[path] = () =>
          reply({
            takes: [
              {
                ...theirs,
                segments: text ? [{start_ms: 0, end_ms: end, text}] : [],
              },
            ],
          })
        await click(reader, 'Save')
        expect(words(reader)).toContain('Someone else changed')
        expect(draft(reader)).toBe(text)
      })

      it('recognizes a lost save reply from the current words of this take', async () => {
        const reader = await edit()
        input(reader, 'A blue mill.')
        answers[patch] = () => Promise.reject(new TypeError('offline'))
        await click(reader, 'Save')
        expect(draft(reader)).toBe('A blue mill.')
        answers[patch] = () => reply({error: 'changed'}, 409)
        answers[path] = () =>
          reply({
            takes: [
              {...theirs, take: 't2'},
              {
                ...theirs,
                corrected: {name: 'Mira'},
                segments: [{start_ms: 0, end_ms: 1500, text: 'A blue mill.'}],
              },
            ],
          })
        await click(reader, 'Save')
        expect(reader.renderRoot.querySelector('textarea')).toBeNull()
        expect(words(reader)).toContain('Saved.')
        expect(words(reader)).toContain('Changed by Mira.')
        expect(words(reader)).not.toContain('Someone else changed')
        expect(sent.filter(item => item.path === patch)).toHaveLength(2)
      })

      it.each(['Save mine', 'Use theirs'])(
        'keeps the draft until %s succeeds',
        async choice => {
          const reader = await edit()
          input(reader, 'A blue mill.')
          answers[patch] = () => reply({error: 'changed'}, 409)
          await click(reader, 'Save')
          expect(words(reader)).toContain(
            'Someone else changed these words while you were writing.'
          )
          expect(reader.renderRoot.activeElement).toBe(
            reader.renderRoot.querySelector('.actions [role=alert]')
          )
          expect(
            reader.renderRoot.querySelector('.actions .main').textContent.trim()
          ).toBe('Save mine')
          answers[path] = () => reply({}, 500)
          await click(reader, choice)
          expect(draft(reader)).toBe('A blue mill.')
          answers[path] = () => reply({takes: [theirs]})
          if (choice === 'Save mine') {
            await click(reader, choice)
            expect(draft(reader)).toBe('A blue mill.')
            answers[patch] = () =>
              reply({
                ...theirs,
                version: 3,
                corrected: {name: 'Mira'},
                segments: [{...theirs.segments[0], text: 'A blue mill.'}],
              })
          }
          await click(reader, choice)
          expect(reader.renderRoot.querySelector('textarea')).toBeNull()
          const writes = sent.filter(item => item.path === patch)
          if (choice === 'Save mine') {
            expect(writes.at(-1).body).toEqual({
              version: 2,
              segments: [{start_ms: 0, end_ms: 1500, text: 'A blue mill.'}],
            })
            expect(words(reader)).toContain('A blue mill.')
          } else {
            expect(writes).toHaveLength(1)
            expect(words(reader)).toContain('A lake.')
          }
        }
      )
    })

    it('loads on demand and ignores an earlier answer', async () => {
      let finish
      answers[path] = () =>
        new Promise(resolve => {
          finish = resolve
        })
      const {card, reader} = await open()
      expect(words(reader)).toContain('Getting the words…')
      expect(
        reader.renderRoot.querySelector('button').getAttribute('aria-expanded')
      ).toBe('true')
      answers['/stories/s2/transcript'] = () =>
        reply({
          takes: [
            {...take, segments: [{start_ms: 0, end_ms: 1000, text: 'A boat.'}]},
          ],
        })
      card.story = {...recorded, id: 's2'}
      await settle()
      finish(reply({takes: [take]}))
      await settle()
      expect(words(reader)).toContain('A boat.')
      expect(words(reader)).not.toContain('A little mill.')
      reader.renderRoot.querySelector('button').click()
      await settle()
      expect(words(reader)).toBe('Read along')
    })
  })
})
