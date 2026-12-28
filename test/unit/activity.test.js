import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import '../../src/views/GrampsjsViewActivity.js'
import '../../src/views/GrampsjsViewRecording.js'
import '../../src/components/GrampsjsMainMenu.js'

const at = day => `2026-12-${day}T12:00:00Z`
const row = (key, status, day, extra = {}) => ({
  account_key: key,
  name: key,
  status,
  at: at(day),
  notes: [],
  marked: false,
  follow_up: ['bounced', 'not_joined'].includes(status),
  ...extra,
})
const snapshot = {
  enabled: true,
  synced_at: at(24),
  counts: {invited: 5, joined: 1, bounced: 1, declined: 1, not_joined: 2},
  rows: [
    row('Reed', 'not_joined', 21, {expired: true}),
    row('Fern', 'joined', 22),
    row('Moss', 'not_joined', 20, {held_replacement: true}),
    row('Ash', 'declined', 21),
    row('Birch', 'bounced', 23, {
      person: 'branch',
      email: 'birch@example.test',
    }),
  ],
}
const photo = {
  obj_class: 'Media',
  trans_type: 0,
  new_data: {mime: 'image/jpeg'},
}
const txn = (id, changes) => ({
  id,
  description: ['', 'River crossing', 'Added a letter', 'Imported an album'][
    id
  ],
  timestamp: Date.parse(at(22)) / 1000,
  changes,
  connection: {user: {full_name: 'Willow'}},
})
const history = [
  txn(3, Array(300).fill(photo)),
  txn(2, [{...photo, new_data: {mime: 'application/pdf'}}]),
  txn(1, [{obj_class: 'Event', trans_type: 0, new_data: {type: 'Shipwreck'}}]),
]
const note = {id: 1, text: 'Called', author: 'Oak', at: at(25)}
let routes
let appState
let requests

beforeEach(() => {
  routes = {
    '/activity/invitations': snapshot,
    '/activity/waiting': {sign_ups: 1, suggestions: 2, reports: 0},
    '/activity/reading': {mode: 'off', accounts: []},
    '/activity/joins': {joins: [{name: 'Elm', at: at(23), person: null}]},
    '/activity/notes': {note},
    '/activity/notes/1': {deleted: true},
    '/activity/marks': {marked: true},
    '/people/branch/contacts': {contacts: [{kind: 'phone', value: '555-0100'}]},
    '/stories': {stories: []},
  }
  requests = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, {method, body}) => {
      const path = url
        .replace(/^\/(companion|recordings)\/api/, '')
        .split('?')[0]
      requests.push({path, method, body: body && JSON.parse(body)})
      const response = routes[path]
      return new Response(JSON.stringify(response ?? {}), {
        status: response ? 200 : 404,
      })
    })
  )
  appState = {
    auth: {claims: {sub: 'editor'}, getValidAccessToken: async () => 'test'},
    permissions: {canEdit: true, canViewPrivate: true},
    path: {page: 'activity'},
    i18n: {strings: {}, lang: 'en'},
    apiGet: vi.fn(async url =>
      url.startsWith('/api/people/')
        ? {data: [{handle: 'branch', gramps_id: 'I42'}]}
        : {data: history}
    ),
  }
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const settle = async () => {
  for (let i = 0; i < 8; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => {
      setTimeout(resolve)
    })
  }
}
async function mount(tag = 'grampsjs-view-activity') {
  const view = document.createElement(tag)
  Object.assign(view, {appState, active: true})
  document.body.append(view)
  await settle()
  return view.renderRoot
}
const invitations = root =>
  root.querySelector('grampsjs-invitations').renderRoot
const news = root => root.querySelector('grampsjs-whats-new').renderRoot
const words = el => el.textContent.replace(/\s+/g, ' ').trim()
const click = async (root, name) => {
  const button = [...root.querySelectorAll('button')].find(el =>
    words(el).startsWith(name)
  )
  expect(button).toBeTruthy()
  button.click()
  await settle()
}

it('refuses direct visits without a request for either page', async () => {
  appState.permissions.canEdit = false
  for (const tag of ['grampsjs-view-activity', 'grampsjs-view-recording']) {
    // eslint-disable-next-line no-await-in-loop
    expect(words(await mount(tag))).toContain('Only admins')
  }
  expect(requests).toHaveLength(0)
  expect(appState.apiGet).not.toHaveBeenCalled()
})

it('shows the menu link only to editors and selects it on a recording', async () => {
  appState.path = {page: 'recording', pageId: 'branch'}
  appState.permissions.canEdit = false
  const root = await mount('grampsjs-main-menu')
  expect(root.querySelector('a[href="/activity"]')).toBeNull()
  root.host.appState = {...appState, permissions: {canEdit: true}}
  await root.host.updateComplete
  expect(
    root.querySelector('a[href="/activity"]').getAttribute('aria-current')
  ).toBe('page')
})

it('leaves the other sections available when waiting counts and history fail', async () => {
  routes['/activity/waiting'] = null
  appState.apiGet.mockResolvedValue({error: 'offline'})
  routes['/stories'] = {
    stories: [{id: 'story', created_at: at(22), recorder: {name: 'Hazel'}}],
  }
  const root = await mount()
  expect(words(root.querySelector('[role=alert]'))).toContain('waiting counts')
  expect(words(invitations(root))).toContain('Birch')
  expect(words(news(root))).toContain('Elm')
  expect(words(news(root))).toContain('Hazel')
  expect(news(root).querySelectorAll('[role=alert]')).toHaveLength(1)
})

it('shows the empty waiting state and keeps the review links', async () => {
  routes['/activity/waiting'] = {sign_ups: 0, suggestions: 0, reports: 0}
  const root = await mount()
  expect(words(root)).toContain('Nothing is waiting for an admin.')
  expect(root.querySelectorAll('a')).toHaveLength(3)
})

it('puts pauses first and leaves waiting counts available when reading fails', async () => {
  routes['/activity/reading'] = {
    mode: 'full',
    accounts: [{name: 'P-101', user_id: 'a', state: 'paused'}],
  }
  const root = await mount()
  const panel = root.querySelector('#waiting').nextElementSibling
  expect(panel.localName).toBe('grampsjs-paused-accounts')
  expect(words(panel.renderRoot)).toContain('The amount is no longer known.')
  routes['/activity/reading'] = null
  const withoutReading = await mount()
  expect(withoutReading.querySelector('grampsjs-paused-accounts')).toBeNull()
  expect(words(withoutReading)).toContain('2 Suggestions')
})

it('drops a late reply after losing editor access', async () => {
  let finish
  const pending = new Promise(resolve => {
    finish = resolve
  })
  fetch.mockReturnValueOnce(pending)
  const root = await mount()
  root.host.appState = {...appState, permissions: {canEdit: false}}
  await root.host.updateComplete
  finish(new Response(JSON.stringify(snapshot)))
  await settle()
  expect(words(root)).toContain('Only admins')
  expect(root.querySelector('grampsjs-invitations')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('loads the follow-up list first, with all six filters and links to review', async () => {
  const root = await mount()
  const list = invitations(root)
  expect(requests[0].path).toBe('/activity/invitations')
  expect(requests[1].path).toBe('/activity/waiting')
  expect(words(list)).toContain('3 of 5 invited relatives still need follow-up')
  expect(words(list)).toContain('December 24, 2026')
  expect([...list.querySelectorAll('[aria-pressed]')].map(words)).toEqual([
    'Needs follow-up 3',
    'Everybody invited 5',
    'Joined 1',
    'Not joined yet 2',
    'Bounced 1',
    'Closed 1',
  ])
  expect([...list.querySelectorAll('article h3')].map(words)).toEqual([
    'Birch',
    'Moss',
    'Reed',
  ])
  expect(list.querySelector('a[href="/person/I42"]')).toBeTruthy()
  expect(list.querySelector('a[href="mailto:birch@example.test"]')).toBeTruthy()
  expect(
    [...root.querySelectorAll('a')].map(a => a.getAttribute('href'))
  ).toEqual(['/review', '/review', '/review'])
  expect(words(root)).toContain('Needs an admin')
  expect(words(news(root))).toContain("What's new")
  await click(list, 'Everybody invited')
  expect(list.querySelectorAll('article')).toHaveLength(5)
})

it.each([
  [undefined, 'Closed December 21, 2026'],
  [true, 'An admin removed the account.'],
])('says why an invitation is closed (%s)', async (closed, text) => {
  routes['/activity/invitations'] = {
    ...snapshot,
    rows: [row('Ash', 'declined', 21, {closed})],
  }
  const list = invitations(await mount())
  ;[...list.querySelectorAll('.filters button')]
    .find(button => words(button).startsWith('Closed'))
    .click()
  await settle()
  expect(words(list.querySelector('.status'))).toContain(text)
})

it.each([
  [1, "1 more invitation has no record of a mail. It isn't in these numbers."],
  [
    3,
    "3 more invitations have no record of a mail. They aren't in these numbers.",
  ],
])(
  'shows a quiet hint for %i unrecorded invitations',
  async (unrecorded, text) => {
    routes['/activity/invitations'] = {...snapshot, unrecorded}
    const list = invitations(await mount())
    const hint = list.querySelector('.filters + p.muted')
    expect(words(hint)).toBe(text)
    expect(hint.children).toHaveLength(0)
    expect(words(list)).toContain('Everybody invited 5')
  }
)

it.each([
  {},
  {unrecorded: 0},
  {unrecorded: -1},
  {unrecorded: 1.5},
  {unrecorded: '2'},
])('omits the hint for missing or invalid counts %j', async fields => {
  routes['/activity/invitations'] = {...snapshot, ...fields}
  const list = invitations(await mount())
  expect(words(list.querySelector('.filters + p.muted'))).toContain(
    'Last update from home'
  )
  expect(words(list)).not.toContain('no record of a mail')
})

it('hides disabled invitations and distinguishes a missing sync from an empty list', async () => {
  routes['/activity/invitations'] = {enabled: false}
  expect((await mount()).querySelector('grampsjs-invitations')).toBeNull()
  routes['/activity/invitations'] = {...snapshot, synced_at: null, rows: []}
  expect(words(invitations(await mount()))).toContain(
    'Waiting for the first update from home'
  )
  routes['/activity/invitations'] = {
    ...snapshot,
    rows: [],
    counts: {...snapshot.counts, invited: 0},
  }
  expect(words(invitations(await mount()))).toContain('Nobody needs follow-up')
})

it('loads other contact details only on demand and removes them when closed', async () => {
  const list = invitations(await mount())
  expect(requests.some(r => r.path.includes('/contacts'))).toBe(false)
  await click(list, 'Show contact details')
  expect(words(list)).toContain('555-0100')
  await click(list, 'Hide contact details')
  expect(words(list)).not.toContain('555-0100')
})

it('keeps failed drafts, adds and deletes a note in place and announces the save', async () => {
  const list = invitations(await mount())
  await click(list, 'Add a note')
  const field = list.querySelector('textarea')
  field.value = 'Called'
  field.dispatchEvent(new Event('input'))
  routes['/activity/notes'] = null
  await click(list, 'Save note')
  expect(list.querySelector('textarea').value).toBe('Called')
  expect(list.querySelector('[role=alert]')).toBeTruthy()
  routes['/activity/notes'] = {note}
  await click(list, 'Save note')
  expect(requests.at(-1)).toEqual({
    path: '/activity/notes',
    method: 'POST',
    body: {account_key: 'Birch', text: 'Called'},
  })
  expect(words(list)).toContain('Called')
  expect(words(list)).toContain('Oak')
  expect(words(list.querySelector('[role=status]'))).toContain('saved')
  await click(list, 'Delete note')
  expect(requests.at(-1).method).toBe('DELETE')
  expect(words(list)).not.toContain('Called')
  expect(requests.filter(r => r.path.endsWith('/invitations'))).toHaveLength(1)
})

it('moves marked people out of follow-up and restores them without changing totals', async () => {
  const list = invitations(await mount())
  await click(list, "Don't ask again")
  expect(requests.at(-1).body).toEqual({account_key: 'Birch', marked: true})
  expect(words(list)).toContain('2 of 5')
  expect(list.querySelector('article[aria-label="Birch"]')).toBeNull()
  expect(words(list.querySelector('[role=status]'))).toContain('Birch')
  await click(list, 'Bounced')
  routes['/activity/marks'] = {marked: false}
  await click(list, 'Ask again')
  await click(list, 'Needs follow-up')
  expect(words(list)).toContain('3 of 5')
  expect(list.querySelector('article[aria-label="Birch"]')).toBeTruthy()
})

it('merges one row per transaction, keeping the other sources after a recording failure', async () => {
  routes['/stories'] = null
  const feed = news(await mount())
  expect(
    appState.apiGet.mock.calls.some(([url]) => url.includes('new=1'))
  ).toBe(true)
  expect(feed.querySelectorAll('[role=alert]')).toHaveLength(1)
  expect(words(feed)).toContain('recordings')
  expect(words(feed)).toContain('Elm')
  expect(words(feed)).toContain('Willow')
  expect(feed.querySelectorAll('h3')).toHaveLength(2)
  expect([...feed.querySelectorAll('a')].map(words)).toEqual([
    'Photo Imported an album',
    'Edit Added a letter',
    'Story River crossing',
  ])
  const edit = feed.querySelector('a[href="/revision/2"]')
  expect([...edit.children].map(words)).toEqual(['Edit', 'Added a letter'])
})

it('links all the people in a large list, including those past the first API page', async () => {
  const rows = Array.from({length: 124}, (_, i) =>
    row('branch-' + i, 'not_joined', 20, {person: 'branch-' + i})
  )
  routes['/activity/invitations'] = {
    ...snapshot,
    rows,
    counts: {...snapshot.counts, invited: rows.length, not_joined: rows.length},
  }
  appState.apiGet.mockImplementation(async url => {
    if (!url.startsWith('/api/people/')) return {data: history}
    const params = new URLSearchParams(url.split('?')[1])
    const handles = params.get('handles').split(',')
    const size = Number(params.get('pagesize') || 20)
    return {
      data: handles
        .slice(0, size)
        .map(handle => ({handle, gramps_id: 'I' + handle})),
    }
  })
  const list = invitations(await mount())
  expect(list.querySelectorAll('h3 a')).toHaveLength(124)
})

it('links single new photos and stories directly and bulk changes to the revision', async () => {
  const image = {...photo, new_data: {mime: 'image/png', gramps_id: 'O1'}}
  const event = {
    obj_class: 'Event',
    trans_type: 0,
    new_data: {type: 'Story', gramps_id: 'E1'},
  }
  appState.apiGet.mockResolvedValue({
    data: [txn(3, [image]), txn(2, [event]), txn(1, [image, image])],
  })
  const feed = news(await mount())
  expect(
    [...feed.querySelectorAll('a')].map(a => a.getAttribute('href'))
  ).toEqual(['/media/O1', '/event/E1', '/revision/1'])
})

it('shows more from the merged list and links recordings to their own pages', async () => {
  routes['/stories'] = {
    stories: Array.from({length: 25}, (_, i) => ({
      id: 'story-' + i,
      created_at: at(25),
      recorder: {name: 'Hazel'},
      storyteller: {name: 'Cedar'},
    })),
  }
  const feed = news(await mount())
  expect(feed.querySelector('a').getAttribute('href')).toBe(
    '/recording/story-0'
  )
  expect(words(feed)).toContain('Hazel')
  expect(words(feed.querySelector('a'))).toBe('Recording Cedar')
  await click(feed, 'Show more')
  expect(feed.querySelectorAll('li')).toHaveLength(29)
})

it.each(['waiting', 'shared', 'private'])(
  'opens a %s recording in the story card',
  async visibility => {
    appState.path = {page: 'recording', pageId: 'branch'}
    const story = {
      id: 'branch',
      visibility,
      state: 'saved',
      takes: [],
      created_at: at(23),
      can: [],
    }
    routes['/stories/branch'] = {story}
    const root = await mount('grampsjs-view-recording')
    expect(root.querySelector('grampsjs-story-card').story).toEqual(story)
  }
)

it('explains a missing recording', async () => {
  appState.path = {page: 'recording', pageId: 'gone'}
  expect(words(await mount('grampsjs-view-recording'))).toContain(
    'no longer available'
  )
})

const figures = {
  enabled: true,
  days: 30,
  start: '2026-11-26',
  end: '2026-12-25',
  visits: {'2026-12-25': 12, '2026-12-23': 2},
  sections: {home: 10, tree: 9, stories: 8, photos: 7, map: 6},
  pages: [
    {kind: 'person', handle: 'branch', name: 'Birch', views: '25+'},
    {kind: 'story', handle: 'river', name: 'The river', views: '10+'},
    {kind: 'recording', handle: 'a'.repeat(32), name: 'Cedar', views: '5+'},
  ],
  other_pages: 3,
  shared: '<5',
}
const rounded = {
  ...figures,
  visits: {
    '2026-12-25': '<5',
    '2026-12-24': '5+',
    '2026-12-23': '10+',
    '2026-12-22': '0',
    '2026-11-26': '100+',
  },
  sections: {home: '50+', tree: '25+', stories: '5+', photos: '<5', map: '0'},
}

it('shows short daily and section counts and speaks the translated bounds', async () => {
  routes['/activity/views'] = rounded
  appState.i18n.strings = {
    'fewer than 5': 'under five',
    '%s or more': 'at least %s',
  }
  const use = (await mount()).querySelector('grampsjs-site-use').renderRoot
  const counts = selector =>
    [...use.querySelectorAll(selector)].map(count => [
      count.querySelector('[aria-hidden="true"]')?.textContent,
      count.querySelector('.visually-hidden')?.textContent,
    ])
  expect(counts('.visits strong').slice(0, 5)).toEqual([
    ['<5', 'under five'],
    ['5+', 'at least 5'],
    ['10+', 'at least 10'],
    ['0', '0'],
    ['0', '0'],
  ])
  expect(counts('.columns > div:nth-child(2) strong')).toEqual([
    ['50+', 'at least 50'],
    ['25+', 'at least 25'],
    ['5+', 'at least 5'],
    ['<5', 'under five'],
    ['0', '0'],
  ])
})

it('scales visit bars by the lower bounds across all days, including after expansion', async () => {
  routes['/activity/views'] = rounded
  const use = (await mount()).querySelector('grampsjs-site-use').renderRoot
  const widths = () =>
    [...use.querySelectorAll('.bar')].map(bar => parseFloat(bar.style.width))
  const [stub, five, ten, zero, missing] = widths()
  expect(stub).toBeGreaterThan(0)
  expect(stub).toBeLessThan(five)
  expect([five, ten, zero, missing]).toEqual([5, 10, 0, 0])
  await click(use, 'Show all days')
  expect(widths().at(-1)).toBe(100)
  expect(widths()[1]).toBe(five)
  use.host.data = figures
  await use.host.updateComplete
  expect(widths()[0]).toBe(100)
  expect(widths()[1]).toBe(0)
  expect(widths()[2]).toBeCloseTo((2 / 12) * 100)
})

it('loads site use last and displays only the supplied page totals and names', async () => {
  routes['/activity/views'] = figures
  appState.apiGet.mockImplementation(async url => {
    if (url.startsWith('/api/events/'))
      return {data: [{handle: 'river', gramps_id: 'E8'}]}
    if (url.startsWith('/api/people/'))
      return {data: [{handle: 'branch', gramps_id: 'I42'}]}
    return {data: history}
  })
  const root = await mount()
  expect(requests.map(r => r.path)).toEqual([
    '/activity/invitations',
    '/activity/waiting',
    '/activity/reading',
    '/activity/joins',
    '/stories',
    '/activity/views',
  ])
  const site = root.querySelector('grampsjs-site-use')
  expect(root.querySelector('grampsjs-whats-new').nextElementSibling).toBe(site)
  const use = site.renderRoot
  expect(words(use)).toContain('Last 30 days, through December 25, 2026')
  expect(words(use)).toContain('December 25, 2026 12')
  expect(words(use)).toContain('December 24, 2026 0')
  expect(words(use)).toContain('3 other pages, under 5 views each')
  expect(words(use)).toContain('Map 6')
  expect(
    [...use.querySelectorAll('a')].map(a => a.getAttribute('href'))
  ).toEqual(['/person/I42', '/event/E8', '/recording/' + 'a'.repeat(32)])
})

it('keeps short page counts visible and spells out the bounds for readers', async () => {
  routes['/activity/views'] = figures
  const use = (await mount()).querySelector('grampsjs-site-use').renderRoot
  expect(words(use)).toContain(
    "Pages we don't name, counted together: fewer than 5"
  )
  const counts = [...use.querySelectorAll('.pages strong')]
  expect(
    counts.map(count => words(count.querySelector('[aria-hidden]')))
  ).toEqual(['25+', '10+', '5+'])
  expect(
    counts.map(count => words(count.querySelector('.visually-hidden')))
  ).toEqual(['25 or more', '10 or more', '5 or more'])
})

it('shows the newest 14 days and focuses the first extra day on expansion', async () => {
  routes['/activity/views'] = figures
  const use = (await mount()).querySelector('grampsjs-site-use').renderRoot
  const days = use.querySelector('.visits')
  expect(days.children).toHaveLength(14)
  expect(
    days.lastElementChild.querySelector('time').getAttribute('datetime')
  ).toBe('2026-12-12')
  await click(use, 'Show all days')
  expect(days.children).toHaveLength(30)
  expect(use.querySelector('button')).toBeNull()
  expect(use.activeElement).toBe(days.children[14])
  expect(words(use.activeElement)).toContain('December 11, 2026')
})

it('shows the whole week and translates each date range as one sentence', async () => {
  appState.i18n.strings = {
    'Last 7 days, through %s': '%s, last week',
    'Last 90 days, through %s': '%s, last quarter',
  }
  routes['/activity/views'] = {
    ...figures,
    days: 7,
    start: '2026-12-19',
    shared: '10+',
  }
  const use = (await mount()).querySelector('grampsjs-site-use').renderRoot
  expect(words(use)).toContain('December 25, 2026, last week')
  expect(words(use)).toContain(
    "Pages we don't name, counted together: 10 or more"
  )
  expect(use.querySelectorAll('.visits li')).toHaveLength(7)
  expect(use.querySelector('button')).toBeNull()
  use.host.data = {...figures, days: 90, start: '2026-09-27'}
  await use.host.updateComplete
  expect(words(use)).toContain('December 25, 2026, last quarter')
  await click(use, 'Show all days')
  expect(use.querySelectorAll('.visits li')).toHaveLength(90)
  use.host.data = figures
  await use.host.updateComplete
  expect(use.querySelectorAll('.visits li')).toHaveLength(14)
})

it('shows the quiet state since counting began without inventing names', async () => {
  routes['/activity/views'] = {
    ...figures,
    days: null,
    start: null,
    visits: {},
    pages: [],
    other_pages: 0,
    shared: '0',
  }
  const use = (await mount()).querySelector('grampsjs-site-use').renderRoot
  expect(words(use)).toContain(
    'Since counting began, through December 25, 2026'
  )
  expect(words(use)).toContain("Pages we don't name, counted together: 0")
  expect(words(use)).toContain('Too few views to name a page yet.')
  expect(use.querySelector('a')).toBeNull()
})

it.each([{enabled: false}, null])(
  'keeps the other sections usable when figures are unavailable %j',
  async result => {
    routes['/activity/views'] = result
    const root = await mount()
    expect(requests.at(-1).path).toBe('/activity/views')
    expect(root.querySelector('grampsjs-site-use')).toBeNull()
    expect(words(news(root))).toContain('Willow')
    expect(words(invitations(root))).toContain('Birch')
  }
)

it('waits for the reading report and retries a failed report before showing empty', async () => {
  routes['/activity/waiting'] = {sign_ups: 0, suggestions: 0, reports: 0}
  const send = fetch.getMockImplementation()
  let release
  fetch.mockImplementation((url, options) =>
    url.endsWith('/activity/reading')
      ? new Promise(resolve => {
          release = resolve
        })
      : send(url, options)
  )
  const root = await mount()
  expect(words(root)).not.toContain('Nothing is waiting')
  release(new Response('{}', {status: 503}))
  await settle()
  expect(words(root)).not.toContain('Nothing is waiting')
  expect(root.querySelector('[role=alert]')).toBeTruthy()
  fetch.mockImplementation(send)
  await click(root, 'Try again')
  expect(words(root)).toContain('Nothing is waiting')
})

it('keeps the draft on renewal and clears it when the tree or account changes', async () => {
  appState.auth.session = {}
  const root = await mount()
  await click(invitations(root), 'Add a note')
  const input = invitations(root).querySelector('textarea')
  input.value = 'Unsent note'
  input.dispatchEvent(new Event('input'))
  const renew = async claims => {
    root.host.appState = {
      ...appState,
      auth: {...appState.auth, claims, session: {}},
    }
    await settle()
    return invitations(root).querySelector('textarea')
  }
  expect((await renew(appState.auth.claims))?.value).toBe('Unsent note')
  expect(await renew({sub: 'editor', tree: 'another'})).toBeNull()
  expect(await renew(appState.auth.claims)).toBeNull()
})

it('ignores an old recording reply when the same page has a new session', async () => {
  let release
  fetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve
      })
  )
  appState.path = {page: 'recording', pageId: 's1'}
  appState.auth.session = {}
  const root = await mount('grampsjs-view-recording')
  appState.auth.session = {}
  root.host.appState = {...appState}
  await settle()
  release(new Response(JSON.stringify({story: {id: 'old'}})))
  await settle()
  expect(root.host._story?.id).not.toBe('old')
})
