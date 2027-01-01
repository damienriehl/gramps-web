import {fetchPages} from '../paging.js'
import {html} from 'lit'

import {GrampsjsViewObject} from './GrampsjsViewObject.js'
import {fireEvent} from '../util.js'
import {personName} from '../personName.js'
import {isGuestIdentity} from '../companionJoin.js'
import {CompanionPersonItems} from '../companionPersonItems.js'
import {companionRequest} from '../companionApi.js'
import {invitesKinConfirmation, isCloseKin} from '../companionKin.js'
import '../components/GrampsjsPerson.js'
import {
  addedRelative,
  halfSiblingSources,
  isFamilySlotItem,
  readHalfSiblingFamilies,
} from '../components/GrampsjsFamilyPicture.js'
import {
  canShowFamilyPicture,
  companionGrant,
  gainsCompanionLink,
  hasCompanionGrant,
  isAppliedCompanionResult,
  isOpenCompanionState,
} from '../companionDisplay.js'
import '../components/GrampsjsStories.js'
import {isTechnicalType} from '../technicalRecords.js'

export class GrampsjsViewPerson extends GrampsjsViewObject {
  static get properties() {
    return {
      homePersonDetails: {type: Object},
      _timelineData: {type: Array},
      _timelineLoading: {type: Boolean},
      _companionSaved: {state: true},
      _halfSiblingFamilies: {state: true},
      _kinConfirmation: {state: true},
    }
  }

  constructor() {
    super()
    this.homePersonDetails = {}
    this._className = 'person'
    this._companionItems = new CompanionPersonItems(this, (previous, items) =>
      this._onItemsLoaded(previous, items)
    )
    this._timelineData = []
    this._timelineLoading = false
    this._boundHandleTimelineNeeded = this._handleTimelineNeeded.bind(this)
    this._onVisibilityChange = () => {
      if (document.visibilityState === 'visible') this._checkWaitingItems()
    }
  }

  connectedCallback() {
    super.connectedCallback()
    document.addEventListener('visibilitychange', this._onVisibilityChange)
    this.addEventListener(
      'person:timeline-needed',
      this._boundHandleTimelineNeeded
    )
  }

  disconnectedCallback() {
    this._kinCheck?.controller.abort()
    this._kinCheck = null
    document.removeEventListener('visibilitychange', this._onVisibilityChange)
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
    this._timelineRequest = null
  }

  _refreshAfterCompanionSlotSave(afterNavigation) {
    super._refreshAfterCompanionSlotSave(afterNavigation)
    if (this._timelineRequest) this._fetchTimeline()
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
    const request = {}
    this._timelineRequest = request
    this._timelineLoading = true
    const url = `/api/people/${handle}/timeline?locale=${
      this.appState.i18n.lang || 'en'
    }&precision=1`
    fetchPages(this.appState.apiGet, url).then(result => {
      if (
        this._timelineRequest !== request ||
        this._data?.handle !== handle ||
        (!hasCompanionGrant(this.appState, grant) &&
          !gainsCompanionLink(grant, companionGrant(this.appState)))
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
    const grantChanged = !this._hasCurrentGrant()
    if (grantChanged) {
      const grant = companionGrant(this.appState)
      if (this._grant) {
        // The previous profile and relationship reads used a different grant.
        this._dataRequestId += 1
        // An initial link can arrive while the profile's photo form is open.
        // A newly available link cannot expose data read under the old grant.
        const initialLink = gainsCompanionLink(this._grant, grant)
        if (!initialLink) this._clearData()
        this._syncHalfSiblings(null)
        this.loading = false
        if (this.active && !changed.has('grampsId')) this._updateData(false)
      }
      this._grant = grant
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
    this._syncKinConfirmation(handle)
  }

  async _syncKinConfirmation(handle) {
    const {auth, identity, linkedPerson} = this.appState
    const eligible =
      handle &&
      linkedPerson?.handle &&
      linkedPerson.handle !== handle &&
      identity?.verified_link === true &&
      canShowFamilyPicture(this.appState) &&
      !this._companionItems.retryDisabled &&
      !this._companionItems.error &&
      this._companionItems.items.some(invitesKinConfirmation)
    const previous = this._kinCheck
    if (
      eligible &&
      previous?.person === this._data &&
      previous?.grant === this._grant &&
      previous?.identity === identity &&
      previous?.items === this._companionItems.items
    )
      return
    previous?.controller.abort()
    this._kinCheck = null
    this._kinConfirmation = false
    if (!eligible) return
    const controller = new AbortController()
    const request = {
      person: this._data,
      grant: this._grant,
      identity,
      items: this._companionItems.items,
      controller,
    }
    this._kinCheck = request
    try {
      const {person_confirmed: confirmed} = await companionRequest(
        auth,
        '/me/confirmations',
        {signal: controller.signal}
      )
      if (confirmed !== true || controller.signal.aborted) return
      const related = await isCloseKin(
        request.person,
        linkedPerson.handle,
        this.appState
      )
      if (
        related &&
        this.active &&
        this.isConnected &&
        this._kinCheck === request &&
        this._hasCurrentGrant() &&
        this._data === request.person &&
        this.appState.identity === identity &&
        canShowFamilyPicture(this.appState) &&
        !this._companionItems.retryDisabled &&
        !this._companionItems.error &&
        this._companionItems.items === request.items
      )
        this._kinConfirmation = true
    } catch {
      // The companion's usual vote controls remain available.
    }
  }

  _hasCurrentGrant() {
    return hasCompanionGrant(this.appState, this._grant)
  }

  _clearHalfSiblings() {
    this._halfSiblingRequest = null
    this._halfSiblingFamilies = []
  }

  _syncHalfSiblings(person, force = false) {
    if (!force && person === this._halfSiblingPerson)
      return this._halfSiblingRequest
    if (
      !person ||
      this._halfSiblingPerson?.handle !== person.handle ||
      halfSiblingSources(this._halfSiblingPerson) !== halfSiblingSources(person)
    )
      this._halfSiblingFamilies = []
    this._halfSiblingPerson = person
    const request = person && readHalfSiblingFamilies(person, this.appState)
    this._halfSiblingRequest = request
    request?.then(({families}) => {
      if (request === this._halfSiblingRequest && this._hasCurrentGrant())
        this._halfSiblingFamilies = families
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

  _checkWaitingItems() {
    if (
      this.active &&
      this._data?.gramps_id === this.grampsId &&
      this._hasCurrentGrant() &&
      canShowFamilyPicture(this.appState)
    )
      this._companionItems.sync(
        this._data.handle,
        this._companionAuth,
        true,
        this._grant
      )
  }

  _onItemsLoaded(previous, items) {
    if (
      !this.active ||
      this._data?.gramps_id !== this.grampsId ||
      !this._hasCurrentGrant() ||
      !canShowFamilyPicture(this.appState)
    )
      return
    const byId = new Map(items.map(item => [item.id, item]))
    const saved = this._companionSaved
    if (saved && !saved.applied) {
      const item = byId.get(saved.item.id)
      if (item && isOpenCompanionState(item.state))
        this._companionSaved = {...saved, item}
      else this._clearCompanionSave()
    }
    const handle = this._data?.handle
    if (
      previous.some(
        item =>
          item.kind === 'parent' &&
          isFamilySlotItem(item, handle) &&
          !isOpenCompanionState(byId.get(item.id)?.state)
      ) ||
      (saved?.slot.kind === 'parent' && !saved.applied && !this._companionSaved)
    )
      this._updateData(false, handle)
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
      ...(result.admin_review && {admin_review: true}),
    }
    const applied = isAppliedCompanionResult(result)
    this._companionItems.apply(item)
    if (applied) {
      const saved = {
        result,
        item,
        body,
        slot,
        applied,
        previous,
        previousHalfSiblingFamilies: this._halfSiblingFamilies,
      }
      await this._refreshPicture(saved)
    } else {
      this._saveRequest = null
      this._companionSaved = {result, item, body, slot, applied}
    }
  }

  async _onCompanionItem(event) {
    if (!event.currentTarget.isConnected || !this._hasCurrentGrant()) return
    const {item, undoMessage} = event.detail
    this._companionItems.apply(item)
    const saved = this._companionSaved
    if (saved?.item.id === item.id) {
      const receipt = {...saved, item, undoMessage}
      if (item.state === 'reversed')
        return this._refreshPicture({...receipt, reversing: true})
      if (saved.applied || isOpenCompanionState(item.state))
        this._companionSaved = receipt
      else this._clearCompanionSave()
    }
    if (
      event.type === 'companion:item-updated' &&
      ['applied', 'validated', 'reversed'].includes(item.state)
    )
      await this._updateData(false)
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
    this._companionSaved = {
      ...saved,
      relative: null,
      profileRefresh: retryRelationships ? null : 'loading',
      relationshipRefresh: retryRelationships ? 'loading' : null,
    }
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
      this._companionSaved = {
        ...this._companionSaved,
        profileRequestId: requestId,
        profileRefresh: null,
        relationshipRefresh: 'loading',
      }
      const families = this._syncHalfSiblings(person, !this._halfSiblingRequest)
      const relationship = await families
      if (
        !relationship?.success ||
        families !== this._halfSiblingRequest ||
        !isCurrent()
      )
        throw new Error()
      const {previous, previousHalfSiblingFamilies, ...receipt} =
        this._companionSaved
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
              receipt,
              relationship.families,
              previousHalfSiblingFamilies
            ),
      }
    } catch {
      if (isCurrent()) this.loading = false
      if (!sameReceipt()) return
      const receipt = this._companionSaved
      this._companionSaved = {
        ...receipt,
        ...(receipt.profileRefresh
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

  renderFab() {
    return this._companionAuth && canShowFamilyPicture(this.appState)
      ? ''
      : super.renderFab()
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
        .kinConfirmation=${this._kinConfirmation ? this._data.handle : ''}
        .companionSaved=${this._companionSaved}
        .halfSiblingFamilies=${this._halfSiblingFamilies}
        @companion:picture-saved=${this._onPictureSaved}
        @companion:person-editor=${() => {
          if (this.canEdit && canShowFamilyPicture(this.appState))
            this._activateEditMode()
        }}
        @companion:retry-picture-refresh=${this._retryPictureRefresh}
        @companion:check-waiting-items=${this._checkWaitingItems}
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
