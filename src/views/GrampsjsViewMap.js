import {fetchList, listReader} from '../paging.js'
import {html, css} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/text-button.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/list/list'
import '@material/web/list/list-item'
import '@material/web/iconbutton/icon-button.js'
import {mdiClose, mdiFilterVariant} from '@mdi/js'

import {hiddenPhoto} from '../photoVisibility.js'
import {GrampsjsView} from './GrampsjsView.js'
import '../components/GrampsjsMap.js'
import '../components/GrampsjsMapFamilyFilter.js'
import '../components/GrampsjsMapPersonLinesLayer.js'
import '../components/GrampsjsMapPlacesLayer.js'
import {
  BUILDING_COLOR,
  WIKIDATA_LAYER_HANDLE,
} from '../components/GrampsjsMapWikidataLayer.js'
import '../components/GrampsjsWikidataBuildingBox.js'
import {
  DEFAULT_SEARCH_FILTER,
  TYPE_EXTERNAL,
  TYPE_PERSON,
} from '../components/GrampsjsMapSearchbox.js'
import '../components/GrampsjsMapTimeSlider.js'
import '../components/GrampsjsMapTourLayer.js'
import '../components/GrampsjsMapTours.js'
import '../components/GrampsjsPlaceBox.js'
import '../components/GrampsjsPersonBox.js'
import '../components/GrampsjsMapTileLayer.js'
import '../components/GrampsjsMapVectorLayer.js'
import {
  fireEvent,
  getGregorianYears,
  personAndFamilyEventHandles,
  prefixSearchQuery,
} from '../util.js'
import {personProfileName} from '../personName.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'
import {
  queryNominatim,
  getMapGroup,
  getMapLayerSettings,
  getMapViewport,
  saveMapGroup,
  saveMapLayerSettings,
  saveMapViewport,
} from '../api.js'
import {
  WIKIDATA_MIN_ZOOM,
  countBuildingsInView,
  findPlaceAt,
} from '../wikidata.ts'
import {WikidataBuildingsController} from '../wikidataBuildingsController.ts'
import {countEventTypes, filterPlaces, yearRange} from '../mapFilters.js'
import {
  FAMILIES_URL,
  GROUP_ALL,
  GROUP_FATHER,
  GROUP_MINE,
  GROUP_MOTHER,
  GROUP_PERSON,
  PEOPLE_URL,
  SCOPE_ANCESTORS,
  SCOPE_BOTH,
  SCOPE_DESCENDANTS,
  SCOPES,
  buildFamilyLinks,
  countMembersWithEvent,
  eventsByMember,
  findEveryone,
  findParent,
  findParentSide,
  findRelatives,
} from '../mapRelatives.js'
import {STORY_ZOOM, isHighlight, isStory} from '../stories.js'
import {
  fetchTours,
  getTourPlace,
  placeTours,
  saveTourPlace,
  tourBounds,
} from '../tours.js'
import {TourHistory} from '../tourHistory.js'
import {PlaceVectorsController} from '../placeVectorsController.ts'

const EMPTY_ARRAY = []
const EMPTY_HANDLES = new Set()
const EVERYONE = {kind: GROUP_ALL}

function groupByPlace(events) {
  const byPlace = new Map()
  for (const event of events) {
    byPlace.set(event.place, [...(byPlace.get(event.place) ?? []), event])
  }
  return byPlace
}

const DEFAULT_CENTER = [20, 0]
const DEFAULT_ZOOM = 2

export class GrampsjsViewMap extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
          margin: 0;
          border-top: 1px solid var(--grampsjs-divider-strong-color);
        }

        /* The row of choices takes the height it needs, the map the rest. */
        .page {
          display: flex;
          flex-direction: column;
          height: calc(var(--grampsjs-content-height) - 37px);
        }

        .stage {
          position: relative;
          flex: 1;
          min-height: 0;
          --grampsjs-map-searchbox-top: 16px;
        }

        grampsjs-map {
          display: block;
          height: 100%;
        }

        [hidden] {
          display: none !important;
        }

        /* A tour stands beside the map, or below it on a phone, and covers none
           of it. */
        .stage.touring {
          display: flex;
          flex-direction: row-reverse;
        }

        /* no time slider below */
        .page:has(> .touring) {
          height: var(--grampsjs-content-height);
        }

        .touring grampsjs-map {
          flex: 1;
          min-width: 0;
          min-height: 0;
        }

        grampsjs-map-tours {
          flex: none;
          box-sizing: border-box;
          width: min(420px, 42%);
          height: 100%;
        }

        /* A phone held sideways has the width for both. */
        @media (max-width: 991px) {
          grampsjs-map-tours {
            width: 50%;
          }
        }

        @media (max-width: 767px) and (min-aspect-ratio: 1/1) {
          grampsjs-map-tours {
            width: 58%;
          }
        }

        @media (max-height: 260px) {
          grampsjs-map-tours {
            width: calc(100% - 48px);
          }
        }

        /* The text keeps its share of the screen (see the panel), and the map
           gets what is left. */
        @media (max-width: 767px) and (max-aspect-ratio: 1/1) {
          .stage.touring {
            flex-direction: column;
          }

          .touring grampsjs-map {
            height: auto;
          }

          grampsjs-map-tours {
            width: 100%;
            height: auto;
            min-height: 62%;
            max-height: 100%;
          }
        }

        .empty {
          position: absolute;
          left: 50%;
          top: 50%;
          transform: translate(-50%, -50%);
          z-index: 2;
          box-sizing: border-box;
          width: min(360px, calc(100% - 48px));
          padding: 20px 24px;
          border-radius: 18px;
          background: var(--md-sys-color-surface-container-high);
          color: var(--md-sys-color-on-surface);
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
          font-size: 15px;
          line-height: 1.45;
        }

        .empty h2 {
          margin: 0 0 4px;
          font-family: var(--grampsjs-body-font-family);
          font-size: 18px;
          font-weight: 600;
        }

        .empty p {
          margin: 0 0 16px;
        }

        .empty .actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }

        .place-list .head {
          display: flex;
          align-items: center;
          justify-content: space-between;
        }

        .place-list h2 {
          margin: 0;
          font-family: var(--grampsjs-body-font-family);
          font-size: 18px;
          font-weight: 600;
        }

        .place-list md-list {
          margin: 0 -16px;
          --md-list-container-color: transparent;
        }

        @media (max-width: 512px) {
          .stage {
            --grampsjs-map-searchbox-top: 10px;
          }
        }

        .wikidata-hint {
          position: absolute;
          bottom: 44px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 1;
          padding: 4px 12px;
          border-radius: 9999px;
          font-size: 13px;
          background: var(--md-sys-color-surface-container-high);
          color: var(--md-sys-color-on-surface);
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
          white-space: nowrap;
          pointer-events: none;
        }

        .tours-missing {
          position: absolute;
          /* clear of the buttons on the right */
          inset: auto 64px 72px 12px;
          z-index: 1;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 0 8px;
          width: fit-content;
          padding: 4px 8px 4px 16px;
          border-radius: 12px;
          background: var(--md-sys-color-surface-container-high);
          color: var(--md-sys-color-on-surface);
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
        }

        /* Above the credits, which take two lines on a phone */
        @media (max-width: 599px) {
          .wikidata-hint {
            bottom: 64px;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      _dataPlaces: {type: Array},
      _dataEvents: {type: Array},
      _filteredPlaces: {type: Array},
      _dataLayers: {type: Array},
      _selected: {type: String},
      _valueSearch: {type: String},
      _searchFilter: {type: String},
      _selection: {type: Object},
      _personFilter: {attribute: false},
      _group: {attribute: false},
      _links: {attribute: false},
      _linksFailed: {type: Boolean},
      _groupPersonName: {type: String},
      _pickingPerson: {type: Boolean},
      _shownCount: {attribute: false},
      _eventHandlesByPlace: {attribute: false},
      _personRouteEvents: {attribute: false},
      _hoveredPlace: {type: String},
      _bounds: {type: Object},
      _year: {type: Number},
      _yearSpan: {type: Number},
      _timeFilter: {type: Boolean},
      _eventTypes: {type: Array},
      _availableEventTypes: {type: Array},
      _mapStyle: {type: String},
      _minYear: {type: Number},
      _hiddenOverlaysHandles: {type: Array},
      _overlayOpacity: {type: Object},
      _zoom: {type: Number},
      // whether the map shows stories, and what it can show of them
      _stories: {type: Boolean},
      _storyPlaces: {attribute: false},
      _highlights: {attribute: false},
      _tours: {attribute: false},
      // whether the reader's tour could not be loaded
      _toursMissing: {type: Boolean},
      _placedTours: {attribute: false},
      // where the reader is within the tours; null outside them
      _tourPlace: {attribute: false},
    }
  }

  constructor() {
    super()
    this._dataPlaces = []
    this._dataEvents = []
    this._eventsByPlace = new Map()
    this._stories = false
    // whether the Stories choice alone changed the family choice to everyone
    this._widened = false
    // Story events are apart from the others, which they would crowd.
    this._storiesByPlace = new Map()
    this._storyPlaces = []
    this._storyHandlesByPlace = new Map()
    this._highlights = EMPTY_HANDLES
    this._tours = []
    this._toursMissing = false
    this._placedTours = []
    this._tourPlace = getTourPlace()
    this._tourHistory = new TourHistory(this, place => {
      if (window.location.pathname !== '/map') return
      if (place) this._setTourPlace(place)
      else if (this._isTouring) this._leaveTours()
    })
    this._filteredPlaces = []
    this._dataLayers = []
    const layerSettings = getMapLayerSettings()
    // The Wikidata building layer is off until the user switches it on.
    this._hiddenOverlaysHandles = layerSettings?.hiddenOverlays ?? [
      WIKIDATA_LAYER_HANDLE,
    ]
    this._mapStyle = layerSettings?.style ?? 'base'
    this._overlayOpacity = layerSettings?.overlayOpacity ?? {}
    this._selected = ''
    this._valueSearch = ''
    this._searchFilter = DEFAULT_SEARCH_FILTER
    // What the details panel shows: null or one of
    // {type: 'place', handle, name}
    // {type: 'person', person, data, familyEvents}, with details filled in
    // once the person and their family events have loaded
    // {type: 'list', handles, name}, where null handles list every shown place
    // {type: 'wikidata', qid, label, lat, long}, where lat and long are null
    //   for a building that is not loaded
    this._selection = null
    // A selected person, whose own events replace the group while it lasts.
    this._personFilter = null
    // Whose places the user chose to see; null for the default. See _group.
    this._group = getMapGroup()
    // The people and families of the tree with their links; null until loaded.
    this._links = null
    this._linksFailed = false
    this._groupPersonName = ''
    this._pickingPerson = false
    this._groupCache = new Map()
    this._shownCount = null
    this._eventHandlesByPlace = new Map()
    this._personRouteEvents = EMPTY_ARRAY
    // Whether to zoom to the shown places once they are known. A return to the
    // map keeps the last view if it still shows any of them.
    this._fitPending = true
    this._keepViewport = getMapViewport() !== null
    this._instantFirstPlacement = !this._keepViewport
    // A place the person panel points at while a person is selected.
    this._hoveredPlace = ''
    // Intentionally non-reactive: only read on filter-change events, never
    // needs to trigger a re-render on its own.
    this._activeSearchQuery = ''
    this._bounds = {}
    // The year of the slider: the historical map's date and the centre of the
    // time filter.
    this._year = new Date().getFullYear() - 50
    this._yearSpan = 50
    // Whether places are filtered to _year ± _yearSpan.
    this._timeFilter = false
    // Selected event types; places need an event of one of them.
    this._eventTypes = []
    // Event types occurring in the tree, most frequent first.
    this._availableEventTypes = []
    this._minYear = 1500
    this._pendingPlace = null
    this._pendingPerson = null
    this._zoom = getMapViewport()?.zoom ?? DEFAULT_ZOOM
    this._wikidata = new WikidataBuildingsController(this)
    // KML, GPX and GeoJSON files of the selected place.
    this._placeVectors = new PlaceVectorsController(this, {
      apiGet: endpoint => this.appState.apiGet(endpoint),
      isHidden: handle => this._hiddenOverlaysHandles.includes(handle),
      fitBounds: bounds => this._mapEl?.fitBounds(bounds),
    })
  }

  get _searchbox() {
    return this.renderRoot?.querySelector('grampsjs-map-searchbox')
  }

  connectedCallback() {
    super.connectedCallback()
    this._boundPlaceSelected = e => this._handleExternalPlaceSelected(e)
    this._boundPersonSelected = e => this._handleExternalPersonSelected(e)
    this._boundPlaceActive = e => this._handlePlaceActive(e)
    window.addEventListener('map:place-selected', this._boundPlaceSelected)
    window.addEventListener('map:person-selected', this._boundPersonSelected)
    window.addEventListener('map:place-active', this._boundPlaceActive)
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    window.removeEventListener('map:place-selected', this._boundPlaceSelected)
    window.removeEventListener('map:person-selected', this._boundPersonSelected)
    window.removeEventListener('map:place-active', this._boundPlaceActive)
  }

  _handleExternalPlaceSelected({detail}) {
    this._pendingPlace = detail
    this._applyPendingPlace()
  }

  _applyPendingPlace() {
    if (!this._pendingPlace) return
    if (!this._mapEl?._map) {
      requestAnimationFrame(() => this._applyPendingPlace())
      return
    }
    const place = this._pendingPlace
    this._pendingPlace = null
    // Defer one frame so the browser has computed layout after display:none →
    // display:block, then resize before flyTo so MapLibre knows its dimensions.
    requestAnimationFrame(() => {
      this._mapEl._map.resize()
      this._handlePlaceSelected(place)
    })
  }

  _handlePlaceActive(e) {
    this._hoveredPlace = e.detail.handle ?? ''
  }

  _handleExternalPersonSelected({detail: {person}}) {
    this._pendingPerson = person
    this._applyPendingPerson()
  }

  _applyPendingPerson() {
    if (!this._pendingPerson) return
    if (!this._mapEl?._map) {
      requestAnimationFrame(() => this._applyPendingPerson())
      return
    }
    const person = this._pendingPerson
    this._pendingPerson = null
    requestAnimationFrame(() => {
      this._mapEl._map.resize()
      this._handlePersonSelected(person)
    })
  }

  // eslint-disable-next-line class-methods-use-this
  _hasCoords(obj) {
    const lat = parseFloat(obj?.profile?.lat)
    const long = parseFloat(obj?.profile?.long)
    return (
      obj?.profile?.lat != null &&
      !Number.isNaN(lat) &&
      obj?.profile?.long != null &&
      !Number.isNaN(long) &&
      !(lat === 0 && long === 0)
    )
  }

  _select(selection) {
    if (selection) this._setTourPlace(null)
    this._selection = selection
    this._hoveredPlace = ''
    this._placeVectors.cancel()
    this._pickingPerson = false
    this._fitPending = false
    if (selection?.type !== 'person' && this._personFilter) {
      this._clearPersonFilter()
    }
  }

  get _personSelection() {
    return this._selection?.type === 'person' ? this._selection : null
  }

  // The slider has an effect while it filters or dates the historical map.
  get _timeSliderEnabled() {
    return this._timeFilter || this._mapStyle === 'ohm'
  }

  // The group in effect: the user's choice while it still applies, otherwise
  // their own family or, without a link to a person, everyone. Undefined until
  // that is known.
  get _activeGroup() {
    if (this._linksFailed) return EVERYONE
    const {linkedPerson} = this.appState
    const group = this._group
    if (group?.kind === GROUP_ALL) return EVERYONE
    if (linkedPerson === undefined || !this._links) return undefined
    const scope = SCOPES.includes(group?.scope) ? group.scope : SCOPE_BOTH
    if (group?.kind === GROUP_FATHER || group?.kind === GROUP_MOTHER) {
      const person = this._findOwnParent(group.kind)
      if (person) return {kind: group.kind, person}
    }
    if (group?.kind === GROUP_PERSON) {
      if (this._links.people.has(group.person)) return {...group, scope}
    }
    if (this._links.people.has(linkedPerson?.handle)) {
      return {kind: GROUP_MINE, person: linkedPerson.handle, scope}
    }
    return EVERYONE
  }

  // The handle of the signed-in user's father or mother, if the tree has them.
  _findOwnParent(role) {
    const {linkedPerson} = this.appState
    return this._links && linkedPerson
      ? findParent(this._links, linkedPerson.handle, role)
      : undefined
  }

  // The members of a group with their events, and the handles of those events.
  _groupMembers(group) {
    if (!this._links) return null
    const key = JSON.stringify([group.kind, group.person, group.scope])
    if (!this._groupCache.has(key)) {
      const links = this._links
      let members
      if (group.kind === GROUP_ALL) members = findEveryone(links)
      else if (group.kind === GROUP_FATHER || group.kind === GROUP_MOTHER) {
        members = findParentSide(links, group.person)
      } else members = findRelatives(links, group.person, group.scope)
      const events = eventsByMember(links, members)
      this._groupCache.set(key, {
        events,
        eventHandles: new Set([...events.values()].flat()),
      })
    }
    return this._groupCache.get(key)
  }

  // The events that places need to be shown: null for any place, undefined
  // while loading.
  get _shownEventHandles() {
    if (this._personFilter) return this._personFilter.eventHandles ?? undefined
    const group = this._activeGroup
    if (!group) return undefined
    if (group.kind === GROUP_ALL) return null
    return this._groupMembers(group).eventHandles
  }

  get _highlightedHandles() {
    if (this._selection?.type === 'place') return [this._selection.handle]
    if (this._hoveredPlace) return [this._hoveredPlace]
    return EMPTY_ARRAY
  }

  // The tours that the reader can see. Without any, their place in them waits.
  get _isTouring() {
    return this._tourPlace !== null && this._placedTours.length > 0
  }

  get _tourStops() {
    const {key} = this._isTouring ? this._tourPlace : {}
    return (
      this._placedTours.find(tour => tour.key === key)?.stops ?? EMPTY_ARRAY
    )
  }

  _setTourPlace(place) {
    if (place === this._tourPlace) return
    const wasTouring = this._isTouring
    this._tourPlace = place
    saveTourPlace(place)
    if (this.active) this._tourHistory.show(place)
    if (this._isTouring) {
      if (!wasTouring) this._viewBeforeTour = getMapViewport()
      this._fitTour()
    }
  }

  // Closing the tours brings back the map as it was, and the button that opened
  // them.
  async _leaveTours() {
    const view = this._viewBeforeTour
    this._setTourPlace(null)
    await this.updateComplete
    this._mapEl?._map?.resize()
    if (view) {
      this._mapEl?._map?.jumpTo({center: [view.lng, view.lat], zoom: view.zoom})
    } else {
      this._fitPending = true
      this._keepViewport = false
      this._fitShownPlaces()
    }
    const filter = this.renderRoot.querySelector('grampsjs-map-family-filter')
    await filter?.updateComplete
    filter?.renderRoot.querySelector('.tours')?.focus()
  }

  _handleTourChange({detail}) {
    if (detail) this._setTourPlace(detail)
    else this._leaveTours()
  }

  // The map has to take its new size before anything can fit into it.
  async _fitTour() {
    await this.updateComplete
    const stops = this._tourStops
    if (!stops.length || !this._mapEl?._map || this._isMapHidden) return
    this._mapEl._map.resize()
    this._mapEl.fitBounds(tourBounds(stops, this._tourPlace.index), {
      // clear of the buttons on the right
      padding: {top: 40, right: 75, bottom: 40, left: 40},
      maxZoom: 11,
    })
  }

  async _fetchTours() {
    if (!this.appState.permissions?.canViewPrivate) return
    // a failed refresh ends no tour
    const found = await fetchTours(this.appState.auth)
    this._tours = found ?? this._tours
    // The reader was in a tour before a reload, and it does not come back.
    this._toursMissing =
      !found && !this._tours.length && this._tourPlace !== null
    if (this._toursMissing && this.active) this._tourHistory.show(null)
    this._placeTours()
  }

  // Both the tours and the places arrive in their own time, perhaps while
  // another page is open, when nothing here updates.
  _placeTours() {
    const wasTouring = this._isTouring
    this._placedTours = placeTours(this._tours, this._dataPlaces)
    if (this._isTouring && !wasTouring) {
      if (this.active) this._tourHistory.show(this._tourPlace)
      this._fitTour()
    }
  }

  get _placesForMap() {
    if (this._tourStops.length) return EMPTY_ARRAY
    const selectedHandle =
      this._selection?.type === 'place' ? this._selection.handle : null
    const selectedPlace =
      selectedHandle &&
      !this._filteredPlaces.some(place => place.handle === selectedHandle)
        ? this._dataPlaces.find(place => place.handle === selectedHandle)
        : null
    const places = selectedPlace
      ? [...this._filteredPlaces, selectedPlace]
      : this._filteredPlaces
    return places
      .filter(place => this._hasCoords(place))
      .map(({handle, profile: {name, lat, long}}) => ({
        handle,
        name,
        lat,
        long,
      }))
  }

  // The handles of the stories that show now, by place. With the Stories choice,
  // that is every story of the people on the map. Without it, the whole world
  // shows only those with the tag, and a closer look or a family shows the rest.
  get _shownStories() {
    const group = this._personFilter ? null : this._activeGroup
    if (
      this._stories ||
      group?.kind !== GROUP_ALL ||
      this._zoom >= STORY_ZOOM
    ) {
      return this._storyHandlesByPlace
    }
    const shown = new Map()
    this._storyHandlesByPlace.forEach((handles, place) => {
      const tagged = [...handles].filter(story => this._highlights.has(story))
      if (tagged.length) shown.set(place, new Set(tagged))
    })
    return shown
  }

  get _shownStoryPlaces() {
    const shown = this._shownStories
    return this._storyPlaces.filter(({handle}) => shown.has(handle))
  }

  // One entry for each story, so that a pin can count those of one place.
  get _storiesForMap() {
    if (this._tourStops.length) return EMPTY_ARRAY
    const shown = this._shownStories
    return this._storyPlaces.flatMap(({handle, profile: {name, lat, long}}) =>
      [...(shown.get(handle) ?? [])].map(() => ({handle, name, lat, long}))
    )
  }

  renderContent() {
    const saved = getMapViewport()
    const center = saved ? [saved.lat, saved.lng] : this._getMapCenter()
    const zoom = saved ? saved.zoom : DEFAULT_ZOOM
    return html`<div class="page">
        ${this._isTouring ? '' : this._renderFamilyFilter()}
        <div class="stage ${this._isTouring ? 'touring' : ''}">
          <grampsjs-map
            .appState="${this.appState}"
            .instantFirstPlacement="${this._instantFirstPlacement}"
            layerSwitcher
            locateControl
            width="100%"
            height="100%"
            latitude="${center[0]}"
            longitude="${center[1]}"
            year="${this._year}"
            mapid="map-mapview"
            mapStyle="${this._mapStyle}"
            .overlays="${this._getOverlaysForLayerSwitcher()}"
            @map:layerchange="${this._handleLayerChange}"
            @map:load="${this._handleMapLoad}"
            @map:moveend="${this._handleMoveEnd}"
            @map:overlay-toggle="${this._handleOverlayToggle}"
            @map:overlay-opacity="${this._handleOverlayOpacity}"
            @map:marker-clicked="${this._handleMapMarkerClicked}"
            @map:cluster-clicked="${this._handleMapClusterClicked}"
            @map:wikidata-clicked="${this._handleWikidataClicked}"
            id="map"
            zoom="${zoom}"
            >${this._renderLayers()} ${this._renderVectorLayers()}
            ${this._renderWikidataLayer()}
            <grampsjs-map-person-lines-layer
              .events="${this._personRouteEvents}"
              .places="${this._personFilter
                ? this._filteredPlaces
                : EMPTY_ARRAY}"
            ></grampsjs-map-person-lines-layer>
            <grampsjs-map-tour-layer
              .stops="${this._tourStops}"
              .index="${this._tourPlace?.index ?? -1}"
              @map:tour-stop="${({detail: {index}}) =>
                this._setTourPlace({key: this._tourPlace.key, index})}"
            ></grampsjs-map-tour-layer>
            <grampsjs-map-places-layer
              .places="${this._placesForMap}"
              .stories="${this._storiesForMap}"
              ?onlyStories="${this._stories}"
              .highlightedHandles="${this._highlightedHandles}"
            ></grampsjs-map-places-layer
          ></grampsjs-map>
          ${this._isTouring
            ? html`<grampsjs-map-tours
                .appState="${this.appState}"
                .tours="${this._placedTours}"
                .place="${this._tourPlace}"
                @map:tour-change="${this._handleTourChange}"
              ></grampsjs-map-tours>`
            : ''}
          ${this._wikidataVisible && this._zoom < WIKIDATA_MIN_ZOOM
            ? html`<div class="wikidata-hint">
                ${this._('Zoom in to see Wikidata buildings')}
              </div>`
            : ''}
          ${this._renderStoryHint()} ${this._renderToursMissing()}
          <grampsjs-map-searchbox
            ?hidden="${this._isTouring}"
            @mapsearch:input="${this._handleSearchInput}"
            @mapsearch:clear="${this._handleSearchClear}"
            @mapsearch:selected="${this._handleSearchSelected}"
            @mapsearch:filter-change="${this._handleSearchFilterChange}"
            @map:filter-change="${this._handleFilterChange}"
            .appState="${this.appState}"
            year="${this._year}"
            yearSpan="${this._yearSpan}"
            ?timeFilter="${this._timeFilter}"
            .eventTypes="${this._availableEventTypes}"
            .selectedEventTypes="${this._eventTypes}"
            ?pickingPerson="${this._pickingPerson}"
            value="${this._valueSearch}"
            >${this._renderPlaceDetails()}</grampsjs-map-searchbox
          >
          ${this._renderEmpty()}
        </div>
      </div>
      <grampsjs-map-time-slider
        ?hidden="${this._isTouring}"
        min="${this._minYear}"
        value="${this._year}"
        span="${this._yearSpan}"
        ?timeFilter="${this._timeFilter}"
        ?disabled="${!this._timeSliderEnabled}"
        @timeslider:change="${this._handleTimeSliderChange}"
        .appState="${this.appState}"
      ></grampsjs-map-time-slider> `
  }

  _renderFamilyFilter() {
    const group = this._personFilter ? null : this._activeGroup
    return html`
      <grampsjs-map-family-filter
        .appState="${this.appState}"
        .group="${group ?? null}"
        ?father="${this._findOwnParent(GROUP_FATHER)}"
        ?mother="${this._findOwnParent(GROUP_MOTHER)}"
        ?linked="${Boolean(
          this._links?.people.has(this.appState.linkedPerson?.handle)
        )}"
        ?available="${this._links !== null}"
        ?picking="${this._pickingPerson}"
        personName="${this._groupPersonName}"
        count="${this._countLabel}"
        description="${this._groupDescription}"
        ?canList="${this._shownCount?.places > 0 ||
        this._shownStoryPlaces.length > 0}"
        ?hasStories="${this._storiesByPlace.size > 0}"
        ?stories="${this._stories}"
        ?hasTours="${this._placedTours.length > 0}"
        @map:tours-open="${this._openTours}"
        @map:stories-toggle="${this._handleStoriesToggle}"
        @map:group-change="${this._handleGroupChange}"
        @map:pick-person="${this._handlePickPerson}"
        @map:list-places="${this._handleListPlaces}"
      ></grampsjs-map-family-filter>
    `
  }

  // Stories means all of them, so a reader who never chose whose places to see
  // now sees everyone's. A branch that they did choose stays. Without the
  // stories, the earlier view comes back.
  _handleStoriesToggle() {
    this._stories = !this._stories
    if (this._stories && !this._group && !this._personFilter) {
      this._widened = this._activeGroup?.kind !== GROUP_ALL
      if (this._widened) this._group = EVERYONE
    } else if (!this._stories && this._widened) {
      this._widened = false
      this._group = null
    }
    this._applyPlaceFilter()
    const stories = this._shownStoryPlaces
    if (!this._stories || !stories.length) return
    if (this._viewport && this._showsAny(stories)) return
    this._keepViewport = false
    this._fitPending = true
    this._fitShownPlaces()
  }

  _openTours() {
    this._clearSearchBox()
    this._setTourPlace({key: '', index: -1})
  }

  // Until the tour is back, its steps are out of the history, so Back leaves
  // the map at once.
  _renderToursMissing() {
    if (!this._toursMissing || this._isTouring) return ''
    return html`<div class="tours-missing" role="alert">
      <span>${this._('Your tour could not be loaded.')}</span>
      <md-text-button @click="${this._fetchTours}"
        >${this._('Try again')}</md-text-button
      >
    </div>`
  }

  _renderStoryHint() {
    if (this._isTouring) return ''
    if (!this._stories || this._selection || this._storyPlaces.length) return ''
    return html`<div class="wikidata-hint" role="status">
      ${this._('No stories about these people yet.')}
    </div>`
  }

  get _countLabel() {
    if (!this._shownCount) return ''
    const {places, people} = this._shownCount
    const placesLabel =
      places === 1 ? this._('1 place') : this._('%s places', places)
    if (people === null) return `${placesLabel}.`
    const peopleLabel =
      people === 1 ? this._('1 person') : this._('%s people', people)
    return `${placesLabel}, ${peopleLabel}.`
  }

  // Says in plain words whose places are shown.
  get _groupDescription() {
    if (this._personFilter) {
      return this._(
        'Only the events of %s.',
        personProfileName(this._personFilter.person.profile) ||
          this._personFilter.person.gramps_id
      )
    }
    const group = this._activeGroup
    if (this._linksFailed) {
      return this._('Family links could not be loaded, so all places show.')
    }
    if (!group || !this._shownCount) return this._('Loading...')
    if (group.kind === GROUP_ALL) {
      const linked = this._links?.people.has(this.appState.linkedPerson?.handle)
      return linked
        ? this._('Every place in the tree.')
        : this._(
            'Every place in the tree. Choose a person to see only their family.'
          )
    }
    if (group.kind === GROUP_FATHER) {
      return this._(
        "Your father and your ancestors on his side, plus the ancestors' spouses."
      )
    }
    if (group.kind === GROUP_MOTHER) {
      return this._(
        "Your mother and your ancestors on her side, plus the ancestors' spouses."
      )
    }
    if (group.kind === GROUP_MINE) {
      return {
        [SCOPE_BOTH]: this._(
          'Your ancestors and descendants, plus spouses. No siblings, aunts, uncles, or cousins.'
        ),
        [SCOPE_ANCESTORS]: this._('You and your ancestors.'),
        [SCOPE_DESCENDANTS]: this._('You and your descendants, plus spouses.'),
      }[group.scope]
    }
    const name = this._groupPersonName
    if (!name) return ''
    return {
      [SCOPE_BOTH]: this._(
        'Ancestors and descendants of %s, plus spouses. No siblings, aunts, uncles, or cousins.',
        name
      ),
      [SCOPE_ANCESTORS]: this._('%s and all ancestors.', name),
      [SCOPE_DESCENDANTS]: this._(
        '%s and all descendants, plus spouses.',
        name
      ),
    }[group.scope]
  }

  get _hasEventFilters() {
    return this._timeFilter || this._eventTypes.length > 0
  }

  // Explains an empty map and offers the ways out.
  _renderEmpty() {
    if (this._isTouring) return ''
    if (this._shownCount?.places !== 0 || this._selection) return ''
    if (this._storiesForMap.length) return ''
    if (this._dataPlaces.length === 0) return ''
    const everyone =
      !this._personFilter && this._activeGroup?.kind === GROUP_ALL
    return html`
      <div class="empty" role="alert">
        <h2>${this._('No places to show')}</h2>
        <p>
          ${this._hasEventFilters
            ? this._('No events match your choice of family, years, and types.')
            : this._(
                'None of the events of these people has a place on the map yet.'
              )}
        </p>
        <div class="actions">
          ${everyone
            ? ''
            : html`<md-filled-button @click="${() => this._setGroup(EVERYONE)}"
                >${this._('Show everyone')}</md-filled-button
              >`}
          ${this._hasEventFilters
            ? html`<md-outlined-button
                @click="${() =>
                  this._handleFilterChange({
                    detail: {timeFilter: false, eventTypes: []},
                  })}"
                >${this._('Clear years and types')}</md-outlined-button
              >`
            : ''}
        </div>
      </div>
    `
  }

  _handleGroupChange({detail: {kind, person, scope}}) {
    this._setGroup({kind, person, scope})
  }

  _setGroup(group) {
    if (group.kind !== GROUP_PERSON) this._groupPersonName = ''
    this._group = group
    // from now on, it is the reader's own choice
    this._widened = false
    saveMapGroup(group)
    this._pickingPerson = false
    // A person's own places would hide the chosen ones.
    if (this._personFilter) this._clearSearchBox()
    this._fitPending = true
    this._keepViewport = false
    this._applyPlaceFilter()
  }

  _setPersonGroup(person, scope) {
    this._groupPersonName =
      personProfileName(person.profile, {unnamed: ''}) || person.gramps_id
    this._setGroup({kind: GROUP_PERSON, person: person.handle, scope})
  }

  // The saved choice holds no name, so look it up.
  async _fetchGroupPersonName() {
    if (this._group?.kind !== GROUP_PERSON) return
    const {person} = this._group
    const result = await this.appState.apiGet(
      `/api/people/${person}?profile=self&keys=handle,gramps_id,profile`
    )
    if (this._group?.person !== person || !result.data?.gramps_id) return
    this._groupPersonName =
      personProfileName(result.data.profile, {unnamed: ''}) ||
      result.data.gramps_id
  }

  _handlePickPerson() {
    if (this._pickingPerson) {
      this._clearSearchBox()
      return
    }
    this._clearSearchBox()
    this._searchFilter = TYPE_PERSON
    this._pickingPerson = true
    this._searchbox?.updateComplete?.then(() => this._searchbox.enterField())
  }

  _handleListPlaces() {
    this._showPlaceList(null, this._('Places'))
  }

  // Several stories can share one place, whose details tell them all.
  _handleMapClusterClicked({detail}) {
    const handles = [...new Set(detail.handles)]
    if (handles.length === 1) {
      this._handleMapMarkerClicked({detail: {handle: handles[0]}})
      return
    }
    this._showPlaceList(handles, this._('%s places here', handles.length))
  }

  // Lists places that the map cannot tell apart, or all that it shows.
  _showPlaceList(handles, name) {
    this._setTourPlace(null)
    this._placeVectors.cancel()
    this._hoveredPlace = ''
    if (!this._personFilter) this._valueSearch = ''
    // A selected person stays the filter, so not _select.
    this._selection = {type: 'list', handles, name}
    this._searchbox?.showDetails()
  }

  _renderPlaceList({handles, name}) {
    const listed = handles && new Set(handles)
    const stories = this._shownStories
    const all = new Set([...this._filteredPlaces, ...this._shownStoryPlaces])
    const places = [...all]
      .filter(
        place => this._hasCoords(place) && (!listed || listed.has(place.handle))
      )
      .sort((a, b) =>
        (a.profile.name ?? '').localeCompare(b.profile.name ?? '', undefined, {
          numeric: true,
        })
      )
    return html`
      <div class="place-list">
        <div class="head">
          <h2>${name}</h2>
          <md-icon-button
            aria-label="${this._('Close')}"
            @click="${() => {
              this._selection = null
            }}"
          >
            <grampsjs-icon path="${mdiClose}"></grampsjs-icon>
          </md-icon-button>
        </div>
        <md-list>
          ${places.map(
            place => html`<md-list-item
              type="button"
              @click="${() =>
                this._handlePlaceSelected(place, {flyTo: !listed})}"
              >${place.profile.name || this._('Place')}
              ${stories.has(place.handle)
                ? html`<span slot="supporting-text"
                    >${this._(
                      stories.get(place.handle).size === 1
                        ? '1 story'
                        : '%s stories',
                      stories.get(place.handle).size
                    )}</span
                  >`
                : ''}</md-list-item
            >`
          )}
        </md-list>
      </div>
    `
  }

  _renderPlaceDetails() {
    const selection = this._selection
    if (selection?.type === 'list') {
      return this._renderPlaceList(selection)
    }
    if (selection?.type === 'person') {
      return this._renderPersonBox(selection)
    }
    if (selection?.type === 'wikidata') {
      return html`
        <grampsjs-wikidata-building-box
          qid="${selection.qid}"
          label="${selection.label}"
          placeHandle="${this._placeAtBuilding(selection)}"
          .appState="${this.appState}"
          @wikidata:place-selected="${this._handleWikidataPlaceSelected}"
        ></grampsjs-wikidata-building-box>
      `
    }
    if (selection?.type !== 'place') {
      return ''
    }
    // Mount a new panel so the selected event handles never filter the
    // previous place's data while the new details are loading.
    return keyed(
      selection.handle,
      html`
        <grampsjs-place-box
          handle="${selection.handle}"
          name="${selection.name}"
          .eventHandles="${this._eventHandlesByPlace.get(selection.handle) ??
          null}"
          .storyHandles="${this._shownStories.get(selection.handle) ??
          EMPTY_HANDLES}"
          .appState="${this.appState}"
        ></grampsjs-place-box>
      `
    )
  }

  _renderPersonBox({person, data, familyEvents}) {
    return html`
      <grampsjs-person-box
        handle="${data ? person.handle : ''}"
        name="${personProfileName(person.profile, {unnamed: ''})}"
        .personData="${data}"
        .familyEvents="${familyEvents ?? EMPTY_ARRAY}"
        .appState="${this.appState}"
      >
        ${data && (person.gramps_id || data.gramps_id)
          ? [
              [SCOPE_ANCESTORS, 'Ancestors'],
              [SCOPE_DESCENDANTS, 'Descendants'],
            ].map(
              ([scope, label]) => html`<md-outlined-button
                slot="actions"
                @click="${() => this._handleShowRelatives(scope)}"
              >
                <grampsjs-icon
                  slot="icon"
                  path="${mdiFilterVariant}"
                  color="currentColor"
                  aria-hidden="true"
                ></grampsjs-icon>
                ${this._(label)}
              </md-outlined-button>`
            )
          : ''}
      </grampsjs-person-box>
    `
  }

  _handleLayerChange(e) {
    this._mapStyle = e.detail.style
    this._saveLayerSettings()
  }

  _saveLayerSettings() {
    saveMapLayerSettings({
      style: this._mapStyle,
      hiddenOverlays: this._hiddenOverlaysHandles,
      overlayOpacity: this._overlayOpacity,
    })
  }

  _handleFilterChange({detail: {timeFilter, yearSpan, eventTypes}}) {
    if (timeFilter !== undefined) this._timeFilter = timeFilter
    if (yearSpan !== undefined) this._yearSpan = yearSpan
    if (eventTypes !== undefined) this._eventTypes = eventTypes
    this._applyPlaceFilter()
  }

  updated(changed) {
    super.updated(changed)
    if (changed.has('active') && this.active) {
      if (this._mapEl?._map) {
        this._mapEl._map.resize()
        this._fitShownPlaces()
        if (this._isTouring) this._fitTour()
      }
      if (this._isTouring) this._tourHistory.show(this._tourPlace)
      this._applyPendingPlace()
      this._applyPendingPerson()
      // /map?stories starts with the stories.
      if (
        !this._stories &&
        new URLSearchParams(window.location.search).has('stories')
      ) {
        this._handleStoriesToggle()
        this._keepViewport = false
        this._fitPending = true
      }
      this._searchbox?.focus()
    }
    // The signed-in user's own person arrives after the view has started.
    if (
      changed.has('appState') &&
      changed.get('appState')?.linkedPerson !== this.appState.linkedPerson
    ) {
      if (!this._group && !this._selection) this._fitPending = true
      this._applyPlaceFilter()
    }
    const prevLang = changed.get('appState')?.i18n?.lang
    if (
      changed.has('appState') &&
      prevLang !== undefined &&
      prevLang !== this.appState?.i18n?.lang
    ) {
      this._updateWikidataBuildings({immediate: true})
    }
  }

  _handleOverlayToggle(event) {
    const {overlay, visible} = event.detail
    if (visible) {
      this._hiddenOverlaysHandles = [
        ...this._hiddenOverlaysHandles.filter(
          handle => handle !== overlay.handle
        ),
      ]
    } else if (visible === false) {
      this._hiddenOverlaysHandles = [
        ...this._hiddenOverlaysHandles.filter(
          handle => handle !== overlay.handle
        ),
        overlay.handle,
      ]
    }
    this._saveLayerSettings()
    if (visible) this._placeVectors.show(overlay.handle)
    if (overlay.handle === WIKIDATA_LAYER_HANDLE) {
      if (visible) {
        this._updateWikidataBuildings({immediate: true})
      } else {
        this._wikidata.cancel()
        if (this._selection?.type === 'wikidata') this._clearSearchBox()
      }
    }
  }

  // GrampsjsMap applies the opacity to the tile layer while the slider is
  // dragged; the view stores and saves the value the drag ends on.
  _handleOverlayOpacity(event) {
    const {overlay, opacity, final} = event.detail
    if (!final) return
    this._overlayOpacity = {...this._overlayOpacity, [overlay.handle]: opacity}
    this._saveLayerSettings()
  }

  _handleTimeSliderChange(event) {
    this._year = event.detail.value
    this._applyPlaceFilter()
  }

  _handleSearchInput(event) {
    this._activeSearchQuery = event.detail.value
    this._fetchDataSearch(event.detail.value)
  }

  _handleSearchClear() {
    this._nominatimAbort?.abort()
    this.loading = false
    this._valueSearch = ''
    this._activeSearchQuery = ''
    this._searchFilter = DEFAULT_SEARCH_FILTER
    this._pendingPlace = null
    this._pendingPerson = null
    this._pickingPerson = false
    this._clearPersonFilter()
    this._select(null)
  }

  _clearSearchBox() {
    this._searchbox?.clear()
  }

  _handleSearchSelected(event) {
    const {object, object_type: objectType} = event.detail
    if (this._pickingPerson) {
      const {scope} = this._activeGroup ?? {}
      this._clearSearchBox()
      this._setPersonGroup(object, scope ?? SCOPE_BOTH)
      return
    }
    if (objectType === TYPE_PERSON) {
      this._handlePersonSelected(object)
    } else if (objectType === TYPE_EXTERNAL) {
      this._handleExternalSelected(object)
    } else {
      this._handlePlaceSelected(object)
    }
  }

  _handleExternalSelected(object) {
    const lat = parseFloat(object.lat)
    const lon = parseFloat(object.long)
    if (!isNaN(lat) && !isNaN(lon)) {
      this.flyTo(lat, lon)
    }
    this._activeSearchQuery = ''
    this._valueSearch = object.name || object.display_name || ''
    this._select(null)
  }

  _handlePersonSelected(person) {
    this._activeSearchQuery = ''
    this._valueSearch = personProfileName(person.profile, {unnamed: ''})
    this._select({type: 'person', person, data: null})
    this._searchbox?.showDetails()
    this._loadPersonFilter(person, {fit: true})
  }

  _handleShowRelatives(scope) {
    const selection = this._personSelection
    if (!selection?.data) return
    const {person, data} = selection
    this._setPersonGroup(
      {
        handle: person.handle,
        gramps_id: person.gramps_id ?? data.gramps_id,
        profile: person.profile ?? data.profile,
      },
      scope
    )
  }

  _clearPersonFilter() {
    if (!this._personFilter) return
    this._personFilter = null
    this._fitPending = false
    this._applyPlaceFilter()
  }

  async _loadPersonFilter(person, {fit = false} = {}) {
    // Each selection or refresh owns its request. A pending filter has no matches.
    const filter = {person, eventHandles: null}
    this._personFilter = filter
    if (fit) {
      this._fitPending = true
      this._keepViewport = false
    }
    this._applyPlaceFilter()
    const eventHandles = await this._loadPersonDetails(filter)
    if (this._personFilter !== filter) return
    this._personFilter = {...filter, eventHandles}
    this._applyPlaceFilter()
  }

  async _loadPersonDetails(filter) {
    const {person} = filter
    const selection = this._personSelection
    const lang = this.appState.i18n.lang || 'en'
    const result = await this.appState.apiGet(
      `/api/people/${person.handle}?extend=all&profile=all&locale=${lang}`
    )
    if (this._personFilter !== filter) return EMPTY_HANDLES
    if (!('data' in result)) {
      if (this.appState.auth?.readingBlock) return null
      this._select(null)
      if (result.error) {
        fireEvent(this, 'grampsjs:error', {message: result.error})
      }
      return EMPTY_HANDLES
    }
    const familyEvents = await this._fetchFamilyEvents(result.data, filter)
    if (this._personFilter !== filter) return EMPTY_HANDLES
    if (!familyEvents) return null
    this._selection = {...selection, data: result.data, familyEvents}
    const events = [...(result.data.extended?.events ?? []), ...familyEvents]
    return new Set(events.map(event => event?.handle).filter(Boolean))
  }

  // The events of the families the person is a parent in that are not also
  // the person's own events, each with its profile.
  async _fetchFamilyEvents(extPerson, filter) {
    const ownHandles = new Set(
      (extPerson.event_ref_list || []).map(ref => ref.ref)
    )
    const handles = personAndFamilyEventHandles(extPerson).filter(
      handle => !ownHandles.has(handle)
    )
    if (handles.length === 0) return []
    const lang = this.appState.i18n.lang || 'en'
    const result = await fetchList(
      listReader(this.appState.apiGet, this.appState.auth),
      `/api/events/?handles=${handles.join(',')}&profile=self&locale=${lang}`
    )
    if (result.error) fireEvent(this, 'grampsjs:error', {message: result.error})
    if (filter && result.stalled) filter.stalled = true
    return result.data ?? null
  }

  // Before the first fit, the zoom level says nothing about the whole world, so
  // it takes in the stories with the tag.
  get _storyPlacesToFit() {
    const isWorld = !this._personFilter && this._activeGroup?.kind === GROUP_ALL
    if (this._stories || !isWorld) return this._storyPlaces
    return this._storyPlaces.filter(({handle}) =>
      [...this._storyHandlesByPlace.get(handle)].some(story =>
        this._highlights.has(story)
      )
    )
  }

  _fitShownPlaces() {
    if (
      !this._fitPending ||
      this._isTouring ||
      this._shownEventHandles === undefined ||
      this._placesRequest ||
      this._eventsRequest ||
      this._highlightsRequest ||
      !this._mapEl?._map ||
      this._isMapHidden
    ) {
      return
    }
    const places = [
      ...this._filteredPlaces.filter(place => this._hasCoords(place)),
      ...this._storyPlacesToFit,
    ]
    // An empty map stays where it is until other filters bring places back.
    if (places.length === 0) return
    if (this._keepViewport && !this._viewport) return
    this._fitPending = false
    if (this._keepViewport && this._showsAny(places)) return
    if (places.length === 1) {
      this.flyTo(
        parseFloat(places[0].profile.lat),
        parseFloat(places[0].profile.long)
      )
      return
    }
    const lats = places.map(p => parseFloat(p.profile.lat))
    const lngs = places.map(p => parseFloat(p.profile.long))
    this._mapEl?.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      {padding: this._fitPadding}
    )
  }

  // A map on a page that is not open has no size to fit anything into.
  get _isMapHidden() {
    return this._mapEl._map.getContainer?.().clientWidth === 0
  }

  // Keeps pins clear of the search box at the top, and of the open details,
  // which cover the left of a wide map.
  get _fitPadding() {
    const wide = (this._mapEl?.clientWidth ?? 0) > 1000
    return {
      top: 90,
      right: 60,
      bottom: 50,
      left: wide && this._selection ? 430 : 40,
    }
  }

  _showsAny(places) {
    const {west, south, east, north} = this._viewport
    return places.some(({profile: {lat, long}}) => {
      const [y, x] = [parseFloat(lat), parseFloat(long)]
      return y > south && y < north && x > west && x < east
    })
  }

  _handleSearchFilterChange(event) {
    this._searchFilter = event.detail.filter
    if (this._searchFilter !== TYPE_EXTERNAL) {
      this._nominatimAbort?.abort()
      this.loading = false
    }
    if (this._activeSearchQuery) {
      this._fetchDataSearch(this._activeSearchQuery)
    }
  }

  _handleMapMarkerClicked(e) {
    const place = this._dataPlaces.find(p => p.handle === e.detail.handle)
    if (place) this._handlePlaceSelected(place, {flyTo: false})
  }

  // The coordinates come from the loaded buildings, since those of the
  // clicked map feature are rounded.
  _handleWikidataClicked(e) {
    const {qid, label} = e.detail
    const building = this._wikidata.buildings.find(b => b.qid === qid)
    this._activeSearchQuery = ''
    this._select({
      type: 'wikidata',
      qid,
      label,
      lat: building?.lat ?? null,
      long: building?.long ?? null,
    })
    this._valueSearch = label
    this._searchbox?.showDetails()
  }

  // The tree's place at a selected building, or ''.
  _placeAtBuilding({lat, long}) {
    if (lat === null || long === null) return ''
    return findPlaceAt(this._dataPlaces, lat, long)
  }

  // A place created for or linked to the selected building. A new place is
  // missing from the loaded places until they have been fetched again.
  _handleWikidataPlaceSelected(e) {
    const {handle, name} = e.detail
    const place = this._dataPlaces.find(p => p.handle === handle) ?? {
      handle,
      profile: {name},
    }
    this._handlePlaceSelected(place, {flyTo: false})
  }

  _handlePlaceSelected(object, {flyTo = true} = {}) {
    this._activeSearchQuery = ''
    this._valueSearch = object.profile.name
    const selection = {
      type: 'place',
      handle: object.handle,
      name: object.profile.name ?? '',
    }
    this._select(selection)
    this._searchbox?.showDetails()
    if (
      flyTo &&
      object.profile.lat != null &&
      object.profile.long != null &&
      !(object.profile.lat === 0 && object.profile.long === 0)
    ) {
      this.flyTo(object.profile.lat, object.profile.long)
    }
    // A place without coordinates is shown by its map files alone.
    this._loadPlaceVectors(selection, {fit: flyTo && !this._hasCoords(object)})
  }

  // Draws the KML, GPX and GeoJSON files of the selected place. A place that no
  // longer exists closes the selection.
  async _loadPlaceVectors(selection, {fit = false} = {}) {
    const result = await this._placeVectors.load(selection.handle, {fit})
    if (result === 'missing') this._clearSearchBox()
  }

  async _reloadPlaceVectors() {
    const result = await this._placeVectors.reload()
    if (result === 'missing') this._clearSearchBox()
  }

  get _mapEl() {
    return this.renderRoot.querySelector('grampsjs-map')
  }

  flyTo(latitude, longitude) {
    this._mapEl.flyTo(latitude, longitude)
  }

  panTo(latitude, longitude) {
    this._mapEl.panTo(latitude, longitude)
  }

  setZoom(zoom) {
    this._mapEl._map.setZoom(zoom)
  }

  getZoom() {
    return this._mapEl._map.getZoom()
  }

  get _visibleOverlays() {
    return this._dataLayers.filter(
      obj => !hiddenPhoto(this.appState.hiddenPhotos, obj.handle, obj.checksum)
    )
  }

  _renderLayers() {
    return repeat(
      this._visibleOverlays,
      obj => obj.handle,
      obj => this._renderMapLayer(obj)
    )
  }

  _renderMapLayer(obj) {
    const boundsAttr = obj.attribute_list?.find(
      attr => attr.type === 'map:bounds'
    )?.value
    let bounds = null
    if (boundsAttr) {
      try {
        bounds = JSON.parse(boundsAttr)
      } catch {
        bounds = null
      }
    }
    return html`
      <grampsjs-map-tile-layer
        handle="${obj.handle}"
        checksum="${obj.checksum}"
        .bounds="${bounds}"
        .opacity="${this._overlayOpacity[obj.handle] ?? 1}"
        ?hidden="${this._hiddenOverlaysHandles.includes(obj.handle)}"
      ></grampsjs-map-tile-layer>
    `
  }

  _renderVectorLayers() {
    return repeat(
      this._visiblePlaceVectors.filter(
        l => l.data && !this._hiddenOverlaysHandles.includes(l.handle)
      ),
      layer => layer.handle,
      layer => html`
        <grampsjs-map-vector-layer
          handle="${layer.handle}"
          .data="${layer.data}"
        ></grampsjs-map-vector-layer>
      `
    )
  }

  get _visiblePlaceVectors() {
    return this._placeVectors.layers.filter(
      ({media}) =>
        !hiddenPhoto(this.appState.hiddenPhotos, media.handle, media.checksum)
    )
  }

  // eslint-disable-next-line class-methods-use-this
  get _wikidataEnabled() {
    return window.grampsjsConfig?.mapWikidata !== false
  }

  get _wikidataVisible() {
    return (
      this._wikidataEnabled &&
      !this._hiddenOverlaysHandles.includes(WIKIDATA_LAYER_HANDLE)
    )
  }

  _renderWikidataLayer() {
    if (!this._wikidataEnabled) return ''
    return html`
      <grampsjs-map-wikidata-layer
        .buildings="${this._wikidataVisible
          ? this._wikidata.buildings
          : EMPTY_ARRAY}"
        selectedQid="${this._selection?.type === 'wikidata'
          ? this._selection.qid
          : ''}"
        year="${this._year}"
        yearSpan="${this._yearSpan}"
        ?timeFilter="${this._timeFilter}"
        ?hidden="${!this._wikidataVisible}"
      ></grampsjs-map-wikidata-layer>
    `
  }

  _getOverlaysForLayerSwitcher() {
    const visibleLayers = this._visibleOverlays.filter(obj =>
      this._isLayerVisible(
        JSON.parse(
          obj.attribute_list?.filter(attr => attr.type === 'map:bounds')?.[0]
            ?.value
        )
      )
    )
    const toOverlay = obj => ({
      handle: obj.handle,
      desc: obj.desc,
      visible: !this._hiddenOverlaysHandles.includes(obj.handle),
      group: 'own',
      thumbnail: {handle: obj.handle, checksum: obj.checksum, mime: obj.mime},
    })
    // The selected place's files are listed wherever the map is.
    const overlays = [
      // only tile overlays will have the slider
      ...visibleLayers.map(obj => ({
        ...toOverlay(obj),
        opacity: this._overlayOpacity[obj.handle] ?? 1,
      })),
      ...this._visiblePlaceVectors.map(l => ({
        ...toOverlay(l.media),
        desc: l.media.desc || l.media.gramps_id,
        status: l.loading ? this._('Loading...') : '',
      })),
    ]
    if (!this._wikidataEnabled) return overlays
    return [
      ...overlays,
      {
        handle: WIKIDATA_LAYER_HANDLE,
        desc: this._('Wikidata buildings'),
        visible: this._wikidataVisible,
        group: 'external',
        color: `var(--grampsjs-map-building-color, ${BUILDING_COLOR})`,
        status: this._wikidataStatus,
      },
    ]
  }

  get _wikidataStatus() {
    if (this._zoom < WIKIDATA_MIN_ZOOM) {
      return this._('Zoom in to see Wikidata buildings')
    }
    if (this._wikidata.loading) return this._('Loading...')
    const viewport = this._viewport
    if (!viewport) return ''
    const years = this._timeFilter
      ? {year: this._year, span: this._yearSpan}
      : null
    // A status only explains an empty map; visible buildings need none.
    const count = countBuildingsInView(
      this._wikidata.buildings,
      viewport,
      years
    )
    return count === 0 ? this._('No buildings here') : ''
  }

  // The current map bounds as {west, south, east, north}, once known.
  get _viewport() {
    const bounds = this._bounds
    if (typeof bounds?.getWest !== 'function') return null
    return {
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
    }
  }

  _isLayerVisible(bounds) {
    if (Object.keys(this._bounds).length === 0) {
      return false
    }
    const mapBounds = this._bounds
    if (
      bounds[1][0] > mapBounds._sw.lat && // layer south > map south
      bounds[0][0] < mapBounds._ne.lat && // layer north < map north
      bounds[1][1] > mapBounds._sw.lng && // layer east > map west
      bounds[0][1] < mapBounds._ne.lng // layer west < map east
    ) {
      return true
    }
    return false
  }

  // The initial viewport is not saved: saving it would stop _fetchPlaces
  // from centring a first visit on the tree's places.
  _handleMapLoad(e) {
    this._bounds = e.detail.bounds
    this._zoom = e.detail.zoom
    // The saved layer settings can have the building layer switched on.
    this._updateWikidataBuildings({immediate: true})
    this._fitShownPlaces()
    if (this._isTouring) this._fitTour()
  }

  _handleMoveEnd(e) {
    this._bounds = e.detail.bounds
    const {center, zoom} = e.detail
    if (center && zoom != null) {
      saveMapViewport(center.lat, center.lng, zoom)
      this._zoom = zoom
    }
    this._updateWikidataBuildings()
  }

  _updateWikidataBuildings({immediate = false} = {}) {
    const viewport = this._viewport
    if (!this._wikidataVisible || !viewport) return
    const lang = this.appState.i18n.lang || 'en'
    if (immediate) {
      this._wikidata.fetch(viewport, this._zoom, lang)
    } else {
      this._wikidata.scheduleFetch(viewport, this._zoom, lang)
    }
  }

  _applyPlaceFilter() {
    const shown = this._shownEventHandles
    const filters = {
      years: yearRange(this._year, this._yearSpan, this._timeFilter),
      // Nothing shows while it is unknown whose places to show.
      eventHandles: shown === undefined ? EMPTY_HANDLES : shown,
    }
    const isStoryPlace = ({handle}) => this._storiesByPlace.has(handle)
    const {places, eventHandlesByPlace} = filterPlaces(
      // A place that only a story names is no pin of its own.
      this._dataPlaces.filter(
        place => !isStoryPlace(place) || this._eventsByPlace.has(place.handle)
      ),
      this._eventsByPlace,
      {...filters, eventTypes: this._eventTypes}
    )
    const stories = filterPlaces(
      this._dataPlaces.filter(
        place => isStoryPlace(place) && this._hasCoords(place)
      ),
      this._storiesByPlace,
      {
        ...filters,
        // a set of handles also names the stories of each place
        eventHandles: filters.eventHandles ?? this._storyHandles,
        eventTypes: EMPTY_ARRAY,
      }
    )
    this._storyPlaces = stories.places
    this._storyHandlesByPlace = stories.eventHandlesByPlace
    this._filteredPlaces = places
    this._eventHandlesByPlace = eventHandlesByPlace
    this._personRouteEvents = this._personFilter
      ? [...eventHandlesByPlace].flatMap(([place, handles]) =>
          this._eventsByPlace
            .get(place)
            .filter(event => handles.has(event.handle))
        )
      : EMPTY_ARRAY
    this._shownCount =
      shown === undefined || this._placesRequest || this._eventsRequest
        ? null
        : this._countShown()
    this._fitShownPlaces()
  }

  // The places on the map, and the people with an event at one of them. The
  // people are null while a single person is selected or without family links.
  _countShown() {
    const places = this._filteredPlaces.filter(place => this._hasCoords(place))
    const members = !this._personFilter && this._groupMembers(this._activeGroup)
    if (!members) return {places: places.length, people: null}
    const shownEvents = new Set()
    places.forEach(({handle}) => {
      const matching = this._eventHandlesByPlace.get(handle)
      if (matching) matching.forEach(event => shownEvents.add(event))
      else {
        this._eventsByPlace
          .get(handle)
          ?.forEach(event => shownEvents.add(event.handle))
      }
    })
    return {
      places: places.length,
      people: countMembersWithEvent(members.events, shownEvents),
    }
  }

  firstUpdated() {
    this._fetchPlaces()
    this._fetchFamilyLinks()
    this._fetchDataLayers()
    this._fetchEvents()
    this._fetchGroupPersonName()
    this._fetchTours()
  }

  async _fetchFamilyLinks() {
    const request = {}
    this._linksRequest = request
    const [people, families] = await Promise.all(
      [PEOPLE_URL, FAMILIES_URL].map(url => this.appState.apiGet(url))
    )
    if (request !== this._linksRequest) return
    this._linksFailed = ![people, families].every(({data}) =>
      Array.isArray(data)
    )
    this._groupCache.clear()
    this._links = this._linksFailed
      ? null
      : buildFamilyLinks(people.data, families.data)
    this._applyPlaceFilter()
  }

  _fetchDataAll() {
    this._fetchPlaces()
    this._fetchFamilyLinks()
    this._fetchDataLayers()
    this._fetchEvents()
    this._fetchTours()
    if (this._selection?.type === 'place') {
      this._reloadPlaceVectors()
    }
  }

  async _fetchDataSearch(value) {
    if (this._searchFilter === TYPE_EXTERNAL) {
      await this._fetchNominatim(value)
      return
    }
    const typeFilter = this._searchFilter || DEFAULT_SEARCH_FILTER
    const query = encodeURIComponent(prefixSearchQuery(value))
    const locale = this.appState.i18n.lang || 'en'
    const data = await this.appState.apiGet(
      `/api/search/?query=${query}&locale=${locale}&profile=self&page=1&pagesize=20&type=${typeFilter}`
    )
    this.loading = false
    if ('data' in data) {
      this.error = false
      this._searchbox?.setResults(data.data)
    } else if ('error' in data) {
      this.error = true
      this._errorMessage = data.error
      this._searchbox?.setResults([])
    }
  }

  async _fetchNominatim(value) {
    this._nominatimAbort?.abort()
    this._nominatimAbort = new AbortController()
    const lang = (this.appState.i18n.lang || 'en').replaceAll('_', '-')
    try {
      const res = await queryNominatim(value, {
        lang,
        signal: this._nominatimAbort.signal,
      })
      if (res.error) {
        this.error = true
        this._errorMessage =
          res.status === 429
            ? this._('Too many requests. Please try again later.')
            : this._('External search failed')
        this._searchbox?.setResults([])
      } else {
        this.error = false
        this._searchbox?.setResults(
          res.data.map(r => ({
            object_type: TYPE_EXTERNAL,
            object: {
              name: r.name,
              display_name: r.display_name,
              lat: r.lat,
              long: r.lon,
            },
          }))
        )
      }
    } catch (e) {
      return
    }
    this.loading = false
  }

  // Places with the shape {handle, profile: {name, lat, long}}
  async _getPlaces() {
    const data = await this.appState.apiGet('/api/places/coordinates/')
    if (!('data' in data)) return data
    return {
      data: data.data.map(({handle, name, lat, long}) => ({
        handle,
        profile: {name, lat, long},
      })),
    }
  }

  async _fetchPlaces() {
    const request = {}
    this._placesRequest = request
    const data = await this._getPlaces()
    if (request !== this._placesRequest) return
    this._placesRequest = null
    this.loading = false
    if ('data' in data) {
      this.error = false
      this._dataPlaces = data.data
      this._placeTours()
      this._applyPlaceFilter()
    } else if ('error' in data) {
      this.error = true
      this._errorMessage = data.error
    }
  }

  async _fetchEvents() {
    const request = {}
    this._eventsRequest = request
    const data = await this.appState.apiGet(
      '/api/events/?keys=date,handle,place,type'
    )
    if (request !== this._eventsRequest) return
    this._eventsRequest = null
    this.loading = false
    if ('data' in data) {
      this.error = false
      const placed = data.data.filter(event => event.place)
      const stories = placed.filter(isStory)
      this._dataEvents = placed.filter(event => !isStory(event))
      this._eventsByPlace = groupByPlace(this._dataEvents)
      this._storiesByPlace = groupByPlace(stories)
      this._fetchHighlights(stories)
      this._minYear = this._getMinYear()
      this._availableEventTypes = countEventTypes(this._dataEvents)
      this._applyPlaceFilter()
    } else if ('error' in data) {
      this.error = true
      this._errorMessage = data.error
    }
  }

  get _storyHandles() {
    return new Set(
      [...this._storiesByPlace.values()].flat().map(({handle}) => handle)
    )
  }

  // Only the stories need their tags, so one more request reads those.
  async _fetchHighlights(stories) {
    this._highlightsRequest = null
    if (!stories.length) return
    const request = {}
    this._highlightsRequest = request
    const handles = stories.map(({handle}) => handle).join(',')
    const {data, error} = await fetchList(
      this.appState.apiGet,
      `/api/events/?handles=${handles}&extend=tag_list&keys=handle,extended`
    )
    if (request !== this._highlightsRequest) return
    this._highlightsRequest = null
    if (error) {
      fireEvent(this, 'grampsjs:error', {message: error})
      return
    }
    this._highlights = new Set(
      (data ?? []).filter(isHighlight).map(({handle}) => handle)
    )
    this._fitShownPlaces()
  }

  _getMinYear() {
    const years = this._dataEvents
      ?.filter(event => event.place)
      ?.map(event => getGregorianYears(event.date)?.[0])
      ?.filter(y => y !== undefined)
    let minYear = Math.min(...years)
    const lastYear = new Date().getFullYear() - 1
    minYear = Math.min(minYear, lastYear)
    minYear = Math.max(minYear, 1) // disallow negative
    return minYear
  }

  async _fetchDataLayers() {
    const rules = {
      rules: [
        {
          name: 'HasAttribute',
          values: ['map:bounds', '*'],
          regex: true,
        },
      ],
    }
    const data = await fetchList(
      this.appState.apiGet,
      `/api/media/?rules=${encodeURIComponent(JSON.stringify(rules))}`
    )
    this.loading = false
    if ('data' in data) {
      this.error = false
      this._dataLayers = data.data
    } else if ('error' in data) {
      this.error = true
      this._errorMessage = data.error
    }
  }

  _getMapCenter() {
    if (this._dataPlaces.length === 0) {
      const saved = getMapViewport()
      return saved ? [saved.lat, saved.lng] : DEFAULT_CENTER
    }
    let x = 0
    let y = 0
    let n = 0
    for (let i = 0; i < this._dataPlaces.length; i += 1) {
      const p = this._dataPlaces[i]
      if (
        p?.profile?.lat !== undefined &&
        p?.profile?.lat !== null &&
        (p?.profile?.lat !== 0 || p?.profile?.long !== 0)
      ) {
        x += p.profile.lat
        y += p.profile.long
        n += 1
      }
    }
    if (n === 0) {
      const saved = getMapViewport()
      return saved ? [saved.lat, saved.lng] : DEFAULT_CENTER
    }
    x /= n
    y /= n
    return [x, y]
  }

  handleUpdateStaleData(resumed) {
    this._fetchDataAll()
    if (this._personFilter && !(resumed && this._personFilter.stalled)) {
      this._loadPersonFilter(this._personFilter.person)
    }
  }
}

window.customElements.define('grampsjs-view-map', GrampsjsViewMap)
