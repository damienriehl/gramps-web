import {fetchPages} from '../paging.js'
import {html} from 'lit'

import {GrampsjsViewObject} from './GrampsjsViewObject.js'
import {fireEvent} from '../util.js'
import {personName} from '../personName.js'
import {isGuestIdentity} from '../companionJoin.js'
import {CompanionPersonItems} from '../companionPersonItems.js'
import '../components/GrampsjsPerson.js'
import '../components/GrampsjsStories.js'
import {isTechnicalType} from '../technicalRecords.js'

export class GrampsjsViewPerson extends GrampsjsViewObject {
  static get properties() {
    return {
      homePersonDetails: {type: Object},
      _timelineData: {type: Array},
      _timelineLoading: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.homePersonDetails = {}
    this._className = 'person'
    this._companionItems = new CompanionPersonItems(this)
    this._timelineData = []
    this._timelineLoading = false
    this._boundHandleTimelineNeeded = this._handleTimelineNeeded.bind(this)
  }

  connectedCallback() {
    super.connectedCallback()
    this.addEventListener(
      'person:timeline-needed',
      this._boundHandleTimelineNeeded
    )
  }

  disconnectedCallback() {
    this.removeEventListener(
      'person:timeline-needed',
      this._boundHandleTimelineNeeded
    )
    super.disconnectedCallback()
  }

  _clearData() {
    super._clearData()
    this._timelineData = []
    this._timelineLoading = false
  }

  _handleTimelineNeeded() {
    if (!this._timelineData.length && !this._timelineLoading) {
      this._fetchTimeline()
    }
  }

  _fetchTimeline() {
    const handle = this._data?.handle
    if (!handle) return
    this._timelineLoading = true
    const url = `/api/people/${handle}/timeline?locale=${
      this.appState.i18n.lang || 'en'
    }&precision=1`
    fetchPages(this.appState.apiGet, url).then(result => {
      if (this._data?.handle !== handle) return
      this._timelineLoading = false
      if ('data' in result) {
        this._timelineData = result.data.filter(
          event => !isTechnicalType(event.type)
        )
      } else if ('error' in result) {
        fireEvent(this, 'grampsjs:error', {message: result.error})
      }
    })
  }

  getUrl() {
    return `/api/people/?gramps_id=${encodeURIComponent(
      this.grampsId
    )}&locale=${
      this.appState.i18n.lang || 'en'
    }&profile=all&backlinks=true&extend=all&precision=1`
  }

  shouldUpdate(changed) {
    return this.active || changed.get('active') === true
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    const handle =
      this.isConnected && this.active && this._data?.gramps_id === this.grampsId
        ? this._data.handle
        : ''
    this._companionItems.sync(handle, handle ? this._companionAuth : null)
  }

  // A Guest takes no part in suggestions, so the page shows them none.
  get _companionAuth() {
    return isGuestIdentity(this.appState) ? null : this.appState.auth
  }

  _pageTitle() {
    return personName(this._data, {unnamed: this._('Unknown')})
  }

  _onCompanionItem(event) {
    const {item} = event.detail
    this._companionItems.apply(item)
    if (
      event.type === 'companion:item-updated' &&
      ['applied', 'validated', 'reversed'].includes(item.state)
    ) {
      this._updateData(false)
    }
  }

  renderContent() {
    return this.active &&
      (this._missing || this._data?.gramps_id === this.grampsId)
      ? super.renderContent()
      : ''
  }

  renderElement() {
    return html`
      <grampsjs-person
        .data=${this._split.data}
        .technical=${this._split.technical}
        .appState="${this.appState}"
        .actions="${this.renderActions()}"
        .homePersonDetails=${this.homePersonDetails}
        .timelineData=${this._timelineData}
        .companionItems=${this._companionItems.items}
        .companionUnavailable=${!!this._companionItems.error}
        .companionRetryDisabled=${this._companionItems.retryDisabled}
        .companionEnabled=${this.active && !!this._companionAuth}
        @photo:updated=${() => this._updateData(false)}
        @companion:retry-items=${() => this._companionItems.retry()}
        @companion:item-updated=${this._onCompanionItem}
        @companion:item-conflict=${this._onCompanionItem}
        @companion:discussion-draft=${event =>
          this._companionItems.updateDraft(event.detail)}
        ?edit="${this.edit}"
        ?canEdit="${this.canEdit}"
      ></grampsjs-person>
      <grampsjs-stories
        .appState=${this.appState}
        person=${this._data.handle}
      ></grampsjs-stories>
    `
  }
}

window.customElements.define('grampsjs-view-person', GrampsjsViewPerson)
