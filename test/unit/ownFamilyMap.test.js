import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import {saveMapGroup} from '../../src/api.js'
import {GrampsjsViewMap} from '../../src/views/GrampsjsViewMap.js'
import {GrampsjsViewPeople} from '../../src/views/GrampsjsViewPeople.js'
import {
  EVERYONE,
  MY_FAMILY,
  ownFamilyPreferenceKey,
  readOwnFamilyChoice,
  rememberOwnFamilyChoice,
} from '../../src/ownFamily.js'
import {reply} from './companionFixtures.js'

vi.mock('../../src/components/GrampsjsMap.js', () => ({}))

const me = {handle: 'rowan', gramps_id: 'I/my family#1'}
const parent = {handle: 'wren', gramps_id: 'I2'}
const outsider = {handle: 'ash', gramps_id: 'I3'}
const member = (sub = 'rowan') => ({
  getValidAccessToken: async () => 'fixture',
  claims: {sub, tree: 'invented', permissions: ['ViewPrivate']},
  session: {},
})
const date = year => ({
  calendar: 0,
  modifier: 0,
  dateval: [1, 1, year, false],
  sortval: year,
})
const place = (handle, lat) => ({handle, name: handle, lat, long: -94})
const places = [
  place('Finch Hollow', 44),
  place('Wren Ford', 45),
  place('Tern Harbor', 46),
]
const events = [
  {handle: 'birth', place: places[0].handle, type: 'Birth', date: date(1900)},
  {handle: 'tale', place: places[1].handle, type: 'Story', date: date(1925)},
  {handle: 'outside', place: places[2].handle, type: 'Birth', date: date(1950)},
  {
    handle: 'outside-tale',
    place: places[2].handle,
    type: 'Story',
    date: date(1975),
  },
]
const people = [
  {...me, event_ref_list: [{ref: 'birth'}], parent_family_list: ['finches']},
  {...parent, event_ref_list: [{ref: 'tale'}], family_list: ['finches']},
  {...outsider, event_ref_list: [{ref: 'outside'}, {ref: 'outside-tale'}]},
]
const families = [
  {
    handle: 'finches',
    father_handle: parent.handle,
    mother_handle: '',
    child_ref_list: [{ref: me.handle}],
    event_ref_list: [],
  },
]
const coordinates = '/api/places/coordinates/'
const peopleUrl =
  '/api/people/?keys=handle,event_ref_list,family_list,parent_family_list'
const familiesUrl =
  '/api/families/?keys=handle,father_handle,mother_handle,child_ref_list,event_ref_list'
const eventsUrl = '/api/events/?keys=date,handle,place,type'
const tagUrl = '/api/events/?handles=tale&extend=tag_list&keys=handle,extended'
const mediaUrl =
  '/api/media/?rules=%7B%22rules%22%3A%5B%7B%22name%22%3A%22HasAttribute%22%2C%22values%22%3A%5B%22map%3Abounds%22%2C%22*%22%5D%2C%22regex%22%3Atrue%7D%5D%7D'
const apiUrls = [coordinates, peopleUrl, familiesUrl, eventsUrl, tagUrl]
const tour = {
  key: 'river',
  title: 'River tour',
  stops: [
    {name: 'First stop', place: places[0].handle},
    {name: 'Second stop', place: places[2].handle},
  ],
}
const payload = data => ({data, total_count: String(data.length)})
const urlFor = url => new URL(url, 'https://fixture.invalid')
const scopeFor = url => urlFor(url).searchParams.get('own_family')
const scoped = url =>
  `${url}${url.includes('?') ? '&' : '?'}own_family=${encodeURIComponent(
    me.gramps_id
  )}`

function respond(url) {
  const own = scopeFor(url)
  if (own && own !== me.gramps_id) return payload([])
  if (url.startsWith(coordinates))
    return payload(own ? places.slice(0, 2) : places)
  if (url.startsWith(peopleUrl))
    return payload(own ? people.slice(0, 2) : people)
  if (url.startsWith(familiesUrl)) return payload(families)
  if (url.startsWith(eventsUrl))
    return payload(own ? events.slice(0, 2) : events)
  if (url.startsWith('/api/events/?handles=')) {
    return payload(
      urlFor(url)
        .searchParams.get('handles')
        .split(',')
        .map(handle => ({handle, extended: {tags: [{name: 'Map highlight'}]}}))
    )
  }
  if (url === mediaUrl) return payload([])
  if (url.startsWith('/api/search/')) return payload([])
  if (url.startsWith('/api/places/')) return {data: {extended: {media: []}}}
  if (url.startsWith('/api/people/ash'))
    return {
      data: {
        ...outsider,
        profile: {
          name_given: 'Ash',
          events: [{type: 'Birth', date: '1950-01-01'}],
        },
        extended: {events: [events[2]]},
        event_ref_list: [{ref: events[2].handle}],
      },
    }
  throw new Error(`Unexpected fixture URL ${url}`)
}

function open(state = {}) {
  const apiGet = state.apiGet ?? vi.fn(async url => respond(url))
  const view = new GrampsjsViewMap()
  view.appState = {
    auth: member(),
    apiGet,
    linkedPerson: me,
    permissions: {canViewPrivate: true},
    i18n: {lang: 'en', strings: {}},
    ...state,
  }
  view.active = true
  document.body.append(view)
  return {view, apiGet}
}

const buttons = view => [
  ...(scopeRoot(view)?.querySelectorAll('.family-buttons button') ?? []),
]
const scopeRoot = view =>
  view.renderRoot.querySelector('grampsjs-own-family-scope')?.renderRoot
const pins = view => view._placesForMap.map(item => item.handle)
const urls = apiGet => apiGet.mock.calls.map(([url]) => url)
const ready = async view => {
  await view.updateComplete
  await vi.waitFor(() => expect(view._mapLoading).toBe(false))
  await view.updateComplete
  await view.renderRoot.querySelector('grampsjs-own-family-scope')
    ?.updateComplete
}
const deferred = () => {
  let finish
  const promise = new Promise(resolve => {
    finish = resolve
  })
  return {promise, finish}
}

describe('the Map family scope', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    history.replaceState({}, '', '/map')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({tours: [tour]}))
    )
  })
  afterEach(() => {
    document.body.replaceChildren()
    vi.unstubAllGlobals()
  })

  it('waits for the link, reads exactly the scoped projections and shares the same controls as People', async () => {
    const {view, apiGet} = open({linkedPerson: undefined})
    await view.updateComplete
    expect(urls(apiGet)).toEqual([mediaUrl])
    expect(buttons(view)[0].disabled).toBe(true)
    expect(scopeRoot(view).textContent).toContain('Loading…')

    view.appState = {...view.appState, linkedPerson: me}
    await ready(view)
    expect(urls(apiGet)).toEqual([mediaUrl, ...apiUrls.map(scoped)])
    expect(fetch).not.toHaveBeenCalled()
    expect(buttons(view).map(button => button.textContent.trim())).toEqual([
      'My family',
      'Everyone',
    ])
    expect(buttons(view)[0].getAttribute('aria-pressed')).toBe('true')
    expect(scopeRoot(view).textContent).toContain(
      'Showing your own family (2 people).'
    )
    expect(pins(view)).toEqual([places[0].handle])
    expect(view._storiesForMap.map(({handle}) => handle)).toEqual([
      places[1].handle,
    ])

    buttons(view)[1].click()
    await ready(view)
    expect(pins(view)).toContain(places[2].handle)
    expect(urls(apiGet).slice(-5)).toEqual([
      ...apiUrls.slice(0, 4),
      '/api/events/?handles=tale,outside-tale&extend=tag_list&keys=handle,extended',
    ])
    const peopleView = new GrampsjsViewPeople()
    peopleView.appState = {...view.appState, apiGet: async () => payload([])}
    peopleView.active = true
    document.body.append(peopleView)
    await peopleView.updateComplete
    expect(buttons(peopleView)[1].getAttribute('aria-pressed')).toBe('true')
    buttons(peopleView)[0].click()
    view.active = false
    await view.updateComplete
    view.active = true
    await view.updateComplete
    await ready(view)
    expect(buttons(view)[0].getAttribute('aria-pressed')).toBe('true')
    expect(urls(apiGet).at(-1)).toBe(scoped(tagUrl))
  })

  it('leaves Everyone usable and links to the identity picker for an unlinked account', async () => {
    const {view, apiGet} = open({linkedPerson: null})
    await ready(view)
    expect(buttons(view)[0].disabled).toBe(true)
    expect(buttons(view)[1].getAttribute('aria-pressed')).toBe('true')
    expect(
      scopeRoot(view).querySelector('[href="/identity"]').textContent.trim()
    ).toBe('Choose a person')
    expect(urls(apiGet).every(url => scopeFor(url) === null)).toBe(true)
  })

  it.each([
    {sub: 'guest', permissions: []},
    {permissions: ['ViewPrivate']},
    {sub: 'visitor', permissions: ['ViewPrivate'], limited_scope: true},
  ])(
    'never shows the controls or sends an anchor with claims %j',
    async claims => {
      const {view, apiGet} = open({auth: {...member(), claims}})
      await ready(view)
      expect(buttons(view)).toHaveLength(0)
      const olderFilter = view.renderRoot.querySelector(
        'grampsjs-map-family-filter'
      )
      expect(olderFilter.renderRoot.textContent).not.toMatch(
        /My family|Everyone/
      )
      expect(urls(apiGet).every(url => scopeFor(url) === null)).toBe(true)
      expect(fetch).not.toHaveBeenCalled()
    }
  )

  it.each(apiUrls)(
    'clears pins on failure of %s and retries the same scope',
    async failed => {
      const apiGet = vi.fn(async url =>
        url === scoped(failed) ? {error: 'Offline'} : respond(url)
      )
      const {view} = open({apiGet})
      await ready(view)
      expect(pins(view)).toEqual([])
      expect(view._storiesForMap).toEqual([])
      expect(scopeRoot(view).querySelector('[role=alert]').textContent).toBe(
        'Could not load your family.'
      )
      expect(buttons(view)[0].getAttribute('aria-pressed')).toBe('true')
      apiGet.mockImplementation(async url => respond(url))
      const retry = scopeRoot(view).querySelector('md-text-button')
      expect(retry.textContent.trim()).toBe('Try again')
      retry.click()
      await ready(view)
      expect(pins(view)).toEqual([places[0].handle])
      expect(urls(apiGet).filter(url => url === scoped(failed))).toHaveLength(2)
    }
  )

  it('does not accept a truncated scoped response or missing story tags', async () => {
    const apiGet = vi.fn(async url => {
      if (url.startsWith(scoped(peopleUrl))) {
        return url.includes('page=2')
          ? payload([])
          : {data: people.slice(0, 1), total_count: '2'}
      }
      return respond(url)
    })
    const {view} = open({apiGet})
    await ready(view)
    expect(view._mapFailure).toBe(true)
    expect(urls(apiGet)).toContain(`${scoped(peopleUrl)}&page=2&pagesize=1`)
    apiGet.mockImplementation(async url =>
      url === scoped(tagUrl) ? payload([]) : respond(url)
    )
    scopeRoot(view).querySelector('md-text-button').click()
    await ready(view)
    expect(view._mapFailure).toBe(true)
    expect(pins(view)).toEqual([])
  })

  it('shows a plain empty-family message with Everyone available', async () => {
    const {view} = open({linkedPerson: {...me, gramps_id: 'I-hidden'}})
    await ready(view)
    expect(scopeRoot(view).textContent).toContain(
      'Your family has no places on the map yet.'
    )
    expect(pins(view)).toEqual([])
    buttons(view)[1].click()
    await ready(view)
    expect(pins(view)).toContain(places[2].handle)
  })

  it('keeps years, types, layers, viewport rules and the search while switching', async () => {
    const {view, apiGet} = open()
    await ready(view)
    view._mapStyle = 'ohm'
    view._overlayOpacity = {shared: 0.3}
    view._year = 1900
    view._handleFilterChange({
      detail: {timeFilter: true, yearSpan: 25, eventTypes: ['Birth']},
    })
    view._valueSearch = 'Finch'
    view._handleSearchInput({detail: {value: 'Finch'}})
    expect(urls(apiGet).some(url => url.startsWith('/api/search/'))).toBe(false)
    buttons(view)[1].click()
    await ready(view)
    expect([
      view._year,
      view._yearSpan,
      view._timeFilter,
      view._mapStyle,
      view._valueSearch,
    ]).toEqual([1900, 25, true, 'ohm', 'Finch'])
    expect(view._eventTypes).toEqual(['Birth'])
    expect(view._overlayOpacity).toEqual({shared: 0.3})
    expect(view._keepViewport).toBe(true)
    expect(urls(apiGet).filter(url => url === mediaUrl)).toHaveLength(1)
    expect(
      urls(apiGet).some(url => url.startsWith('/api/search/?query=Finch'))
    ).toBe(true)
    expect(pins(view)).toEqual([places[0].handle])
  })

  it('empties pins immediately, ignores a late whole-tree success and rejects a late family failure', async () => {
    const world = deferred()
    const family = deferred()
    let lastFamily = false
    const apiGet = vi.fn(async url =>
      url === coordinates
        ? world.promise
        : lastFamily && url === scoped(tagUrl)
        ? family.promise
        : respond(url)
    )
    const {view} = open({apiGet})
    await ready(view)
    buttons(view)[1].click()
    expect(pins(view)).toEqual([])
    await view.updateComplete
    expect(scopeRoot(view).textContent).toContain('Loading…')
    buttons(view)[0].click()
    await ready(view)
    world.finish(payload(places))
    await Promise.resolve()
    expect(pins(view)).toEqual([places[0].handle])

    lastFamily = true
    view.handleUpdateStaleData()
    await vi.waitFor(() =>
      expect(urls(apiGet).filter(url => url === scoped(tagUrl))).toHaveLength(3)
    )
    buttons(view)[1].click()
    await ready(view)
    family.finish({error: 'Late failure'})
    await Promise.resolve()
    expect(view._mapFailure).toBe(false)
    expect(pins(view)).toContain(places[2].handle)
  })

  it('loads the newly chosen scope once on Back after an Undo invalidates the map', async () => {
    const {view, apiGet} = open()
    await ready(view)
    view.active = false
    await view.updateComplete

    const peopleView = new GrampsjsViewPeople()
    peopleView.appState = {
      ...view.appState,
      apiGet: async () => payload([]),
    }
    peopleView.active = true
    document.body.append(peopleView)
    await peopleView.updateComplete
    await peopleView.renderRoot.querySelector('grampsjs-own-family-scope')
      .updateComplete
    buttons(peopleView)[1].click()
    peopleView.active = false
    await peopleView.updateComplete

    // A successful history Undo emits this invalidation while Map is inactive.
    window.dispatchEvent(new Event('db:changed'))
    view.appState = {...view.appState, i18n: {lang: 'fr', strings: {}}}
    apiGet.mockClear()
    view.active = true
    await ready(view)
    expect(pins(view)).toContain(places[2].handle)
    for (const url of apiUrls.slice(0, 4)) {
      expect(urls(apiGet).filter(call => call === url)).toHaveLength(1)
    }
    expect(urls(apiGet).every(url => scopeFor(url) === null)).toBe(true)
  })

  it.each([MY_FAMILY, EVERYONE])(
    'reads the new relative and place once when returning to %s as the save completes',
    async scope => {
      const added = place('Lark Grove', 47)
      const relative = {handle: 'lark', event_ref_list: [{ref: 'lark-birth'}]}
      const event = {
        handle: 'lark-birth',
        type: 'Birth',
        place: added.handle,
        date: date(1980),
      }
      let saved = false
      const apiGet = vi.fn(async url => {
        const result = respond(url)
        if (!saved) return result
        if (url.startsWith(coordinates)) return payload([...result.data, added])
        if (url.startsWith(peopleUrl))
          return payload([...result.data, relative])
        if (url.startsWith(eventsUrl)) return payload([...result.data, event])
        return result
      })
      const {view} = open({apiGet})
      const key = ownFamilyPreferenceKey(view.appState)
      rememberOwnFamilyChoice(key, scope === MY_FAMILY ? EVERYONE : MY_FAMILY)
      await ready(view)
      view.active = false
      await view.updateComplete
      rememberOwnFamilyChoice(key, scope)
      apiGet.mockClear()
      saved = true
      view.active = true
      window.dispatchEvent(new Event('db:changed'))
      await ready(view)
      const expected = scope === MY_FAMILY ? me.gramps_id : null
      for (const url of apiUrls.slice(0, 4)) {
        expect(
          urls(apiGet)
            .filter(call => call.startsWith(url))
            .map(scopeFor)
        ).toEqual([expected])
      }
      expect(pins(view)).toContain(added.handle)
      expect(view._links.people.has(relative.handle)).toBe(true)
    }
  )

  it('restores the Everyone pins on return after clearing a temporary person selection', async () => {
    const auth = member()
    rememberOwnFamilyChoice(ownFamilyPreferenceKey({auth}), EVERYONE)
    const {view, apiGet} = open({auth})
    await ready(view)
    const allPins = pins(view)
    view._handlePersonSelected(outsider)
    await vi.waitFor(() => expect(pins(view)).toEqual([places[2].handle]))

    view.active = false
    await view.updateComplete
    apiGet.mockClear()
    view.active = true
    await view.updateComplete

    expect(view._personSelection).toBeNull()
    expect(pins(view)).toEqual(allPins)
    expect(urls(apiGet)).not.toContain(coordinates)
  })

  it('applies a saved parent filter when the account link arrives after the Everyone pins', async () => {
    const auth = member()
    rememberOwnFamilyChoice(ownFamilyPreferenceKey({auth}), EVERYONE)
    saveMapGroup({kind: 'father'})
    const {view, apiGet} = open({auth, linkedPerson: undefined})
    await ready(view)
    expect(pins(view)).toContain(places[2].handle)

    apiGet.mockClear()
    view.appState = {...view.appState, linkedPerson: me}
    await view.updateComplete

    expect(view._activeGroup.kind).toBe('father')
    expect(pins(view)).not.toContain(places[2].handle)
    expect(urls(apiGet)).not.toContain(coordinates)
  })

  it('opens the new place created from a building while the family map refreshes', async () => {
    const {view} = open()
    await ready(view)
    view._handleWikidataClicked({detail: {qid: 'Q1', label: 'Finch Mill'}})
    window.dispatchEvent(new Event('db:changed'))
    view._handleWikidataPlaceSelected({
      detail: {handle: 'finch-mill', name: 'Finch Mill'},
    })
    await ready(view)

    expect(view._familyScope).toBe(EVERYONE)
    expect(view._selection).toMatchObject({type: 'place', handle: 'finch-mill'})
    expect(view.renderRoot.querySelector('grampsjs-place-box').handle).toBe(
      'finch-mill'
    )
  })

  it('refreshes the map files for a selected place without coordinates after an edit', async () => {
    const {view, apiGet} = open()
    await ready(view)
    view._handlePlaceSelected(
      {handle: 'reed-barn', profile: {name: 'Reed Barn'}},
      {outside: true, flyTo: false}
    )
    await ready(view)
    const vectorUrl = '/api/places/reed-barn?extend=media_list'
    expect(urls(apiGet)).toContain(vectorUrl)
    apiGet.mockClear()

    window.dispatchEvent(new Event('db:changed'))
    await ready(view)

    expect(urls(apiGet)).toContain(vectorUrl)
    expect(view._selection).toMatchObject({type: 'place', handle: 'reed-barn'})
  })

  it('never opens a full place or search response from outside the scope until explicitly requested', async () => {
    const {view, apiGet} = open()
    await ready(view)
    view._handleMapMarkerClicked({detail: {handle: places[0].handle}})
    await view.updateComplete
    expect(view.renderRoot.querySelector('grampsjs-place-box')).toBeNull()
    expect(view.renderRoot.querySelector('.place-list').textContent).toContain(
      'Birth'
    )
    expect(urls(apiGet).some(url => url.includes('backlinks'))).toBe(false)
    view._handleSearchClear()
    await view.updateComplete
    view._handleExternalPlaceSelected({
      detail: {handle: places[2].handle, profile: places[2]},
    })
    await ready(view)
    expect(view._familyScope).toBe('everyone')
    expect(urls(apiGet)).toContain(coordinates)
    expect(view._scopeNotice).toContain('Showing everyone')
    expect(
      readOwnFamilyChoice(ownFamilyPreferenceKey(view.appState))
    ).toBeNull()
  })

  it('runs the legacy parent-side and person filters only on a visibly widened map', async () => {
    const {view, apiGet} = open()
    await ready(view)
    const filter = view.renderRoot.querySelector('grampsjs-map-family-filter')
    expect(filter.renderRoot.textContent).not.toContain('My family')
    const father = [...filter.renderRoot.querySelectorAll('button')].find(
      button => button.textContent.includes("Father's side")
    )
    expect(father).toBeDefined()
    father.click()
    await ready(view)
    expect(view._activeGroup).toMatchObject({
      kind: 'father',
      person: parent.handle,
    })
    expect(view._scopeNotice).toContain('Showing everyone')
    expect(urls(apiGet)).toContain(peopleUrl)
    buttons(view)[0].click()
    await ready(view)
    view._handlePersonSelected(outsider)
    await ready(view)
    await vi.waitFor(() =>
      expect(view._personFilter?.eventHandles?.has('outside')).toBe(true)
    )
    expect(view._scopeNotice).toContain('Showing everyone')
    expect(readOwnFamilyChoice(ownFamilyPreferenceKey(view.appState))).toBe(
      MY_FAMILY
    )
  })

  it('opens the Stories link with everyone, and restores the family when Stories is turned off', async () => {
    history.replaceState({}, '', '/map?stories')
    const {view, apiGet} = open()
    await ready(view)
    expect(view._scopeNotice).toContain('Showing everyone')
    expect(view._storiesForMap.map(({handle}) => handle)).toContain(
      places[2].handle
    )
    expect(urls(apiGet).every(url => scopeFor(url) === null)).toBe(true)
    view._handleStoriesToggle()
    await ready(view)
    expect(view._familyScope).toBe(MY_FAMILY)
    expect(pins(view)).toEqual([places[0].handle])
  })

  it('uses all stops of a linked tour and restores the same remembered family on close', async () => {
    history.replaceState({}, '', '/map?tour=river&stop=0')
    const {view, apiGet} = open()
    await ready(view)
    await vi.waitFor(() =>
      expect(view._tourStops.map(({name}) => name)).toEqual([
        'First stop',
        'Second stop',
      ])
    )
    expect(view._familyScope).toBe('everyone')
    expect(urls(apiGet).every(url => scopeFor(url) === null)).toBe(true)
    expect(pins(view)).toEqual([])
    await view._leaveTours()
    await ready(view)
    expect(view._familyScope).toBe(MY_FAMILY)
    expect(pins(view)).toEqual([places[0].handle])
    expect(
      readOwnFamilyChoice(ownFamilyPreferenceKey(view.appState))
    ).toBeNull()
  })

  it('drops late data when the account changes and avoids loading the dashboard home person', async () => {
    const previous = deferred()
    const apiGet = vi.fn(async url =>
      url === scoped(tagUrl) ? previous.promise : respond(url)
    )
    const {view} = open({apiGet})
    await vi.waitFor(() => expect(urls(apiGet)).toContain(scoped(tagUrl)))
    view.appState = {...view.appState, auth: member('ash'), linkedPerson: null}
    await ready(view)
    previous.finish(payload([{handle: 'tale', extended: {tags: []}}]))
    await Promise.resolve()
    expect(pins(view)).toContain(places[2].handle)
    const app = {
      appState: {
        ...view.appState,
        path: {page: 'map'},
        settings: {homePerson: outsider.gramps_id},
      },
    }
    GrampsJs.prototype._loadHomePersonInfo.call(app)
    expect(app._homePersonLoadDeferred).toBe(true)
    expect(urls(apiGet).every(url => !url.includes('gramps_id='))).toBe(true)
  })
})
