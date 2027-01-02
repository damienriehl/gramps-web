import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest'
import {render} from 'lit'

import {GrampsjsViewMap} from '../../src/views/GrampsjsViewMap.js'
import {saveMapViewport} from '../../src/api.js'
import {buildFamilyLinks} from '../../src/mapRelatives.js'
import {WIKIDATA_LAYER_HANDLE} from '../../src/components/GrampsjsMapWikidataLayer.js'

const PLACES = [
  {handle: 'P1', profile: {name: 'Heidelberg', lat: 49.4, long: 8.7}},
  {handle: 'P2', profile: {name: 'Berlin', lat: 52.5, long: 13.4}},
  {handle: 'P3', profile: {name: 'Nowhere', lat: null, long: null}},
]

const PERSON = {
  handle: 'I1',
  gramps_id: 'I0001',
  profile: {name_given: 'Anna', name_surname: 'Muster'},
}

const PERSON_DATA = {
  ...PERSON,
  event_ref_list: [{ref: 'E1'}],
  extended: {events: [{handle: 'E1', place: 'P1'}]},
}

// A Gramps date object for 1 January of the given year.
const date = year => ({
  calendar: 0,
  modifier: 0,
  quality: 0,
  dateval: [1, 1, year, false],
  sortval: 1,
  text: '',
})

const EVENTS = [
  {handle: 'E1', place: 'P1', type: 'Birth', date: date(1900)},
  {handle: 'E2', place: 'P2', type: 'Marriage', date: date(1900)},
  {handle: 'E3', place: 'P2', type: 'Birth', date: date(1830)},
  {handle: 'E4', place: 'P3', type: 'Birth', date: date(1830)},
  {handle: 'E5', place: 'P2', type: 'Birth', date: date(1900)},
]
// I1 is a child of I2 and I3.
const PEOPLE = [
  {...PERSON_DATA, parent_family_list: ['F1']},
  {handle: 'I2', event_ref_list: [{ref: 'E3'}], family_list: ['F1']},
  {handle: 'I3', event_ref_list: [{ref: 'E4'}], family_list: ['F1']},
  {handle: 'I4', event_ref_list: [{ref: 'E5'}]},
]
const FAMILIES = [
  {
    handle: 'F1',
    father_handle: 'I2',
    mother_handle: 'I3',
    child_ref_list: [{ref: 'I1'}],
    event_ref_list: [{ref: 'E2'}],
  },
]
const visiblePlaces = view => view._placesForMap.map(place => place.handle)
const routeEvents = view => view._personRouteEvents.map(event => event.handle)

function seedEvents(view, events) {
  view._dataEvents = events
  view._eventsByPlace = new Map()
  for (const event of events) {
    const group = view._eventsByPlace.get(event.place) ?? []
    group.push(event)
    view._eventsByPlace.set(event.place, group)
  }
}

const flushPromises = () => new Promise(resolve => setTimeout(resolve, 0))

function deferred() {
  let resolvePromise
  const promise = new Promise(resolve => {
    resolvePromise = resolve
  })
  return {promise, resolve: resolvePromise}
}

// Keep the view detached and use stubs for the search box and map.
function makeView() {
  const view = new GrampsjsViewMap()
  const map = {
    flyTo: vi.fn(),
    fitBounds: vi.fn(),
    _map: {resize: vi.fn()},
  }
  const searchbox = {
    showDetails: vi.fn(),
    focus: vi.fn(),
    clear: vi.fn(() => view._handleSearchClear()),
  }
  Object.defineProperty(view, '_mapEl', {value: map})
  Object.defineProperty(view, '_searchbox', {value: searchbox})
  view.appState = {
    i18n: {lang: 'en', strings: {}},
    apiGet: vi.fn().mockResolvedValue({data: {}}),
    dbInfo: {},
    linkedPerson: null,
  }
  view._links = buildFamilyLinks(PEOPLE, FAMILIES)
  view._dataPlaces = PLACES
  view._filteredPlaces = PLACES
  seedEvents(view, EVENTS)
  return {view, map, searchbox}
}

const coordinates = PLACES.map(({handle, profile}) => ({handle, ...profile}))

function readMap(url) {
  if (url.startsWith('/api/places/coordinates/')) return {data: coordinates}
  if (url.startsWith('/api/people/?')) return {data: PEOPLE}
  if (url.startsWith('/api/families/?')) return {data: FAMILIES}
  if (url.startsWith('/api/events/?keys=')) return {data: EVENTS}
  return {data: []}
}

function reloadMap(view) {
  view.active = true
  return view._syncMapScope({refresh: true})
}

async function selectLoadedPerson(view, personData = PERSON_DATA) {
  view.appState.apiGet.mockImplementation(async url => {
    if (url.startsWith('/api/events/?handles=')) {
      const eventHandles = new URL(url, 'http://localhost').searchParams
        .get('handles')
        .split(',')
      return {data: EVENTS.filter(event => eventHandles.includes(event.handle))}
    }
    return {data: personData}
  })
  view._handlePersonSelected(PERSON)
  await flushPromises()
}

beforeEach(() => {
  localStorage.removeItem('grampsjs_map_viewport')
  localStorage.removeItem('grampsjs_map_layers')
  localStorage.removeItem('grampsjs_map_group')
})

describe('map view: places', () => {
  it('selects a place from the search, highlights it and flies there', () => {
    const {view, map, searchbox} = makeView()
    view._handlePlaceSelected(PLACES[0])
    expect(view._selection).to.deep.equal({
      type: 'place',
      handle: 'P1',
      name: 'Heidelberg',
    })
    expect(view._highlightedHandles).to.deep.equal(['P1'])
    expect(view._valueSearch).to.equal('Heidelberg')
    expect(searchbox.showDetails).toHaveBeenCalled()
    expect(map.flyTo).toHaveBeenCalledWith(49.4, 8.7)
  })

  it('selects a clicked marker without flying', () => {
    const {view, map} = makeView()
    view._handleMapMarkerClicked({detail: {handle: 'P2'}})
    expect(view._selection).to.deep.equal({
      type: 'place',
      handle: 'P2',
      name: 'Berlin',
    })
    expect(map.flyTo).not.toHaveBeenCalled()
  })

  it('shows a selected place that the time filter hides', () => {
    const {view} = makeView()
    view._filteredPlaces = [PLACES[1]]
    view._handlePlaceSelected(PLACES[0])
    expect(view._placesForMap.map(p => p.handle)).to.have.members(['P1', 'P2'])
  })

  it('selects a place opened from another page', async () => {
    const {view} = makeView()
    view.active = true
    vi.spyOn(view, '_syncMapScope').mockImplementation(() => {})
    view._handleExternalPlaceSelected({detail: PLACES[1]})
    await vi.waitFor(() =>
      expect(view._selection).to.deep.equal({
        type: 'place',
        handle: 'P2',
        name: 'Berlin',
      })
    )
  })
})

describe('map view: place map files', () => {
  const KML_MEDIA = {handle: 'M1', mime: 'application/vnd.google-earth.kml+xml'}
  const IMAGE_MEDIA = {handle: 'M2', mime: 'image/jpeg'}
  const GEOJSON = {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [8, 49],
          [9, 49],
          [9, 50],
          [8, 49],
        ],
      ],
    },
    properties: {},
  }
  const KML = `<?xml version="1.0"?>
    <kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark>
      <name>Parish</name>
      <LineString><coordinates>8,49 9,50</coordinates></LineString>
    </Placemark></Document></kml>`

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubPlace(view, media) {
    view.appState.apiGet.mockResolvedValue({data: {extended: {media}}})
  }

  function stubFiles(files) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async url => {
        const handle = Object.keys(files).find(h => url.includes(`/${h}/`))
        return handle
          ? {ok: true, text: async () => files[handle]}
          : {ok: false, text: async () => ''}
      })
    )
  }

  it('draws the KML files of the selected place', async () => {
    const {view, map} = makeView()
    stubPlace(view, [KML_MEDIA, IMAGE_MEDIA, KML_MEDIA])
    stubFiles({M1: KML})
    view._handlePlaceSelected(PLACES[0])
    await vi.waitFor(() => expect(view._placeVectors.layers[0]?.data).to.be.ok)
    expect(view._placeVectors.layers.map(l => l.handle)).to.deep.equal(['M1'])
    expect(
      view._placeVectors.layers[0].data.features[0].properties.name
    ).to.equal('Parish')
    // A place with coordinates is flown to; its files don't move the map.
    expect(map.flyTo).toHaveBeenCalledWith(49.4, 8.7)
    expect(map.fitBounds).not.toHaveBeenCalled()
  })

  it('selects a place without coordinates and fits its files', async () => {
    const {view, map} = makeView()
    const geojson = {handle: 'M3', mime: 'application/json', path: 'p.geojson'}
    stubPlace(view, [geojson])
    stubFiles({M3: JSON.stringify(GEOJSON)})
    view._handlePlaceSelected(PLACES[2])
    await vi.waitFor(() => expect(map.fitBounds).toHaveBeenCalled())
    expect(map.fitBounds).toHaveBeenCalledWith([
      [8, 49],
      [9, 50],
    ])
    expect(map.flyTo).not.toHaveBeenCalled()
    expect(view._selection).to.deep.equal({
      type: 'place',
      handle: 'P3',
      name: 'Nowhere',
    })
  })

  it('drops the files when the selection changes', async () => {
    const {view} = makeView()
    stubPlace(view, [KML_MEDIA])
    stubFiles({M1: KML})
    view._handlePlaceSelected(PLACES[0])
    await vi.waitFor(() => expect(view._placeVectors.layers[0]?.data).to.be.ok)
    view._handleSearchClear()
    expect(view._placeVectors.layers).to.deep.equal([])
  })

  it('ignores files that arrive after another selection', async () => {
    const {view} = makeView()
    const request = deferred()
    view.appState.apiGet.mockReturnValueOnce(request.promise)
    stubFiles({M1: KML})
    view._handlePlaceSelected(PLACES[0])
    view._handlePlaceSelected(PLACES[1])
    request.resolve({data: {extended: {media: [KML_MEDIA]}}})
    await flushPromises()
    expect(view._selection.handle).to.equal('P2')
    expect(view._placeVectors.layers).to.deep.equal([])
  })

  it('lists the files in the layer switcher while loading', async () => {
    const {view} = makeView()
    stubPlace(view, [{...KML_MEDIA, desc: 'Parish boundary'}])
    const download = deferred()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => download.promise)
    )
    view._handlePlaceSelected(PLACES[0])
    await vi.waitFor(() =>
      expect(view._placeVectors.layers[0]?.loading).to.equal(true)
    )
    const ownOverlays = () =>
      view._getOverlaysForLayerSwitcher().filter(o => o.group === 'own')
    expect(ownOverlays()).to.deep.equal([
      {
        handle: 'M1',
        desc: 'Parish boundary',
        visible: true,
        group: 'own',
        thumbnail: {handle: 'M1', checksum: undefined, mime: KML_MEDIA.mime},
        status: 'Loading...',
      },
    ])
    download.resolve({ok: true, text: async () => KML})
    await vi.waitFor(() => expect(view._placeVectors.layers[0].data).to.be.ok)
    expect(ownOverlays()[0].status).to.equal('')
  })

  it('downloads a hidden file only once it is switched on', async () => {
    const {view} = makeView()
    view._hiddenOverlaysHandles = ['M1']
    stubPlace(view, [KML_MEDIA])
    stubFiles({M1: KML})
    view._handlePlaceSelected(PLACES[0])
    await vi.waitFor(() => expect(view._placeVectors.layers).to.have.length(1))
    await flushPromises()
    expect(fetch).not.toHaveBeenCalled()
    expect(view._getOverlaysForLayerSwitcher()[0].visible).to.equal(false)

    view._handleOverlayToggle({
      detail: {overlay: {handle: 'M1'}, visible: true},
    })
    await vi.waitFor(() => expect(view._placeVectors.layers[0].data).to.be.ok)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(view._hiddenOverlaysHandles).to.deep.equal([])
  })

  it('remembers a hidden file', () => {
    const {view} = makeView()
    view._handleOverlayToggle({
      detail: {overlay: {handle: 'M1'}, visible: false},
    })
    expect(new GrampsjsViewMap()._hiddenOverlaysHandles).to.include('M1')
  })

  it('does not fit a place without coordinates to hidden files', async () => {
    const {view, map} = makeView()
    view._hiddenOverlaysHandles = ['M1']
    stubPlace(view, [KML_MEDIA])
    stubFiles({M1: KML})
    view._handlePlaceSelected(PLACES[2])
    await vi.waitFor(() => expect(view._placeVectors.layers).to.have.length(1))
    await flushPromises()
    expect(map.fitBounds).not.toHaveBeenCalled()
  })

  it('closes the selection when the place no longer exists', async () => {
    const {view, searchbox} = makeView()
    view.appState.apiGet.mockResolvedValue({
      error: 'Not found',
      errorDetail: {status: 404},
    })
    view._handlePlaceSelected(PLACES[0])
    await flushPromises()
    expect(searchbox.clear).toHaveBeenCalled()
    expect(view._selection).to.equal(null)
  })

  it('keeps the selection when the place fails to load', async () => {
    const {view, searchbox} = makeView()
    view.appState.apiGet.mockResolvedValue({
      error: 'Network error',
      errorDetail: {},
    })
    view._handlePlaceSelected(PLACES[0])
    await flushPromises()
    expect(searchbox.clear).not.toHaveBeenCalled()
    expect(view._selection.handle).to.equal('P1')
  })

  it('fits a place without coordinates to a file switched on', async () => {
    const {view, map} = makeView()
    view._hiddenOverlaysHandles = ['M1']
    stubPlace(view, [KML_MEDIA])
    stubFiles({M1: KML})
    view._handlePlaceSelected(PLACES[2])
    await vi.waitFor(() => expect(view._placeVectors.layers).to.have.length(1))
    view._handleOverlayToggle({
      detail: {overlay: {handle: 'M1'}, visible: true},
    })
    await vi.waitFor(() => expect(map.fitBounds).toHaveBeenCalled())
    expect(map.fitBounds).toHaveBeenCalledWith([
      [8, 49],
      [9, 50],
    ])
  })

  it('labels a file without description by its Gramps ID', async () => {
    const {view} = makeView()
    stubPlace(view, [{...KML_MEDIA, desc: '', gramps_id: 'O0001'}])
    stubFiles({M1: KML})
    view._handlePlaceSelected(PLACES[0])
    await vi.waitFor(() => expect(view._placeVectors.layers).to.have.length(1))
    expect(view._getOverlaysForLayerSwitcher()[0].desc).to.equal('O0001')
  })
})

describe('map view: persons', () => {
  function withFamilyEvents(person, ...handles) {
    return {
      ...person,
      extended: {
        ...person.extended,
        families: [{event_ref_list: handles.map(ref => ({ref}))}],
      },
    }
  }

  it('selects a person immediately and derives the route from the shared event data', async () => {
    const {view, map} = makeView()
    const request = deferred()
    view.appState.apiGet.mockReturnValue(request.promise)
    view._handlePersonSelected(PERSON)
    expect(view._selection.type).to.equal('person')
    expect(view._personFilter.eventHandles).to.equal(null)
    expect(view._valueSearch).to.equal('Anna Muster')

    request.resolve({data: PERSON_DATA})
    await flushPromises()
    expect(routeEvents(view)).to.deep.equal(['E1'])
    expect(visiblePlaces(view)).to.deep.equal(['P1'])
    expect(map.flyTo).toHaveBeenCalledWith(49.4, 8.7)
  })

  it('combines the person scope, year and type for both the markers and individual route', async () => {
    const {view} = makeView()
    await selectLoadedPerson(
      view,
      withFamilyEvents(PERSON_DATA, 'E1', 'E2', 'E3')
    )
    expect(routeEvents(view)).to.deep.equal(['E1', 'E2', 'E3'])
    expect(view.appState.apiGet).toHaveBeenCalledWith(
      '/api/events/?handles=E2,E3&profile=self&locale=en'
    )

    setTimeFilter(view, 1900, 1)
    view._handleFilterChange({detail: {eventTypes: ['Birth']}})
    expect(view._timeSliderEnabled).to.equal(true)
    expect(routeEvents(view)).to.deep.equal(['E1'])
    expect(visiblePlaces(view)).to.deep.equal(['P1'])
    expect(view.appState.apiGet).toHaveBeenCalledTimes(2)
  })

  it('highlights a hovered place and clears that highlight on a new selection', async () => {
    const {view} = makeView()
    await selectLoadedPerson(view)
    view._handlePlaceActive({detail: {handle: 'P1'}})
    expect(view._highlightedHandles).to.deep.equal(['P1'])
    view._handlePlaceActive({detail: {}})
    expect(view._highlightedHandles).to.deep.equal([])

    view._handlePlaceActive({detail: {handle: 'P1'}})
    view._handlePlaceSelected(PLACES[1])
    expect(view._hoveredPlace).to.equal('')
    expect(view._highlightedHandles).to.deep.equal(['P2'])
  })

  it('keeps the whole filter pending if family events fail to load', async () => {
    const {view} = makeView()
    view.appState.apiGet
      .mockResolvedValueOnce({data: withFamilyEvents(PERSON_DATA, 'E2')})
      .mockResolvedValueOnce({error: 'Network error'})
    view._handlePersonSelected(PERSON)
    await flushPromises()
    expect(view._personFilter.eventHandles).toBeNull()
    expect(routeEvents(view)).to.deep.equal([])
    expect(visiblePlaces(view)).to.deep.equal([])
  })

  it.each(['person', 'family'])(
    'ignores a pending %s lookup after selecting a place',
    async stage => {
      const {view, map} = makeView()
      const request = deferred()
      if (stage === 'family') {
        view.appState.apiGet.mockResolvedValueOnce({
          data: withFamilyEvents(PERSON_DATA, 'E2'),
        })
      }
      view.appState.apiGet.mockReturnValueOnce(request.promise)
      view._handlePersonSelected(PERSON)
      await flushPromises()
      view._handlePlaceSelected(PLACES[1])
      request.resolve({data: stage === 'person' ? PERSON_DATA : [EVENTS[1]]})
      await flushPromises()
      expect(view._personFilter).to.equal(null)
      expect(view._selection.handle).to.equal('P2')
      expect(routeEvents(view)).to.deep.equal([])
      expect(map.flyTo).toHaveBeenCalledTimes(1)
      expect(map.flyTo).toHaveBeenCalledWith(52.5, 13.4)
    }
  )

  it('selects a person opened from another page', async () => {
    const {view} = makeView()
    view.appState.apiGet.mockResolvedValue({data: PERSON_DATA})
    view.active = true
    vi.spyOn(view, '_syncMapScope').mockImplementation(() => {})
    view._handleExternalPersonSelected({detail: {person: PERSON}})
    await vi.waitFor(() => expect(routeEvents(view)).to.deep.equal(['E1']))
  })
})

describe('map view: whose places', () => {
  const choose = (view, group) => view._handleGroupChange({detail: group})
  const mine = {handle: 'I1', gramps_id: 'I0001'}

  function makeLinkedView() {
    const result = makeView()
    result.view.appState = {...result.view.appState, linkedPerson: mine}
    result.view._applyPlaceFilter()
    return result
  }

  it('shows everyone to a user without a link', () => {
    const {view} = makeView()
    view._applyPlaceFilter()
    expect(view._activeGroup.kind).to.equal('all')
    expect(view._countLabel).to.equal('2 places, 4 people.')
  })

  it('narrows to descendants, one side, and everyone, and combines with the years', () => {
    const {view} = makeLinkedView()
    choose(view, {kind: 'person', person: mine.handle, scope: 'descendants'})
    expect(visiblePlaces(view)).to.deep.equal(['P1'])
    choose(view, {kind: 'father'})
    expect(visiblePlaces(view)).to.deep.equal(['P2'])
    expect(view._countLabel).to.equal('1 place, 1 person.')
    expect(view._groupDescription).toContain('Your father')
    choose(view, {kind: 'person', person: mine.handle, scope: 'ancestors'})
    setTimeFilter(view, 1830, 1)
    expect(visiblePlaces(view)).to.deep.equal(['P2'])
    expect(view._eventHandlesByPlace.get('P2')).to.deep.equal(new Set(['E3']))
    choose(view, {kind: 'all'})
    view._handleFilterChange({detail: {timeFilter: false}})
    expect(visiblePlaces(view)).to.deep.equal(['P1', 'P2'])
  })

  it('remembers the choice, and drops one that no longer applies', () => {
    choose(makeLinkedView().view, {kind: 'mother'})
    const {view} = makeLinkedView()
    expect(view._activeGroup).to.deep.equal({kind: 'mother', person: 'I3'})
    // The link to the mother is gone from the tree.
    view._links = buildFamilyLinks(PEOPLE, [])
    expect(view._activeGroup.kind).to.equal('all')
  })

  it('waits for a hidden map to open before it zooms', () => {
    const {view, map} = makeView()
    let clientWidth = 0
    map._map.getContainer = () => ({clientWidth})
    view._applyPlaceFilter()
    expect(map.fitBounds).not.toHaveBeenCalled()
    clientWidth = 390
    view._fitShownPlaces()
    expect(map.fitBounds).toHaveBeenCalledTimes(1)
  })

  it('shows the relatives of a person chosen in the search', () => {
    const {view} = makeLinkedView()
    view._handlePickPerson()
    expect(view._pickingPerson).to.equal(true)
    view._handleSearchSelected({
      detail: {
        object: {handle: 'I2', profile: {name_given: 'Bo', name_surname: 'X'}},
        object_type: 'person',
      },
    })
    expect(view._pickingPerson).to.equal(false)
    expect(view._selection).to.equal(null)
    expect(view._activeGroup).toMatchObject({
      kind: 'person',
      person: 'I2',
      scope: 'both',
    })
    expect(view._groupDescription).toContain('Bo X')
    expect(view._eventHandlesByPlace.get('P2')).to.deep.equal(
      new Set(['E2', 'E3'])
    )
  })

  it('switches from the route of a person to their ancestors', async () => {
    const {view} = makeView()
    await selectLoadedPerson(view)
    expect(routeEvents(view)).to.deep.equal(['E1'])
    view._handleShowRelatives('ancestors')
    expect(view._personFilter).to.equal(null)
    expect(view._selection).to.equal(null)
    expect(routeEvents(view)).to.deep.equal([])
    expect(visiblePlaces(view)).to.deep.equal(['P1', 'P2'])
  })

  it('explains an empty map and offers everyone', () => {
    const {view} = makeLinkedView()
    choose(view, {kind: 'person', person: mine.handle, scope: 'both'})
    setTimeFilter(view, 1700, 1)
    const panel = document.createElement('div')
    render(view._renderEmpty(), panel)
    expect(panel.textContent).toContain('No events match')
    panel.querySelector('md-filled-button').click()
    render(view._renderEmpty(), panel)
    expect(view._activeGroup.kind).to.equal('all')
    expect(panel.querySelector('md-filled-button')).to.equal(null)
    panel.querySelector('md-outlined-button').click()
    render(view._renderEmpty(), panel)
    expect(panel.textContent.trim()).to.equal('')
  })

  it('shows every place if the family links fail to load', async () => {
    const {view} = makeLinkedView()
    view.appState.apiGet.mockImplementation(async url =>
      url.startsWith('/api/families/?')
        ? {error: 'Network error'}
        : readMap(url)
    )
    await reloadMap(view)
    expect(visiblePlaces(view)).to.deep.equal(['P1', 'P2'])
    expect(view._countLabel).to.equal('2 places.')
    expect(view._groupDescription).toContain('could not be loaded')
  })

  it('reads the relatives again after the tree changes', async () => {
    const {view} = makeLinkedView()
    const map = vi
      .spyOn(customElements.get('grampsjs-map').prototype, '_createMap')
      .mockImplementation(() => {})
    try {
      view.appState.apiGet.mockImplementation(async url => readMap(url))
      view.active = true
      document.body.append(view)
      await view.updateComplete
      await flushPromises()
      choose(view, {kind: 'person', person: mine.handle, scope: 'both'})
      expect(visiblePlaces(view)).to.deep.equal(['P1', 'P2'])
      view.appState.apiGet.mockImplementation(async url =>
        url.startsWith('/api/families/?') ? {data: []} : readMap(url)
      )
      window.dispatchEvent(new Event('db:changed'))
      await view.updateComplete
      await flushPromises()
      expect(visiblePlaces(view)).to.deep.equal(['P1'])
    } finally {
      view.remove()
      map.mockRestore()
    }
  })

  it('lists places that share a spot, then opens one with its matching events', () => {
    const {view} = makeLinkedView()
    choose(view, {kind: 'person', person: mine.handle, scope: 'both'})
    view._handleMapClusterClicked({detail: {handles: ['P1', 'P2']}})
    const panel = document.createElement('div')
    render(view._renderPlaceDetails(), panel)
    const items = [...panel.querySelectorAll('md-list-item')]
    expect(items.map(item => item.textContent.trim())).to.deep.equal([
      'Berlin',
      'Heidelberg',
    ])
    items[0].click()
    render(view._renderPlaceDetails(), panel)
    expect(
      panel.querySelector('grampsjs-place-box').eventHandles
    ).to.deep.equal(new Set(['E2', 'E3']))
  })
})

describe('map view: other selections', () => {
  it('clears the selection for a Nominatim result and flies there', () => {
    const {view, map} = makeView()
    view._handlePlaceSelected(PLACES[0])
    view._handleExternalSelected({lat: '50.1', long: '9.2', name: 'Town'})
    expect(view._selection).to.equal(null)
    expect(view._valueSearch).to.equal('Town')
    expect(map.flyTo).toHaveBeenLastCalledWith(50.1, 9.2)
  })

  it('selects a Wikidata building and replaces it with a place', () => {
    const {view, searchbox} = makeView()
    view._handleWikidataClicked({detail: {qid: 'Q1', label: 'Old house'}})
    expect(view._selection).to.deep.equal({
      type: 'wikidata',
      qid: 'Q1',
      label: 'Old house',
      lat: null,
      long: null,
    })
    expect(view._highlightedHandles).to.deep.equal([])
    expect(searchbox.showDetails).toHaveBeenCalled()
    view._handlePlaceSelected(PLACES[0])
    expect(view._selection.type).to.equal('place')
  })

  it('selects the place created for or linked to a building', () => {
    const {view, map} = makeView()
    view._handleWikidataClicked({detail: {qid: 'Q1', label: 'Old house'}})
    view._handleWikidataPlaceSelected({
      detail: {handle: 'P1', name: 'Old house'},
    })
    expect(view._selection).to.deep.equal({
      type: 'place',
      handle: 'P1',
      name: 'Heidelberg',
    })
    expect(map.flyTo).not.toHaveBeenCalled()
    view._handleWikidataPlaceSelected({detail: {handle: 'NEW', name: 'Mill'}})
    expect(view._selection).to.deep.equal({
      type: 'place',
      handle: 'NEW',
      name: 'Mill',
    })
  })

  it('finds the place at a selected building', () => {
    const {view} = makeView()
    view._wikidata.buildings = [
      {qid: 'Q1', label: 'Old house', lat: 49.4, long: 8.7},
      {qid: 'Q2', label: 'New house', lat: 49.5, long: 8.7},
    ]
    view._handleWikidataClicked({detail: {qid: 'Q1', label: 'Old house'}})
    expect(view._placeAtBuilding(view._selection)).to.equal('P1')
    view._handleWikidataClicked({detail: {qid: 'Q2', label: 'New house'}})
    expect(view._placeAtBuilding(view._selection)).to.equal('')
    view._handleWikidataClicked({detail: {qid: 'Q3', label: 'Not loaded'}})
    expect(view._placeAtBuilding(view._selection)).to.equal('')
  })

  it('closes a selected building when its layer is switched off', () => {
    const {view, searchbox} = makeView()
    view._handleWikidataClicked({detail: {qid: 'Q1', label: 'Old house'}})
    view._handleOverlayToggle({
      detail: {overlay: {handle: WIKIDATA_LAYER_HANDLE}, visible: false},
    })
    expect(searchbox.clear).toHaveBeenCalled()
    expect(view._selection).to.equal(null)
  })

  it('clears everything when the search is cleared', async () => {
    const {view} = makeView()
    await selectLoadedPerson(view)
    view._handlePlaceActive({detail: {handle: 'P1'}})
    view._handleSearchClear()
    expect(view._selection).to.equal(null)
    expect(view._highlightedHandles).to.deep.equal([])
    expect(view._valueSearch).to.equal('')
  })
})

describe('map view: loading places', () => {
  it.each([
    ['fits a first visit to the places', null, 1],
    ['keeps a last view that shows a place', [8, 49, 9, 50], 0],
    ['leaves a last view that shows none', [100, 0, 110, 10], 1],
  ])('%s', async (_, bounds, fits) => {
    if (bounds) saveMapViewport(0, 0, 5)
    const {view, map} = makeView()
    if (bounds) {
      const [west, south, east, north] = bounds
      view._bounds = {
        getWest: () => west,
        getSouth: () => south,
        getEast: () => east,
        getNorth: () => north,
      }
    }
    view.appState.apiGet.mockImplementation(async url => readMap(url))
    await reloadMap(view)
    expect(map.fitBounds).toHaveBeenCalledTimes(fits)
  })

  it('does not move the map when a place is selected', async () => {
    const {view, map} = makeView()
    view._handlePlaceSelected(PLACES[0])
    view.appState.apiGet.mockImplementation(async url => readMap(url))
    await reloadMap(view)
    expect(map.fitBounds).not.toHaveBeenCalled()
  })

  it('fits a selected person only once as the initial event and place data arrive', async () => {
    const {view, map} = makeView()
    view._dataPlaces = []
    seedEvents(view, [])
    const places = deferred()
    const events = deferred()
    view.appState.apiGet.mockImplementation(async url => {
      if (url.startsWith('/api/places/coordinates/')) return places.promise
      if (url.startsWith('/api/events/?keys=')) return events.promise
      if (url.startsWith('/api/people/I1')) return {data: PERSON_DATA}
      return readMap(url)
    })
    const load = reloadMap(view)
    view._handlePersonSelected(PERSON)
    await flushPromises()
    expect(map.flyTo).not.toHaveBeenCalled()

    places.resolve({data: coordinates})
    await flushPromises()
    expect(map.flyTo).not.toHaveBeenCalled()
    events.resolve({data: EVENTS})
    await load
    expect(map.flyTo).toHaveBeenCalledWith(49.4, 8.7)
    expect(map.fitBounds).not.toHaveBeenCalled()

    await reloadMap(view)
    expect(map.flyTo).toHaveBeenCalledTimes(1)
  })
})

function withEvents(view) {
  // P1 has a birth in 1850 and a death in 1950, P2 a birth in 1950, P3 none.
  seedEvents(view, [
    {handle: 'E1', place: 'P1', type: 'Birth', date: date(1850)},
    {handle: 'E2', place: 'P1', type: 'Death', date: date(1950)},
    {handle: 'E3', place: 'P2', type: 'Birth', date: date(1950)},
  ])
}

// Sets the time filter as the filters panel and the slider do.
function setTimeFilter(view, year, span) {
  view._handleFilterChange({detail: {timeFilter: true, yearSpan: span}})
  view._handleTimeSliderChange({detail: {value: year}})
}

const handles = view => view._filteredPlaces.map(p => p.handle)

describe('map view: filters', () => {
  it('starts without filters, showing all places', () => {
    const {view} = makeView()
    withEvents(view)
    view._applyPlaceFilter()
    expect(view._timeFilter).to.equal(false)
    expect(handles(view)).to.deep.equal(['P1', 'P2', 'P3'])
  })

  it('filters places to the selected years', () => {
    const {view} = makeView()
    withEvents(view)
    setTimeFilter(view, 1860, 25)
    expect(handles(view)).to.deep.equal(['P1'])
  })

  it('shows all places again when the time filter is off, keeping the span', () => {
    const {view} = makeView()
    withEvents(view)
    setTimeFilter(view, 1860, 25)
    view._handleFilterChange({detail: {timeFilter: false}})
    expect(handles(view)).to.deep.equal(['P1', 'P2', 'P3'])
    expect(view._yearSpan).to.equal(25)
  })

  it('filters places by event type', () => {
    const {view} = makeView()
    withEvents(view)
    view._handleFilterChange({detail: {eventTypes: ['Death']}})
    expect(handles(view)).to.deep.equal(['P1'])
    view._handleFilterChange({detail: {eventTypes: []}})
    expect(handles(view)).to.deep.equal(['P1', 'P2', 'P3'])
  })

  it('combines the filters per event', () => {
    const {view} = makeView()
    withEvents(view)
    // P1 has a death, and an event around 1860, but no death around 1860.
    view._handleFilterChange({detail: {eventTypes: ['Death']}})
    setTimeFilter(view, 1860, 25)
    expect(handles(view)).to.deep.equal([])
  })

  it('opens only matching events in ordinary place details under the map filters', () => {
    const {view} = makeView()
    withEvents(view)
    setTimeFilter(view, 1950, 1)
    view._handleMapMarkerClicked({detail: {handle: 'P1'}})
    const panel = document.createElement('div')
    render(view._renderPlaceDetails(), panel)
    expect(
      panel.querySelector('grampsjs-place-box').eventHandles
    ).to.deep.equal(new Set(['E2']))

    view._handleFilterChange({
      detail: {timeFilter: false, eventTypes: ['Birth']},
    })
    render(view._renderPlaceDetails(), panel)
    expect(
      panel.querySelector('grampsjs-place-box').eventHandles
    ).to.deep.equal(new Set(['E1']))
  })

  it('lists the event types of the tree, most frequent first', async () => {
    const {view} = makeView()
    view.appState.apiGet.mockImplementation(async url =>
      url.startsWith('/api/events/?keys=')
        ? {
            data: [
              {handle: 'E1', place: 'P1', type: 'Death'},
              {handle: 'E2', place: 'P1', type: 'Birth'},
              {handle: 'E3', place: 'P2', type: 'Birth'},
              {handle: 'E4', place: '', type: 'Census'},
            ],
          }
        : readMap(url)
    )
    await reloadMap(view)
    expect(view.appState.apiGet).toHaveBeenCalledWith(
      '/api/events/?keys=date,handle,place,type'
    )
    expect(view._availableEventTypes).to.deep.equal([
      {type: 'Birth', count: 2},
      {type: 'Death', count: 1},
    ])
  })
})

describe('map view: time slider', () => {
  it('is disabled without time filter on the base map', () => {
    const {view} = makeView()
    expect(view._timeSliderEnabled).to.equal(false)
  })

  it('is enabled while the time filter is on', () => {
    const {view} = makeView()
    setTimeFilter(view, 1860, 25)
    expect(view._timeSliderEnabled).to.equal(true)
  })

  it('is enabled on the historical map', () => {
    const {view} = makeView()
    view._handleLayerChange({detail: {style: 'ohm'}})
    expect(view._timeSliderEnabled).to.equal(true)
  })
})

describe('map view: layer settings', () => {
  it('starts with the base map and the building layer off', () => {
    const {view} = makeView()
    expect(view._mapStyle).to.equal('base')
    expect(view._wikidataVisible).to.equal(false)
  })

  it('remembers the building layer and the map style', () => {
    const {view} = makeView()
    view._handleOverlayToggle({
      detail: {overlay: {handle: WIKIDATA_LAYER_HANDLE}, visible: true},
    })
    view._handleLayerChange({detail: {style: 'ohm'}})

    const {view: reloaded} = makeView()
    expect(reloaded._wikidataVisible).to.equal(true)
    expect(reloaded._mapStyle).to.equal('ohm')
  })

  it('remembers a hidden map overlay', () => {
    const {view} = makeView()
    view._handleOverlayToggle({
      detail: {overlay: {handle: 'M1'}, visible: false},
    })
    const {view: reloaded} = makeView()
    expect(reloaded._hiddenOverlaysHandles).to.include('M1')
  })
})

describe('map view: building status', () => {
  const bounds = {
    getWest: () => 8,
    getSouth: () => 49,
    getEast: () => 9,
    getNorth: () => 50,
  }
  const buildings = [
    {
      qid: 'Q1',
      lat: 49.5,
      long: 8.5,
      inceptionYear: 1900,
      demolishedYear: null,
    },
    {
      qid: 'Q2',
      lat: 49.5,
      long: 8.5,
      inceptionYear: null,
      demolishedYear: null,
    },
    {qid: 'Q3', lat: 51, long: 8.5, inceptionYear: null, demolishedYear: null},
  ]

  function makeZoomedView() {
    const {view} = makeView()
    view._bounds = bounds
    view._zoom = 15
    view._wikidata.buildings = buildings
    return view
  }

  it('asks to zoom in below the minimum zoom', () => {
    const view = makeZoomedView()
    view._zoom = 12
    expect(view._wikidataStatus).to.equal('Zoom in to see Wikidata buildings')
  })

  it('shows that buildings are loading', () => {
    const view = makeZoomedView()
    view._wikidata.loading = true
    expect(view._wikidataStatus).to.equal('Loading...')
  })

  it('shows no status while buildings are in view', () => {
    const view = makeZoomedView()
    expect(view._wikidataStatus).to.equal('')
  })

  it('says so when no building is in view', () => {
    const view = makeZoomedView()
    view._wikidata.buildings = [buildings[2]]
    expect(view._wikidataStatus).to.equal('No buildings here')
  })

  it('counts only buildings matching the time filter', () => {
    const view = makeZoomedView()
    view._wikidata.buildings = [buildings[0]]
    setTimeFilter(view, 1850, 25)
    expect(view._wikidataStatus).to.equal('No buildings here')
  })
})
