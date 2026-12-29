import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {clearReadingBlock} from '../../src/api.js'
import {forgetRecordingsConfig, listStories} from '../../src/recordings/api.js'
import {sharedOutbox} from '../../src/recordings/outbox.js'
import {isGuestPage, PAGE_TITLES} from '../../src/routing.js'
import {loadWrittenStories} from '../../src/stories.js'
import '../../src/components/GrampsjsMainMenu.js'
import '../../src/components/GrampsjsRecordingPages.js'
import '../../src/components/GrampsjsStories.js'
import '../../src/views/GrampsjsViewDashboard.js'
import '../../src/views/GrampsjsViewNewStories.js'
import {
  GrampsjsViewStories,
  sortStories,
} from '../../src/views/GrampsjsViewStories.js'
import {fakeIndexedDb, FakeKeyRange} from './fakeIndexedDb.js'

const strings = JSON.parse(readFileSync('lang/en.json', 'utf8'))
const day = number => `2026-12-${String(number).padStart(2, '0')}T12:00:00Z`
const story = (id, extra = {}) => ({
  id,
  state: 'saved',
  visibility: 'shared',
  recorder: {person: 'p8', name: 'Wren Finch', you: false},
  storyteller: {person: 'p2', name: `Teller ${id}`},
  subjects: [{person: 'p1', name: 'Orrin Finch'}],
  spark: null,
  takes: [{take: 't1', kind: 'audio', mime: 'audio/webm', duration_ms: 65000}],
  created_at: day(20),
  duration_ms: 65000,
  can: [],
  ...extra,
})
const admin = {canEdit: true, canViewPrivate: true}
const mine = (id, extra) =>
  story(id, {
    recorder: {person: 'p9', name: 'Rowan Finch', you: true},
    ...extra,
  })
const tale = (handle, description, text, extra = {}) => ({
  handle,
  gramps_id: handle.toUpperCase(),
  type: 'Story',
  description,
  date: {},
  extended: {notes: [{text: {string: text}}]},
  profile: {participants: {people: [{person: {handle: 'p1'}}], families: []}},
  ...extra,
})
const about = (...handles) => ({
  profile: {
    participants: {
      people: handles.map(handle => ({person: {handle}, role: 'Primary'})),
      families: [],
    },
  },
})
// The reader p9, their child p5 who died, and their child p6 who lives
const family = {
  '/api/users/-/': () => ({data: {name: 'rowan', person_handle: 'p9'}}),
  '/api/people/': () => ({
    data: [
      {handle: 'p9', family_list: ['f1'], death_ref_index: -1},
      {handle: 'p5', parent_family_list: ['f1'], death_ref_index: 1},
      {handle: 'p6', parent_family_list: ['f1'], death_ref_index: -1},
    ],
  }),
  '/api/families/': () => ({
    data: [
      {
        handle: 'f1',
        father_handle: 'p9',
        child_ref_list: [{ref: 'p5'}, {ref: 'p6'}],
      },
    ],
  }),
}

let answers
let events
let tree
let asked
let account = 0
const reply = (data, status = 200) =>
  new Response(JSON.stringify(data), {status})
const list = (stories, more = false) => reply({stories, more})
const state = (extra = {}) => ({
  auth: {
    claims: {sub: `teller-${account}`},
    getValidAccessToken: async () =>
      `e30.${btoa(JSON.stringify({sub: `teller-${account}`}))}.x`,
  },
  i18n: {strings, lang: 'en'},
  permissions: {canEdit: false, canViewPrivate: true},
  settings: {},
  linkedPerson: {handle: 'p9'},
  dbInfo: {object_counts: {people: 3}},
  path: {page: 'stories'},
  apiGet: vi.fn(async url => {
    if (url.startsWith('/api/people/p1'))
      return {data: {handle: 'p1', gramps_id: 'I1'}}
    const path = url.split('?')[0]
    if (tree[path]) return tree[path]()
    if (!url.startsWith('/api/events/')) return {data: []}
    const query = new URLSearchParams(url.split('?')[1])
    // The API refuses a language without a name.
    if (!events || query.get('locale') === '') return {error: 'no'}
    const handles = query.get('handles')
    return {
      data: handles
        ? events.filter(({handle}) => handles.split(',').includes(handle))
        : events.map(({handle, type, date}) => ({handle, type, date})),
    }
  }),
  ...extra,
})

const settle = async () => {
  for (let turn = 0; turn < 30; turn += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => {
      setTimeout(resolve)
    })
  }
}
function mountStories(extra) {
  const page = document.createElement('grampsjs-view-stories')
  Object.assign(page, {active: true, appState: state(extra)})
  document.body.append(page)
  return page
}
async function open(extra) {
  const page = mountStories(extra)
  await settle()
  return page
}
const words = node => node.textContent.replace(/\s+/g, ' ').trim()
const headings = page =>
  [...page.renderRoot.querySelectorAll('h1, h2')].map(words)
const cards = (page, id) =>
  [
    ...page.renderRoot.querySelectorAll(
      `[aria-labelledby=${id}] grampsjs-story-card`
    ),
  ].map(card => card.story.id)

beforeEach(() => {
  account += 1
  sessionStorage.clear()
  asked = []
  events = []
  tree = {...family}
  answers = {
    config: () => reply({enabled: true, features: {}}),
    mine: () => list([]),
    all: () => list([]),
    queue: () => list([]),
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, {signal} = {}) => {
      if (/\/transcript\/remove-(name|earlier)$/.test(url))
        return answers.remove()
      if (url.includes('/takes/') && url.endsWith('/transcript'))
        return answers.correct?.() ?? reply({}, 404)
      if (url.endsWith('/transcript'))
        return answers.transcript?.() ?? reply({}, 404)
      if (url.includes('/media?')) return answers.media?.() ?? reply({}, 404)
      const [, path, query = ''] = url.match(/api\/([\w/]+)\??(.*)$/)
      let name = path
      if (path === 'stories/search') name = 'q'
      if (path === 'stories') name = query.split('=')[0] || 'all'
      asked.push(name)
      return answers[name]?.(signal) ?? reply({}, 404)
    })
  )
  vi.stubGlobal('indexedDB', fakeIndexedDb())
  vi.stubGlobal('IDBKeyRange', FakeKeyRange)
})

afterEach(() => {
  document.body.replaceChildren()
  window.dispatchEvent(new Event('user:loggedout'))
  forgetRecordingsConfig()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('waiting for recordings', () => {
  const after = ms => vi.advanceTimersByTimeAsync(ms)
  const calls = () => asked.filter(name => name === 'config')
  const on = () => reply({enabled: true, features: {transcripts: true}})
  const interviews = () =>
    reply({enabled: true, features: {transcripts: true, interview: true}})
  const slow =
    (answer, ms = 5000) =>
    () =>
      new Promise(resolve => {
        setTimeout(() => resolve(answer()), ms)
      })
  const loading = page =>
    [...page.renderRoot.children].find(
      node => node.getAttribute('role') === 'status'
    ) ?? null
  const shownSections = page => [
    ...page.renderRoot.querySelectorAll('form, section, #queue'),
  ]
  const sectionName = node =>
    node.getAttribute('aria-labelledby') || node.id || 'search'
  const permutations = parts =>
    parts.length
      ? parts.flatMap(part =>
          permutations(parts.filter(other => other !== part)).map(rest => [
            part,
            ...rest,
          ])
        )
      : [[]]
  const orders = permutations(['search', 'own', 'family', 'queue', 'written'])
  const failed = page => page.renderRoot.querySelector('#failed')
  const control = page =>
    page.renderRoot.querySelector('grampsjs-record-button')
  const recordLinks = page => [
    ...control(page).renderRoot.querySelectorAll('a[href]'),
  ]

  beforeEach(() => {
    vi.useFakeTimers()
    window.history.replaceState({}, '', '/stories')
  })
  afterEach(() => window.history.replaceState({}, '', '/'))

  it.each(orders.map(order => [order.join(', '), order]))(
    'appends sections in arrival order (%s)',
    async (_label, order) => {
      const arrivals = Object.fromEntries(
        order.map(name => [name, Promise.withResolvers()])
      )
      const data = {
        search: {features: {transcripts: true}},
        own: {stories: [mine('mine')]},
        family: {stories: [story('kite')]},
        queue: {stories: [story('waiting')]},
        written: [tale('e1', 'The kite field', 'They flew kites.')],
      }
      // The transport normally requests the recordings after settings. Give
      // the view independent answers here to exercise every arrival order.
      vi.spyOn(
        GrampsjsViewStories.prototype,
        '_loadRecordings'
      ).mockImplementation(function loadRecordings() {
        return Promise.all([
          this._part('_config', arrivals.search.promise),
          this._part('_mine', arrivals.own.promise),
          this._part('_all', arrivals.family.promise),
          this._part('_queue', arrivals.queue.promise),
        ])
      })
      vi.spyOn(GrampsjsViewStories.prototype, '_loadWritten').mockReturnValue(
        arrivals.written.promise
      )
      const page = mountStories({permissions: admin})
      await after(3000)
      expect(page._shown).toBe(true)
      expect(shownSections(page)).toEqual([])
      expect(words(loading(page))).toBe('Loading…')

      const seen = []
      for (const [index, name] of order.entries()) {
        arrivals[name].resolve(data[name])
        // eslint-disable-next-line no-await-in-loop
        await after(0)
        const nodes = shownSections(page)
        expect(nodes.map(sectionName)).toEqual(order.slice(0, index + 1))
        seen.forEach((node, previous) => expect(nodes[previous]).toBe(node))
        seen.push(nodes.at(-1))
        expect(page.renderRoot.querySelector('#empty')).toBeNull()
        if (index < order.length - 1) {
          expect(words(loading(page))).toBe('Loading…')
          expect(nodes.at(-1).nextElementSibling).toBe(loading(page))
        } else expect(loading(page)).toBeNull()
      }
    }
  )

  it('waits for every fast part before showing the ordinary order', async () => {
    events = [tale('e1', 'The kite field', 'Every spring they flew kites.')]
    answers.config = slow(on, 250)
    answers.mine = slow(() => list([mine('mine')]), 600)
    answers.all = slow(() => list([story('kite')]), 900)
    answers.queue = slow(() => list([story('waiting')]), 100)
    const page = mountStories({permissions: admin})
    const {renderRoot} = page
    await after(1000)
    expect(page._shown).toBe(false)
    expect(page._written).toHaveLength(1)
    expect(page._config).toBeTruthy()
    expect(page._mine.stories).toHaveLength(1)
    expect(page._queue.stories).toHaveLength(1)
    expect(headings(page)).toEqual(['Stories'])
    expect(words(loading(page))).toBe('Loading…')
    expect(renderRoot.querySelector('#empty, #failed, form')).toBeNull()

    await after(200)
    expect(page._shown).toBe(true)
    expect(page._all.stories).toHaveLength(1)
    expect(
      [...renderRoot.children]
        .filter(node => node.localName !== 'style')
        .map(
          node =>
            node.id || node.getAttribute('aria-labelledby') || node.localName
        )
    ).toEqual([
      'h1',
      'grampsjs-record-button',
      'form',
      'own',
      'family',
      'queue',
      'written',
    ])
    expect(loading(page)).toBeNull()
    expect(recordLinks(page).map(words)).toEqual(['Record a story'])
    expect(control(page).renderRoot.querySelector('[inert]')).toBeNull()
  })

  it('stops waiting for written stories and uses their late answer', async () => {
    events = [tale('e1', 'The kite field', 'They flew kites.')]
    answers.all = () => list([story('recorded')])
    const {apiGet} = state()
    const first = slow(() => ({data: events}), 35000)
    const page = mountStories({
      apiGet: url =>
        url.startsWith('/api/events/?keys=') ? first() : apiGet(url),
    })
    await after(29000)
    expect(cards(page, 'family')).toEqual(['recorded'])
    expect(loading(page)).not.toBeNull()
    expect(failed(page)).toBeNull()
    await after(2000)
    expect(loading(page)).toBeNull()
    expect(words(failed(page))).toContain("Some stories didn't load.")
    expect(words(failed(page))).toContain('Try again')
    await after(5000)
    expect(failed(page)).toBeNull()
    expect(shownSections(page).map(sectionName)).toEqual(['family', 'written'])
  })

  it('stops waiting for the outbox at the same deadline and shows its late answer', async () => {
    events = [tale('e1', 'The kite field', 'They flew kites.')]
    answers.config = slow(answers.config, 500)
    answers.all = () => list([story('recorded')])
    const pending = Promise.withResolvers()
    const outbox = sharedOutbox()
    vi.spyOn(outbox, 'stories').mockReturnValue(pending.promise)
    vi.spyOn(outbox, 'summary').mockResolvedValue({parts: 1})
    const page = mountStories()
    await after(29999)
    expect(shownSections(page).map(sectionName)).toEqual(['family', 'written'])
    expect(words(loading(page))).toBe('Loading…')
    await after(1)
    expect(loading(page)).toBeNull()
    expect(words(failed(page))).toContain('Try again')
    pending.resolve([{key: 'local', finished: true}])
    await after(100)
    expect(words(page.renderRoot)).toContain('waiting on this device')
    expect(loading(page)).toBeNull()
    expect(failed(page)).toBeNull()
  })

  it.each([
    ['off', () => reply({enabled: false}), false],
    ['on', on, true],
    ['unavailable', () => reply({}, 404), true],
  ])(
    'checks config once after warm list 404s (config %s)',
    async (_label, config, alarm) => {
      events = [tale('e1', 'The kite field', 'They flew kites.')]
      answers.config = on
      const page = mountStories({permissions: admin})
      await after(100)
      expect(calls()).toHaveLength(1)
      expect(recordLinks(page)).toHaveLength(1)

      page.active = false
      await after(0)
      answers.mine = answers.queue = () => reply({}, 404)
      answers.all = () => list([story('answered')])
      answers.config = slow(config)
      page.active = true
      await after(3100)
      expect(calls()).toHaveLength(2)
      expect(cards(page, 'family')).toEqual(['answered'])
      expect(failed(page)).toBeNull()
      await after(2000)
      expect(calls()).toHaveLength(2)
      expect(loading(page)).toBeNull()
      expect(headings(page)).toContain('Written stories')
      if (alarm) {
        expect(words(failed(page))).toContain("Some stories didn't load.")
        answers.config = () => reply({enabled: false})
        failed(page).querySelector('button').click()
        await after(100)
        expect(calls()).toHaveLength(3)
      }
      expect(failed(page)).toBeNull()
      expect(control(page).hidden).toBe(true)
      expect(shownSections(page).map(sectionName)).toEqual(['written'])
    }
  )

  it.each(['config', 'mine'])(
    'uses the sign-in words when %s answers 401',
    async part => {
      answers[part] = () => reply({}, 401)
      const page = mountStories()
      await after(100)
      expect(words(failed(page))).toContain('Please sign in again.')
      expect(words(failed(page))).not.toContain("Some stories didn't load.")
    }
  )

  it('offers Try again on a first config 404 and later provisional answers', async () => {
    answers.config = () => reply({}, 404)
    const page = mountStories()
    await after(100)
    expect(words(failed(page))).toContain('Try again')
    expect(page.renderRoot.querySelector('#empty')).toBeNull()
    const revisit = async () => {
      window.history.replaceState({}, '', `/stories/${calls().length}`)
      page.active = false
      await after(0)
      page.active = true
      await after(100)
    }
    answers.config = () => reply({enabled: false, retry: true})
    await revisit()
    expect(failed(page)).not.toBeNull()
    expect(page.renderRoot.querySelector('#empty')).toBeNull()
    answers.config = () => reply({}, 404)
    await revisit()
    expect(failed(page)).not.toBeNull()
    answers.config = on
    failed(page).querySelector('button').click()
    await after(100)
    expect(failed(page)).toBeNull()
    expect(page.renderRoot.querySelector('form')).not.toBeNull()
    expect(calls()).toHaveLength(4)
  })

  it('plays recordings while transcripts wait, then enables search and Read along', async () => {
    answers.config = () =>
      reply({enabled: true, retry: true, features: {transcripts: false}})
    answers.all = () =>
      list([story('recorded', {transcript: {state: 'ready'}})])
    const page = mountStories()
    const card = () => page.renderRoot.querySelector('grampsjs-story-card')
    await vi.waitFor(() => expect(card()).not.toBeNull())
    expect(page.renderRoot.querySelector('form')).toBeNull()
    expect(failed(page)).toBeNull()
    expect(words(card().renderRoot)).not.toContain('Read along')
    expect(calls()).toHaveLength(1)
    answers.config = on
    const original = card()
    await after(20000)
    expect(card()).toBe(original)
    expect(page.renderRoot.querySelector('form')).not.toBeNull()
    expect(
      words(card().renderRoot.querySelector('grampsjs-story-words').renderRoot)
    ).toContain('Read along')
    expect(calls()).toHaveLength(2)
  })

  it.each([true, false])(
    'checks provisional transcript config once on reading resume (recovers: %s)',
    async recovers => {
      const {auth} = state()
      answers.config = () =>
        reply({enabled: true, retry: true, features: {transcripts: false}})
      answers.all = () => list([story('recorded')])
      const page = mountStories({auth})
      await vi.waitFor(() =>
        expect(cards(page, 'family')).toEqual(['recorded'])
      )
      expect(page.renderRoot.querySelector('form')).toBeNull()
      auth.readingBlock = {code: 'member_break'}
      window.dispatchEvent(new CustomEvent('reading:blocked', {detail: {auth}}))
      await after(20000)
      expect(calls()).toHaveLength(1)
      answers.config = recovers ? on : () => reply({}, 503)
      auth.readingBlock = null
      window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
      await after(100)
      expect(asked).toEqual(['config', 'mine', 'all', 'config'])
      if (recovers) expect(page.renderRoot.querySelector('form')).not.toBeNull()
      else expect(words(failed(page))).toContain('Try again')
      expect(cards(page, 'family')).toEqual(['recorded'])
    }
  )

  it('offers Try again when a usable config still wants a retry after three attempts', async () => {
    answers.config = () => reply({enabled: true, retry: true})
    const page = mountStories()
    await after(139999)
    expect(failed(page)).toBeNull()
    await after(1)
    expect(words(failed(page))).toContain('Try again')
    expect(recordLinks(page)).toHaveLength(1)
    await after(180000)
    expect(calls()).toHaveLength(4)
    answers.config = on
    failed(page).querySelector('button').click()
    await after(100)
    expect(calls()).toHaveLength(5)
    expect(failed(page)).toBeNull()
    expect(page.renderRoot.querySelector('form')).not.toBeNull()
  })

  it('joins an automatic check when Try again is clicked and loads the lists once', async () => {
    answers.config = () => reply({enabled: false, retry: true})
    const page = mountStories()
    await after(100)
    answers.config = slow(on)
    await after(20000)
    expect(calls()).toHaveLength(2)
    failed(page).querySelector('button').click()
    await after(5000)
    expect(asked).toEqual(['config', 'config', 'mine', 'all'])
    expect(failed(page)).toBeNull()
    expect(recordLinks(page)).toHaveLength(1)
  })

  it('stops loading at 30 seconds while the sign-in refresh still waits', async () => {
    const {auth} = state()
    const refresh = Promise.withResolvers()
    const getToken = auth.getValidAccessToken
    auth.getValidAccessToken = force =>
      force ? refresh.promise.then(getToken) : getToken()
    answers.mine = () => reply({}, 401)
    answers.all = () => list([story('already here')])
    const page = mountStories({auth})
    await after(29999)
    expect(cards(page, 'family')).toEqual(['already here'])
    expect(loading(page)).not.toBeNull()
    expect(failed(page)).toBeNull()
    await after(1)
    expect(loading(page)).toBeNull()
    expect(words(failed(page))).toContain('Try again')
    answers.mine = () => list([mine('late')])
    refresh.resolve()
    await after(100)
    expect(cards(page, 'own')).toEqual(['late'])
    expect(failed(page)).toBeNull()
  })

  it('aborts a hanging Stories list before Try again starts its replacement', async () => {
    let first
    answers.mine = signal => {
      first = signal
      return new Promise(() => {})
    }
    const page = mountStories()
    await after(30000)
    expect(first?.aborted).toBe(false)
    answers.mine = () => {
      expect(first.aborted).toBe(true)
      return list([mine('replacement')])
    }
    failed(page).querySelector('button').click()
    await after(100)
    expect(cards(page, 'own')).toEqual(['replacement'])
    expect(failed(page)).toBeNull()
  })

  it.each([{enabled: false}, {enabled: true, can_record: false}])(
    'keeps the painted Stories slot after a late denial (%j)',
    async config => {
      answers.config = slow(() => reply(config))
      const page = mountStories()
      await after(3100)
      control(page).getBoundingClientRect = () => ({top: 10, bottom: 66})
      expect(control(page).hidden).toBe(false)
      await after(2000)
      expect(control(page).hidden).toBe(false)
      expect(recordLinks(page)).toHaveLength(0)
      page.active = false
      await after(0)
      page.active = true
      await after(100)
      expect(control(page).hidden).toBe(true)
    }
  )

  it('restores an emptied section to its place on retry and Clear, then resets on a new visit', async () => {
    events = [tale('e1', 'The kite field', 'They flew kites.')]
    answers.config = on
    const own = mine('mine')
    answers.mine = () => list([own])
    answers.all = slow(() => reply({}, 500))
    answers.q = () => list([])
    const page = mountStories({permissions: admin})
    const {renderRoot} = page
    const sections = () => shownSections(page).map(sectionName)
    await after(3100)
    expect(sections()).toEqual(['search', 'own', 'queue', 'written'])
    const queue = renderRoot.querySelector('#queue')
    expect(loading(page)).toBe(renderRoot.lastElementChild)
    await after(2000)
    expect(loading(page)).toBeNull()
    expect(failed(page)).not.toBeNull()
    renderRoot.querySelector('grampsjs-story-card').dispatchEvent(
      new CustomEvent('story:changed', {
        bubbles: true,
        detail: {id: own.id},
      })
    )
    await after(0)
    expect(sections()).toEqual(['search', 'queue', 'written'])

    answers.all = () => list([story('kite')])
    failed(page).querySelector('button').click()
    await after(100)
    const visitOrder = ['search', 'own', 'queue', 'written', 'family']
    expect(sections()).toEqual(visitOrder)
    expect(renderRoot.querySelector('#queue')).toBe(queue)

    const input = renderRoot.querySelector('input')
    input.value = 'mill'
    input.dispatchEvent(new Event('input'))
    input.form.dispatchEvent(new Event('submit', {cancelable: true}))
    await after(100)
    expect(sections()).toEqual(['search'])
    renderRoot.querySelector('form button[type=button]').click()
    await after(100)
    expect(sections()).toEqual(visitOrder)

    page.active = false
    await after(0)
    page.active = true
    await after(100)
    expect(sections()).toEqual(['search', 'own', 'family', 'queue', 'written'])
  })

  it('shows the empty message only after settings, empty lists, written stories and the reader settle', async () => {
    answers.config = slow(on, 4000)
    answers.mine = slow(() => list([]), 500)
    answers.all = slow(() => list([]), 1000)
    answers.queue = slow(() => list([]), 1500)
    tree['/api/events/'] = slow(() => ({data: []}), 6000)
    tree['/api/users/-/'] = slow(() => ({data: {person_handle: null}}), 6500)
    const page = mountStories({permissions: admin, linkedPerson: undefined})
    for (const ms of [3000, 1000, 500, 500, 500, 500]) {
      // eslint-disable-next-line no-await-in-loop
      await after(ms)
      expect(words(loading(page))).toBe('Loading…')
      expect(page.renderRoot.querySelector('#empty')).toBeNull()
    }
    await after(600)
    expect(loading(page)).toBeNull()
    expect(words(page.renderRoot.querySelector('#empty'))).toContain(
      'No stories yet.'
    )
  })

  it('keeps the record buttons’ reserved space as late settings enable both ways to record', async () => {
    events = [tale('e1', 'The kite field', 'Every spring they flew kites.')]
    answers.config = slow(interviews)
    answers.all = () => list([story('kite', {transcript: {state: 'ready'}})])
    const page = mountStories()
    const {renderRoot} = page
    await after(2999)
    expect(headings(page)).toEqual(['Stories'])
    await after(1)
    const record = control(page)
    const written = renderRoot.querySelector('[aria-labelledby=written]')
    const link = written.querySelector('li a')
    const row = record.renderRoot.querySelector('.row')
    expect(record.hidden).toBe(false)
    expect(record.nextElementSibling).toBe(written)
    expect(row.hasAttribute('inert')).toBe(true)
    expect(row.getAttribute('aria-hidden')).toBe('true')
    expect(recordLinks(page)).toEqual([])
    link.focus()

    await after(2100)
    expect(control(page)).toBe(record)
    expect(record.nextElementSibling).toBe(written)
    expect(renderRoot.activeElement).toBe(link)
    expect(record.renderRoot.querySelector('.row')).toBe(row)
    expect(row.hasAttribute('inert')).toBe(false)
    expect(row.hasAttribute('aria-hidden')).toBe(false)
    expect(recordLinks(page).map(words)).toEqual([
      'Tell a story',
      'Interview someone',
    ])
    expect(calls()).toHaveLength(1)
  })

  it('keeps the reserved layout when a late answer offers only one way to record', async () => {
    events = [tale('e1', 'The kite field', 'Every spring they flew kites.')]
    answers.config = slow(on)
    const page = mountStories()
    await after(3100)
    const root = control(page).renderRoot
    const single = root.querySelector('a')
    const row = root.querySelector('.row')
    expect(single.hasAttribute('inert')).toBe(true)
    expect(recordLinks(page)).toEqual([])

    await after(2100)
    expect(recordLinks(page)).toEqual([single])
    expect(words(single)).toBe('Record a story')
    expect(single.hasAttribute('inert')).toBe(false)
    expect(root.querySelector('.row')).toBe(row)
    expect(row.hasAttribute('inert')).toBe(true)
  })

  it('shows a failure at the deadline when the service never answers', async () => {
    answers.config = () => new Promise(() => {})
    const page = mountStories()
    await after(9999)
    expect(words(loading(page))).toBe('Loading…')
    expect(page.renderRoot.querySelector('#empty')).toBeNull()
    await after(1)
    expect(words(failed(page))).toContain("Some stories didn't load.")
    expect(loading(page)).toBeNull()
    expect(calls()).toHaveLength(1)
  })

  it('asks again after a lost connection when the reader tries again', async () => {
    events = [tale('e1', 'The kite field', 'Every spring they flew kites.')]
    answers.config = async () => {
      await new Promise(resolve => {
        setTimeout(resolve, 5000)
      })
      throw new TypeError('offline')
    }
    const page = mountStories()
    await after(5100)
    const written = page.renderRoot.querySelector('[aria-labelledby=written]')
    expect(calls()).toHaveLength(1)
    answers.config = slow(interviews)
    failed(page).querySelector('button').click()
    await after(50)
    expect(written.nextElementSibling).toBe(loading(page))
    expect(page.renderRoot.querySelector('[aria-labelledby=written]')).toBe(
      written
    )
    await after(5000)
    expect(calls()).toHaveLength(2)
    expect(failed(page)).toBeNull()
    expect(recordLinks(page).map(words)).toEqual([
      'Tell a story',
      'Interview someone',
    ])
    expect(written.nextElementSibling).toBe(
      page.renderRoot.querySelector('form[role=search]')
    )
  })

  it.each([true, false])(
    'keeps written stories first after immediate connection loss (retry focused: %s)',
    async focused => {
      events = [tale('e1', 'The kite field', 'Every spring they flew kites.')]
      answers.config = () => Promise.reject(new TypeError('offline'))
      const page = mountStories()
      await after(100)
      const {renderRoot} = page
      const written = renderRoot.querySelector('[aria-labelledby=written]')
      const link = written.querySelector('li a')
      const retry = failed(page).querySelector('button')
      expect(control(page).hidden).toBe(false)
      expect(recordLinks(page)).toEqual([])
      const before = focused ? retry : link
      before.focus()
      answers.config = slow(interviews)
      answers.all = () => list([story('kite')])
      retry.click()
      await after(100)
      expect(failed(page)).toBeNull()
      expect(renderRoot.activeElement).toBe(
        focused ? renderRoot.querySelector('h1') : link
      )
      expect(written.nextElementSibling).toBe(loading(page))

      await after(5100)
      expect(calls()).toHaveLength(2)
      expect(headings(page)).toEqual([
        'Stories',
        'Written stories',
        'Told by the family',
      ])
      expect(renderRoot.querySelector('[aria-labelledby=written]')).toBe(
        written
      )
      expect(written.querySelector('li a')).toBe(link)
      expect(recordLinks(page)).toHaveLength(2)
    }
  )

  it('quietly shows the written stories when a late answer says recording is off', async () => {
    events = [tale('e1', 'The kite field', 'Every spring they flew kites.')]
    answers.config = slow(() => reply({enabled: false}))
    const page = mountStories()
    await after(3100)
    const record = control(page)
    record.getBoundingClientRect = () => ({top: 10, bottom: 66})
    const row = record.renderRoot.querySelector('.row')
    expect(record.hidden).toBe(false)
    await after(2000)
    expect(headings(page)).toEqual(['Stories', 'Written stories'])
    expect(loading(page)).toBeNull()
    expect(failed(page)).toBeNull()
    expect(asked).toEqual(['config'])
    expect(record.hidden).toBe(false)
    expect(record.renderRoot.querySelector('.row')).toBe(row)
    expect(recordLinks(page)).toEqual([])

    page.active = false
    await after(0)
    page.active = true
    await after(100)
    expect(control(page).hidden).toBe(true)
  })

  it('releases the Stories slot once it scrolls out of view after a denial', async () => {
    answers.config = slow(() => reply({enabled: false}))
    const page = mountStories()
    await after(3100)
    let top = 10
    control(page).getBoundingClientRect = () => ({top, bottom: top + 56})
    expect(control(page).hidden).toBe(false)
    await after(2000)
    expect(control(page).hidden).toBe(false)
    top = -60
    window.dispatchEvent(new Event('scroll'))
    await after(0)
    expect(control(page).hidden).toBe(true)
    expect(page.renderRoot.querySelector('#empty')).not.toBeNull()
  })

  it('ignores a late answer for the account that left', async () => {
    answers.config = slow(on)
    const page = mountStories()
    await after(2500)
    account += 1
    answers.config = () => reply({enabled: false})
    page.appState = state()
    await after(3000)
    expect(calls()).toHaveLength(2)
    expect(asked).toEqual(['config', 'config'])
    expect(page.renderRoot.querySelector('form')).toBeNull()
    expect(failed(page)).toBeNull()
  })

  it.each(['/', '/person/I1'])(
    'keeps the recording controls hidden on %s after two seconds',
    async path => {
      window.history.replaceState({}, '', path)
      answers.config = slow(on)
      const page = document.createElement(
        path === '/' ? 'grampsjs-view-dashboard' : 'grampsjs-stories'
      )
      Object.assign(page, {
        active: true,
        person: 'p1',
        appState: state({path: {page: path === '/' ? 'home' : 'person'}}),
      })
      document.body.append(page)
      const control = () =>
        path === '/'
          ? page.renderRoot.querySelector('grampsjs-record-button')
          : page
      await after(2100)
      expect(control().hidden).toBe(true)
      await after(3000)
      expect(control().hidden).toBe(true)
      expect(calls()).toHaveLength(1)
      expect(asked).not.toContain('person')
    }
  )
})

describe('whose story it is', () => {
  const reader = {handle: 'p9'}
  const ids = ({own, family}) => [own, family].map(s => s.map(({id}) => id))

  it('puts every story in one place, the newest first', () => {
    const told = story('told', {
      storyteller: {person: 'p9', name: 'Rowan Finch'},
      created_at: day(9),
    })
    const old = story('old', {created_at: day(1)})
    const fresh = story('fresh', {created_at: day(24)})
    const a = mine('a', {created_at: day(3), visibility: 'private'})
    const b = mine('b', {created_at: day(12)})
    const sorted = sortStories({
      mine: [a, b],
      all: [old, b, told, fresh, a],
      reader,
    })
    expect(ids(sorted)).toEqual([
      ['b', 'told', 'a'],
      ['fresh', 'old'],
    ])
  })

  it('never shows an admin the unshared stories of others as shared', () => {
    const others = ['undecided', 'private', 'sent', 'held', 'hidden'].map(
      visibility => story(visibility, {visibility})
    )
    const all = [
      ...others,
      story('recording', {state: 'recording'}),
      story('deleted', {state: 'deleted'}),
      story('yes'),
    ]
    expect(ids(sortStories({all, reader}))).toEqual([[], ['yes']])
  })

  it('knows the reader’s own although one list failed', () => {
    expect(ids(sortStories({all: [mine('a')], reader: null}))).toEqual([
      ['a'],
      [],
    ])
  })
})

describe('the page', () => {
  const everything = () => {
    answers.mine = () => list([mine('a', {visibility: 'private'}), mine('b')])
    answers.all = () => list([mine('b'), story('c')])
    events = [
      tale('e2', 'The ferry', 'It sank.\nAll lived.', {type: 'Shipwreck'}),
      tale('e1', 'The kite field', 'Every spring they flew kites.\nThe end.', {
        date: {sortval: 5},
        profile: {date: '1923-05-06', participants: {people: [{handle: 'p1'}]}},
      }),
      {handle: 'e3', type: 'Birth', gramps_id: 'E3'},
    ]
  }

  it('shows the parts in order, each story once and with its state', async () => {
    everything()
    const page = await open()
    expect(headings(page)).toEqual([
      'Stories',
      'Your stories',
      'Told by the family',
      'Written stories',
    ])
    expect(cards(page, 'own')).toEqual(['a', 'b'])
    expect(cards(page, 'family')).toEqual(['c'])
    const states = [...page.renderRoot.querySelectorAll('grampsjs-story-card')]
      .map(card => card.renderRoot.querySelector('.state'))
      .map(chip => chip && words(chip))
    expect(states).toEqual(['Private', 'Shared', null])
    expect(page.renderRoot.querySelector('#queue')).toBe(null)
    expect(asked).not.toContain('queue')
    const written = page.renderRoot.querySelector('[aria-labelledby=written]')
    const links = [...written.querySelectorAll('a')]
    expect(links.map(link => [words(link), link.getAttribute('href')])).toEqual(
      [
        ['The kite field', '/event/E1'],
        ['The ferry', '/event/E2'],
        ['See them on the map', '/map?stories'],
      ]
    )
    expect(words(written)).toContain('Every spring they flew kites.')
    expect(words(written)).not.toContain('The end.')
    expect(words(written)).toContain('1923')
  })

  it.each([
    ['mine', ['Your stories', 'Told by the family', 'Written stories']],
    ['all', ['Your stories', 'Written stories']],
  ])('keeps the rest when %s fails', async (name, rest) => {
    everything()
    answers[name] = () => reply({}, 500)
    const page = await open()
    expect(headings(page).slice(1)).toEqual(rest)
    expect(words(page.renderRoot)).toContain("Some stories didn't load.")
    everything()
    page.renderRoot.querySelector('#failed button').click()
    await settle()
    expect(headings(page)).toHaveLength(4)
    expect(page.renderRoot.querySelector('#failed')).toBe(null)
  })

  it('has the written stories of a reader who chose no language', async () => {
    everything()
    const page = await open({i18n: {strings, lang: ''}})
    expect(headings(page)).toContain('Written stories')
    expect(page.renderRoot.querySelector('#failed')).toBe(null)
  })

  it('keeps the recordings when the tree fails', async () => {
    everything()
    events = null
    const page = await open()
    expect(headings(page).slice(1)).toEqual([
      'Your stories',
      'Told by the family',
    ])
    expect(page.renderRoot.querySelector('#failed')).not.toBe(null)
  })

  it('keeps the rest when the device’s store fails', async () => {
    everything()
    vi.spyOn(sharedOutbox(), 'stories').mockRejectedValue(new Error('closed'))
    expect(headings(await open())).toHaveLength(4)
  })

  it('has the written stories while recording is off', async () => {
    everything()
    answers.config = () => reply({enabled: false})
    const page = await open({permissions: admin})
    expect(headings(page).slice(1)).toEqual(['Written stories'])
    expect(page.renderRoot.querySelector('grampsjs-record-button').hidden).toBe(
      true
    )
    expect(page.renderRoot.querySelector('#queue')).toBe(null)
    expect(asked).toEqual(['config'])
  })

  it('keeps the recordings on a phone that cannot record', async () => {
    everything()
    answers.config = () => reply({enabled: true, can_record: false})
    const page = await open()
    expect(headings(page)).toHaveLength(4)
    expect(page.renderRoot.querySelector('grampsjs-record-button').hidden).toBe(
      true
    )
  })

  it('says one sentence when there is nothing', async () => {
    const page = await open()
    expect(headings(page)).toEqual(['Stories'])
    expect(words(page.renderRoot)).toContain('No stories yet.')
  })

  it('says that a list was cut', async () => {
    everything()
    answers.all = () => list([story('c')], true)
    const page = await open()
    const part = id =>
      words(page.renderRoot.querySelector(`[aria-labelledby=${id}]`))
    expect(part('family')).toContain('the oldest recordings are missing')
    expect(part('own')).not.toContain('missing')
  })

  it('waits with the family’s until it knows who the reader is', async () => {
    everything()
    const reader = Promise.withResolvers()
    tree['/api/users/-/'] = () => reader.promise
    const page = mountStories({linkedPerson: undefined})
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(3000)
    expect(headings(page)).not.toContain('Told by the family')
    page.appState = {...page.appState, linkedPerson: {handle: 'p2'}}
    reader.resolve({data: {person_handle: 'p9'}})
    await vi.advanceTimersByTimeAsync(100)
    expect(cards(page, 'own')).toContain('c')
    expect(headings(page)).not.toContain('Told by the family')
  })

  it('leads to the person that a story is about', async () => {
    everything()
    const page = await open()
    const card = page.renderRoot.querySelector(
      '[aria-labelledby=family] grampsjs-story-card'
    )
    const went = new Promise(resolve => {
      page.addEventListener('nav', ({detail}) => resolve(detail.path))
    })
    const link = card.renderRoot.querySelector('.person')
    expect(words(link)).toBe('Orrin Finch')
    expect(words(link.parentElement)).toBe('About Orrin Finch')
    link.click()
    expect(await went).toBe('person/I1')
  })

  it('takes a story away that is no longer shared', async () => {
    everything()
    const page = await open()
    const card = page.renderRoot.querySelector(
      '[aria-labelledby=family] grampsjs-story-card'
    )
    card.dispatchEvent(
      new CustomEvent('story:changed', {
        bubbles: true,
        composed: true,
        detail: {id: 'c', story: story('c', {visibility: 'held'})},
      })
    )
    await settle()
    expect(headings(page)).not.toContain('Told by the family')
  })
})

describe('searching the stories', () => {
  const field = page => page.renderRoot.querySelector('input')
  const enter = (page, text) => {
    field(page).value = text
    field(page).dispatchEvent(new Event('input'))
  }
  const search = async (page, text) => {
    enter(page, text)
    field(page).form.dispatchEvent(new Event('submit', {cancelable: true}))
    await settle()
  }
  const matches = page => [
    ...page.renderRoot.querySelectorAll('grampsjs-story-card'),
  ]
  const status = page => words(page.renderRoot.querySelector('[role=status]'))
  beforeEach(() => {
    answers.config = () => reply({enabled: true, features: {transcripts: true}})
    answers.q = () => list([])
  })

  const click = async (root, label) => {
    ;[...root.querySelectorAll('button')]
      .find(button => words(button) === label)
      .click()
    await settle()
  }
  const rendered = root =>
    [
      words(root),
      ...[...root.querySelectorAll('*')].flatMap(node => [
        ...[...node.attributes].map(({value}) => value),
        ...(node.shadowRoot ? [rendered(node.shadowRoot)] : []),
      ]),
    ].join(' ')

  describe.each(['name', 'earlier'])('removing %s from a story', kind => {
    const writer = {name: 'Bea Finch', user_id: 'bea', at: day(21)}
    const earlier = 'The old mill.'
    const segments = [{start_ms: 0, end_ms: 1000, text: 'The new mill.'}]
    const take = {
      take: 't1',
      state: 'ready',
      version: 1,
      corrected: writer,
      changed_by: [writer],
      segments,
      automatic_segments: [{...segments[0], text: earlier}],
      removals: [],
    }
    const recorded = mine('a', {
      storyteller: {person: 'p9', name: 'Rowan Finch'},
      transcript: {state: 'ready', changed_by: [writer]},
      excerpt: {take: 't1', start_ms: 0, text: `${earlier} ${writer.name}`},
    })
    const removal = {kind, user_id: writer.user_id, at: day(22)}
    const removed = {
      ...take,
      version: 2,
      corrected: null,
      changed_by: [],
      automatic_segments: null,
      removals: [removal],
    }
    const fresh = {
      ...recorded,
      transcript: {
        ...recorded.transcript,
        changed_by: [],
        removals: [{kind, day: '2026-12-22'}],
      },
      excerpt: {...recorded.excerpt, text: segments[0].text},
    }
    const offline = () => reply({}, 503)
    const retryMessage =
      'No connection. Please check again whether it was removed.'
    const reader = card =>
      card.renderRoot.querySelector('grampsjs-story-words').renderRoot
    const checkHidden = page => {
      expect(matches(page)).toHaveLength(1)
      const output = rendered(matches(page)[0].renderRoot)
      expect(output).not.toContain(writer.name)
      expect(output).not.toContain(earlier)
    }
    const clear = page => click(field(page).form, 'Clear')
    const beginRemoval = async (card, transcriptAfterRemoval) => {
      const root = reader(card)
      await click(root, 'Read along')
      await click(root, 'Remove something…')
      await click(
        root,
        kind === 'name' ? `Name: ${writer.name}` : 'Earlier words'
      )
      if (transcriptAfterRemoval) answers.transcript = transcriptAfterRemoval
      await click(
        root,
        kind === 'name' ? 'Remove name' : 'Remove earlier words'
      )
    }

    beforeEach(() => {
      answers.mine = answers.all = answers.q = () => list([recorded])
      answers.transcript = () => reply({takes: [take], can_correct: true})
    })

    it.each(['known', 'unknown', 'removed', 'not removed', 'summary failed'])(
      'keeps Search and Clear consistent when the outcome is %s',
      async outcome => {
        const page = await open({permissions: admin})
        const known = ['known', 'summary failed'].includes(outcome)
        const [card] = matches(page)
        expect(rendered(card.renderRoot)).toContain(writer.name)
        const flight = Promise.withResolvers()
        answers.remove = known
          ? () => reply(removed)
          : outcome === 'unknown'
          ? () => flight.promise
          : offline
        answers['stories/a'] =
          outcome === 'known' ? () => reply(fresh) : offline
        if (outcome === 'known') answers.q = () => list([fresh])
        if (outcome === 'summary failed')
          answers.q = () => list([{...fresh, transcript: undefined}])
        await beginRemoval(
          card,
          known ? () => reply({takes: [removed]}) : offline
        )
        checkHidden(page)
        await search(page, 'mill')
        checkHidden(page)
        if (outcome === 'known')
          expect(words(matches(page)[0].renderRoot.querySelector('mark'))).toBe(
            'mill'
          )
        await clear(page)
        checkHidden(page)
        expect(matches(page)[0]).not.toBe(card)
        if (outcome === 'known')
          expect(rendered(matches(page)[0].renderRoot)).toContain(
            `An admin removed ${kind === 'name' ? 'a name' : 'earlier words'}`
          )
        if (known) return

        // A list reload also replaces the card while the check is unanswered.
        if (outcome === 'unknown') flight.resolve(reply({}, 503))
        await page._load()
        await settle()
        checkHidden(page)
        const root = reader(matches(page)[0])
        await click(root, 'Read along')
        expect(words(root.querySelector('[role=alert]'))).toBe(retryMessage)
        checkHidden(page)
        if (outcome === 'unknown') return

        const result = outcome === 'removed' ? fresh : recorded
        answers.transcript = () =>
          reply({takes: [outcome === 'removed' ? removed : take]})
        answers['stories/a'] = () => reply(result)
        answers.q = () => list([result])
        await click(root, 'Try again')
        const checkResult = () => {
          if (outcome === 'removed') checkHidden(page)
          else
            expect(rendered(matches(page)[0].renderRoot)).toContain(writer.name)
        }
        checkResult()
        await search(page, 'mill')
        checkResult()
        await clear(page)
        checkResult()
      }
    )

    it('shares the check with another open card and isolates a different account', async () => {
      const page = await open({permissions: admin})
      const previous = page.appState
      const person = document.createElement('grampsjs-stories')
      answers.person = () => list([recorded])
      Object.assign(person, {appState: previous, person: 'p9'})
      document.body.append(person)
      await settle()
      const [otherCard] = matches(person)
      await click(reader(otherCard), 'Read along')
      expect(rendered(otherCard.renderRoot)).toContain(writer.name)

      answers.remove = offline
      await beginRemoval(matches(page)[0], offline)
      checkHidden(page)
      checkHidden(person)
      expect(words(reader(otherCard))).toContain(retryMessage)

      answers.queue = () => list([recorded])
      const queue = document.createElement('grampsjs-view-new-stories')
      Object.assign(queue, {appState: previous, active: true})
      document.body.append(queue)
      await settle()
      checkHidden(queue)
      await click(reader(matches(queue)[0]), 'Read along')
      expect(words(reader(matches(queue)[0]))).toContain(retryMessage)

      previous.auth.session = new AbortController()
      page.appState = {...previous}
      await settle()
      checkHidden(page)
      await click(reader(matches(page)[0]), 'Read along')
      expect(words(reader(matches(page)[0]))).toContain(retryMessage)

      account += 1
      answers.transcript = () => reply({takes: [take]})
      page.appState = state({permissions: admin})
      await settle()
      await click(reader(matches(page)[0]), 'Read along')
      expect(rendered(matches(page)[0].renderRoot)).toContain(writer.name)
      expect(words(reader(matches(page)[0]))).not.toContain(retryMessage)

      window.dispatchEvent(new Event('user:loggedout'))
      account -= 1
      page.appState = {
        ...previous,
        auth: {...previous.auth, session: new AbortController()},
      }
      await settle()
      await click(reader(matches(page)[0]), 'Read along')
      expect(words(reader(matches(page)[0]))).not.toContain(retryMessage)
    })

    it('updates an unsearched list after correction', async () => {
      const page = await open({permissions: admin})
      const root = reader(matches(page)[0])
      await click(root, 'Read along')
      await click(root, 'Correct the words')
      const editor = root.querySelector('textarea')
      editor.value = 'The blue mill.'
      editor.dispatchEvent(new Event('input'))
      answers.correct = () => reply({...removed, removals: [], segments})
      const corrected = {
        ...fresh,
        transcript: {
          state: 'ready',
          changed_by: [{...writer, name: 'Cora Finch'}],
        },
      }
      answers['stories/a'] = () => reply(corrected)
      answers.q = () => list([corrected])
      await click(root, 'Save')
      checkHidden(page)
      expect(rendered(matches(page)[0].renderRoot)).toContain('Cora Finch')
      await search(page, 'mill')
      checkHidden(page)
      await clear(page)
      checkHidden(page)
      expect(rendered(matches(page)[0].renderRoot)).toContain('Cora Finch')
    })

    it.each(['another removal', 'another correction'])(
      'uses a summary loaded after %s',
      async change => {
        const other = {...writer, name: 'Cora Finch', user_id: 'cora'}
        answers.mine = answers.all = () =>
          list([
            {
              ...recorded,
              transcript: {state: 'ready', changed_by: [writer, other]},
            },
          ])
        const page = await open({permissions: admin})
        answers.remove = () => reply(removed)
        answers['stories/a'] = () =>
          reply({
            ...fresh,
            transcript: {...fresh.transcript, changed_by: [other]},
          })
        await beginRemoval(matches(page)[0], () => reply({takes: [removed]}))
        expect(rendered(matches(page)[0].renderRoot)).toContain(other.name)

        const corrected = {...writer, name: 'Drew Finch', user_id: 'drew'}
        answers.mine = () =>
          list([
            {
              ...fresh,
              transcript: {
                ...fresh.transcript,
                changed_by: change === 'another correction' ? [corrected] : [],
              },
            },
          ])
        await page._part('_mine', listStories(page.appState.auth, {mine: 1}))
        await settle()
        checkHidden(page)
        const output = rendered(matches(page)[0].renderRoot)
        expect(output).not.toContain(other.name)
        expect(output.includes(corrected.name)).toBe(
          change === 'another correction'
        )
      }
    )

    it('keeps a delayed list and search excerpt from before a removal hidden', async () => {
      const page = await open({permissions: admin})
      const other = await open()
      const searchReply = Promise.withResolvers()
      const listReply = Promise.withResolvers()
      answers.q = () => searchReply.promise
      answers.person = () => listReply.promise
      const person = document.createElement('grampsjs-stories')
      Object.assign(person, {appState: page.appState, person: 'p9'})
      document.body.append(person)
      await search(other, 'mill')
      expect(asked).toContain('person')
      expect(asked).toContain('q')

      answers.remove = () => reply(removed)
      answers['stories/a'] = offline
      await beginRemoval(matches(page)[0], () => reply({takes: [removed]}))
      // Loading takes afterward cannot make the older search excerpt fresh.
      answers['stories/a'] = () => reply({...fresh, excerpt: undefined})
      searchReply.resolve(list([{...recorded, takes: undefined}]))
      listReply.resolve(list([recorded]))
      await settle()
      checkHidden(other)
      checkHidden(person)
      expect(matches(other)[0].renderRoot.querySelector('mark')).toBeNull()

      answers.q = () => list([fresh])
      await search(other, 'new')
      expect(words(matches(other)[0].renderRoot.querySelector('mark'))).toBe(
        'new'
      )
    })

    it('unmasks the name and excerpt after the service refuses removal', async () => {
      const page = await open({permissions: admin})
      await search(page, 'mill')
      const [card] = matches(page)
      const removal = Promise.withResolvers()
      answers.remove = () => removal.promise
      await beginRemoval(card)
      checkHidden(page)
      expect(card.renderRoot.querySelector('mark')).toBeNull()
      removal.resolve(reply({message: 'Only admins can do this.'}, 403))
      await settle()
      expect(rendered(card.renderRoot)).toContain(writer.name)
      expect(rendered(card.renderRoot)).toContain(earlier)
      expect(card.renderRoot.querySelector('mark')?.textContent).toBe('mill')
    })
  })

  it('reloads the list for a new session and for a different account', async () => {
    const page = await open()
    const {auth} = page.appState
    expect(asked.filter(name => name === 'all')).toHaveLength(1)
    auth.session = new AbortController()
    page.appState = {...page.appState}
    await settle()
    expect(asked.filter(name => name === 'all')).toHaveLength(2)
    account += 1
    page.appState = state({auth: {...state().auth, session: auth.session}})
    await settle()
    expect(asked.filter(name => name === 'all')).toHaveLength(3)
  })

  it.each([
    [429, 'member_break'],
    [403, 'member_paused'],
  ])('resumes a search interrupted by %s (%s)', async (status, code) => {
    const page = await open()
    const {auth} = page.appState
    answers.q = () => list([story('previous')])
    await search(page, 'mill')
    expect(matches(page).map(card => card.story.id)).toEqual(['previous'])
    const blocked = vi.fn()
    window.addEventListener('reading:blocked', blocked, {once: true})
    answers.q = () => reply({error: code}, status)
    await search(page, 'mill')
    expect(blocked).toHaveBeenCalledWith(
      expect.objectContaining({detail: {auth, block: auth.readingBlock}})
    )
    expect(auth.readingBlock?.code).toBe(code)
    expect(words(page.renderRoot)).not.toContain("The search didn't work.")
    expect(matches(page)).toHaveLength(0)
    expect(asked.filter(name => name === 'q')).toHaveLength(2)
    answers.q = () => list([story('mill')])
    clearReadingBlock(auth)
    window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
    await settle()
    expect(asked.filter(name => name === 'q')).toHaveLength(3)
    expect(field(page).value).toBe('mill')
    expect(matches(page).map(card => card.story.id)).toEqual(['mill'])
  })

  it('makes search available when the recordings config was blocked on entry', async () => {
    const config = answers.config
    answers.config = () => reply({error: 'member_break'}, 429)
    const page = await open()
    const {auth} = page.appState
    expect(auth.readingBlock?.code).toBe('member_break')
    expect(field(page)).toBeNull()
    expect(page.renderRoot.querySelector('#failed')).toBeNull()
    answers.config = config
    clearReadingBlock(auth)
    window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
    await settle()
    expect(field(page)).not.toBeNull()
    await search(page, 'mill')
    expect(asked.filter(name => name === 'q')).toHaveLength(1)
  })

  it('uses transcript-enabled config on entry during a break and resumes search in place', async () => {
    const {auth} = state()
    auth.readingBlock = {code: 'member_break'}
    const recorded = story('mill', {transcript: {state: 'ready'}})
    answers.q = () => list([recorded])
    const page = await open({auth})
    expect(field(page)).not.toBeNull()
    await search(page, 'mill')
    expect(asked).not.toContain('q')

    clearReadingBlock(auth)
    window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
    await settle()
    expect(field(page).value).toBe('mill')
    expect(asked.filter(name => name === 'config')).toHaveLength(1)
    expect(asked.filter(name => name === 'q')).toHaveLength(1)
    const [card] = matches(page)
    const reader = card.renderRoot.querySelector('grampsjs-story-words')
    expect(words(reader.renderRoot)).toContain('Read along')
  })

  it('keeps corrections through search, Clear and navigation', async () => {
    const recorded = story('a', {transcript: {state: 'ready'}})
    answers.all = answers.q = () => list([recorded])
    answers.transcript = () =>
      reply({
        takes: [
          {
            take: 't1',
            state: 'ready',
            version: 1,
            can_correct: true,
            segments: [{start_ms: 0, end_ms: 1500, text: 'A mill.'}],
          },
        ],
      })
    const pages = document.createElement('grampsjs-recording-pages')
    pages.appState = state()
    document.body.append(pages)
    await settle()
    const page = () => pages.renderRoot.querySelector('grampsjs-view-stories')
    const reader = () =>
      matches(page())[0].renderRoot.querySelector('grampsjs-story-words')
    const draft = () => reader().renderRoot.querySelector('textarea')
    reader().renderRoot.querySelector('button').click()
    await settle()
    reader().renderRoot.querySelector('.correct').click()
    await settle()
    draft().value = 'A blue mill.'
    draft().dispatchEvent(new Event('input'))
    await search(page(), 'mill')
    expect(draft()?.value).toBe('A blue mill.')
    field(page()).form.querySelector('button[type=button]').click()
    await settle()
    expect(draft()?.value).toBe('A blue mill.')
    pages.appState = state({path: {page: 'home'}})
    await settle()
    expect(
      window.dispatchEvent(new Event('beforeunload', {cancelable: true}))
    ).toBe(false)
    pages.appState = state()
    await settle()
    expect(draft()?.value).toBe('A blue mill.')
    window.dispatchEvent(new Event('user:loggedout'))
  })

  it('focuses the visible field on Clear from an open search', async () => {
    const page = await open()
    await search(page, 'mill')
    field(page).form.querySelector('button[type=button]').click()
    await settle()
    expect(page.renderRoot.activeElement).toBe(field(page))
  })

  it.each([false, true])(
    'refreshes a corrected search, retaining the reader (still matches: %s)',
    async stillMatches => {
      const recorded = story('a', {
        transcript: {state: 'ready'},
        excerpt: {take: 't1', start_ms: 0, text: 'A mill.'},
      })
      const take = {
        take: 't1',
        state: 'ready',
        version: 1,
        can_correct: true,
        segments: [{start_ms: 0, end_ms: 1500, text: 'A mill.'}],
      }
      answers.q = () => list([recorded])
      answers.transcript = () => reply({takes: [take]})
      const page = await open()
      await search(page, 'mill')
      const [card] = matches(page)
      const reader = card.renderRoot.querySelector('grampsjs-story-words')
      const root = reader.renderRoot
      const click = async label => {
        ;[...root.querySelectorAll('button')]
          .find(button => words(button) === label)
          .click()
        await settle()
      }
      await click('Read along')
      await click('Correct the words')
      const text = stillMatches ? 'A blue mill.' : 'A blue house.'
      const field = root.querySelector('textarea')
      field.value = text
      field.dispatchEvent(new Event('input'))
      answers.correct = () =>
        reply({...take, version: 2, segments: [{...take.segments[0], text}]})
      let finish
      answers.q = () =>
        new Promise(resolve => {
          finish = resolve
        })
      await click('Save')
      expect(asked.filter(name => name === 'q')).toHaveLength(2)
      expect(matches(page)[0]).toBe(card)
      expect(card.renderRoot.querySelector('mark')).toBeNull()
      finish(
        list(
          stillMatches
            ? [{...recorded, excerpt: {...recorded.excerpt, text}}]
            : []
        )
      )
      await settle()
      expect(matches(page)[0]).toBe(card)
      expect(words(root)).toContain(text)
      expect(words(root)).toContain('Saved.')
      expect(root.activeElement?.textContent.trim()).toBe('Correct the words')
      expect(words(card.renderRoot)).not.toContain('A mill.')
      expect(status(page)).toContain(
        stillMatches ? '1 story found' : 'No stories found'
      )
      expect(card.renderRoot.querySelector('mark')?.textContent).toBe(
        stillMatches ? 'mill' : undefined
      )
    }
  )

  it.each(['own', 'family'])(
    'invalidates a pending search after a correction on the %s list',
    async which => {
      const recorded = (which === 'own' ? mine : story)('a')
      answers[which === 'own' ? 'mine' : 'all'] = () => list([recorded])
      const page = await open()
      let finish
      answers.q = () =>
        new Promise(resolve => {
          finish = resolve
        })
      await search(page, 'mill')
      answers.q = () => list([])
      matches(page)[0].dispatchEvent(
        new CustomEvent('story-words:corrected', {
          bubbles: true,
          composed: true,
          detail: {id: 'a'},
        })
      )
      await settle()
      finish(list([recorded]))
      await settle()
      expect(asked.filter(name => name === 'q')).toHaveLength(2)
      expect(matches(page)).toHaveLength(0)
    }
  )

  it.each(['failed refresh', 'different search'])(
    'does not reuse a corrected result after a %s',
    async action => {
      const recorded = story('a', {
        excerpt: {take: 't1', start_ms: 0, text: 'A mill.'},
      })
      answers.q = () => list([recorded])
      const page = await open()
      await search(page, 'mill')
      const [card] = matches(page)
      expect(card.renderRoot.querySelector('mark')).toBeTruthy()
      answers.q = () =>
        action === 'failed refresh' ? reply({}, 500) : list([])
      card.dispatchEvent(
        new CustomEvent('story-words:corrected', {
          bubbles: true,
          composed: true,
          detail: {id: 'a'},
        })
      )
      await settle()
      if (action === 'failed refresh') {
        expect(matches(page)).toHaveLength(0)
        expect(rendered(page.renderRoot)).not.toContain('A mill.')
        expect(field(page).value).toBe('mill')
        answers.q = () => list([])
        page.renderRoot.querySelector('[role=alert] button').click()
        await settle()
        expect(matches(page)).toHaveLength(0)
      } else {
        expect(matches(page)[0]).toBe(card)
        expect(card.renderRoot.querySelector('mark')).toBeNull()
      }
      await search(page, 'boat')
      expect(matches(page)).toHaveLength(0)
    }
  )

  it('has the usual lists and no search with the switch off', async () => {
    answers.config = () =>
      reply({enabled: true, features: {transcripts: false}})
    answers.all = () => list([story('c')])
    const page = await open()
    expect(field(page)).toBeNull()
    expect(cards(page, 'family')).toEqual(['c'])
    expect(asked).not.toContain('q')
  })

  it('sends one bounded query in JSON and keeps it out of every address', async () => {
    const page = await open()
    const address = window.location.href
    expect(fetch).toHaveBeenCalledWith(
      '/recordings/api/stories',
      expect.objectContaining({method: 'GET', body: undefined})
    )
    const query = 'a'.repeat(200)
    enter(page, query + 'extra')
    await page.updateComplete
    field(page).form.querySelector('button[type=submit]').click()
    await settle()
    expect(asked.filter(name => name === 'q')).toHaveLength(1)
    expect(fetch).toHaveBeenCalledWith(
      '/recordings/api/stories/search',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({'Content-Type': 'application/json'}),
        body: JSON.stringify({q: query}),
      })
    )
    for (const [url] of [
      ...fetch.mock.calls,
      ...page.appState.apiGet.mock.calls,
    ])
      expect(url).not.toContain(query)
    expect(window.location.href).toBe(address)
  })

  it('repeats the search with a renewed token after a 401', async () => {
    const page = await open()
    vi.spyOn(page.appState.auth, 'getValidAccessToken')
      .mockResolvedValueOnce('old')
      .mockResolvedValueOnce('renewed')
    answers.q = vi
      .fn(() => list([story('found')]))
      .mockReturnValueOnce(reply({}, 401))
    await search(page, 'mill')
    const requests = fetch.mock.calls.filter(([url]) =>
      url.endsWith('/stories/search')
    )
    expect(
      requests.map(([, {method, headers, body}]) => ({
        method,
        token: headers.Authorization,
        body,
      }))
    ).toEqual([
      {method: 'POST', token: 'Bearer old', body: '{"q":"mill"}'},
      {method: 'POST', token: 'Bearer renewed', body: '{"q":"mill"}'},
    ])
    expect(matches(page).map(card => card.story.id)).toEqual(['found'])
  })

  it('counts all service matches and mentions omitted matches', async () => {
    answers.q = () =>
      list(
        [
          ...['undecided', 'private', 'sent', 'held', 'hidden'].map(
            visibility => story(visibility, {visibility})
          ),
          mine('a', {visibility: 'private', created_at: day(21)}),
          story('b', {created_at: day(22)}),
          story('c', {created_at: day(19)}),
        ],
        true
      )
    const page = await open({permissions: admin})
    await search(page, 'mill')
    expect(asked.filter(name => name === 'q')).toHaveLength(1)
    expect(matches(page).map(card => card.story.id)).toEqual([
      'b',
      'a',
      'undecided',
      'private',
      'sent',
      'held',
      'hidden',
      'c',
    ])
    expect(
      words(matches(page).find(card => card.story.id === 'held').renderRoot)
    ).toContain('Held by an admin')
    expect(status(page)).toContain('8 stories found')
    expect(status(page)).toContain(
      'Only the first 200 matching recordings are shown.'
    )
    expect(page.renderRoot.querySelector('#queue')).toBeNull()
    expect(field(page).maxLength).toBe(200)
    expect(field(page).labels[0].textContent.trim()).toBe('Search stories')
  })

  it('marks plain text with accents and uses the whole story clock', async () => {
    const excerpt = {take: 't2', start_ms: 19000, text: '<b>CAFÉ</b> and Café.'}
    answers.q = () =>
      list([
        story('a', {
          excerpt,
          takes: [
            ...story('a').takes,
            {take: 't2', parts: 1, duration_ms: 30000, processed: true},
          ],
        }),
      ])
    answers.media = () => reply({processed: 'https://b/two'})
    const page = await open()
    await search(page, 'cafe')
    const root = matches(page)[0].renderRoot
    expect(root.querySelector('b')).toBeNull()
    expect([...root.querySelectorAll('mark')].map(words)).toEqual([
      'CAFÉ',
      'Café',
    ])
    const player = root.querySelector('grampsjs-story-player')
    const media = player.renderRoot.querySelector('video')
    const play = vi.spyOn(media, 'play').mockResolvedValue()
    const button = [...root.querySelectorAll('button')].find(
      b => words(b) === 'Play from 1:24'
    )
    button.click()
    expect(play).toHaveBeenCalledOnce()
    expect(media.currentTime).toBe(19)
    expect(status(page)).toBe('1 story found')
  })

  it('only looks in the written stories the reader can see and gives a painful one only its title', async () => {
    events = [
      tale('e1', 'On the hill', 'A tree.\nA blue boat.', about('p6')),
      tale('e2', 'The lost boat', 'A voice.', about('p5')),
      tale('e3', 'The red boat', 'He was murdered.', about('p1')),
    ]
    const page = await open()
    await search(page, 'boa')
    expect(status(page)).toBe('2 stories found')
    const result = words(page.renderRoot)
    expect(result).toContain('On the hill')
    expect(result).toContain('The red boat')
    expect(result).not.toContain('murdered')
    expect(result).not.toContain('The lost boat')
    await search(page, 'voice')
    expect(status(page)).toBe(
      'No stories found for “voice”. Try fewer or other words.'
    )
  })

  it('waits 400 ms, cancels on clear and searches a single character on submit', async () => {
    answers.all = () => list([story('c')])
    const page = await open()
    vi.useFakeTimers()
    try {
      enter(page, 'a')
      await vi.advanceTimersByTimeAsync(500)
      expect(asked).not.toContain('q')
      enter(page, 'an')
      await vi.advanceTimersByTimeAsync(399)
      expect(asked).not.toContain('q')
      await vi.advanceTimersByTimeAsync(1)
      expect(asked).toContain('q')
      enter(page, 'and')
      await page.updateComplete
      page.renderRoot.querySelector('form button[type=button]').click()
      await vi.advanceTimersByTimeAsync(500)
      expect(asked.filter(name => name === 'q')).toHaveLength(1)
      expect(cards(page, 'family')).toEqual(['c'])
    } finally {
      vi.useRealTimers()
    }
    await search(page, 'a')
    expect(asked.filter(name => name === 'q')).toHaveLength(2)
  })

  it('reserves a line for the first search before the lists', async () => {
    answers.all = () => list([story('list')])
    const page = await open()
    const line = field(page).form.querySelector('[role=status]')
    expect(line).not.toBeNull()
    expect(words(line)).toBe('')
    expect(getComputedStyle(line).minBlockSize).toBe('1lh')
    enter(page, 'mi')
    await page.updateComplete
    expect(field(page).form.querySelector('[role=status]')).toBe(line)
    expect(words(line)).toBe('Searching…')
  })

  it('keeps lists and previous matches while typing and waiting for a reply', async () => {
    answers.all = () => list([story('list')])
    const page = await open()
    const [original] = matches(page)
    let finish
    answers.q = () =>
      new Promise(resolve => {
        finish = resolve
      })
    enter(page, 'mi')
    await page.updateComplete
    expect(status(page)).toBe('Searching…')
    expect(matches(page)[0]).toBe(original)
    await search(page, 'mill')
    expect(matches(page)[0]).toBe(original)
    finish(
      list([
        story('first', {excerpt: {take: 't1', start_ms: 0, text: 'A mill.'}}),
      ])
    )
    await settle()
    const [first] = matches(page)
    enter(page, 'm')
    await page.updateComplete
    expect(matches(page)[0]).toBe(first)
    await search(page, 'millstone')
    const stale = finish
    enter(page, 'millstones')
    stale(list([story('stale')]))
    await settle()
    expect(status(page)).toBe('Searching…')
    expect(matches(page)[0]).toBe(first)
    expect(first.renderRoot.querySelector('mark').textContent).toBe('mill')
    await search(page, 'millstones')
    finish(list([story('new')]))
    await settle()
    expect(matches(page).map(card => card.story.id)).toEqual(['new'])
    expect(status(page)).toBe('1 story found')
  })

  it('ignores an old answer, reports a failure and retries the same query', async () => {
    let finish
    answers.q = () =>
      new Promise(resolve => {
        finish = resolve
      })
    const page = await open()
    await search(page, 'one')
    answers.q = () => reply({}, 500)
    await search(page, 'two')
    expect(words(page.renderRoot)).toContain("The search didn't work.")
    answers.q = () => list([story('new')])
    page.renderRoot.querySelector('[role=alert] button').click()
    await settle()
    finish(list([story('old')]))
    await settle()
    expect(matches(page).map(card => card.story.id)).toEqual(['new'])
    expect(status(page)).toBe('1 story found')
  })

  it.each([
    [404, () => reply({}, 404)],
    [403, () => reply({}, 403)],
    [401, () => reply({}, 401)],
    [503, () => reply({}, 503)],
    ['network error', () => Promise.reject(new TypeError('Failed to fetch'))],
    [
      'timeout',
      () => Promise.reject(new DOMException('Timed out', 'TimeoutError')),
    ],
  ])(
    'clears earlier search results on %s and submits the same words again',
    async (_reason, failure) => {
      events = [tale('first', 'First written story', 'A day at the mill.')]
      answers.q = () =>
        list([
          story('previous', {
            excerpt: {take: 't1', start_ms: 0, text: 'The first excerpt.'},
          }),
        ])
      const page = await open()
      await search(page, 'first')
      expect(matches(page).map(card => card.story.id)).toEqual(['previous'])
      expect(rendered(page.renderRoot)).toContain('excerpt.')
      expect(words(page.renderRoot)).toContain('First written story')
      answers.q = failure
      await search(page, 'second')
      expect(matches(page)).toHaveLength(0)
      expect(rendered(page.renderRoot)).not.toContain('excerpt.')
      expect(words(page.renderRoot)).not.toContain('First written story')
      expect(field(page).value).toBe('second')
      expect(words(page.renderRoot.querySelector('[role=alert] button'))).toBe(
        'Try again'
      )
      const requests = asked.filter(name => name === 'q').length
      answers.q = () => list([story('new')])
      await search(page, 'second')
      expect(asked.filter(name => name === 'q')).toHaveLength(requests + 1)
      expect(matches(page).map(card => card.story.id)).toEqual(['new'])
    }
  )

  it('sends every same-words submit and ignores a superseded abort', async () => {
    answers.q = () => list([story('old')])
    const page = await open()
    await search(page, 'mill')
    const [card] = matches(page)
    const earlier = Promise.withResolvers()
    answers.q = () => earlier.promise
    await search(page, 'mill')
    expect(asked.filter(name => name === 'q')).toHaveLength(2)
    expect(matches(page)[0]).toBe(card)

    const latest = Promise.withResolvers()
    answers.q = () => latest.promise
    await search(page, 'mill')
    expect(asked.filter(name => name === 'q')).toHaveLength(3)
    earlier.reject(new DOMException('Aborted', 'AbortError'))
    await settle()
    expect(matches(page)[0]).toBe(card)
    expect(page.renderRoot.querySelector('[role=alert]')).toBeNull()

    latest.resolve(reply({}, 503))
    await settle()
    expect(matches(page)).toHaveLength(0)
    expect(field(page).value).toBe('mill')
    expect(words(page.renderRoot.querySelector('[role=alert]'))).toContain(
      "The search didn't work."
    )
  })
})

describe('written stories that could hurt the reader', () => {
  const written = page =>
    [...page.renderRoot.querySelectorAll('.written h3')].map(words)
  beforeEach(() => {
    answers.all = () => list([story('c')])
    events = [
      tale('e1', 'The kite field', 'They flew kites.', about('p6', 'p1')),
      tale('e2', 'The last summer', 'It rained.', about('p1', 'p5')),
    ]
  })

  it('leaves out a child who died, and says nothing of it', async () => {
    const page = await open()
    expect(written(page)).toEqual(['The kite field'])
    expect(words(page.renderRoot)).not.toContain('The last summer')
    expect(page.renderRoot.querySelector('#failed')).toBe(null)
    const other = await open({linkedPerson: {handle: 'p6'}})
    expect(written(other)).toHaveLength(2)
  })

  it('leaves out a family with a child who died, and an unknown one', async () => {
    const of = handle => ({
      profile: {participants: {people: [], families: [{family: {handle}}]}},
    })
    const add = tree['/api/families/']().data
    add.push({handle: 'f2', father_handle: 'p1', child_ref_list: []})
    add.push({handle: 'f3', father_handle: 'p1', mother_handle: 'p5'})
    tree['/api/families/'] = () => ({data: add})
    events = [
      tale('e1', 'Of their parents', 'One.', of('f1')),
      tale('e2', 'Of others', 'Two.', of('f2')),
      tale('e3', 'Of their own', 'Three.', of('f3')),
      tale('e4', 'Of nobody knows whom', 'Four.', of('gone')),
    ]
    expect(written(await open())).toEqual(['Of others'])
    expect(written(await open({linkedPerson: {handle: 'p6'}}))).toHaveLength(4)
  })

  it('asks who the reader is when the link is not known', async () => {
    expect(written(await open({linkedPerson: null}))).toHaveLength(1)
    tree['/api/users/-/'] = () => ({data: {name: 'wren', person_handle: null}})
    expect(written(await open({linkedPerson: null}))).toHaveLength(2)
  })

  it.each([
    ['the people fail', '/api/people/', {error: 'no'}],
    ['the families fail', '/api/families/', {error: 'no'}],
    ['the account fails', '/api/users/-/', {error: 'no'}],
    ['the reader is not among the people', '/api/people/', {data: []}],
  ])('shows none of them when %s', async (_name, path, answer) => {
    tree[path] = () => answer
    const page = await open({linkedPerson: null})
    expect(headings(page).slice(1)).toEqual(['Told by the family'])
    expect(words(page.renderRoot)).toContain("Some stories didn't load.")
  })

  it.each([
    ['without its people', undefined],
    ['that names nobody', {people: [], families: []}],
  ])('leaves out only the story %s', async (_name, participants) => {
    const odd = tale('e3', 'The odd one', 'Three.', {profile: {participants}})
    events.push(odd)
    const page = await open()
    expect(written(page)).toEqual(['The kite field'])
    expect(page.renderRoot.querySelector('#failed')).toBe(null)
    const other = await open({linkedPerson: {handle: 'p6'}})
    expect(written(other)).toHaveLength(3)
    expect(other.renderRoot.querySelector('#failed')).toBe(null)
  })

  it('shows only the title of a painful story', async () => {
    events = [
      tale('e4', 'The mill, 1902', 'He was murdered.\nThe end.', {
        profile: {date: '1902-03-04', participants: {people: [{handle: 'p1'}]}},
      }),
    ]
    const page = await open()
    expect(words(page.renderRoot.querySelector('.written'))).toBe(
      'The mill, 1902'
    )
  })
})

describe('what is still on this device', () => {
  const keep = async (key, extra) => {
    const outbox = sharedOutbox()
    await outbox.addStory({key, account: `teller-${account}`, ...extra})
    await outbox.addTake({story: key, n: 0, mime: 'audio/webm', kind: 'audio'})
    await outbox.addPart({
      story: key,
      take: 0,
      seq: 0,
      data: new ArrayBuffer(3),
      ms: 4000,
    })
  }

  it('stands once, with what the service knows of it', async () => {
    await keep(`k${account}`, {
      remoteId: 'a',
      spark: {type: 'person', handle: 'p1', title: 'Orrin Finch'},
    })
    await keep(`w${account}`, {remoteId: 'b', finished: true, spark: null})
    answers.mine = () =>
      list([mine('a', {state: 'recording'}), mine('b', {state: 'recording'})])
    const page = await open()
    const rows = [...page.renderRoot.querySelectorAll('li')].map(words)
    expect(rows).toHaveLength(2)
    const text = rows.join(' ')
    expect(text).toContain("Your story about Orrin Finch isn't finished yet.")
    expect(text).toContain('Continue your story')
    expect(text).toContain('Your last story is waiting on this device.')
    expect(page.renderRoot.querySelector('li a').getAttribute('href')).toBe(
      '/record'
    )
  })

  it('names the ones on another device, and none without a word', async () => {
    answers.mine = () =>
      list([
        mine('a', {state: 'recording'}),
        mine('empty', {state: 'recording', takes: [], duration_ms: 0}),
      ])
    const page = await open()
    const rows = [...page.renderRoot.querySelectorAll('li')].map(words)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain('on the device you recorded it with')
  })
})

describe('for admins', () => {
  const link = page => page.renderRoot.querySelector('#queue a')

  it('counts what needs a decision, and not the deleted ones', async () => {
    answers.queue = () =>
      list([
        story('x', {visibility: 'undecided'}),
        story('y', {visibility: 'held'}),
        story('z', {state: 'deleted'}),
      ])
    const page = await open({permissions: admin})
    expect(words(link(page))).toBe('Waiting for you: 2')
    expect(link(page).getAttribute('href')).toBe('/new-stories')
  })

  it.each([
    ['nothing waits', () => list([story('z', {state: 'deleted'})])],
    ['the count failed', () => reply({}, 500)],
  ])('keeps the way to the deleted ones when %s', async (_name, queue) => {
    answers.queue = queue
    const page = await open({permissions: admin})
    expect(words(link(page))).toBe('New and deleted stories')
    expect(link(page).getAttribute('href')).toBe('/new-stories')
  })
})

describe('the way there', () => {
  it('is in the menu of a Member, and not of a Guest', async () => {
    const menu = document.createElement('grampsjs-main-menu')
    menu.appState = state()
    document.body.append(menu)
    await menu.updateComplete
    const item = () => menu.renderRoot.querySelector('#nav-stories')
    expect(item().previousElementSibling.id).toBe('nav-tree')
    expect(item().getAttribute('aria-current')).toBe('page')
    menu.appState = state({
      permissions: {canEdit: false, canViewPrivate: false},
    })
    await menu.updateComplete
    expect(item()).toBe(null)
    expect(isGuestPage('stories')).toBe(false)
    expect(PAGE_TITLES.stories).toBe('Stories')
  })

  it('opens from the page’s address', async () => {
    const pages = document.createElement('grampsjs-recording-pages')
    pages.appState = state()
    document.body.append(pages)
    await settle()
    expect(pages.renderRoot.querySelector('grampsjs-view-stories')).not.toBe(
      null
    )
  })

  it.each([
    ['on', true],
    ['off', false],
  ])('stands on Home while recording is %s', async (_name, enabled) => {
    answers.config = () => reply({enabled})
    const home = document.createElement('grampsjs-view-dashboard')
    Object.assign(home, {active: true, appState: state()})
    document.body.append(home)
    await settle()
    const [link, button] = home.renderRoot.querySelector('.tell').children
    expect(words(link)).toBe('Stories')
    expect(link.getAttribute('href')).toBe('/stories')
    expect(button.hidden).toBe(!enabled)
    if (enabled)
      expect(words(button.renderRoot.querySelector('a'))).toBe('Record a story')
  })
})

it('asks for many written stories in groups', async () => {
  events = Array.from({length: 230}, (_one, index) =>
    tale(`e${index}`, `Story ${index}`, 'Once.')
  )
  const {apiGet} = state()
  expect(await loadWrittenStories(apiGet)).toHaveLength(230)
  expect(apiGet).toHaveBeenCalledTimes(4)
})

it('keeps the written story request in flight when recording lists resume', async () => {
  events = [tale('e1', 'The kite field', 'They flew kites.')]
  const firstIndex = Promise.withResolvers()
  const {auth, apiGet} = state()
  const get = vi.fn((url, options) =>
    url.includes('keys=date') && get.mock.calls.length === 1
      ? firstIndex.promise
      : apiGet(url, options)
  )
  answers.mine = answers.all = () => reply({error: 'member_break'}, 429)
  const page = await open({auth, apiGet: get})
  expect(auth.readingBlock?.code).toBe('member_break')
  expect(page.renderRoot.querySelector('#failed')).toBeNull()
  answers.mine = answers.all = () => list([mine('recorded')])
  clearReadingBlock(auth)
  window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
  await settle()

  firstIndex.resolve(await apiGet(get.mock.calls[0][0]))
  await settle()
  const eventRequests = get.mock.calls
    .map(([url]) => url)
    .filter(url => url.startsWith('/api/events/'))
  expect(eventRequests).toEqual([
    '/api/events/?keys=date,handle,place,type',
    '/api/events/?handles=e1&extend=note_list&profile=participants&locale=en',
  ])
  expect(cards(page, 'own')).toEqual(['recorded'])
  expect(headings(page)).toContain('Written stories')
  expect(page.renderRoot.querySelector('#failed')).toBeNull()
})

it('continues at the refused batch and stops a replay that makes no progress', async () => {
  const items = Array.from({length: 101}, (_, i) =>
    tale('e' + i, 'Story ' + i, 'Once.')
  )
  const view = document.createElement('grampsjs-view-stories')
  const appState = state({linkedPerson: {}})
  const auth = appState.auth
  auth.session = {}
  appState.apiGet = vi.fn(async url => {
    if (!url.includes('handles=')) return {data: items}
    if (!url.includes('e100')) return {data: items.slice(0, 100)}
    auth.readingBlock = {code: 'member_break'}
    return {error: 'break'}
  })
  Object.assign(view, {appState, active: true})
  document.body.append(view)
  await vi.waitFor(() => expect(view._failed).toBe(true))
  const resume = async () => {
    auth.readingBlock = null
    window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
    await settle()
  }
  await resume()
  await resume()
  expect(
    appState.apiGet.mock.calls
      .filter(([url]) => url.includes('handles='))
      .map(([url]) => url.includes('e100'))
  ).toEqual([false, true, true])
  expect(view._written).toBeUndefined()
  expect(
    appState.apiGet.mock.calls.filter(([url]) => url.includes('keys=date'))
  ).toHaveLength(1)
})
