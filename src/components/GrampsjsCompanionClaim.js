import {LitElement, html, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {companionRequest} from '../companionApi.js'
import {
  companionAuthorName,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

class GrampsjsCompanionClaim extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [companionStyles, companionOnboardingStyles]
  }

  static get properties() {
    return {
      claim: {attribute: false},
      _rejecting: {state: true},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  render() {
    const {claim} = this
    if (!claim) return ''
    const {name, years} = claim.person ?? {}
    return html`
      <article aria-label=${this._('Identity claim')} aria-busy=${!!this._busy}>
        <p>
          ${this._(
            '%s claims to be %s.',
            companionAuthorName(claim.author ?? claim, this._.bind(this)),
            name ?? this._('Unknown')
          )}
          ${years ? html` · ${years}` : ''}
        </p>
        ${claim.state === 'claimed' ? this._renderActions(claim) : ''}
        ${this._error
          ? html`<p id="claim-error" role="alert" tabindex="-1">
              ${this._error}
            </p>`
          : ''}
      </article>
    `
  }

  _renderActions(claim) {
    if (this._rejecting) {
      return html`
        <form @submit=${this._reject}>
          <div class="field">
            <label for="note">${this._('Rejection note (required)')}</label>
            <textarea
              id="note"
              name="note"
              required
              ?disabled=${this._busy}
            ></textarea>
          </div>
          <div class="actions">
            <md-outlined-button type="submit" ?disabled=${this._busy}
              >${this._('Reject')}</md-outlined-button
            >
            <md-text-button ?disabled=${this._busy} @click=${this._cancelReject}
              >${this._('Cancel')}</md-text-button
            >
          </div>
        </form>
      `
    }
    const {user_id: userId, person: claimedPerson} = claim
    const person = claimedPerson?.handle
    const canConfirm = Boolean(userId && person)
    return html`
      <div class="actions">
        <md-filled-button
          id="confirm"
          ?disabled=${this._busy || !canConfirm}
          aria-describedby=${canConfirm ? nothing : 'confirm-unavailable'}
          @click=${canConfirm
            ? () => this._decide(claim, 'confirm', {user_id: userId, person})
            : nothing}
          >${this._('Confirm')}</md-filled-button
        >
        <md-outlined-button
          id="reject"
          ?disabled=${this._busy}
          @click=${this._startReject}
          >${this._('Reject')}</md-outlined-button
        >
      </div>
      ${canConfirm
        ? nothing
        : html`<p id="confirm-unavailable">
            ${this._(
              'This claim is missing an applicant ID or a person handle and cannot be confirmed.'
            )}
          </p>`}
    `
  }

  async _startReject() {
    this._rejecting = true
    this._error = ''
    await this.updateComplete
    this.renderRoot.getElementById('note')?.focus()
  }

  async _cancelReject() {
    this._rejecting = false
    this._error = ''
    await this.updateComplete
    this.renderRoot.getElementById('reject')?.focus()
  }

  _reject(event) {
    event.preventDefault()
    const note = event.currentTarget.elements.note.value.trim()
    if (!note) {
      this._error = this._('A rejection note is required.')
      focusCompanionMessage(this, '#claim-error')
      return
    }
    this._decide(this.claim, 'reject', {note})
  }

  async _decide(renderedClaim, action, body) {
    if (
      this._busy ||
      this.claim !== renderedClaim ||
      renderedClaim?.state !== 'claimed'
    )
      return
    this._busy = true
    this._error = ''
    const {id} = renderedClaim
    try {
      const {claim} = await companionRequest(
        this.appState.auth,
        `/claims/${encodeURIComponent(id)}/${action}`,
        {method: 'POST', body}
      )
      if (!this.isConnected || this.claim?.id !== id) return
      fireEvent(this, 'companion:claim-updated', {claim})
    } catch (error) {
      this._error =
        error.status === 403
          ? this._('You do not have access to decide this claim.')
          : this._('Could not decide this claim. Try again.')
      focusCompanionMessage(this, '#claim-error')
    } finally {
      this._busy = false
    }
  }
}

window.customElements.define('grampsjs-companion-claim', GrampsjsCompanionClaim)
