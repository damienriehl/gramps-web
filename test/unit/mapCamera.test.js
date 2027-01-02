import {describe, expect, it, vi} from 'vitest'
import {render} from 'lit'

import '../../src/components/GrampsjsMap.js'
import {GrampsjsViewMap} from '../../src/views/GrampsjsViewMap.js'
import {saveMapViewport} from '../../src/api.js'

vi.mock('maplibre-gl', () => ({
  getVersion: () => 'fixture',
  setWorkerUrl: vi.fn(),
  Map: class {
    handlers = new Map()
    fitBounds = vi.fn()
    flyTo = vi.fn()
    jumpTo = vi.fn()
    getZoom = vi.fn(() => 2)
    resize = vi.fn()

    on(event, handler) {
      this.handlers.set(event, handler)
    }

    addControl() {}
  },
  NavigationControl: class {},
  GeolocateControl: class {},
}))

const bounds = [
  [8, 49],
  [13, 52],
]

function makeMap(map = document.createElement('grampsjs-map')) {
  map.renderRoot = map.attachShadow({mode: 'open'})
  map.renderRoot.innerHTML = '<div id="mapid"></div><slot></slot>'
  map._prefetchAlternateStyle = vi.fn()
  map._fireViewport = vi.fn()
  return map
}

describe('map camera', () => {
  it('fits bounds immediately on the first placement and animates the next fit', () => {
    const map = makeMap()
    map.instantFirstPlacement = true
    map._createMap()

    map.fitBounds(bounds, {padding: 70})
    map.fitBounds(bounds, {padding: 70})

    expect(map._map.fitBounds.mock.calls).toEqual([
      [bounds, {padding: 70, maxZoom: 14, animate: false}],
      [bounds, {padding: 70, maxZoom: 14}],
    ])
  })

  it.each([2, 16])(
    'jumps to the first place at the flight zoom from %s',
    zoom => {
      const map = makeMap()
      map.instantFirstPlacement = true
      map._createMap()
      map._map.getZoom.mockReturnValue(zoom)

      map.flyTo(49, 8)
      map.flyTo(52, 13)

      expect(map._map.jumpTo).toHaveBeenCalledExactlyOnceWith({
        center: [8, 49],
        zoom: Math.max(zoom, 14),
      })
      expect(map._map.flyTo).toHaveBeenCalledExactlyOnceWith({
        center: [13, 52],
        zoom: Math.max(zoom, 14),
        speed: 2.5,
      })
    }
  )

  it('repeats the first placement when the map changes size while it loads', () => {
    const map = makeMap()
    map.instantFirstPlacement = true
    map._createMap()
    const resize = map._map.handlers.get('resize')
    const placement = [
      bounds,
      {padding: {top: 90}, maxZoom: 14, animate: false},
    ]

    resize()
    expect(map._map.fitBounds).not.toHaveBeenCalled()
    map.fitBounds(bounds, {padding: {top: 90}})
    resize()
    expect(map._map.fitBounds.mock.calls).toEqual([placement, placement])

    map._map.handlers.get('load')()
    map._map.fitBounds.mockClear()
    resize()
    expect(map._map.fitBounds).not.toHaveBeenCalled()
  })

  it('does not return to the first placement after a later move', () => {
    const map = makeMap()
    map.instantFirstPlacement = true
    map._createMap()

    map.fitBounds(bounds)
    map.flyTo(49, 8)
    map._map.handlers.get('resize')()

    expect(map._map.fitBounds).toHaveBeenCalledOnce()
    expect(map._map.flyTo).toHaveBeenCalledOnce()
  })

  it('forgets the first placement together with the removed map', () => {
    const map = makeMap()
    map.instantFirstPlacement = true
    map._createMap()
    map.fitBounds(bounds)
    map._map.remove = vi.fn()

    map._removeMap()
    map._createMap()
    map._map.handlers.get('resize')()

    expect(map._map.fitBounds).not.toHaveBeenCalled()
  })

  it('can animate the first move away from a saved camera', () => {
    const map = makeMap()
    map._createMap()

    map.flyTo(49, 8)

    expect(map._map.jumpTo).not.toHaveBeenCalled()
    expect(map._map.flyTo).toHaveBeenCalledOnce()
  })

  it('fits the component bounds immediately at load', () => {
    const map = makeMap()
    const [[west, south], [east, north]] = bounds
    Object.assign(map, {
      longMin: west,
      latMin: south,
      longMax: east,
      latMax: north,
    })
    map._createMap()

    map._map.handlers.get('load')()

    expect(map._map.fitBounds).toHaveBeenCalledExactlyOnceWith(bounds, {
      animate: false,
    })
  })
})

function renderMapView() {
  const view = new GrampsjsViewMap()
  view.appState = {i18n: {lang: 'en', strings: {}}, linkedPerson: null}
  view._links = {people: new Map()}
  view._dataPlaces = [
    {handle: 'place', profile: {name: 'Example', lat: 49, long: 8}},
  ]
  view.renderRoot = document.createElement('div')
  render(view.renderContent(), view.renderRoot)
  return {view, map: makeMap(view.renderRoot.querySelector('grampsjs-map'))}
}

it('keeps the first placement while the map is hidden and the places are loading', () => {
  const {view, map} = renderMapView()
  map._createMap()
  let clientWidth = 0
  map._map.getContainer = () => ({clientWidth})
  view._filteredPlaces = view._dataPlaces
  view._fitShownPlaces()
  expect(map._map.jumpTo).not.toHaveBeenCalled()
  expect(map._map.flyTo).not.toHaveBeenCalled()

  clientWidth = 400
  view._placesRequest = {}
  view._fitShownPlaces()
  expect(map._map.jumpTo).not.toHaveBeenCalled()
  view._placesRequest = null
  // A resize before the map is ready must not use up the only placement.
  view._handleMoveEnd({detail: {bounds: {}}})
  expect(map._map.jumpTo).not.toHaveBeenCalled()
  view._fitShownPlaces()

  expect(map._map.jumpTo).toHaveBeenCalledExactlyOnceWith({
    center: [8, 49],
    zoom: 14,
  })
  expect(map._map.flyTo).not.toHaveBeenCalled()
})

it('initializes at the saved position when places are already known', () => {
  saveMapViewport(25, 30, 7)
  try {
    const {map} = renderMapView()
    expect(map.latitude).toBe(25)
    expect(map.longitude).toBe(30)
    expect(map.zoom).toBe(7)
    expect(map.instantFirstPlacement).toBe(false)
  } finally {
    localStorage.removeItem('grampsjs_map_viewport')
  }
})

it('shows the tree at once and then flies to the requested place', async () => {
  const {view, map} = renderMapView()
  map._createMap()
  view.appState.apiGet = vi.fn().mockResolvedValue({data: []})
  view._filteredPlaces = view._dataPlaces
  view._handleExternalPlaceSelected({
    detail: {handle: 'other', profile: {name: 'Other', lat: 52, long: 13}},
  })
  view._fitShownPlaces()
  expect(map._map.jumpTo).toHaveBeenCalledExactlyOnceWith({
    center: [8, 49],
    zoom: 14,
  })

  await vi.waitFor(() =>
    expect(map._map.flyTo).toHaveBeenCalledExactlyOnceWith({
      center: [13, 52],
      zoom: 14,
      speed: 2.5,
    })
  )
  expect(map._map.jumpTo).toHaveBeenCalledOnce()
})

it('still shows the tree when a requested person cannot be read', async () => {
  const {view, map} = renderMapView()
  map._createMap()
  view.appState.apiGet = vi.fn().mockResolvedValue({error: 'unavailable'})
  view._filteredPlaces = view._dataPlaces
  view._handleExternalPersonSelected({detail: {person: {handle: 'person'}}})
  view._fitShownPlaces()

  await vi.waitFor(() => expect(view.appState.apiGet).toHaveBeenCalled())
  expect(map._map.jumpTo).toHaveBeenCalledExactlyOnceWith({
    center: [8, 49],
    zoom: 14,
  })
})
