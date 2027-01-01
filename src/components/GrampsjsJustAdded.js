import {css, html, LitElement, nothing} from 'lit'
import {mdiCheck} from '@mdi/js'

import {companionRequest} from '../companionApi.js'
import {
  canAddAtPlacement,
  canShowFamilyPicture,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsCompanionActions.js'
import './GrampsjsIcon.js'

export const gapSlots = {
  mother: {kind: 'parent', role: 'mother'},
  father: {kind: 'parent', role: 'father'},
  birth_year: {kind: 'correction', field: 'birth.date'},
  birth_place: {kind: 'correction', field: 'birth.place'},
  death_date: {kind: 'correction', field: 'death.date'},
}

export const canAskGap = (appState, saved) =>
  canShowFamilyPicture(appState) &&
  appState.companionFeatures?.gaps === true &&
  saved?.applied &&
  !saved.undone &&
  !saved.reversing &&
  !saved.profileRefresh &&
  !saved.relationshipRefresh &&
  (saved.slot.kind !== 'sibling' ||
    appState.companionFeatures?.siblings === true) &&
  ['birth', 'sibling', 'marriage', 'parent'].includes(saved.slot.kind)

export const renderJustAddedBadge = translate => html`
  <span class="just-added">
    <grampsjs-icon path=${mdiCheck} aria-hidden="true"></grampsjs-icon>
    ${translate('Just added')}
  </span>
`

export class GrampsjsJustAdded extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      saved: {attribute: false},
      message: {type: String},
      name: {type: String},
      href: {type: String},
      showRelative: {type: Boolean},
      offerAnother: {type: Boolean},
      focusStatus: {type: Boolean},
      offerGap: {type: Boolean},
      _gap: {state: true},
      _gapBusy: {state: true},
      _gapError: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          padding: 8px 12px;
          border-inline-start: 3px solid var(--companion-accent);
        }
        p {
          margin: 4px 0;
        }
        #saved-status,
        #added-relative,
        #undo-message {
          scroll-margin-top: calc(var(--grampsjs-app-bar-height, 64px) + 12px);
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
        }
      `,
    ]
  }

  updated(changed) {
    this._syncGap()
    if (!this.focusStatus || !changed.has('saved') || !this.saved) return
    const previous = changed.get('saved')
    if (this.saved.undoMessage && previous?.item !== this.saved.item)
      focusCompanionMessage(this, '#undo-message')
    else if (
      previous?.item.id !== this.saved.item.id ||
      (this.saved.reversing && !previous?.reversing) ||
      (this.saved.undone && !previous?.undone)
    )
      focusCompanionMessage(
        this,
        this.saved.undoMessage ? '#undo-message' : '#saved-status'
      )
  }

  disconnectedCallback() {
    this._gapRequest?.controller.abort()
    this._gapRequest = null
    super.disconnectedCallback()
  }

  get _canAskGap() {
    return this.offerGap && canAskGap(this.appState, this.saved)
  }

  async _syncGap() {
    const {auth} = this.appState
    const id = this.saved?.item.id
    const previous = this._gapRequest
    if (this._canAskGap && previous?.id === id && previous.auth === auth) return
    previous?.controller.abort()
    this._gapRequest = null
    this._gap = undefined
    this._gapBusy = false
    this._gapError = false
    if (!this._canAskGap || this._answeredGap === id) return
    const controller = new AbortController()
    const path = `/people/${encodeURIComponent(this.saved.slot.person)}/gap`
    const request = {id, auth, path, controller}
    this._gapRequest = request
    try {
      const {gap} = await companionRequest(auth, path, {
        signal: controller.signal,
      })
      if (
        this._gapRequest === request &&
        this._canAskGap &&
        typeof gap?.person === 'string' &&
        gap.person &&
        Object.hasOwn(gapSlots, gap.fact) &&
        typeof gap.label === 'string' &&
        gap.label.trim()
      )
        this._gap = gap
    } catch {
      // A question is optional. A failed read leaves the receipt available.
    }
  }

  _answerGap() {
    if (this._gapBusy || !this._canAskGap || !this._gap) return
    if (!canAddAtPlacement(this.appState, gapSlots[this._gap.fact].kind)) return
    this._answeredGap = this.saved.item.id
    const gap = this._gap
    this._gap = undefined
    fireEvent(this, 'companion:answer-gap', gap)
  }

  async _skipGap() {
    if (this._gapBusy || !this._canAskGap || !this._gap) return
    const {auth, id, path, controller} = this._gapRequest
    const {person, fact} = this._gap
    this._gapBusy = true
    this._gapError = false
    try {
      await companionRequest(auth, `${path}/skip`, {
        method: 'POST',
        body: {person, fact},
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      this._answeredGap = id
      this._gap = undefined
      focusCompanionMessage(this, '#saved-status')
    } catch {
      if (!controller.signal.aborted) this._gapError = true
    } finally {
      if (!controller.signal.aborted) this._gapBusy = false
    }
  }

  _renderGap() {
    if (
      !this._canAskGap ||
      !this._gap ||
      !canAddAtPlacement(this.appState, gapSlots[this._gap.fact].kind) ||
      this._gapRequest?.id !== this.saved.item.id ||
      this._gapRequest?.auth !== this.appState.auth
    )
      return nothing
    return html`<section id="gap-question" aria-labelledby="gap-label">
      <p id="gap-label" role="status">${this._(this._gap.label)}</p>
      <div class="controls">
        <md-outlined-button @click=${this._answerGap} ?disabled=${this._gapBusy}
          >${this._('I can answer')}</md-outlined-button
        >
        <md-text-button
          id="skip-gap"
          @click=${this._skipGap}
          ?disabled=${this._gapBusy}
          >${this._('Skip')}</md-text-button
        >
      </div>
      ${this._gapError
        ? html`<p role="alert">
            ${this._('Could not save your skip. Try again.')}
          </p>`
        : nothing}
    </section>`
  }

  render() {
    if (!this.saved) return nothing
    const {
      item,
      slot,
      applied,
      undone,
      reversing,
      undoMessage,
      profileRefresh,
      relationshipRefresh,
    } = this.saved
    const refresh = profileRefresh ?? relationshipRefresh
    const undo = item.actions?.includes('undo') ? 'undo' : 'reverse'
    const refreshMessage =
      refresh === 'failed'
        ? this._('Could not refresh the family picture.')
        : this._('Refreshing the family picture…')
    return html`
      <div id="saved-status" role="status" tabindex="-1">
        ${!reversing && !(undone && undoMessage)
          ? html`<p>${this.message}</p>`
          : nothing}
        ${refresh ? html`<p>${refreshMessage}</p>` : nothing}
      </div>
      ${undoMessage
        ? html`<p id="undo-message" role="alert" tabindex="-1">
            ${undoMessage}
          </p>`
        : nothing}
      ${refresh === 'failed'
        ? html`<md-outlined-button
            @click=${() => {
              focusCompanionMessage(this, '#saved-status')
              fireEvent(this, 'companion:retry-picture-refresh')
            }}
            >${this._('Try again')}</md-outlined-button
          >`
        : nothing}
      ${applied && !undone && !reversing
        ? html`
            ${this.showRelative
              ? html`<p id="added-relative" tabindex="-1">
                  ${this.name} ${renderJustAddedBadge(this._.bind(this))}
                </p>`
              : nothing}
            <div class="controls">
              ${item.actions?.includes(undo)
                ? html`
                    <grampsjs-companion-actions
                      .appState=${this.appState}
                      .item=${item}
                      .allowed=${[undo]}
                      undoOnly
                      .externalSuccess=${true}
                    ></grampsjs-companion-actions>
                  `
                : nothing}
              ${this.offerAnother &&
              !refresh &&
              ['birth', 'sibling', 'marriage', 'parent'].includes(slot.kind)
                ? html`
                    <md-outlined-button
                      @click=${() =>
                        fireEvent(this, 'companion:add-another', {slot})}
                    >
                      ${this._('Add another')}
                    </md-outlined-button>
                  `
                : nothing}
              ${this.href
                ? html`
                    <md-outlined-button href=${this.href}
                      >${this._(
                        'Open %s’s page',
                        this.name
                      )}</md-outlined-button
                    >
                  `
                : nothing}
            </div>
          `
        : nothing}
      ${this._renderGap()}
    `
  }
}

customElements.define('grampsjs-just-added', GrampsjsJustAdded)
