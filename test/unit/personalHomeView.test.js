import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const flags = vi.hoisted(() => ({
  on: true,
  allowed: true,
  died: false,
  allowedCalls: [],
  wider: false,
  twoLeads: false,
}))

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
  TAGS_URL: '/api/tags/?keys=handle,name',
  tagHandles: list => {
    const one = name => {
      const found = list.filter(t => t.name === name)
      return found.length === 1 ? found[0].handle : null
    }
    return {home: one('Home page'), lead: one('Home page lead')}
  },
  detailsUrl: (handles, lang) =>
    `/api/people/?handles=${handles.join(',')}&locale=${lang}`,
  deriveHome: ({me}) => derivedFor(me),
  leadAllowed: (...args) => {
    flags.allowedCalls.push(args)
    return flags.allowed
  },
  hasDied: () => flags.died,
  pickVisit: derived => {
    const wider = derived.own.pictures.length === 0
    const source = wider ? derived.wider : derived.own
    return {
      leads: source.pictures.filter(p => p.lead),
      pictures: source.pictures,
      stories: derived.own.stories,
      storiesWider: [],
      picturesWider: wider,
    }
  },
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

const HOME = {name: 'Home page', handle: 'th'}
const LEAD = {name: 'Home page lead', handle: 'tl'}
const tagged = (handle, extra = {}) => ({
  handle,
  mime: 'image/jpeg',
  extended: {tags: [HOME, LEAD]},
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
  extended: {tags: [HOME]},
}
const widerPictures = () => [
  {
    media: 'm1',
    checksum: 'c1',
    mime: 'image/jpeg',
    person: 'p1',
    lead: true,
    others: 0,
  },
]
function derivedFor(me) {
  const empty = {pictures: [], stories: []}
  if (!me && flags.wider) {
    return {own: empty, wider: {pictures: widerPictures(), stories: []}}
  }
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
          lead: flags.twoLeads,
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
    if (url.startsWith('/api/tags/')) return {data: [HOME, LEAD]}
    if (url.startsWith('/api/users/-/')) return {data: {person_handle: ''}}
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
  flags.allowedCalls = []
  flags.wider = false
  flags.twoLeads = false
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
    // What stands inside comes right below the lead, and once only.
    expect([...root.querySelectorAll('slot')]).toHaveLength(1)
    expect(root.querySelector('.lead > a + slot')).not.toBeNull()
    expect(addSeen).toHaveBeenCalledOnce()
    expect(lists()).toHaveLength(5)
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
    sessionStorage.setItem('grampsjs_personal_home_derived_2', '{}')
    sessionStorage.setItem('grampsjs_personal_home_derived', '{}')
    clearSeen.mockClear()
    window.dispatchEvent(new Event('local-data:cleared'))
    expect(clearSeen).toHaveBeenCalledOnce()
    expect(
      sessionStorage.getItem('grampsjs_personal_home_derived_2')
    ).toBeNull()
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
      'grampsjs_personal_home_derived_2',
      JSON.stringify({
        identity: JSON.stringify([JSON.stringify([auth.sub, auth.tree]), 'me']),
        derived: slimmed,
        tags: {home: 'th', lead: 'tl'},
      })
    )
    apiGet = vi.fn(
      routes({
        '/api/media/?handles': async () => ({
          data: [tagged('m1'), tagged('m2'), tagged('f1')],
        }),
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
      'grampsjs_personal_home_derived_2',
      JSON.stringify({
        identity,
        derived: slimmed,
        tags: {home: 'th', lead: 'tl'},
      })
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

  it('puts the face media of the chosen stories in the media request and drops a bad face', async () => {
    const auth = {sub: 'faces2', tree: 't'}
    const slimmed = derivedFor('me')
    const face = media => ({
      media,
      checksum: 'x',
      mime: 'image/jpeg',
      rect: null,
    })
    slimmed.own.stories = [
      {
        event: {handle: 'e1', gramps_id: 'E1'},
        people: ['p1', 'p2', 'p3', 'p4'],
        faces: {p1: face('fa'), p2: face('fb'), p3: face('fc'), p4: face('fd')},
      },
    ]
    sessionStorage.setItem(
      'grampsjs_personal_home_derived_2',
      JSON.stringify({
        identity: JSON.stringify([JSON.stringify([auth.sub, auth.tree]), 'me']),
        derived: slimmed,
        tags: {home: 'th', lead: 'tl'},
      })
    )
    apiGet = vi.fn(
      routes({
        '/api/media/?handles': async () => ({
          data: [
            tagged('m1'),
            tagged('m2'),
            tagged('fa'),
            {...tagged('fb'), extended: {tags: []}},
            {...tagged('fc'), mime: 'application/pdf'},
          ],
        }),
      })
    )
    const el = await mount(state({auth: {claims: auth}}))
    const asked = apiGet.mock.calls
      .map(c => c[0])
      .find(u => u.startsWith('/api/media/?handles='))
    ;['fa', 'fb', 'fc', 'fd'].forEach(h => expect(asked).toContain(h))
    const shown = [
      ...el.renderRoot.querySelectorAll('.story .faces grampsjs-img'),
    ]
    expect(shown.map(i => i.getAttribute('handle'))).toEqual(['fa'])
    expect(el.renderRoot.querySelector('.story')).not.toBeNull()
  })

  describe('an unlinked reader', () => {
    const asksUser = () =>
      apiGet.mock.calls.map(c => c[0]).indexOf('/api/users/-/')
    it('asks for the user first and goes on when no person is linked', async () => {
      const el = await mount(state({linkedPerson: null}))
      expect(asksUser()).toBe(0)
      expect(lists().length).toBe(5)
      expect(el.renderRoot.querySelector('.reserve')).toBeNull()
    })
    it.each([
      ['a linked person', async () => ({data: {person_handle: 'x'}})],
      ['a failure', async () => ({error: 'x'})],
      ['a throw', async () => Promise.reject(new Error('x'))],
      ['no data', async () => ({data: null})],
    ])('shows nothing and asks no list after %s', async (_, answer) => {
      apiGet = vi.fn(routes({'/api/users/-/': answer}))
      const el = await mount(state({linkedPerson: null}))
      expect(lists()).toHaveLength(0)
      expect(el.renderRoot.querySelector('section')).toBeNull()
      expect(el.renderRoot.querySelector('.reserve')).toBeNull()
    })
    it('asks even when the session cache has an answer', async () => {
      seeded({sub: 'unl', tree: 't'}, null)
      apiGet = vi.fn(routes({'/api/users/-/': async () => ({error: 'x'})}))
      const el = await mount(
        state({auth: {claims: {sub: 'unl', tree: 't'}}, linkedPerson: null})
      )
      expect(asksUser()).toBe(0)
      expect(el.renderRoot.querySelector('section')).toBeNull()
    })
    it('lets only a lead born by 1930 lead, as does the wider family', async () => {
      flags.wider = true
      await mount(state({linkedPerson: null}))
      expect(flags.allowedCalls.length).toBeGreaterThan(0)
      flags.allowedCalls.forEach(c => expect(c[2]).toEqual({bornBy: 1930}))
    })
    it('does not limit the lead of a linked reader', async () => {
      await mount()
      expect(flags.allowedCalls.length).toBeGreaterThan(0)
      flags.allowedCalls.forEach(c => expect(c[2]).toEqual({}))
    })
    it('stands 24px below the member Home', () => {
      const css = customElements
        .get('grampsjs-personal-home')
        .styles.map(x => x.cssText ?? '')
        .join('')
      expect(css).toMatch(
        /:host\(:not\(\[slot='welcome'\]\)\)\s*\{\s*margin-top:\s*24px/
      )
    })
  })

  describe('the tags', () => {
    const none = el => {
      expect(el.renderRoot.querySelector('section')).toBeNull()
      expect(el.renderRoot.querySelector('.reserve')).toBeNull()
    }
    it('shows nothing when two tags have the Home name', async () => {
      apiGet = vi.fn(
        routes({
          '/api/tags/': async () => ({
            data: [HOME, {...HOME, handle: 'th2'}, LEAD],
          }),
        })
      )
      none(await mount())
    })
    it('shows nothing when the tags request fails', async () => {
      apiGet = vi.fn(routes({'/api/tags/': async () => ({error: 'x'})}))
      none(await mount())
    })
    it('lets nobody lead when the lead tag is not one', async () => {
      seeded({sub: 'nolead', tree: 't'}, 'me')
      const key = 'grampsjs_personal_home_derived_2'
      const saved = JSON.parse(sessionStorage.getItem(key))
      sessionStorage.setItem(
        key,
        JSON.stringify({...saved, tags: {home: 'th', lead: null}})
      )
      const el = await mount(
        state({auth: {claims: {sub: 'nolead', tree: 't'}}})
      )
      expect(el.renderRoot.querySelector('.lead')).toBeNull()
      expect(el.renderRoot.querySelectorAll('.small').length).toBeGreaterThan(0)
    })
    it('asks the tags with the lists, and keeps the handles for a cache hit', async () => {
      await mount(state({auth: {claims: {sub: 'keep', tree: 't'}}}))
      expect(apiGet.mock.calls.map(c => c[0])).toContain(
        '/api/tags/?keys=handle,name'
      )
      const saved = JSON.parse(
        sessionStorage.getItem('grampsjs_personal_home_derived_2')
      )
      expect(saved.tags).toEqual({home: 'th', lead: 'tl'})
    })
    it('checks a cached item by the handle of the tag', async () => {
      seeded({sub: 'byhandle', tree: 't'}, 'me')
      apiGet = vi.fn(
        routes({
          '/api/events/?handles': async () => ({
            data: [
              {
                ...event,
                extended: {tags: [{name: 'Home page', handle: 'other'}]},
              },
            ],
          }),
        })
      )
      const el = await mount(
        state({auth: {claims: {sub: 'byhandle', tree: 't'}}})
      )
      expect(lists()).toHaveLength(0)
      expect(el.renderRoot.querySelector('.story')).toBeNull()
    })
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

// ---- robustness: the limit, a busy reader, pictures that fail ----

const rectOf = height => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function rect() {
      const h = this.classList?.contains('reserve') ? height : 0
      return {height: h, width: 300, top: 0, left: 0, right: 300, bottom: h}
    }
  )
}
const mountBusy = async (how = 'wheel', appState = state()) => {
  const el = document.createElement('grampsjs-personal-home')
  el.appState = appState
  document.body.append(el)
  if (how === 'scroll') {
    const box = document.createElement('div')
    document.body.append(box)
    Object.defineProperty(box, 'scrollTop', {value: 300})
    box.dispatchEvent(new Event('scroll'))
  } else {
    window.dispatchEvent(new Event(how))
  }
  await settle(el)
  return el
}
const imgOf = (el, selector) =>
  el.renderRoot.querySelector(selector).renderRoot.querySelector('img')

describe('the eight seconds', () => {
  it('count from the first sight, the wait for the link included, and never start again', async () => {
    const el = document.createElement('grampsjs-personal-home')
    el.appState = state({linkedPerson: undefined})
    document.body.append(el)
    await vi.advanceTimersByTimeAsync(8100)
    await el.updateComplete
    expect(el.renderRoot.querySelector('.reserve')).toBeNull()
    el.appState = state({auth: el.appState.auth, linkedPerson: {handle: 'me'}})
    await settle(el)
    expect(el.renderRoot.querySelector('section')).toBeNull()
    expect(lists()).toHaveLength(0)
    // leaving Home and coming back changes nothing
    const again = await mount(state({auth: el.appState.auth}))
    expect(again.renderRoot.querySelector('section')).toBeNull()
    expect(lists()).toHaveLength(0)
    // a new account starts anew, and so does a sign-out
    const other = await mount(
      state({auth: {claims: {sub: 'someone-else', tree: 't'}}})
    )
    expect(other.renderRoot.querySelector('section')).not.toBeNull()
    window.dispatchEvent(new Event('local-data:cleared'))
    const third = await mount(state({auth: el.appState.auth}))
    expect(third.renderRoot.querySelector('section')).not.toBeNull()
  })

  describe('start at the first visible moment', () => {
    let spy
    const show = () => {
      spy.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const hide = () => {
      spy.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    }
    beforeEach(() => {
      spy = vi.spyOn(document, 'visibilityState', 'get')
    })
    afterEach(() => spy.mockRestore())

    it('a page opened hidden for 20 s still loads and shows once visible', async () => {
      spy.mockReturnValue('hidden')
      const el = document.createElement('grampsjs-personal-home')
      el.appState = state()
      document.body.append(el)
      await vi.advanceTimersByTimeAsync(20000)
      expect(apiGet).not.toHaveBeenCalled()
      show()
      await settle(el)
      expect(el.renderRoot.querySelector('section')).not.toBeNull()
    })

    it('counts the wait for the link from the first visible moment', async () => {
      spy.mockReturnValue('hidden')
      const el = document.createElement('grampsjs-personal-home')
      el.appState = state({linkedPerson: undefined})
      document.body.append(el)
      await vi.advanceTimersByTimeAsync(20000)
      show()
      await vi.advanceTimersByTimeAsync(5000)
      el.appState = state({
        auth: el.appState.auth,
        linkedPerson: {handle: 'me'},
      })
      await settle(el)
      expect(el.renderRoot.querySelector('section')).not.toBeNull()
    })

    it('gives up eight seconds after being seen, for a link taking 9 s', async () => {
      spy.mockReturnValue('visible')
      const el = document.createElement('grampsjs-personal-home')
      el.appState = state({linkedPerson: undefined})
      document.body.append(el)
      await vi.advanceTimersByTimeAsync(9000)
      el.appState = state({
        auth: el.appState.auth,
        linkedPerson: {handle: 'me'},
      })
      await settle(el)
      expect(el.renderRoot.querySelector('section')).toBeNull()
      expect(lists()).toHaveLength(0)
    })

    it('does not pause or restart when hidden and shown again', async () => {
      spy.mockReturnValue('hidden')
      const el = document.createElement('grampsjs-personal-home')
      el.appState = state({linkedPerson: undefined})
      document.body.append(el)
      await vi.advanceTimersByTimeAsync(3000)
      show()
      await vi.advanceTimersByTimeAsync(2000)
      hide()
      await vi.advanceTimersByTimeAsync(3000)
      show()
      await vi.advanceTimersByTimeAsync(4100)
      // nine seconds after the first visible moment
      el.appState = state({
        auth: el.appState.auth,
        linkedPerson: {handle: 'me'},
      })
      await settle(el)
      expect(el.renderRoot.querySelector('section')).toBeNull()
      expect(lists()).toHaveLength(0)
    })

    it('leaves no timer after disconnect', async () => {
      spy.mockReturnValue('visible')
      const el = document.createElement('grampsjs-personal-home')
      el.appState = state({linkedPerson: undefined})
      document.body.append(el)
      await vi.advanceTimersByTimeAsync(100)
      el.remove()
      expect(vi.getTimerCount()).toBe(0)
      spy.mockReturnValue('hidden')
      const hiddenEl = document.createElement('grampsjs-personal-home')
      hiddenEl.appState = state({linkedPerson: undefined})
      document.body.append(hiddenEl)
      hiddenEl.remove()
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it('count the check for an unlinked reader too', async () => {
    apiGet = vi.fn(url =>
      url.startsWith('/api/users/-/') ? new Promise(() => {}) : routes()(url)
    )
    const el = await mount(state({linkedPerson: null}))
    await vi.advanceTimersByTimeAsync(8100)
    await el.updateComplete
    expect(el.renderRoot.querySelector('.reserve')).toBeNull()
    expect(el.hasAttribute('data-empty')).toBe(true)
  })
})

describe('no second deadline after the page is finished', () => {
  let spy
  const flip = async (el, state1) => {
    spy.mockReturnValue(state1)
    document.dispatchEvent(new Event('visibilitychange'))
    await el.updateComplete
  }
  const away = async el => {
    await flip(el, 'hidden')
    await flip(el, 'visible')
  }
  beforeEach(() => {
    spy = vi.spyOn(document, 'visibilityState', 'get')
    spy.mockReturnValue('visible')
  })
  afterEach(() => {
    spy.mockRestore()
    vi.restoreAllMocks()
  })

  it('leaves a shown page alone, and shows pictures again on a new element', async () => {
    const el = await mount()
    const before = el.renderRoot.innerHTML
    await away(el)
    expect(el._timer).toBeNull()
    await vi.advanceTimersByTimeAsync(20000)
    await el.updateComplete
    expect(el.renderRoot.innerHTML).toBe(before)
    const auth = el.appState.auth
    el.remove()
    const again = await mount(state({auth}))
    expect(again.renderRoot.querySelector('section')).not.toBeNull()
  })

  it('keeps the held lead and its height for a busy reader', async () => {
    rectOf(640)
    const el = await mountBusy()
    const held = () => el.renderRoot.querySelector('.held')
    expect(held().style.minHeight).toBe('640px')
    await away(el)
    expect(el._timer).toBeNull()
    await vi.advanceTimersByTimeAsync(20000)
    await el.updateComplete
    expect(held().style.minHeight).toBe('640px')
    expect(held().querySelector('button.more')).not.toBeNull()
  })

  it('starts no timer after delivery with nothing to show', async () => {
    apiGet = vi.fn(routes({'/api/tags/': () => ({data: []})}))
    const el = await mount()
    const before = el.renderRoot.innerHTML
    await away(el)
    expect(el._timer).toBeNull()
    await vi.advanceTimersByTimeAsync(20000)
    await el.updateComplete
    expect(el._gaveUp).toBe(false)
    expect(el.renderRoot.innerHTML).toBe(before)
  })

  it('loads again on db:changed and leaves no timer after delivery', async () => {
    const el = await mount()
    const calls = lists().length
    window.dispatchEvent(new Event('db:changed'))
    await settle(el)
    expect(lists().length).toBeGreaterThan(calls)
    expect(el._timer).toBeNull()
    expect(el.renderRoot.querySelector('section')).not.toBeNull()
    await vi.advanceTimersByTimeAsync(20000)
    expect(el._gaveUp).toBe(false)
  })
})

describe('a busy reader', () => {
  beforeEach(() => rectOf(640))
  afterEach(() => vi.restoreAllMocks())

  it.each(['wheel', 'keydown', 'touchstart', 'pointerdown', 'scroll'])(
    'gets only the lead in the reserved space after %s',
    async how => {
      const el = await mountBusy(how)
      const held = el.renderRoot.querySelector('.held')
      expect(held.style.minHeight).toBe('640px')
      expect(held.querySelector('.lead .name').textContent).toBe('Aster Finch')
      expect(
        held.querySelector('.lead a').getAttribute('aria-label')
      ).toContain('Aster Finch')
      expect(el.renderRoot.querySelector('.mosaic')).toBeNull()
      expect(el.renderRoot.querySelector('.story')).toBeNull()
      expect(held.querySelector('button.more').textContent.trim()).toBe(
        'See more pictures and stories'
      )
      expect(addSeen).not.toHaveBeenCalled()
    }
  )

  it('does not count a small scroll, and draws the full page for a calm reader', async () => {
    const el = document.createElement('grampsjs-personal-home')
    el.appState = state()
    document.body.append(el)
    const box = document.createElement('div')
    document.body.append(box)
    Object.defineProperty(box, 'scrollTop', {value: 8})
    box.dispatchEvent(new Event('scroll'))
    await settle(el)
    expect(el.renderRoot.querySelector('.held')).toBeNull()
    expect(el.renderRoot.querySelector('.mosaic')).not.toBeNull()
  })

  it('draws the rest below on the button, counts it then, and moves focus', async () => {
    const el = await mountBusy()
    el.renderRoot.querySelector('button.more').click()
    await settle(el)
    expect(el.renderRoot.querySelector('button.more')).toBeNull()
    expect(el.renderRoot.querySelectorAll('.rest .small')).toHaveLength(1)
    expect(el.renderRoot.querySelectorAll('.rest .story')).toHaveLength(1)
    expect(addSeen).toHaveBeenCalledOnce()
    expect(addSeen.mock.calls[0][1].stories).toEqual(['e1'])
    expect(el.renderRoot.activeElement?.closest('.rest')).not.toBeNull()
  })

  it('keeps the space with a heading and the button when there is no lead', async () => {
    flags.allowed = false
    const el = await mountBusy()
    const held = el.renderRoot.querySelector('.held')
    expect(held.style.minHeight).toBe('640px')
    expect(held.querySelector('h2')).not.toBeNull()
    expect(held.querySelector('button.more')).not.toBeNull()
    expect(held.querySelector('.frame')).toBeNull()
    expect(el.renderRoot.querySelector('.reserve')).toBeNull()
    held.querySelector('button.more').click()
    await settle(el)
    expect(el.renderRoot.querySelectorAll('.small').length).toBeGreaterThan(0)
  })

  it('leaves the space plain and quiet when nothing comes, or the time is over', async () => {
    const quiet = el => {
      const box = el.renderRoot.querySelector('.quiet')
      expect(box.style.height).toBe('640px')
      expect(box.attributes).toHaveLength(2) // class and style only
      expect(box.textContent.trim()).toBe('')
      expect([...box.children].map(({localName}) => localName)).toEqual([
        'slot',
      ])
      expect(el.renderRoot.querySelector('.reserve')).toBeNull()
      expect(el.renderRoot.querySelector('[aria-busy], [aria-live]')).toBeNull()
      expect(el.renderRoot.querySelector('.frame, .bar, .line, svg')).toBeNull()
      expect(el.hasAttribute('data-empty')).toBe(false)
    }
    apiGet = vi.fn(routes({'/api/tags/': () => ({data: []})}))
    quiet(await mountBusy())
    apiGet = vi.fn(() => new Promise(() => {}))
    const slow = await mountBusy()
    expect(slow.renderRoot.querySelector('.reserve')).not.toBeNull()
    await vi.advanceTimersByTimeAsync(8100)
    await slow.updateComplete
    quiet(slow)
    // a calm reader's space closes, with its margin
    window.dispatchEvent(new Event('local-data:cleared'))
    apiGet = vi.fn(routes({'/api/tags/': () => ({data: []})}))
    const calm = await mount()
    expect(calm.renderRoot.querySelector('.quiet, .reserve')).toBeNull()
    expect(calm.hasAttribute('data-empty')).toBe(true)
  })

  it('clamps a long name to the reserved space and keeps the full name for readers', async () => {
    const long = 'Aster Finch of the Very Long Name Indeed Aster Finch'
    apiGet = vi.fn(
      routes({
        '/api/people/?handles': () => ({
          data: [{...person('p1', long, true)}, person('p2', 'Reed', false)],
        }),
      })
    )
    // a second line of the name would not fit into the reserved 640 px
    const before = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'scrollHeight'
    )
    Object.defineProperty(Element.prototype, 'scrollHeight', {
      configurable: true,
      get() {
        const lines = Number(this.querySelector?.('.name')?.dataset.lines ?? 0)
        return lines >= 2 ? 700 : 600
      },
    })
    const el = await mountBusy()
    if (before) Object.defineProperty(Element.prototype, 'scrollHeight', before)
    else delete Element.prototype.scrollHeight
    const a = el.renderRoot.querySelector('.held .lead a')
    expect(a.getAttribute('aria-label')).toContain(long)
    expect(el.renderRoot.querySelector('.held .name').dataset.lines).toBe('1')
  })
})

describe('a picture that fails', () => {
  const settleAfter = async el => {
    await vi.advanceTimersByTimeAsync(1600)
    await settle(el)
  }

  it('gives way to the next lead in the same frame, with its own name and link', async () => {
    flags.twoLeads = true
    const el = await mount()
    expect(el.renderRoot.querySelector('.lead .name').textContent).toBe(
      'Aster Finch'
    )
    imgOf(el, '.lead grampsjs-img').dispatchEvent(new Event('error'))
    await settleAfter(el)
    expect(el.renderRoot.querySelectorAll('.lead')).toHaveLength(1)
    expect(el.renderRoot.querySelector('.lead .name').textContent).toBe(
      'Reed Finch'
    )
    expect(el.renderRoot.querySelector('.lead a').getAttribute('href')).toBe(
      '/person/I-p2'
    )
    expect(el.renderRoot.querySelector('.lead a').textContent).not.toContain(
      'Your father'
    )
  })

  it('drops the large place when no lead loads, and leaves a busy reader a quiet space', async () => {
    const el = await mount()
    imgOf(el, '.lead grampsjs-img').dispatchEvent(new Event('error'))
    await settleAfter(el)
    expect(el.renderRoot.querySelector('.lead')).toBeNull()
    expect(el.renderRoot.querySelector('.album').className).not.toContain(
      'has-lead'
    )
    rectOf(640)
    flags.wider = false
    window.dispatchEvent(new Event('local-data:cleared'))
    apiGet = vi.fn(
      routes({
        '/api/events/?handles': () => ({data: []}),
      })
    )
    const busy = await mountBusy('wheel', state({linkedPerson: {handle: 'me'}}))
    imgOf(busy, '.lead grampsjs-img').dispatchEvent(new Event('error'))
    await settleAfter(busy)
    expect(busy.renderRoot.querySelector('.held .frame')).toBeNull()
    vi.restoreAllMocks()
  })

  it('removes a small picture and a story face, with no broken symbol', async () => {
    const el = await mount()
    expect(el.renderRoot.querySelectorAll('.small')).toHaveLength(1)
    imgOf(el, '.small grampsjs-img').dispatchEvent(new Event('error'))
    // while it waits, the broken picture stays hidden
    expect(
      el.renderRoot
        .querySelector('.small grampsjs-img')
        .hasAttribute('data-wait')
    ).toBe(true)
    await settleAfter(el)
    expect(el.renderRoot.querySelectorAll('.small')).toHaveLength(0)
  })

  it('does not count a failed picture, and does not fail one that a token refresh helped', async () => {
    const el = await mount()
    imgOf(el, '.lead grampsjs-img').dispatchEvent(new Event('error'))
    window.dispatchEvent(new Event('token:refreshed'))
    await settle(el)
    // the retry loads
    imgOf(el, '.lead grampsjs-img').dispatchEvent(new Event('load'))
    imgOf(el, '.small grampsjs-img').dispatchEvent(new Event('error'))
    await settleAfter(el)
    expect(el.renderRoot.querySelector('.lead .name').textContent).toBe(
      'Aster Finch'
    )
    expect(el.renderRoot.querySelectorAll('.small')).toHaveLength(0)
    const counted = addSeen.mock.calls.flatMap(c => c[1].pictures ?? [])
    expect(counted).toEqual(['m1'])
  })

  it('fails a picture whose retry after a token refresh fails again', async () => {
    flags.twoLeads = true
    const el = await mount()
    imgOf(el, '.lead grampsjs-img').dispatchEvent(new Event('error'))
    window.dispatchEvent(new Event('token:refreshed'))
    await settle(el)
    imgOf(el, '.lead grampsjs-img').dispatchEvent(new Event('error'))
    await settle(el)
    expect(el.renderRoot.querySelector('.lead .name').textContent).toBe(
      'Reed Finch'
    )
  })
})

describe('sign-out writes nothing more to the seen memory', () => {
  it('drops a queued picture when local data is cleared', async () => {
    const el = await mount()
    el._countPicture('m1')
    addSeen.mockClear()
    window.dispatchEvent(new Event('local-data:cleared'))
    await vi.advanceTimersByTimeAsync(1000)
    const pictures = () => addSeen.mock.calls.flatMap(c => c[1].pictures ?? [])
    expect(pictures()).toEqual([])
  })

  it('writes nothing when the element is removed right after', async () => {
    const el = await mount()
    el._countPicture('m1')
    addSeen.mockClear()
    window.dispatchEvent(new Event('local-data:cleared'))
    el.remove()
    await vi.advanceTimersByTimeAsync(1000)
    expect(addSeen.mock.calls.flatMap(c => c[1].pictures ?? [])).toEqual([])
  })
})

describe('leaving Home', () => {
  it('ends every listener and timer', async () => {
    const added = []
    const removed = []
    const add = vi.spyOn(window, 'addEventListener')
    const rem = vi.spyOn(window, 'removeEventListener')
    const addDoc = vi.spyOn(document, 'addEventListener')
    const remDoc = vi.spyOn(document, 'removeEventListener')
    apiGet = vi.fn(() => new Promise(() => {}))
    const el = await mount()
    window.dispatchEvent(new Event('wheel'))
    el.remove()
    const key = (c, spy) => spy.mock.calls.map(x => x[0]).sort()
    added.push(...key(0, add), ...key(0, addDoc))
    removed.push(...key(0, rem), ...key(0, remDoc))
    const mine = ['scroll', 'wheel', 'keydown', 'touchstart', 'pointerdown']
    mine.forEach(name => {
      expect(added).toContain(name)
      expect(removed).toContain(name)
    })
    expect(vi.getTimerCount()).toBe(0)
    vi.restoreAllMocks()
  })
})

describe('Home navigation', () => {
  const newsUrl = '/api/news/?page=1&pagesize=100'
  const openDashboard = async (active = true) => {
    const dash = document.createElement('grampsjs-view-dashboard')
    dash.active = active
    dash.appState = state()
    document.body.append(dash)
    await settle(dash)
    return dash
  }
  const activate = async (dash, active) => {
    dash.active = active
    await settle(dash)
  }
  const home = dash => dash.renderRoot.querySelector('grampsjs-personal-home')

  it.each([false, true])(
    'checks news once and keeps Home panels on return (startup visibility event: %s)',
    async startupEvent => {
      const read = routes({[newsUrl]: async () => ({data: [], etag: '"same"'})})
      apiGet = vi.fn((url, options) =>
        url === newsUrl && options?.etag ? {notModified: true} : read(url)
      )
      const dash = await openDashboard(!startupEvent)
      if (startupEvent) {
        window.dispatchEvent(new Event('photos:visibility'))
        await activate(dash, true)
      }
      const oldHome = home(dash)
      expect(oldHome.renderRoot.textContent).toContain('Aster Finch')
      await activate(dash, false)
      expect(home(dash)).toBe(oldHome)
      apiGet.mockClear()

      await activate(dash, true)
      expect(apiGet.mock.calls).toEqual([
        [newsUrl, {background: true, etag: '"same"'}],
      ])
      expect(home(dash)).toBe(oldHome)
    }
  )

  it.each(['offline', 'server error', 'reading break'])(
    'keeps mounted Home panels when the news check fails with %s',
    async failure => {
      const read = routes({[newsUrl]: async () => ({data: [], etag: '"same"'})})
      apiGet = vi.fn(async (url, options) => {
        if (url === newsUrl && options?.etag) {
          if (failure === 'offline') throw new TypeError('Network error')
          return {error: failure}
        }
        return read(url)
      })
      const dash = await openDashboard()
      const oldHome = home(dash)
      await activate(dash, false)
      apiGet.mockClear()
      await activate(dash, true)
      expect(home(dash)).toBe(oldHome)
      expect(apiGet.mock.calls.map(([url]) => url)).toEqual([newsUrl])
      expect(home(dash).renderRoot.textContent).toContain('Aster Finch')
    }
  )

  it('rebuilds Home before displaying it after a role change', async () => {
    const read = routes({[newsUrl]: async () => ({data: [], etag: '"same"'})})
    apiGet = vi.fn((url, options) =>
      url === newsUrl && options?.etag ? {notModified: true} : read(url)
    )
    const dash = await openDashboard()
    const oldHome = home(dash)
    await activate(dash, false)
    apiGet.mockClear()
    const {permissions} = dash.appState
    dash.appState = {
      ...dash.appState,
      permissions: {...permissions, canEdit: !permissions.canEdit},
    }
    dash.active = true
    await dash.updateComplete
    expect(oldHome.isConnected).toBe(false)
    await settle(dash)
    expect(apiGet.mock.calls.filter(([url]) => url === newsUrl)).toEqual([
      [newsUrl, {background: true}],
    ])
  })

  it.each([true, false])(
    'reloads Home when the tree changed off Home (local notice: %s)',
    async local => {
      let hidden = false
      apiGet = vi.fn(
        routes({
          [newsUrl]: async () => ({data: [], etag: hidden ? '"new"' : '"old"'}),
          '/api/people/?handles': async () => ({
            data: hidden
              ? [person('p2', 'Reed', false)]
              : [person('p1', 'Aster', true), person('p2', 'Reed', false)],
          }),
        })
      )
      const dash = await openDashboard()
      const oldHome = home(dash)
      expect(home(dash).renderRoot.textContent).toContain('Aster Finch')
      await activate(dash, false)
      apiGet.mockClear()
      hidden = true
      if (local) window.dispatchEvent(new Event('db:changed'))
      await settle(dash)
      expect(apiGet).not.toHaveBeenCalled()

      dash.active = true
      await dash.updateComplete
      if (!local) expect(home(dash)).toBe(oldHome)
      await settle(dash)
      expect(home(dash)).not.toBe(oldHome)
      expect(home(dash).renderRoot.textContent).not.toContain('Aster Finch')
      expect(apiGet.mock.calls.filter(([url]) => url === newsUrl)).toHaveLength(
        1
      )
    }
  )
})
