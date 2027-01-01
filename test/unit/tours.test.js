import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {TourHistory, tourSteps} from '../../src/tourHistory.js'
import {
  forgetTours,
  getTourPlace,
  groupStops,
  placeTours,
  saveTourPlace,
  tourBounds,
} from '../../src/tours.js'
import '../../src/views/GrampsjsViewMap.js'
import '../../src/components/GrampsjsMapTours.js'
import '../../src/components/GrampsjsMapTourLayer.js'
import {appState, mount, reply} from './companionFixtures.js'

vi.mock('../../src/components/GrampsjsMap.js', () => ({}))

const stop = (handle, place, rest = {}) => ({
  type: 'event',
  handle,
  gramps_id: handle.toUpperCase(),
  place,
  name: `Name of ${handle}`,
  line: `Line of ${handle}`,
  sure: 'documented',
  ...rest,
})
const KITES = {
  key: 'kites',
  title: 'The kite road',
  summary: 'Three stops by the sea.',
  note: 'The mill is private land.',
  stops: [
    stop('kite', 'larkmoor', {years: '1923', basis: 'A letter of 1923.'}),
    stop('mill', 'mill', {type: 'place', sure: 'estimated'}),
    stop('bell', 'larkmoor', {sure: 'likely'}),
  ],
}
const SHORT = {
  key: 'short',
  title: '<img src=x onerror=alert(1)>',
  summary: 'One stop.',
  stops: [stop('well', 'mill', {sure: 'tree'})],
}
const places = [
  {handle: 'larkmoor', name: 'Larkmoor', lat: '44', long: '-94'},
  {handle: 'mill', name: 'Mill', lat: '45', long: '-93'},
  {handle: 'nowhere', name: 'Nowhere', lat: null, long: null},
]

let tours
beforeEach(() => {
  tours = [KITES, SHORT]
  // Tour tests do not need the map search field's deferred focus retry.
  vi.spyOn(
    customElements.get('grampsjs-map-searchbox').prototype,
    'focus'
  ).mockImplementation(() => {})
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => reply({tours}))
  )
})
afterEach(() => {
  sessionStorage.clear()
  localStorage.removeItem('grampsjs_map_viewport')
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function openMap(state = {}) {
  const apiGet = vi.fn(async url =>
    url.startsWith('/api/places/coordinates/') ? {data: places} : {data: []}
  )
  const view = mount('grampsjs-view-map', {
    active: true,
    // no person of the tree belongs to this account
    appState: {
      ...appState,
      apiGet,
      linkedPerson: null,
      auth: {
        ...appState.auth,
        claims: {sub: 'reed', permissions: ['ViewPrivate']},
      },
      ...state,
    },
  })
  await vi.waitFor(() => expect(view._dataPlaces.length).toBe(3))
  await new Promise(resolve => setTimeout(resolve, 10))
  await view.updateComplete
  return view
}
const button = view =>
  view.renderRoot
    .querySelector('grampsjs-map-family-filter')
    ?.renderRoot.querySelector('button.tours') ?? null
const panel = view => view.renderRoot.querySelector('grampsjs-map-tours')
const text = element => element.textContent.replace(/\s+/g, ' ').trim()
async function press(view, selector, n = 0) {
  panel(view).renderRoot.querySelectorAll(selector)[n].click()
  await view.updateComplete
  await panel(view)?.updateComplete
}

describe('the tours on the map', () => {
  it('plays a tour from start to end', async () => {
    const view = await openMap()
    button(view).click()
    await view.updateComplete
    await panel(view).updateComplete
    const root = panel(view).renderRoot
    const cards = [...root.querySelectorAll('button.tour')].map(text)
    expect(cards[0]).toBe('The kite road Three stops by the sea. 3 stops')
    expect(cards[1]).toContain('1 stop')
    // a title is only ever text
    expect(cards[1]).toContain('<img src=x onerror=alert(1)>')
    expect(root.querySelector('img')).toBeNull()

    await press(view, 'button.tour')
    expect(text(root.querySelector('.note'))).toBe('The mill is private land.')
    expect(root.querySelectorAll('button.jump').length).toBe(3)
    expect(root.activeElement).toBe(root.querySelector('h2'))

    await press(view, '.next')
    expect(text(root.querySelector('h2'))).toBe('Name of kite')
    expect(text(root.querySelector('.sure'))).toBe(
      'How sure: Documented. A letter of 1923.'
    )
    expect(text(root.querySelector('[role=status]'))).toBe(
      'Stop 1 of 3. Name of kite. Line of kite'
    )
    expect(view._tourStops.length).toBe(3)
    await press(view, '.next')
    // a stop that is only a place has no story, but a page
    expect(text(root.querySelector('.sure'))).toContain(
      'Estimated. The exact spot is not known.'
    )
    expect(root.querySelector('.more').getAttribute('href')).toBe('/place/MILL')
    await press(view, '.back')
    expect(text(root.querySelector('h2'))).toBe('Name of kite')
    await press(view, '.next')
    await press(view, '.next')
    expect(text(root.querySelector('.next'))).toBe('Finish')
    await press(view, '.next')
    expect(root.querySelectorAll('button.tour').length).toBe(2)

    await press(view, '.close')
    await view.updateComplete
    expect(panel(view)).toBeNull()
    expect(button(view)).not.toBeNull()
  })

  it('opens the story of a stop, and folds it at the next one', async () => {
    sessionStorage.setItem('grampsjs_map_tour', '{"key":"kites","index":0}')
    const view = await openMap()
    const root = panel(view).renderRoot
    expect(root.querySelector('grampsjs-map-story')).toBeNull()
    await press(view, '.more')
    expect(root.querySelector('grampsjs-map-story').handle).toBe('kite')
    expect(root.activeElement).toBe(root.querySelector('.story'))
    await press(view, '.fold')
    expect(root.querySelector('grampsjs-map-story')).toBeNull()
    expect(view._tourPlace).toEqual({key: 'kites', index: 0})
    await vi.waitFor(() =>
      expect(root.activeElement).toBe(root.querySelector('.more'))
    )
    await press(view, '.more')
    expect(
      root.querySelector('a, md-text-button[href]').getAttribute('href')
    ).toBe('/event/KITE')
    await press(view, '.next')
    expect(root.querySelector('grampsjs-map-story')).toBeNull()
  })

  it('comes back to the same stop', async () => {
    const view = await openMap()
    button(view).click()
    await view.updateComplete
    await press(view, 'button.tour')
    await press(view, 'button.jump', 2)
    view.remove()
    const again = await openMap()
    await panel(again).updateComplete
    expect(text(panel(again).renderRoot.querySelector('h2'))).toBe(
      'Name of bell'
    )
    // a tour that is gone or shorter now leads to the list, not to an error
    again.remove()
    tours = [SHORT]
    const later = await openMap()
    expect(panel(later).renderRoot.querySelectorAll('button.tour').length).toBe(
      1
    )
  })

  it('goes on with the arrow keys and with a swipe', async () => {
    sessionStorage.setItem('grampsjs_map_tour', '{"key":"kites","index":0}')
    const view = await openMap()
    const root = panel(view).renderRoot
    const body = root.querySelector('.body')
    const index = async () => {
      await view.updateComplete
      return view._tourPlace.index
    }
    const key = (name, more = {}) =>
      root.querySelector('.next').dispatchEvent(
        new KeyboardEvent('keydown', {
          key: name,
          bubbles: true,
          composed: true,
          ...more,
        })
      )
    key('ArrowRight')
    expect(await index()).toBe(1)
    key('ArrowRight', {altKey: true})
    expect(await index()).toBe(1)
    key('ArrowLeft')
    expect(await index()).toBe(0)
    const swipe = (x, y) => {
      const touch = (clientX, clientY) => ({clientX, clientY})
      const start = new Event('touchstart')
      start.touches = [touch(200, 200)]
      const end = new Event('touchend')
      end.changedTouches = [touch(200 + x, 200 + y)]
      body.dispatchEvent(start)
      body.dispatchEvent(end)
    }
    swipe(-120, 10)
    expect(await index()).toBe(1)
    swipe(-120, 200)
    expect(await index()).toBe(1)
    swipe(120, 10)
    expect(await index()).toBe(0)
    key('ArrowLeft')
    key('ArrowLeft')
    expect(await index()).toBe(-1)
  })

  it('gives the map to the tour, and back to the pins', async () => {
    const view = await openMap()
    view._setGroup({kind: 'all'})
    await view.updateComplete
    button(view).click()
    await view.updateComplete
    expect(view._placesForMap.length).toBe(2)
    await press(view, 'button.tour')
    expect(view._placesForMap).toEqual([])
    expect(view.renderRoot.querySelector('grampsjs-map-searchbox').hidden).toBe(
      true
    )
    // a place that another page wants to show ends the tour
    view._handlePlaceSelected(view._dataPlaces[0], {flyTo: false})
    await view.updateComplete
    expect(panel(view)).toBeNull()
    expect(view._placesForMap.length).toBe(2)
    // so does a click on a number of pins, which show behind the list of tours
    button(view).click()
    await view.updateComplete
    view._handleMapClusterClicked({detail: {handles: ['larkmoor', 'mill']}})
    await view.updateComplete
    expect(panel(view)).toBeNull()
    expect(view.renderRoot.querySelector('.place-list')).not.toBeNull()
  })

  it('has the tours even if they came while another page was open', async () => {
    let answer
    fetch.mockImplementation(
      () =>
        new Promise(resolve => {
          answer = () => resolve(reply({tours}))
        })
    )
    const view = await openMap()
    await vi.waitFor(() => expect(answer).toBeDefined())
    view.active = false
    await view.updateComplete
    answer()
    await vi.waitFor(() => expect(view._tours.length).toBe(2))
    view.active = true
    await view.updateComplete
    expect(button(view)).not.toBeNull()
  })

  it('has no button without tours', async () => {
    tours = []
    expect(button(await openMap())).toBeNull()
  })

  it('has no button if the companion does not answer', async () => {
    fetch.mockImplementation(async () => reply({error: 'x'}, 503))
    expect(button(await openMap())).toBeNull()
  })

  it('goes on with a tour when a refresh fails', async () => {
    sessionStorage.setItem('grampsjs_map_tour', '{"key":"kites","index":1}')
    const view = await openMap()
    fetch.mockImplementation(async () => reply({error: 'x'}, 503))
    await view._fetchTours()
    await view.updateComplete
    expect(text(panel(view).renderRoot.querySelector('h2'))).toBe(
      'Name of mill'
    )
  })

  it('says that a tour is missing, lets Back leave, and tries again', async () => {
    sessionStorage.setItem('grampsjs_map_tour', '{"key":"kites","index":1}')
    fetch.mockImplementation(async () => reply({error: 'x'}, 503))
    const view = await openMap()
    const shown = vi.spyOn(view._tourHistory, 'show')
    await view._fetchTours()
    await view.updateComplete
    const line = panel(view).renderRoot.querySelector('.body')
    expect(text(line)).toBe('Your tour could not be loaded. Try again')
    expect(shown).toHaveBeenLastCalledWith(null)
    fetch.mockImplementation(async () => reply({tours}))
    line.querySelector('md-text-button').click()
    await vi.waitFor(() =>
      expect(text(panel(view).renderRoot.querySelector('h2'))).toBe(
        'Name of mill'
      )
    )
    expect(shown).toHaveBeenLastCalledWith({key: 'kites', index: 1})
    expect(panel(view).renderRoot.querySelector('[role=alert]')).toBeNull()
  })

  it('does not ask on behalf of a person who is not confirmed', async () => {
    const view = await openMap({permissions: {canViewPrivate: false}})
    expect(button(view)).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('the tour in the history of the browser', () => {
  // happy-dom keeps no entries, so a list stands in for them.
  let entries
  let at
  let trail
  const places = []
  const arrive = () => window.dispatchEvent(new Event('popstate'))
  beforeEach(() => {
    entries = [{app: 1}]
    at = 0
    places.length = 0
    vi.stubGlobal('history', {
      get state() {
        return entries[at]
      },
      pushState(state) {
        entries = [...entries.slice(0, at + 1), state]
        at += 1
      },
      replaceState(state) {
        entries[at] = state
      },
      go(by) {
        at += by
      },
    })
    window.history = globalThis.history
    trail = new TourHistory({addController() {}}, place => places.push(place))
    trail.hostConnected()
  })
  afterEach(() => trail.hostDisconnected())
  const stopAt = (index, story) => ({
    key: 'kites',
    index,
    ...(story && {story}),
  })

  it('has a step for the list, the tour and the story', () => {
    expect(tourSteps(null)).toEqual([])
    expect(tourSteps(stopAt(2, true))).toEqual([
      {key: '', index: -1},
      stopAt(2),
      stopAt(2, true),
    ])
    trail.show({key: '', index: -1})
    trail.show(stopAt(-1))
    trail.show(stopAt(0))
    trail.show(stopAt(1))
    expect(entries.length).toBe(3)
    trail.show(stopAt(1, true))
    expect(entries.map(({tour}) => tour)).toEqual([
      undefined,
      {key: '', index: -1},
      stopAt(1),
      stopAt(1, true),
    ])
    expect(entries[3].app).toBe(1)
    at = 2
    arrive()
    at = 0
    arrive()
    expect(places).toEqual([stopAt(1), null])
  })

  it('goes back itself when the reader closes a step', () => {
    trail.show(stopAt(0, true))
    trail.show(stopAt(1))
    // quicker than the browser
    trail.show(stopAt(2))
    arrive()
    expect([at, entries[at].tour]).toEqual([2, stopAt(2)])
    trail.show(null)
    arrive()
    expect([at, places]).toEqual([0, []])
  })

  it('forgets everything when somebody signs out', () => {
    trail.show(stopAt(0, true))
    saveTourPlace(stopAt(0, true))
    expect(getTourPlace()).toEqual(stopAt(0))
    forgetTours()
    expect(getTourPlace()).toBeNull()
    expect(trail.place).toBeNull()
  })
})

describe('the line on the map', () => {
  const data = places.map(({handle, ...profile}) => ({handle, profile}))

  it('leaves out a stop without a spot, and a tour without stops', () => {
    const lost = {...SHORT, key: 'lost', stops: [stop('x', 'nowhere')]}
    const mixed = {
      ...KITES,
      stops: [stop('x', 'unknown'), stop('y', 'nowhere'), ...KITES.stops],
    }
    const placed = placeTours([lost, mixed], data)
    expect(placed.map(({key, stops}) => [key, stops.length])).toEqual([
      ['kites', 3],
    ])
  })

  it('joins the numbers of stops at one place', async () => {
    const [{stops}] = placeTours([KITES], data)
    expect(groupStops(stops).map(({indices}) => indices)).toEqual([[0, 2], [1]])
    const layer = Object.assign(
      document.createElement('grampsjs-map-tour-layer'),
      {stops, index: 0}
    )
    const mark = layer._mark({name: 'Larkmoor', indices: [0, 2]})
    expect(mark.textContent).toBe('1, 3')
    expect(mark.getAttribute('aria-current')).toBe('step')
    const heard = []
    layer.addEventListener('map:tour-stop', ({detail}) =>
      heard.push(detail.index)
    )
    mark.click()
    layer.index = 2
    layer._mark({name: 'Larkmoor', indices: [0, 2]}).click()
    expect(heard).toEqual([2, 0])
    expect(layer._source().data.geometry.coordinates).toEqual([
      [-94, 44],
      [-93, 45],
      [-94, 44],
    ])
  })

  it('shows a stop with its nearer neighbor', () => {
    const at = (lat, long) => ({lat, long})
    const stops = [at(51, 4), at(44, -64), at(44.6, -63.5)]
    expect(tourBounds(stops, -1)).toEqual([
      [-64, 44],
      [4, 51],
    ])
    expect(tourBounds(stops, 1)).toEqual([
      [-64, 44],
      [-63.5, 44.6],
    ])
    expect(tourBounds([at(51, 4)], 0)).toEqual([
      [4, 51],
      [4, 51],
    ])
  })
})
