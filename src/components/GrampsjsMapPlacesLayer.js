import {LitElement} from 'lit'
import {fireEvent} from '../util.js'
import * as maplibregl from 'maplibre-gl'

const SOURCE_ID = 'places'
const HIGHLIGHT_SOURCE_ID = 'places-highlighted'
const POINT_LAYER_ID = 'places-layer'
const CLUSTER_LAYER_ID = 'places-cluster-layer'
const HIGHLIGHT_LAYER_ID = 'places-highlighted-layer'
const STORY_SOURCE_ID = 'stories'
const STORY_LAYER_ID = 'stories-layer'
const STORY_CLUSTER_LAYER_ID = 'stories-cluster-layer'
const STORY_IMAGE_ID = 'story-star'

// The layers that draw the tree's places and react to a click.
export const PLACE_LAYER_IDS = [
  POINT_LAYER_ID,
  CLUSTER_LAYER_ID,
  HIGHLIGHT_LAYER_ID,
  STORY_LAYER_ID,
  STORY_CLUSTER_LAYER_ID,
]

// Places closer than this many pixels share one circle with their number.
// Those still together at the last zoom level are listed instead.
const CLUSTER_RADIUS = 34
const CLUSTER_MAX_ZOOM = 16
// Stories at one spot share a star at every zoom, and its number says how many.
const STORY_CLUSTER_MAX_ZOOM = 23

const isPlainFont = font =>
  Array.isArray(font) &&
  font.length > 0 &&
  font.every(name => typeof name === 'string') &&
  /\s/.test(font[0])

// A font that the style itself uses, since its server has no others.
export function styleFont(layers) {
  const fonts = (layers ?? [])
    .map(layer => layer.layout?.['text-font'])
    .filter(isPlainFont)
  return (
    fonts.find(([name]) => /bold/i.test(name)) ??
    fonts[0] ?? ['Noto Sans Regular']
  )
}

const cssColor = (name, fallback) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() ||
  fallback

// A white-rimmed star in the accent color, drawn for sharp screens
function drawStar(size = 72) {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  context.translate(size / 2, size / 2 + size * 0.03)
  context.beginPath()
  for (let i = 0; i < 10; i += 1) {
    const radius = size * (i % 2 ? 0.24 : 0.43)
    const angle = (i * Math.PI) / 5 - Math.PI / 2
    context.lineTo(radius * Math.cos(angle), radius * Math.sin(angle))
  }
  context.closePath()
  context.lineJoin = 'round'
  context.lineWidth = size * 0.12
  context.strokeStyle = '#ffffff'
  context.stroke()
  context.fillStyle = cssColor('--md-sys-color-primary', '#1d4ed8')
  context.fill()
  return context.getImageData(0, 0, size, size)
}

class GrampsjsMapPlacesLayer extends LitElement {
  static get properties() {
    return {
      places: {type: Array},
      // one entry with the place for each story
      stories: {type: Array},
      // whether the user chose to see the stories, so that other pins fade
      onlyStories: {type: Boolean},
      highlightedHandles: {type: Array},
    }
  }

  constructor() {
    super()
    this.places = []
    this.stories = []
    this.onlyStories = false
    this.highlightedHandles = []
    this._map = null
    this._handlersAdded = false
    this._popup = null
  }

  // No shadow DOM — this component renders no UI.
  createRenderRoot() {
    return this
  }

  // Called by GrampsjsMap on initial map load.
  addToMap(map) {
    this._map = map
    const layers = this._layers(map.getStyle()?.layers)
    const sources = this._sources()
    layers.forEach(({id}) => {
      if (map.getLayer(id)) map.removeLayer(id)
    })
    Object.entries(sources).forEach(([id, source]) => {
      if (map.getSource(id)) map.removeSource(id)
      map.addSource(id, source)
    })
    layers.forEach(layer => map.addLayer(layer))
    if (!this._handlersAdded) {
      this._handlersAdded = true
      // Another map style forgets the star.
      map.on('styleimagemissing', ({id}) => {
        if (id === STORY_IMAGE_ID && !map.hasImage(id)) {
          map.addImage(id, drawStar(), {pixelRatio: 2})
        }
      })
      this._addHandlers(map)
    }
  }

  clearForScopeChange() {
    this.places = []
    this.stories = []
    this.highlightedHandles = []
    this._popup?.remove()
    // Replacing the sources drops old tiles immediately. setData alone
    // leaves the previous tiles visible until the worker finishes.
    if (this._map?.getSource(SOURCE_ID)) this.addToMap(this._map)
  }

  _addHandlers(map) {
    this._popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 15,
      className: 'grampsjs-place-tooltip',
    })
    map.on('click', STORY_LAYER_ID, e => {
      const feature = e.features?.[0]
      if (!feature) return
      e.originalEvent.stopPropagation()
      fireEvent(this, 'map:marker-clicked', {handle: feature.properties.handle})
    })
    map.on('click', STORY_CLUSTER_LAYER_ID, e => {
      const feature = e.features?.[0]
      if (!feature || e.originalEvent.cancelBubble) return
      e.originalEvent.stopPropagation()
      this._openCluster(feature, STORY_SOURCE_ID, map.getMaxZoom())
    })
    for (const id of [STORY_LAYER_ID, STORY_CLUSTER_LAYER_ID]) {
      map.on('mouseenter', id, () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', id, () => {
        map.getCanvas().style.cursor = ''
      })
    }
    map.on('click', POINT_LAYER_ID, e => {
      if (e.originalEvent.cancelBubble) return // a story on top took it
      const handles = [
        ...new Set((e.features ?? []).map(f => f.properties.handle)),
      ]
      if (handles.length === 0) return
      e.originalEvent.stopPropagation()
      if (handles.length === 1) {
        fireEvent(this, 'map:marker-clicked', {handle: handles[0]})
      } else {
        fireEvent(this, 'map:cluster-clicked', {handles})
      }
    })
    map.on('click', CLUSTER_LAYER_ID, e => {
      if (e.originalEvent.cancelBubble) return // a story on top took it
      const feature = e.features?.[0]
      if (!feature) return
      e.originalEvent.stopPropagation()
      this._openCluster(feature)
    })
    map.on('mouseenter', POINT_LAYER_ID, e => {
      map.getCanvas().style.cursor = 'pointer'
      const feature = e.features?.[0]
      if (!feature) return
      this._popup
        .setLngLat(feature.geometry.coordinates.slice())
        .setText(feature.properties.name)
        .addTo(map)
    })
    map.on('mouseleave', POINT_LAYER_ID, () => {
      map.getCanvas().style.cursor = ''
      this._popup.remove()
    })
    map.on('mouseenter', CLUSTER_LAYER_ID, () => {
      map.getCanvas().style.cursor = 'pointer'
    })
    map.on('mouseleave', CLUSTER_LAYER_ID, () => {
      map.getCanvas().style.cursor = ''
    })
  }

  // Zooms in until the circle splits, or lists its places if it never does.
  async _openCluster(feature, sourceId = SOURCE_ID, max = CLUSTER_MAX_ZOOM) {
    const source = this._map.getSource(sourceId)
    const {cluster_id: id, point_count: count} = feature.properties
    try {
      const zoom = await source.getClusterExpansionZoom(id)
      if (source !== this._map.getSource(sourceId)) return
      if (zoom <= max) {
        this._map.easeTo({center: feature.geometry.coordinates, zoom})
        return
      }
      const leaves = await source.getClusterLeaves(id, count, 0)
      if (source !== this._map.getSource(sourceId)) return
      fireEvent(this, 'map:cluster-clicked', {
        handles: leaves.map(leaf => leaf.properties.handle),
      })
    } catch {
      // The places changed meanwhile, and the circle with them.
    }
  }

  // Called by GrampsjsMap inside setStyle's transformStyle callback so the
  // places sources and layers are part of the new style from its first frame.
  getTransformStyleContribution(_prev, next) {
    return {
      ...next,
      sources: {...next.sources, ...this._sources()},
      layers: [...next.layers, ...this._layers(next.layers)],
    }
  }

  updated(changed) {
    if (
      ['places', 'stories', 'onlyStories', 'highlightedHandles'].some(key =>
        changed.has(key)
      )
    ) {
      this._updateSource()
    }
  }

  _updateSource() {
    if (!this._map) return
    const source = this._map.getSource(SOURCE_ID)
    if (source) {
      const {rest, highlighted} = this._splitPlaces()
      source.setData(this._buildGeoJSON(rest))
      this._map
        .getSource(HIGHLIGHT_SOURCE_ID)
        ?.setData(this._buildGeoJSON(highlighted))
      this._map
        .getSource(STORY_SOURCE_ID)
        ?.setData(this._buildGeoJSON(this.stories ?? []))
      ;[POINT_LAYER_ID, CLUSTER_LAYER_ID].forEach(id => {
        if (this._map.getLayer(id)) {
          this._map.setPaintProperty(id, 'circle-opacity', this._opacity)
        }
      })
    } else if (this._map.isStyleLoaded()) {
      this.addToMap(this._map)
    }
  }

  // A highlighted place has its own source, so no circle swallows it.
  _splitPlaces() {
    const handles = new Set(this.highlightedHandles ?? [])
    const places = this.places ?? []
    return {
      rest: places.filter(({handle}) => !handles.has(handle)),
      highlighted: places.filter(({handle}) => handles.has(handle)),
    }
  }

  // eslint-disable-next-line class-methods-use-this
  _buildGeoJSON(places) {
    return {
      type: 'FeatureCollection',
      features: places.map(({handle, name, lat, long}) => ({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [parseFloat(long), parseFloat(lat)],
        },
        properties: {handle, name},
      })),
    }
  }

  _sources() {
    const {rest, highlighted} = this._splitPlaces()
    return {
      [SOURCE_ID]: {
        type: 'geojson',
        data: this._buildGeoJSON(rest),
        cluster: true,
        clusterRadius: CLUSTER_RADIUS,
        clusterMaxZoom: CLUSTER_MAX_ZOOM,
      },
      [HIGHLIGHT_SOURCE_ID]: {
        type: 'geojson',
        data: this._buildGeoJSON(highlighted),
      },
      [STORY_SOURCE_ID]: {
        type: 'geojson',
        data: this._buildGeoJSON(this.stories ?? []),
        cluster: true,
        clusterRadius: CLUSTER_RADIUS,
        clusterMaxZoom: STORY_CLUSTER_MAX_ZOOM,
        maxzoom: STORY_CLUSTER_MAX_ZOOM + 1,
      },
    }
  }

  // Other places fade while one is highlighted, and once stories are chosen.
  get _opacity() {
    if (this.onlyStories) return 0.35
    return this.highlightedHandles?.length > 0 ? 0.55 : 0.95
  }

  // The places layer comes first: others insert themselves below it.
  _layers(styleLayers) {
    const color =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--grampsjs-map-marker-color')
        .trim() || '#ea4335'
    return [
      {
        id: POINT_LAYER_ID,
        type: 'circle',
        source: SOURCE_ID,
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-radius': 9,
          'circle-color': color,
          'circle-opacity': this._opacity,
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#ffffff',
        },
      },
      {
        id: CLUSTER_LAYER_ID,
        type: 'circle',
        source: SOURCE_ID,
        filter: ['has', 'point_count'],
        paint: {
          'circle-radius': [
            'step',
            ['get', 'point_count'],
            15,
            10,
            18,
            100,
            22,
          ],
          'circle-color': '#ffffff',
          'circle-opacity': this._opacity,
          'circle-stroke-width': 3,
          'circle-stroke-color': color,
        },
      },
      {
        id: 'places-cluster-count',
        type: 'symbol',
        source: SOURCE_ID,
        filter: ['has', 'point_count'],
        layout: {
          'text-field': ['get', 'point_count_abbreviated'],
          'text-font': styleFont(styleLayers),
          'text-size': 14,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {'text-color': '#1f1f1f'},
      },
      {
        id: HIGHLIGHT_LAYER_ID,
        type: 'circle',
        source: HIGHLIGHT_SOURCE_ID,
        paint: {
          'circle-radius': 14,
          'circle-color': color,
          'circle-stroke-width': 3,
          'circle-stroke-color': '#ffffff',
        },
      },
      {
        id: STORY_LAYER_ID,
        type: 'symbol',
        source: STORY_SOURCE_ID,
        filter: ['!', ['has', 'point_count']],
        layout: {
          'icon-image': STORY_IMAGE_ID,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      },
      {
        id: STORY_CLUSTER_LAYER_ID,
        type: 'symbol',
        source: STORY_SOURCE_ID,
        filter: ['has', 'point_count'],
        layout: {
          'icon-image': STORY_IMAGE_ID,
          'icon-size': 1.5,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'text-field': ['get', 'point_count_abbreviated'],
          'text-font': styleFont(styleLayers),
          'text-size': 14,
          'text-offset': [0, 0.1],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        // dark on the light star of the dark theme
        paint: {'text-color': cssColor('--md-sys-color-on-primary', '#ffffff')},
      },
    ]
  }
}

window.customElements.define(
  'grampsjs-map-places-layer',
  GrampsjsMapPlacesLayer
)
