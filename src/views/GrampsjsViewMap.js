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
import '../components/GrampsjsOwnFamilyScope.js'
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
  TYPE_PLACE,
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
import {
  countEventTypes,
  eventTypeKey,
  filterPlaces,
  yearRange,
} from '../mapFilters.js'
import {
  EVERYONE as EVERYONE_SCOPE,
  MY_FAMILY,
  ownFamilyPreferenceKey,
  readOwnFamilyChoice,
  rememberOwnFamilyChoice,
} from '../ownFamily.js'
import {
  FAMILIES_URL,
  GROUP_ALL,
  GROUP_FATHER,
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

        grampsjs-own-family-scope {
          display: block;
          padding: 8px 20px 0;
        }

        @media (max-width: 599px) {
          grampsjs-own-family-scope {
            padding-inline: 12px;
          }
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

        .scope-notice {
          padding: 4px 12px;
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
      _mapLoading: {state: true},
      _mapFailure: {state: true},
      _toursLoading: {state: true},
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
    this._hoveredPlace = ''
    this._eventsByPlace = new Map()
    this._stories = false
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
    const savedGroup = getMapGroup()
    this._group = [GROUP_PERSON, GROUP_FATHER, GROUP_MOTHER].includes(
      savedGroup?.kind
    )
      ? savedGroup
      : null
    this._mapOverride = null
    this._familyKey = null
    this._linkedFamilyId = null
    this._mapLoading = false
    this._mapFailure = false
    this._toursLoading = false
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
    if (this.active) this._syncMapScope()
    this._applyPendingPlace()
  }

  _applyPendingPlace() {
    if (!this.active || !this._pendingPlace || !this._mapEl?._map) return
    const place = this._pendingPlace
    this._pendingPlace = null
    this._mapEl._map.resize()
    this._handlePlaceSelected(place, {outside: true})
  }

  _handlePlaceActive(e) {
    this._hoveredPlace = e.detail.handle ?? ''
  }

  _handleExternalPersonSelected({detail: {person}}) {
    this._pendingPerson = person
    if (this.active) this._syncMapScope()
    this._applyPendingPerson()
  }

  _applyPendingPerson() {
    if (!this.active || !this._pendingPerson || !this._mapEl?._map) return
    const person = this._pendingPerson
    this._pendingPerson = null
    this._mapEl._map.resize()
    this._handlePersonSelected(person)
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

  get _rememberedScope() {
    if (
      this._linkedFamilyId === null ||
      this._familyChoice === EVERYONE_SCOPE
    ) {
      return EVERYONE_SCOPE
    }
    return this._linkedFamilyId ? MY_FAMILY : null
  }

  get _scopeOverride() {
    return Boolean(
      this._mapOverride ||
        this._tourPlace ||
        this._pendingPlace ||
        this._pendingPerson
    )
  }

  get _familyScope() {
    return this._scopeOverride ? EVERYONE_SCOPE : this._rememberedScope
  }

  get _activeGroup() {
    if (this._mapLoading) return undefined
    if (
      this._familyScope === MY_FAMILY ||
      this._linksFailed ||
      ['selection', 'stories', 'search'].includes(this._mapOverride)
    )
      return EVERYONE
    const group = this._group
    if (!this._links) return EVERYONE
    const scope = SCOPES.includes(group?.scope) ? group.scope : SCOPE_BOTH
    if (group?.kind === GROUP_FATHER || group?.kind === GROUP_MOTHER) {
      const person = this._findOwnParent(group.kind)
      if (person) return {kind: group.kind, person}
    }
    if (group?.kind === GROUP_PERSON && this._links.people.has(group.person)) {
      return {...group, scope}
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
    if (this._mapLoading || this._mapFailure) return undefined
    if (this._familyScope !== MY_FAMILY && this._personFilter) {
      return this._personFilter.eventHandles ?? undefined
    }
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
    return this._tourPlace !== null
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
    if (this.active) this._syncMapScope()
    if (this.active && (!place || this._placedTours.length))
      this._tourHistory.show(place)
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
    if (!this._canUseTours || this._familyScope !== EVERYONE_SCOPE) return
    const request = {}
    this._toursRequest = request
    const session = this.appState.auth?.session
    this._toursLoading = true
    const found = await fetchTours(this.appState.auth)
    if (
      request !== this._toursRequest ||
      session !== this.appState.auth?.session
    ) {
      return
    }
    this._toursLoading = false
    // A failed refresh ends no tour.
    this._tours = found ?? this._tours
    this._toursMissing = !found && !this._tours.length
    if (this._toursMissing && this.active && this._isTouring)
      this._tourHistory.show(null)
    this._placeTours()
  }

  get _canUseTours() {
    return Boolean(this._familyKey && this.appState.permissions?.canViewPrivate)
  }

  _placeTours() {
    this._placedTours = placeTours(this._tours, this._dataPlaces)
    if (this._isTouring && this._placedTours.length) {
      if (this.active) this._tourHistory.show(this._tourPlace)
      this._fitTour()
    }
  }

  get _placesForMap() {
    if (this._tourStops.length || this._mapLoading || this._mapFailure)
      return EMPTY_ARRAY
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
      this._familyScope === MY_FAMILY ||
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
    if (this._tourStops.length || this._mapLoading || this._mapFailure)
      return EMPTY_ARRAY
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
        ${this._isTouring
          ? this._renderScopeNotice()
          : this._renderFamilyScope()}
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
                .status="${this._tourStatus}"
                @map:tour-retry="${this._retryTour}"
                @map:tour-change="${this._handleTourChange}"
              ></grampsjs-map-tours>`
            : ''}
          ${this._wikidataVisible && this._zoom < WIKIDATA_MIN_ZOOM
            ? html`<div class="wikidata-hint">
                ${this._('Zoom in to see Wikidata buildings')}
              </div>`
            : ''}
          ${this._renderStoryHint()}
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
            ?familyOnly="${this._familyScope === MY_FAMILY}"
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

  get _scopeNotice() {
    return this._scopeOverride && this._rememberedScope === MY_FAMILY
      ? this._('Showing everyone for this map selection.')
      : ''
  }

  _renderScopeNotice() {
    return this._scopeNotice
      ? html`<div class="scope-notice" role="status">${this._scopeNotice}</div>`
      : ''
  }

  _renderFamilyScope() {
    if (!this._familyKey) return ''
    const own = this._familyScope === MY_FAMILY
    return html`
      <grampsjs-own-family-scope
        .appState=${this.appState}
        .label=${this._('Whose places to show')}
        .linkedId=${this._linkedFamilyId}
        .scope=${this._familyScope}
        ?loading=${this._mapLoading && this._linkedFamilyId !== null}
        ?failed=${(own && this._mapFailure) ||
        (this._linkedFamilyId === undefined && this.appState.linkedPersonError)}
        .count=${own ? this._links?.people.size ?? -1 : -1}
        .message=${own &&
        !this._mapLoading &&
        this._shownCount?.places === 0 &&
        !this._storiesForMap.length
          ? this._(
              this._hasEventFilters &&
                this._dataPlaces.some(place => this._hasCoords(place))
                ? 'No events match your choice of family, years, and types.'
                : 'Your family has no places on the map yet.'
            )
          : ''}
        .notice=${this._scopeNotice}
        @family:scope-change=${({detail}) =>
          this._chooseFamilyScope(detail.scope)}
        @family:retry=${() => this._syncMapScope({refresh: true})}
      ></grampsjs-own-family-scope>
    `
  }

  _renderFamilyFilter() {
    const group = this._personFilter ? null : this._activeGroup
    return html`
      <grampsjs-map-family-filter
        .appState="${this.appState}"
        .group="${group ?? null}"
        ?ownScope=${Boolean(this._familyKey)}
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
        ?hasTours="${this._canUseTours &&
        (this._familyScope !== EVERYONE_SCOPE || this._placedTours.length > 0)}"
        @map:tours-open="${this._openTours}"
        @map:stories-toggle="${this._handleStoriesToggle}"
        @map:group-change="${this._handleGroupChange}"
        @map:pick-person="${this._handlePickPerson}"
        @map:list-places="${this._handleListPlaces}"
      ></grampsjs-map-family-filter>
    `
  }

  _handleStoriesToggle() {
    this._stories = !this._stories
    if (this._stories && this._familyScope === MY_FAMILY) {
      this._mapOverride = 'stories'
      this._syncMapScope()
    } else if (!this._stories && this._mapOverride === 'stories') {
      this._mapOverride = null
      this._syncMapScope()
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

  get _tourStatus() {
    if (this._toursMissing || this._mapFailure) return 'error'
    if (this._mapLoading || this._toursLoading) return 'loading'
    return this._placedTours.length ? '' : 'empty'
  }

  _retryTour() {
    if (this._mapFailure) this._syncMapScope({refresh: true})
    else this._fetchTours()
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
    if (people === null || this._familyScope === MY_FAMILY)
      return `${placesLabel}.`
    const peopleLabel =
      people === 1 ? this._('1 person') : this._('%s people', people)
    return `${placesLabel}, ${peopleLabel}.`
  }

  // Says in plain words whose places are shown.
  get _groupDescription() {
    if (this._familyScope !== EVERYONE_SCOPE) return ''
    if (this._mapFailure)
      return this._('The list could not be loaded. Please try again.')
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
    if (!group || !this._shownCount) {
      return this._familyKey ? '' : this._('Loading...')
    }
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
    if (this._isTouring || this._familyScope === MY_FAMILY) return ''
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
            : html`<md-filled-button
                @click="${() =>
                  this._familyKey
                    ? this._chooseFamilyScope(EVERYONE_SCOPE)
                    : this._setGroup(EVERYONE)}"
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
    saveMapGroup(group)
    this._pickingPerson = false
    // A person's own places would hide the chosen ones.
    if (this._personFilter) {
      this._personFilter = null
      this._mapOverride = 'group'
      this._clearSearchBox()
    }
    this._mapOverride = group.kind === GROUP_ALL ? null : 'group'
    this._syncMapScope()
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
    if (
      this._group?.kind !== GROUP_PERSON ||
      this._familyScope !== EVERYONE_SCOPE
    )
      return
    const {person} = this._group
    const request = this._mapRequest
    const result = await this.appState.apiGet(
      `/api/people/${person}?profile=self&keys=handle,gramps_id,profile`
    )
    if (
      !this._isMapRequestCurrent(request) ||
      this._group?.person !== person ||
      !result.data?.gramps_id
    )
      return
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
    this._mapOverride = 'picker'
    this._syncMapScope()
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
    if (selection?.type !== 'place' || this._mapLoading || this._mapFailure) {
      return ''
    }
    if (this._familyScope === MY_FAMILY) {
      if (!this._dataPlaces.some(place => place.handle === selection.handle))
        return ''
      const events = [
        ...(this._eventsByPlace.get(selection.handle) ?? []),
        ...(this._storiesByPlace.get(selection.handle) ?? []),
      ]
      const matching = this._eventHandlesByPlace.get(selection.handle)
      const stories = this._shownStories.get(selection.handle)
      return html`
        <div class="place-list">
          <h2>${selection.name || this._('Place')}</h2>
          <ul>
            ${events
              .filter(event =>
                isStory(event)
                  ? stories?.has(event.handle)
                  : !matching || matching.has(event.handle)
              )
              .map(event => {
                const year = getGregorianYears(event.date)?.[0]
                return html`<li>
                  ${this._(eventTypeKey(event.type))}${year ? ` · ${year}` : ''}
                </li>`
              })}
          </ul>
          <md-text-button
            @click=${() => {
              this._mapOverride = 'selection'
              this._syncMapScope()
            }}
            >${this._('Show Details')}</md-text-button
          >
        </div>
      `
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
      if (this._isTouring && this._placedTours.length)
        this._tourHistory.show(this._tourPlace)
      this._applyPendingPlace()
      this._applyPendingPerson()
      this._searchbox?.focus()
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
    this._searchRequest = null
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
    if (['selection', 'picker', 'search'].includes(this._mapOverride)) {
      this._mapOverride = null
      this._syncMapScope()
    }
  }

  _clearSearchBox() {
    this._searchbox?.clear()
  }

  _handleSearchSelected(event) {
    const {object, object_type: objectType} = event.detail
    if (this._pickingPerson) {
      const {scope} = this._activeGroup ?? {}
      this._mapOverride = 'group'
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
    this._mapOverride = 'selection'
    this._syncMapScope()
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
    const auth = this.appState.auth
    const session = auth?.session
    const current = () =>
      this._personFilter === filter &&
      this.appState.auth === auth &&
      auth?.session === session
    const lang = this.appState.i18n.lang || 'en'
    const result = await this.appState.apiGet(
      `/api/people/${person.handle}?extend=all&profile=all&locale=${lang}`
    )
    if (!current()) return EMPTY_HANDLES
    if (!('data' in result)) {
      if (this.appState.auth?.readingBlock) return null
      this._select(null)
      if (result.error) {
        fireEvent(this, 'grampsjs:error', {message: result.error})
      }
      return EMPTY_HANDLES
    }
    const familyEvents = await this._fetchFamilyEvents(result.data, filter)
    if (!current()) return EMPTY_HANDLES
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
    const {apiGet, auth} = this.appState
    const session = auth?.session
    const current = () =>
      !filter ||
      (this._personFilter === filter &&
        this.appState.auth === auth &&
        auth?.session === session)
    const get = url =>
      current() ? apiGet(url) : {error: 'Map request superseded'}
    const result = await fetchList(
      listReader(get, auth),
      `/api/events/?handles=${handles.join(',')}&profile=self&locale=${lang}`
    )
    if (result.error && current()) {
      fireEvent(this, 'grampsjs:error', {message: result.error})
    }
    if (filter && result.stalled) filter.stalled = true
    return result.data ?? null
  }

  // Before the first fit, the zoom level says nothing about the whole world, so
  // it takes in the stories with the tag.
  get _storyPlacesToFit() {
    const isWorld =
      this._familyScope !== MY_FAMILY &&
      !this._personFilter &&
      this._activeGroup?.kind === GROUP_ALL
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
    if (this._searchFilter === TYPE_PERSON || this._mapOverride === 'search') {
      this._mapOverride = this._searchFilter === TYPE_PERSON ? 'search' : null
      this._syncMapScope()
    }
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
    const place = this._dataPlaces.find(p => p.handle === handle)
    this._handlePlaceSelected(place ?? {handle, profile: {name}}, {
      flyTo: false,
      outside: !place && this._familyScope === MY_FAMILY,
    })
  }

  _handlePlaceSelected(object, {flyTo = true, outside = false} = {}) {
    if (
      !outside &&
      this._familyScope === MY_FAMILY &&
      !this._dataPlaces.some(({handle}) => handle === object.handle)
    )
      return
    if (outside || this._personFilter) {
      this._mapOverride = 'selection'
      this._syncMapScope()
    }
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

  // eslint-disable-next-line class-methods-use-this
  _overlayBounds(obj) {
    const raw = obj.attribute_list?.find(
      attr => attr.type === 'map:bounds'
    )?.value
    try {
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  }

  _renderMapLayer(obj) {
    const bounds = this._overlayBounds(obj)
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
      this._isLayerVisible(this._overlayBounds(obj))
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
    this._applyPendingPlace()
    this._applyPendingPerson()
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
    this._shownCount = shown === undefined ? null : this._countShown()
    this._fitShownPlaces()
  }

  // The places on the map, and the people with an event at one of them. The
  // people are null while a single person is selected or without family links.
  _countShown() {
    const places = this._filteredPlaces.filter(place => this._hasCoords(place))
    const group = this._activeGroup
    const members = !this._personFilter && group && this._groupMembers(group)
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

  willUpdate(changed) {
    super.willUpdate(changed)
    if (
      this.active &&
      (changed.has('active') || changed.has('appState') || this._isStale)
    ) {
      const entering = changed.has('active')
      // Resolve a changed preference and a stale map together on return.
      const refresh = this._isStale
      const request = this._mapRequest
      const linkedPersonChanged =
        changed.has('appState') &&
        changed.get('appState')?.linkedPerson?.handle !==
          this.appState.linkedPerson?.handle
      this._syncMapScope({entering, refresh})
      if (request === this._mapRequest && (entering || linkedPersonChanged)) {
        this._applyPlaceFilter()
      }
      if (
        refresh &&
        this._familyScope === EVERYONE_SCOPE &&
        this._personFilter &&
        !(this._resumeMapRead && this._personFilter.stalled)
      ) {
        this._loadPersonFilter(this._personFilter.person)
      }
      this._resumeMapRead = false
    }
  }

  _syncMapScope({entering = false, refresh = false} = {}) {
    if (!this.active) return
    const {auth, linkedPerson} = this.appState
    const key = ownFamilyPreferenceKey(this.appState)
    const accountChanged =
      this._familyKey !== key ||
      this._mapAuth !== auth ||
      this._mapSession !== auth?.session
    if (entering || accountChanged) {
      // This is also where a choice made on the People page takes effect.
      this._familyChoice = readOwnFamilyChoice(key)
    }
    if (entering) {
      // A new visit starts from the shared preference. Pending links and the
      // tab's current tour still take precedence.
      this._mapOverride = null
      this._personFilter = null
      this._pickingPerson = false
      if (this._selection?.type === 'person') this._selection = null
    }
    if (accountChanged && this._mapAuth) {
      this._mapOverride = null
      this._group = null
      this._groupPersonName = ''
      this._pickingPerson = false
      this._pendingPlace = null
      this._pendingPerson = null
      this._activeSearchQuery = ''
      this._valueSearch = ''
      this._searchFilter = DEFAULT_SEARCH_FILTER
      this._selection = null
      this._searchbox?.clear()
      this._personFilter = null
      this._placeVectors.cancel()
      this._tourPlace = null
      this._tours = []
      this._placedTours = []
      this._dataLayers = []
    }
    this._familyKey = key
    this._mapAuth = auth
    this._mapSession = auth?.session
    this._linkedFamilyId =
      key && linkedPerson === undefined
        ? undefined
        : (key && linkedPerson?.gramps_id) || null
    if (entering) this._applyMapLink()
    // Guest and limited accounts do not inherit an old tour.
    if (!key && this._tourPlace) this._tourPlace = null
    const scope = this._familyScope
    const id = scope === MY_FAMILY ? this._linkedFamilyId : null
    const previous = this._mapRequest
    if (
      !refresh &&
      !accountChanged &&
      previous?.scope === scope &&
      previous?.id === id
    ) {
      if (scope === EVERYONE_SCOPE && !this._toursRequest) this._fetchTours()
      return
    }
    const request = {scope, id, key, auth, session: auth?.session}
    this._isStale = false
    this._mapRequest = request
    this._searchRequest = null
    this._toursRequest = null
    this._toursLoading = false
    this._toursMissing = false
    this._placedTours = []
    this._clearMapData()
    if (!previous || accountChanged || refresh) this._fetchDataLayers()
    if (!scope) return
    const load = this._loadMapData(request)
    if (scope === EVERYONE_SCOPE) {
      this._fetchGroupPersonName()
      this._fetchTours()
    }
    return load
  }

  _applyMapLink() {
    const params = new URLSearchParams(window.location.search)
    const tour = params.get('tour')
    if (tour && this._familyKey) {
      const index = Number(params.get('stop') ?? -1)
      this._tourPlace = {
        key: tour,
        index: Number.isInteger(index) && index >= -1 ? index : -1,
      }
    }
    if (params.has('stories')) {
      this._stories = true
      this._mapOverride = 'stories'
      this._fitPending = true
      this._keepViewport = false
    }
  }

  _chooseFamilyScope(scope) {
    if (
      !this._familyKey ||
      this._familyKey !== ownFamilyPreferenceKey(this.appState) ||
      (scope === MY_FAMILY && !this.appState.linkedPerson?.gramps_id)
    )
      return
    rememberOwnFamilyChoice(this._familyKey, scope)
    this._familyChoice = scope
    this._mapOverride = null
    this._pendingPlace = null
    this._pendingPerson = null
    this._pickingPerson = false
    this._group = EVERYONE
    saveMapGroup(EVERYONE)
    this._personFilter = null
    if (this._selection?.type === 'person') this._selection = null
    this._fitPending = true
    this._keepViewport = true
    this._syncMapScope()
    // A temporary filter may have changed without a different server scope.
    this._applyPlaceFilter()
  }

  _clearMapData() {
    for (const layer of this.renderRoot?.querySelectorAll(
      'grampsjs-map-places-layer, grampsjs-map-person-lines-layer'
    ) ?? [])
      layer.clearForScopeChange()
    this._mapLoading = true
    this._mapFailure = false
    this._dataPlaces = []
    this._dataEvents = []
    this._hoveredPlace = ''
    this._eventsByPlace = new Map()
    this._storiesByPlace = new Map()
    this._highlights = EMPTY_HANDLES
    this._links = null
    this._linksFailed = false
    this._groupCache.clear()
    this._availableEventTypes = []
    this._placeVectors.cancel()
    this._nominatimAbort?.abort()
    if (this._searchbox) this._searchbox.data = []
    this._applyPlaceFilter()
  }

  _isMapRequestCurrent(request) {
    return Boolean(
      request &&
        request === this._mapRequest &&
        request.auth === this.appState.auth &&
        request.session === this.appState.auth?.session &&
        request.key === ownFamilyPreferenceKey(this.appState) &&
        (request.scope !== MY_FAMILY ||
          request.id === this.appState.linkedPerson?.gramps_id)
    )
  }

  async _loadMapData(request) {
    const own = request.scope === MY_FAMILY
    const selection = this._selection
    const get = async url =>
      !request.failed && this._isMapRequestCurrent(request)
        ? this.appState.apiGet(url)
        : {error: 'Map request superseded'}
    const read = async (url, allowFailure = false) => {
      const endpoint = own
        ? `${url}${
            url.includes('?') ? '&' : '?'
          }own_family=${encodeURIComponent(request.id)}`
        : url
      try {
        const result = await (own ? fetchList(get, endpoint) : get(endpoint))
        if (!Array.isArray(result?.data)) throw new Error(result?.error)
        return result.data
      } catch (error) {
        if (allowFailure && !own) return null
        throw error
      }
    }
    try {
      const [coordinates, people, families, events] = await Promise.all([
        read('/api/places/coordinates/'),
        read(PEOPLE_URL, true),
        read(FAMILIES_URL, true),
        read('/api/events/?keys=date,handle,place,type'),
      ])
      if (!this._isMapRequestCurrent(request)) return
      const placed = events.filter(event => event.place)
      const stories = placed.filter(isStory)
      const tags = await this._loadMapHighlights(stories, read, get, request)
      if (!this._isMapRequestCurrent(request)) return
      this._linksFailed = !people || !families
      this._links = !this._linksFailed
        ? buildFamilyLinks(people, families)
        : null
      this._dataPlaces = coordinates.map(({handle, name, lat, long}) => ({
        handle,
        profile: {name, lat, long},
      }))
      this._dataEvents = placed.filter(event => !isStory(event))
      this._eventsByPlace = groupByPlace(this._dataEvents)
      this._storiesByPlace = groupByPlace(stories)
      this._highlights = new Set(
        tags.filter(isHighlight).map(({handle}) => handle)
      )
      this._minYear = this._getMinYear()
      this._availableEventTypes = countEventTypes(this._dataEvents)
      this._mapLoading = false
      if (
        selection?.type === 'place' &&
        this._selection === selection &&
        (!own ||
          this._dataPlaces.some(({handle}) => handle === selection.handle))
      )
        this._reloadSelectedPlaceVectors()
      this._placeTours()
      this._applyPlaceFilter()
      if (this._activeSearchQuery)
        this._fetchDataSearch(this._activeSearchQuery)
    } catch (error) {
      if (!this._isMapRequestCurrent(request)) return
      request.failed = true
      this._clearMapData()
      this._mapLoading = false
      this._mapFailure = true
      if (!own) {
        this.error = true
        this._errorMessage =
          error.message ||
          this._('The list could not be loaded. Please try again.')
      }
    }
  }

  async _loadMapHighlights(stories, read, get, request) {
    if (!stories.length) return []
    const handles = stories
      .map(({handle}) => encodeURIComponent(handle))
      .join(',')
    const url = `/api/events/?handles=${handles}&extend=tag_list&keys=handle,extended`
    if (request.scope === MY_FAMILY) {
      const tags = await read(url)
      if (tags.length !== new Set(stories.map(({handle}) => handle)).size) {
        throw new Error('Incomplete story tags')
      }
      return tags
    }
    const {data, error} = await fetchList(get, url)
    if (error && this._isMapRequestCurrent(request)) {
      fireEvent(this, 'grampsjs:error', {message: error})
    }
    return data ?? []
  }

  _reloadSelectedPlaceVectors() {
    this._loadPlaceVectors(this._selection)
  }

  async _fetchDataSearch(value) {
    if (this._searchFilter === TYPE_EXTERNAL) {
      await this._fetchNominatim(value)
      return
    }
    if (this._familyScope !== EVERYONE_SCOPE) {
      const search = value.trim().toLocaleLowerCase()
      const places = this._dataPlaces
      this._searchbox?.setResults(
        places
          .filter(
            place =>
              search && place.profile.name?.toLocaleLowerCase().includes(search)
          )
          .slice(0, 20)
          .map(object => ({object_type: TYPE_PLACE, object}))
      )
      return
    }
    const request = {}
    this._searchRequest = request
    const mapRequest = this._mapRequest
    const typeFilter = this._searchFilter || DEFAULT_SEARCH_FILTER
    const query = encodeURIComponent(prefixSearchQuery(value))
    const locale = this.appState.i18n.lang || 'en'
    const data = await this.appState.apiGet(
      `/api/search/?query=${query}&locale=${locale}&profile=self&page=1&pagesize=20&type=${typeFilter}`
    )
    if (
      request !== this._searchRequest ||
      !this._isMapRequestCurrent(mapRequest)
    )
      return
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
    const {signal} = this._nominatimAbort
    const lang = (this.appState.i18n.lang || 'en').replaceAll('_', '-')
    try {
      const res = await queryNominatim(value, {
        lang,
        signal,
      })
      if (signal.aborted) return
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

  get _storyHandles() {
    return new Set(
      [...this._storiesByPlace.values()].flat().map(({handle}) => handle)
    )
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
    const request = {}
    this._layersRequest = request
    const auth = this.appState.auth
    const session = auth?.session
    const current = () =>
      request === this._layersRequest &&
      auth === this.appState.auth &&
      session === auth?.session
    const data = await fetchList(
      url =>
        current()
          ? this.appState.apiGet(url)
          : {error: 'Map request superseded'},
      `/api/media/?rules=${encodeURIComponent(JSON.stringify(rules))}`
    )
    if (!current()) return
    if ('data' in data) {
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
    this._resumeMapRead = resumed
    this._isStale = true
  }
}

window.customElements.define('grampsjs-view-map', GrampsjsViewMap)
