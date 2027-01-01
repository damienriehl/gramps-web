import {html} from 'lit'

import {
  canShowFamilyPicture,
  companionGrant,
  gainsCompanionLink,
  hasCompanionGrant,
} from '../companionDisplay.js'
import {GrampsjsViewObject} from './GrampsjsViewObject.js'
import '../components/GrampsjsFamily.js'

export class GrampsjsViewFamily extends GrampsjsViewObject {
  constructor() {
    super()
    this._className = 'family'
  }

  getUrl() {
    return `/api/families/?gramps_id=${this.grampsId}&locale=${
      this.appState.i18n.lang || 'en'
    }&profile=all&backlinks=true&extend=all&precision=1`
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    if (hasCompanionGrant(this.appState, this._grant)) return
    const previous = this._grant
    this._grant = companionGrant(this.appState)
    if (!previous || gainsCompanionLink(previous, this._grant)) return

    this._dataRequestId += 1
    this._clearData()
    this.loading = false
    this._disableEditMode()
    if (!changed.has('active') && !changed.has('grampsId'))
      this._updateData(false)
  }

  updated(changed) {
    super.updated(changed)
    const {page, pageId, pageId2} = this.appState.path ?? {}
    const requested =
      this.active && page === 'family' && pageId2 === 'edit' ? pageId : null
    if (!requested) this._openedEditorFor = null
    if (
      requested &&
      requested !== this._openedEditorFor &&
      this._data.gramps_id === requested &&
      this.canEdit &&
      canShowFamilyPicture(this.appState)
    ) {
      this._openedEditorFor = requested
      this._activateEditMode()
    }
  }

  renderElement() {
    return html`
      <grampsjs-family
        .data=${this._split.data}
        .technical=${this._split.technical}
        .appState="${this.appState}"
        .actions="${this.renderActions()}"
        ?edit="${this.edit}"
        ?canEdit="${this.canEdit}"
      ></grampsjs-family>
    `
  }
}

window.customElements.define('grampsjs-view-family', GrampsjsViewFamily)
