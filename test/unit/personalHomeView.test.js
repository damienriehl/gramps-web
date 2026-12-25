import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const flags = vi.hoisted(() => ({on: true, allowed: true, died: false}))

// A small stand-in for the module of the rules, which has its own tests
vi.mock('../../src/personalHome.js', () => ({
  get PERSONAL_HOME() {
    return flags.on
  },
  HOME_TAG: 'Home page',
  LEAD_TAG: 'Home page lead',
  PEOPLE_URL: '/api/people/?keys=a',
  FAMILIES_URL: '/api/families/?keys=b',
  STORIES_URL: '/api/events/?rules=x&extend=note_list&profile=participants',
  MEDIA_URL: '/api/media/?rules=y&extend=tag_list',
  detailsUrl: (handles, lang) =>
    `/api/people/?handles=${handles.join(',')}&locale=${lang}`,
  deriveHome: ({me}) => derivedFor(me),
  leadAllowed: () => flags.allowed,
  hasDied: () => flags.died,
  pickVisit: derived => ({
    leads: derived.own.pictures.filter(p => p.lead),
    pictures: derived.own.pictures,
    stories: derived.own.stories,
    storiesWider: [],
    picturesWider: false,
  }),
  storyText: event => event.note ?? event.description ?? '',
  storyExcerpt: text => text,
  relationKey: () => 'Your father',
  readSeen: () => ({pictures: [], stories: []}),
  addSeen: vi.fn(),
  clearSeen: vi.fn(),
}))

const {addSeen, clearSeen} = await import('../../src/personalHome.js')
await import('../../src/components/GrampsjsPersonalHome.js')
await import('../../src/views/GrampsjsViewDashboard.js')

const tagged = (handle, extra = {}) => ({
  handle,
  mime: 'image/jpeg',
  extended: {tags: [{name: 'Home page'}, {name: 'Home page lead'}]},
  ...extra,
})
const person = (handle, given, died) => ({
  handle,
  gramps_id: `I-${handle}`,
  gender: 1,
  profile: {
    name_given: given,
    name_surname: 'Finch',
    birth: {date: '1901'},
    death: died ? {date: '1970'} : undefined,
  },
})
const event = {
  handle: 'e1',
  gramps_id: 'E1',
  description: 'The kite field',
  note: 'We flew kites there.',
  extended: {tags: [{name: 'Home page'}]},
}
function derivedFor(me) {
  const empty = {pictures: [], stories: []}
  if (!me) return {own: empty, wider: empty}
  return {
    own: {
      pictures: [
        {
          media: 'm1',
          checksum: 'c1',
          mime: 'image/jpeg',
          person: 'p1',
          lead: true,
          others: 1,
          up: 1,
          ancestor: true,
        },
        {
          media: 'm2',
          checksum: 'c2',
          mime: 'image/jpeg',
          person: 'p2',
          lead: false,
          others: 0,
        },
      ],
      stories: [{event, people: ['p1'], faces: {}}],
    },
    wider: empty,
  }
}

const routes =
  (overrides = {}) =>
  async url => {
    const key = Object.keys(overrides).find(k => url.startsWith(k))
    if (key) return overrides[key](url)
    if (url.startsWith('/api/people/?handles'))
      return {data: [person('p1', 'Aster', true), person('p2', 'Reed', false)]}
    if (url.startsWith('/api/events/?handles')) return {data: [event]}
    if (url.startsWith('/api/media/?handles'))
      return {data: [tagged('m1'), tagged('m2')]}
    return {data: []}
  }

let apiGet
let visitor = 0
const state = (extra = {}) => ({
  auth: {claims: {sub: `reader${visitor}`, tree: 't'}},
  i18n: {strings: {}, lang: 'en'},
  permissions: {canEdit: false, canViewPrivate: true},
  linkedPerson: {handle: 'me'},
  dbInfo: {object_counts: {people: 3}},
  apiGet,
  ...extra,
})

const mount = async (appState = state()) => {
  const el = document.createElement('grampsjs-personal-home')
  el.appState = appState
  document.body.append(el)
  await settle(el)
  return el
}
const settle = async el => {
  for (let i = 0; i < 20; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100)
    // eslint-disable-next-line no-await-in-loop
    await el.updateComplete
  }
}
const lists = () =>
  apiGet.mock.calls
    .map(c => c[0])
    .filter(u => u.includes('keys=') || u.includes('rules='))

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame'],
  })
  sessionStorage.clear()
  visitor += 1
  flags.on = true
  flags.allowed = true
  flags.died = false
  apiGet = vi.fn(routes())
  addSeen.mockClear()
  window.dispatchEvent(new Event('local-data:cleared'))
})
afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('personal home', () => {
  it('shows a lead, small pictures and stories for a linked reader', async () => {
    const el = await mount()
    const root = el.renderRoot
    expect(root.querySelector('.lead a').getAttribute('href')).toBe(
      '/person/I-p1'
    )
    expect(root.querySelector('.lead .name').textContent).toBe('Aster Finch')
    expect(root.querySelector('.lead .years').textContent).toBe(
      '1901–1970, and family'
    )
    expect(
      root.querySelector('.lead img, .lead grampsjs-img').getAttribute('size')
    ).toBe('600')
    expect(root.querySelector('.small grampsjs-img').getAttribute('size')).toBe(
      '300'
    )
    expect(root.querySelector('.lead .relation').textContent).toBe(
      'Your father'
    )
    expect(root.querySelectorAll('.small')).toHaveLength(1)
    expect(root.querySelector('.story a').getAttribute('href')).toBe(
      '/event/E1'
    )
    expect(root.querySelector('.card')).toBeNull()
    expect(root.querySelector('slot')).toBeNull()
    expect(addSeen).toHaveBeenCalledOnce()
    expect(lists()).toHaveLength(4)
  })

  it('starts with the small pictures when no lead is allowed', async () => {
    flags.allowed = false
    const el = await mount()
    expect(el.renderRoot.querySelector('.lead')).toBeNull()
    expect(el.renderRoot.querySelectorAll('.small').length).toBeGreaterThan(0)
  })

  it('leaves out a descendant who died', async () => {
    flags.allowed = false
    flags.died = true
    apiGet = vi.fn(routes())
    const el = await mount()
    expect(el.renderRoot.querySelectorAll('.small')).toHaveLength(2)
    flags.died = false
  })

  it('waits while the link is not known, and shows an unlinked reader the wider family', async () => {
    const el = await mount(state({linkedPerson: undefined}))
    expect(apiGet).not.toHaveBeenCalled()
    // the place of the lead is held, without a request
    expect(el.renderRoot.querySelector('.reserve')).not.toBeNull()
    expect(el.renderRoot.querySelector('.reserve .frame')).not.toBeNull()
    const other = await mount(state({linkedPerson: null}))
    expect(other.renderRoot.querySelector('.lead')).toBeNull()
  })

  it('renders nothing when there is nothing', async () => {
    const el = await mount(state({linkedPerson: null}))
    expect(el.renderRoot.querySelector('.reserve')).toBeNull()
    expect(el.renderRoot.querySelector('section')).toBeNull()
  })

  it('does not start while the document is hidden', async () => {
    const spy = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden')
    const el = await mount()
    expect(apiGet).not.toHaveBeenCalled()
    spy.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await settle(el)
    expect(apiGet).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('starts no request before the first paint', async () => {
    const el = document.createElement('grampsjs-personal-home')
    el.appState = state()
    document.body.append(el)
    await el.updateComplete
    expect(apiGet).not.toHaveBeenCalled()
    await settle(el)
    expect(apiGet).toHaveBeenCalled()
  })

  it.each([
    '/api/people/?keys',
    '/api/families/',
    '/api/events/?rules',
    '/api/media/?rules',
    '/api/people/?handles',
  ])('shows nothing when %s fails', async prefix => {
    apiGet = vi.fn(routes({[prefix]: async () => ({error: 'x'})}))
    const el = await mount()
    expect(el.renderRoot.querySelector('section')).toBeNull()
    expect(el.renderRoot.querySelector('.reserve')).toBeNull()
  })

  it('restarts when Home is left while loading and entered again', async () => {
    let first = true
    apiGet = vi.fn(url =>
      first && url.startsWith('/api/people/?keys')
        ? new Promise(() => {})
        : routes()(url)
    )
    const appState = state()
    const el = await mount(appState)
    el.remove()
    first = false
    document.body.append(el)
    await settle(el)
    expect(el.renderRoot.querySelector('.lead')).not.toBeNull()
  })

  it('clears seen memory and the session cache on sign-out, mounted or not', async () => {
    sessionStorage.setItem('grampsjs_personal_home_derived', '{}')
    clearSeen.mockClear()
    window.dispatchEvent(new Event('local-data:cleared'))
    expect(clearSeen).toHaveBeenCalledOnce()
    expect(sessionStorage.getItem('grampsjs_personal_home_derived')).toBeNull()
  })

  it('puts the people with a face first in the details and the line', async () => {
    const auth = {sub: 'faces', tree: 't'}
    const slimmed = derivedFor('me')
    slimmed.own.stories = [
      {
        event: {handle: 'e1', gramps_id: 'E1'},
        people: ['p2', 'p3', 'p4', 'p5', 'p1', 'p6'],
        faces: {
          p1: {media: 'f1', checksum: 'x', mime: 'image/jpeg', rect: null},
        },
      },
    ]
    sessionStorage.setItem(
      'grampsjs_personal_home_derived',
      JSON.stringify({
        identity: JSON.stringify([JSON.stringify([auth.sub, auth.tree]), 'me']),
        derived: slimmed,
      })
    )
    const el = await mount(state({auth: {claims: auth}}))
    const details = apiGet.mock.calls
      .map(c => c[0])
      .find(u => u.startsWith('/api/people/?handles'))
    const asked = details.match(/handles=([^&]*)/)[1].split(',')
    // the picture people come first, then the story's: p1 leads its three
    expect(asked.slice(0, 2)).toEqual(['p1', 'p2'])
    expect(asked).toContain('p3')
    expect(asked).not.toContain('p6')
    expect(
      el.renderRoot.querySelectorAll('.story .faces grampsjs-img')
    ).toHaveLength(1)
  })

  it('gives up silently after eight seconds', async () => {
    apiGet = vi.fn(() => new Promise(() => {}))
    const el = await mount()
    expect(el.renderRoot.querySelector('.reserve')).not.toBeNull()
    await vi.advanceTimersByTimeAsync(8000)
    await el.updateComplete
    expect(el.renderRoot.querySelector('section')).toBeNull()
    expect(el.renderRoot.querySelector('.reserve')).toBeNull()
  })

  it('ignores an answer after the account changed', async () => {
    let release
    apiGet = vi.fn(url =>
      url.startsWith('/api/people/?keys')
        ? new Promise(resolve => {
            release = () => resolve({data: []})
          })
        : routes()(url)
    )
    const appState = state()
    const el = await mount(appState)
    el.appState = {
      ...appState,
      auth: {claims: {sub: 'other', tree: 't'}},
      linkedPerson: null,
    }
    await settle(el)
    release()
    await settle(el)
    expect(el.renderRoot.querySelector('.lead')).toBeNull()
  })

  const seeded = (auth, me) => {
    const identity = JSON.stringify([JSON.stringify([auth.sub, auth.tree]), me])
    const slimmed = derivedFor(me)
    slimmed.own.stories = [
      {event: {handle: 'e1', gramps_id: 'E1'}, people: ['p1'], faces: {}},
    ]
    sessionStorage.setItem(
      'grampsjs_personal_home_derived',
      JSON.stringify({identity, derived: slimmed})
    )
  }

  it('skips the lists on a cache hit and asks again for the stories and tags', async () => {
    seeded({sub: 'cached', tree: 't'}, 'me')
    const el = await mount(state({auth: {claims: {sub: 'cached', tree: 't'}}}))
    expect(lists()).toHaveLength(0)
    const urls = apiGet.mock.calls.map(c => c[0])
    expect(urls.some(u => u.startsWith('/api/events/?handles=e1'))).toBe(true)
    expect(urls.some(u => u.startsWith('/api/media/?handles='))).toBe(true)
    expect(el.renderRoot.querySelector('.story')).not.toBeNull()
  })

  it('leaves out a story and a picture that lost their tag', async () => {
    seeded({sub: 'lost', tree: 't'}, 'me')
    apiGet = vi.fn(
      routes({
        '/api/events/?handles': async () => ({
          data: [{...event, extended: {tags: []}}],
        }),
        '/api/media/?handles': async () => ({
          data: [{...tagged('m1'), extended: {tags: []}}, tagged('m2')],
        }),
      })
    )
    const el = await mount(state({auth: {claims: {sub: 'lost', tree: 't'}}}))
    expect(el.renderRoot.querySelector('.story')).toBeNull()
    expect(el.renderRoot.querySelector('.lead')).toBeNull()
    expect(el.renderRoot.querySelectorAll('.small')).toHaveLength(1)
  })

  it('shows the former Home when switched off', async () => {
    flags.on = false
    const dash = document.createElement('grampsjs-view-dashboard')
    dash.active = true
    dash.appState = state({dbInfo: {object_counts: {people: 3}}})
    document.body.append(dash)
    await dash.updateComplete
    expect(dash.renderRoot.querySelector('grampsjs-personal-home')).toBeNull()
  })

  it('stands in the welcome slot for a linked reader and below for an unlinked one', async () => {
    const dash = document.createElement('grampsjs-view-dashboard')
    dash.active = true
    dash.appState = state()
    document.body.append(dash)
    await dash.updateComplete
    const inside = dash.renderRoot.querySelector(
      'grampsjs-member-home > grampsjs-personal-home'
    )
    expect(inside?.getAttribute('slot')).toBe('welcome')
    dash.appState = state({linkedPerson: null})
    await dash.updateComplete
    expect(
      dash.renderRoot.querySelector(
        'grampsjs-member-home > grampsjs-personal-home'
      )
    ).toBeNull()
    expect(
      dash.renderRoot.querySelector('grampsjs-personal-home')
    ).not.toBeNull()
  })

  it('is not shown to a Guest', async () => {
    const dash = document.createElement('grampsjs-view-dashboard')
    dash.active = true
    dash.appState = state({permissions: {canViewPrivate: false}})
    document.body.append(dash)
    await dash.updateComplete
    expect(dash.renderRoot.querySelector('grampsjs-personal-home')).toBeNull()
  })
})
