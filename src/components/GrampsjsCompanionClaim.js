import {LitElement, html} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {companionRequest} from '../companionApi.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

class GrampsjsCompanionClaim extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return companionOnboardingStyles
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
    return html`
      <article aria-label=${this._('Identity claim')} aria-busy=${!!this._busy}>
        <p>
          ${this._('%s claims to be %s.', claim.username, claim.person.name)}
          ${claim.person.years ? html` · ${claim.person.years}` : ''}
        </p>
        ${claim.state === 'claimed' ? this._renderActions() : ''}
        ${this._error ? html`<p role="alert">${this._error}</p>` : ''}
      </article>
    `
  }

  _renderActions() {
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
    return html`
      <div class="actions">
        <md-filled-button
          id="confirm"
          ?disabled=${this._busy}
          @click=${() => this._decide('confirm')}
          >${this._('Confirm')}</md-filled-button
        >
        <md-outlined-button
          id="reject"
          ?disabled=${this._busy}
          @click=${this._startReject}
          >${this._('Reject')}</md-outlined-button
        >
      </div>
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
      return
    }
    this._decide('reject', {note})
  }

  async _decide(action, body) {
    if (this._busy || this.claim?.state !== 'claimed') return
    this._busy = true
    this._error = ''
    const id = this.claim.id
    try {
      const {claim} = await companionRequest(
        this.appState.auth,
        `/claims/${encodeURIComponent(id)}/${action}`,
        {method: 'POST', body}
      )
      if (!this.isConnected || this.claim.id !== id) return
      fireEvent(this, 'companion:claim-updated', {claim})
    } catch (error) {
      this._error =
        error.status === 403
          ? this._('You do not have access to decide this claim.')
          : this._('Could not decide this claim. Try again.')
    } finally {
      this._busy = false
    }
  }
}

window.customElements.define('grampsjs-companion-claim', GrampsjsCompanionClaim)
