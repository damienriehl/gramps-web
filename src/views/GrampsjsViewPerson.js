import {fetchPages} from '../paging.js'
import {html} from 'lit'

import {GrampsjsViewObject} from './GrampsjsViewObject.js'
import {fireEvent} from '../util.js'
import {personName} from '../personName.js'
import {isGuestIdentity} from '../companionJoin.js'
import {CompanionPersonItems} from '../companionPersonItems.js'
import '../components/GrampsjsPerson.js'
import {
  addedRelative,
  readHalfSiblings,
} from '../components/GrampsjsFamilyPicture.js'
import {canShowFamilyPicture} from '../companionDisplay.js'
import '../components/GrampsjsStories.js'
import {isTechnicalType} from '../technicalRecords.js'

export class GrampsjsViewPerson extends GrampsjsViewObject {
  static get properties() {
    return {
      homePersonDetails: {type: Object},
      _timelineData: {type: Array},
      _timelineLoading: {type: Boolean},
      _companionSaved: {state: true},
      _halfSiblings: {state: true},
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
    this._clearCompanionSave()
    this._syncHalfSiblings(null)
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
    const grant = this._grant
    this._timelineLoading = true
    const url = `/api/people/${handle}/timeline?locale=${
      this.appState.i18n.lang || 'en'
    }&precision=1`
    fetchPages(this.appState.apiGet, url).then(result => {
      if (
        this._data?.handle !== handle ||
        this._grant !== grant ||
        (grant && !this._hasCurrentGrant())
      )
        return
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
    const {auth, permissions} = this.appState
    const grantChanged = !this._hasCurrentGrant()
    if (grantChanged) {
      if (this._grant) {
        // The previous profile and relationship reads used a different grant.
        this._dataRequestId += 1
        this._clearData()
        this._syncHalfSiblings(null)
        this.loading = false
        if (this.active && !changed.has('grampsId')) this._updateData(false)
      }
      this._grant = {auth, session: auth?.session, permissions}
    }
    if (
      grantChanged ||
      changed.has('grampsId') ||
      !this.active ||
      !canShowFamilyPicture(this.appState)
    )
      this._clearCompanionSave()
    const handle =
      this.isConnected && this.active && this._data?.gramps_id === this.grampsId
        ? this._data.handle
        : ''
    this._companionItems.sync(
      handle,
      handle ? this._companionAuth : null,
      false,
      this._grant
    )
    this._syncHalfSiblings(
      handle && canShowFamilyPicture(this.appState) ? this._data : null
    )
  }

  _hasCurrentGrant() {
    const {auth, permissions} = this.appState
    return (
      this._grant?.auth === auth &&
      this._grant?.session === auth?.session &&
      this._grant?.permissions === permissions
    )
  }

  _clearHalfSiblings() {
    this._halfSiblingRequest = null
    this._halfSiblings = []
  }

  _syncHalfSiblings(person, force = false) {
    if (!force && person === this._halfSiblingPerson)
      return this._halfSiblingRequest
    this._halfSiblingPerson = person
    if (!person || this._halfSiblingHandle !== person.handle)
      this._halfSiblings = []
    this._halfSiblingHandle = person?.handle
    const request = person && readHalfSiblings(person, this.appState)
    this._halfSiblingRequest = request
    request?.then(({siblings}) => {
      if (request === this._halfSiblingRequest && this._hasCurrentGrant())
        this._halfSiblings = siblings
    })
    return request
  }

  // A Guest takes no part in suggestions, so the page shows them none.
  get _companionAuth() {
    return isGuestIdentity(this.appState) ? null : this.appState.auth
  }

  _pageTitle() {
    return personName(this._data, {unnamed: this._('Unknown')})
  }

  _clearCompanionSave() {
    this._saveRequest = null
    this._companionSaved = null
  }

  async _onPictureSaved({currentTarget, detail: {result, body, slot}}) {
    const previous = this._data
    if (
      !currentTarget.isConnected ||
      !this._hasCurrentGrant() ||
      slot.person !== previous?.handle
    )
      return
    const item = {
      ...result.item,
      ...(['birth', 'parent'].includes(body.kind) &&
        body.family && {family: body.family}),
      ...(body.kind === 'parent' && {parent_role: slot.role}),
    }
    const applied =
      result.applied || ['applied', 'validated'].includes(item.state)
    this._companionItems.apply(
      !applied && result.admin_review ? {...item, admin_review: true} : item
    )
    if (applied) {
      const saved = {
        result,
        item,
        body,
        slot,
        applied,
        previous,
        previousHalfSiblings: this._halfSiblings,
      }
      fireEvent(window, 'db:changed')
      await this._refreshPicture(saved)
    } else {
      this._saveRequest = null
      this._companionSaved = {result, item, body, slot, applied}
    }
  }

  async _onCompanionItem(event) {
    if (!event.currentTarget.isConnected || !this._hasCurrentGrant()) return
    const {item} = event.detail
    this._companionItems.apply(item)
    if (
      event.type === 'companion:item-updated' &&
      ['applied', 'validated', 'reversed'].includes(item.state)
    ) {
      const saved = this._companionSaved
      if (saved && saved.item.id === item.id && item.state === 'reversed') {
        await this._refreshPicture({...saved, item, reversing: true})
      } else await this._updateData(false)
    }
  }

  async _refreshPicture(saved, retryRelationships = false) {
    const grampsId = this.grampsId
    const grant = this._grant
    const request = {}
    this._saveRequest = request
    const sameReceipt = () =>
      this.active &&
      this.grampsId === grampsId &&
      this._grant === grant &&
      this._hasCurrentGrant() &&
      this._saveRequest === request
    let refreshing = {
      ...saved,
      relative: null,
      profileRefresh: retryRelationships ? null : 'loading',
      relationshipRefresh: retryRelationships ? 'loading' : null,
    }
    this._companionSaved = refreshing
    this._clearHalfSiblings()
    let requestId = this._dataRequestId
    const isCurrent = () => sameReceipt() && this._dataRequestId === requestId
    try {
      let person = this._data
      if (!retryRelationships) {
        const read = this._updateData(false, saved.slot.person)
        requestId = this._dataRequestId
        person = await read
        if (!person || !isCurrent()) throw new Error()
      }
      refreshing = {
        ...refreshing,
        profileRequestId: requestId,
        profileRefresh: null,
        relationshipRefresh: 'loading',
      }
      this._companionSaved = refreshing
      const siblings = this._syncHalfSiblings(person, !this._halfSiblingRequest)
      const relationship = await siblings
      if (
        !relationship?.success ||
        siblings !== this._halfSiblingRequest ||
        !isCurrent()
      )
        throw new Error()
      const {previous, previousHalfSiblings, ...receipt} = refreshing
      this._companionSaved = {
        ...receipt,
        reversing: false,
        undone: saved.reversing,
        relationshipRefresh: null,
        relative: saved.reversing
          ? null
          : addedRelative(
              person,
              previous,
              saved,
              relationship.siblings,
              previousHalfSiblings
            ),
      }
    } catch {
      if (isCurrent()) this.loading = false
      if (!sameReceipt()) return
      this._companionSaved = {
        ...refreshing,
        ...(refreshing.profileRefresh
          ? {profileRefresh: 'failed'}
          : {relationshipRefresh: 'failed'}),
      }
    }
  }

  _retryPictureRefresh() {
    const saved = this._companionSaved
    if (
      saved?.profileRefresh === 'failed' ||
      saved?.relationshipRefresh === 'failed'
    )
      return this._refreshPicture(
        saved,
        saved.relationshipRefresh === 'failed' &&
          saved.profileRequestId === this._dataRequestId
      )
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
        .companionSaved=${this._companionSaved}
        .halfSiblings=${this._halfSiblings}
        @companion:picture-saved=${this._onPictureSaved}
        @companion:retry-picture-refresh=${this._retryPictureRefresh}
        .companionUnavailable=${!!this._companionItems.error}
        .companionRetryDisabled=${this._companionItems.retryDisabled}
        .companionEnabled=${!!this._companionAuth}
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
