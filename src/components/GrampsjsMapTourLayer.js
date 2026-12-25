import {LitElement} from 'lit'
import * as maplibregl from 'maplibre-gl'

import {groupStops} from '../tours.js'
import {fireEvent} from '../util.js'

const SOURCE_ID = 'tour-line'
const LAYER_IDS = ['tour-line-casing', 'tour-line-layer']

// The line of a tour with its numbered stops. Reports a click on a number with
// map:tour-stop.
class GrampsjsMapTourLayer extends LitElement {
  static get properties() {
    return {
      // [{name, lat, long}] in the order of the tour
      stops: {attribute: false},
      // the stop that the reader is at, or -1
      index: {type: Number},
    }
  }

  constructor() {
    super()
    this.stops = []
    this.index = -1
    this._map = null
    this._markers = []
  }

  // No shadow DOM — this component renders no UI.
  createRenderRoot() {
    return this
  }

  addToMap(map) {
    this._map = map
    this._removeLine()
    map.addSource(SOURCE_ID, this._source())
    this._layers().forEach(layer => map.addLayer(layer))
    this._drawMarkers()
  }

  getTransformStyleContribution(_prev, next) {
    return {
      ...next,
      sources: {...next.sources, [SOURCE_ID]: this._source()},
      layers: [...next.layers, ...this._layers()],
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this._markers.forEach(marker => marker.remove())
    this._markers = []
    if (this._map) this._removeLine()
  }

  updated(changed) {
    if (!this._map) return
    if (changed.has('stops')) {
      this._map.getSource(SOURCE_ID)?.setData(this._source().data)
    }
    this._drawMarkers()
  }

  _removeLine() {
    LAYER_IDS.forEach(id => {
      if (this._map.getLayer(id)) this._map.removeLayer(id)
    })
    if (this._map.getSource(SOURCE_ID)) this._map.removeSource(SOURCE_ID)
  }

  _source() {
    return {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates:
            this.stops.length > 1
              ? this.stops.map(({lat, long}) => [long, lat])
              : [],
        },
      },
    }
  }

  // eslint-disable-next-line class-methods-use-this
  _layers() {
    const color =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--md-sys-color-primary')
        .trim() || '#1d4ed8'
    return [
      ['#ffffff', 7],
      [color, 3],
    ].map(([lineColor, width], n) => ({
      id: LAYER_IDS[n],
      type: 'line',
      source: SOURCE_ID,
      layout: {'line-join': 'round', 'line-cap': 'round'},
      paint: {'line-color': lineColor, 'line-width': width},
    }))
  }

  _drawMarkers() {
    this._markers.forEach(marker => marker.remove())
    this._markers = groupStops(this.stops).map(group =>
      new maplibregl.Marker({element: this._mark(group)})
        .setLngLat([group.long, group.lat])
        .addTo(this._map)
    )
  }

  // The panel offers every stop to the keyboard, so the marks stay out of its way.
  _mark({name, indices}) {
    const current = indices.includes(this.index)
    const size = current ? 38 : 28
    const button = document.createElement('button')
    button.type = 'button'
    button.tabIndex = -1
    button.className = 'tour-stop'
    button.title = name
    button.textContent = indices.map(index => index + 1).join(', ')
    button.setAttribute('aria-label', `${button.textContent}: ${name}`)
    if (current) button.setAttribute('aria-current', 'step')
    Object.assign(button.style, {
      boxSizing: 'border-box',
      minWidth: `${size}px`,
      height: `${size}px`,
      padding: '0 6px',
      border: '3px solid',
      borderColor: current ? '#ffffff' : 'var(--md-sys-color-primary)',
      borderRadius: '9999px',
      background: current ? 'var(--md-sys-color-primary)' : '#ffffff',
      color: current ? 'var(--md-sys-color-on-primary)' : '#1b1b1b',
      boxShadow: '0 1px 5px rgba(0, 0, 0, 0.45)',
      font: `700 ${current ? 17 : 13}px/1 'Inter var', sans-serif`,
      cursor: 'pointer',
      zIndex: current ? 2 : 1,
    })
    button.addEventListener('click', event => {
      event.stopPropagation()
      // a second click on a shared mark goes on to its next stop
      const next = indices.find(index => index > this.index)
      fireEvent(this, 'map:tour-stop', {
        index: current ? next ?? indices[0] : indices[0],
      })
    })
    return button
  }
}

window.customElements.define('grampsjs-map-tour-layer', GrampsjsMapTourLayer)
