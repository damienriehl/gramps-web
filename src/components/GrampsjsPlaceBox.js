import {html, css} from 'lit'

import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import './GrampsjsEvents.js'
import './GrampsjsGallery.js'
import './GrampsjsIcon.js'
import './GrampsjsMapStory.js'
import {GrampsjsConnectedComponent} from './GrampsjsConnectedComponent.js'
import {sharedStyles} from '../SharedStyles.js'
import {isStory} from '../stories.js'
import {mdiMapMarkerOff, mdiMapMarkerQuestionOutline} from '@mdi/js'

// Someone who worked out where a lost village must have been says so in a note
// of the type "Estimated location" or one that starts with these words, or with
// a tag of that name.
const ESTIMATED = /^\s*estimated location\b/i

export function hasEstimatedLocation(place) {
  const {notes = [], tags = []} = place.extended ?? {}
  return (
    notes.some(
      note =>
        ESTIMATED.test(note?.type?.string ?? note?.type ?? '') ||
        ESTIMATED.test(note?.text?.string ?? '')
    ) || tags.some(tag => ESTIMATED.test(tag?.name ?? ''))
  )
}

export class GrampsjsPlaceBox extends GrampsjsConnectedComponent {
  static get styles() {
    return [
      sharedStyles,
      css`
        h2,
        h3,
        h4 {
          font-family: var(--grampsjs-body-font-family);
        }

        h2 {
          font-weight: 500;
          font-size: 22px;
          margin-top: 10px;
          margin-bottom: 0;
        }

        h3 {
          font-weight: 400;
          font-size: 18px;
          margin-top: 24px;
          margin-bottom: 7px;
        }

        h4 {
          margin-top: 2px;
          font-weight: var(--grampsjs-font-weight-body);
          font-size: 15px;
        }

        :host {
          font-size: 16px;
        }

        .show-all {
          margin-top: 12px;
        }

        .right {
          text-align: right;
          position: sticky;
          bottom: 0;
          background: var(--md-sys-color-surface-container-high);
          margin-top: 4px;
        }

        p {
          margin-top: 0.6em;
          margin-bottom: 0.6em;
        }

        p.no-coords,
        p.approximate {
          display: flex;
          align-items: center;
          gap: 4px;
          font-size: 13px;
          color: var(--md-sys-color-on-surface-variant);
          margin-top: 4px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      handle: {type: String},
      name: {type: String},
      // the events that match the filters of the map, or null without filters
      eventHandles: {attribute: false},
      // the stories on the map come first, or null while it shows none
      storyHandles: {attribute: false},
      _showAll: {state: true},
    }
  }

  constructor() {
    super()
    this.handle = ''
    this.name = ''
    this.eventHandles = null
    this.storyHandles = null
    this._showAll = false
  }

  getUrl() {
    if (!this.handle) return ''
    const lang = this.appState?.i18n?.lang || 'en'
    return `/api/places/${this.handle}?extend=all&profile=all&backlinks=true&locale=${lang}`
  }

  // The place type, unless unknown, followed by the enclosing places
  // eslint-disable-next-line class-methods-use-this
  _renderSubtitle(place) {
    const {profile} = place
    const type = place.place_type === 'Unknown' ? '' : profile?.type
    const parents = (profile?.parent_places ?? [])
      .map(obj => obj.name)
      .join(', ')
    const subtitle = [type, parents].filter(Boolean).join(' · ')
    return subtitle ? html`<h4>${subtitle}</h4>` : ''
  }

  renderContent() {
    const place = this._data?.data
    if (!place) return ''
    const all = place.extended?.backlinks?.event ?? []
    const stories = all.filter(
      ({handle}) => this.storyHandles?.has(handle) ?? false
    )
    // Without the stories on the map, one is an event like any other here.
    const kept = all.map(event => !this.storyHandles || !isStory(event))
    const events = all.filter((_, index) => kept[index])
    const profiles = (place.profile?.references?.event ?? []).filter(
      (_, index) => kept[index]
    )
    const matching = this._placeEvents(events, profiles, true)
    const others = this._placeEvents(events, profiles, false)
    const lat = place.lat
    const long = place.long
    const hasCoords =
      lat != null &&
      lat !== '' &&
      long != null &&
      long !== '' &&
      !(parseFloat(lat) === 0 && parseFloat(long) === 0)
    return html`
      <h2>${place.name?.value || place.title || this._('Place')}</h2>
      ${this._renderSubtitle(place)}
      ${hasCoords
        ? ''
        : html`<p class="no-coords">
            <grampsjs-icon
              path="${mdiMapMarkerOff}"
              height="16"
              width="16"
            ></grampsjs-icon>
            ${this._('No coordinates')}
          </p>`}
      ${hasCoords && hasEstimatedLocation(place)
        ? html`<p class="approximate">
            <grampsjs-icon
              path="${mdiMapMarkerQuestionOutline}"
              height="16"
              width="16"
            ></grampsjs-icon>
            ${this._('Approximate location')}
          </p>`
        : ''}
      ${stories.map(
        ({handle, description}) => html`<grampsjs-map-story
          handle="${handle}"
          title="${description}"
          .appState="${this.appState}"
        ></grampsjs-map-story>`
      )}
      ${place.media_list?.length
        ? html`
            <h3>${this._('Gallery')}</h3>
            <grampsjs-gallery
              .appState="${this.appState}"
              .media="${place.extended?.media || []}"
              .mediaRef="${place.media_list}"
            ></grampsjs-gallery>
          `
        : ''}
      ${this._renderEvents(this._('Events'), matching)}
      ${this._renderOtherEvents(others)}
      <div class="right">
        <md-text-button href="/place/${place.gramps_id}"
          >${this._('Show Details')}</md-text-button
        >
      </div>
    `
  }

  _renderEvents(title, {events, profiles}) {
    if (events.length === 0) return ''
    return html`
      <h3>${title}</h3>
      <grampsjs-events
        useSummary
        sorted
        hideAge
        .appState="${this.appState}"
        .data="${events}"
        .profile="${profiles}"
      ></grampsjs-events>
    `
  }

  // The events that the filters leave out, once the user asks for them.
  _renderOtherEvents(others) {
    const count = others.events.length
    if (count === 0) return ''
    if (this._showAll) {
      return this._renderEvents(this._('Other events here'), others)
    }
    return html`<md-outlined-button
      class="show-all"
      @click="${() => {
        this._showAll = true
      }}"
      >${this._('Show all events here')} (+${count})</md-outlined-button
    >`
  }

  // The events that match the filters, or those that do not.
  _placeEvents(events, profiles, matching) {
    const indices = events
      .map((_, index) => index)
      .filter(
        index =>
          (this.eventHandles?.has(events[index]?.handle) ?? true) === matching
      )
    return {
      events: indices.map(index => events[index]),
      profiles: indices.map(index => profiles[index]),
    }
  }

  renderLoading() {
    return html`
      <h2>
        ${this.name || html`<span class="skeleton skeleton-text">&nbsp;</span>`}
      </h2>
      <span class="skeleton skeleton-text" style="width:60%">&nbsp;</span>
      <span class="skeleton skeleton-text" style="width:80%">&nbsp;</span>
    `
  }
}

window.customElements.define('grampsjs-place-box', GrampsjsPlaceBox)
