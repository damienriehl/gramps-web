import {LitElement, css, html} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/text-button.js'
import {companionRequest} from '../companionApi.js'
import {companionErrorMessage} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import './GrampsjsCompanionClaim.js'

// A relative's page looks for claims by itself, a while after it opened, so that
// leafing through the tree asks nothing
export const QUIET_DELAY = 3000

class GrampsjsCompanionClaims extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return css`
      section {
        display: grid;
        gap: 12px;
        margin-block: 16px;
        overflow-wrap: anywhere;
      }

      h3 {
        margin: 0;
      }
    `
  }

  static get properties() {
    return {
      handle: {attribute: false},
      _claims: {state: true},
      _status: {state: true},
    }
  }

  constructor() {
    super()
    this._claims = []
    this._status = 'idle'
  }

  disconnectedCallback() {
    clearTimeout(this._quietTimer)
    this._request?.abort()
    this._request = null
    if (this._status === 'loading') this._status = 'idle'
    super.disconnectedCallback()
  }

  willUpdate(changed) {
    if (
      changed.has('handle') ||
      (changed.has('appState') &&
        changed.get('appState')?.auth !== this.appState.auth)
    ) {
      this._request?.abort()
      this._request = null
      this._claims = []
      this._status = 'idle'
      clearTimeout(this._quietTimer)
      if (!this._isAdmin && this.handle) {
        this._quietTimer = setTimeout(() => this._loadClaims(), QUIET_DELAY)
      }
    }
  }

  get _isAdmin() {
    return !!this.appState.permissions?.canEdit
  }

  async _loadClaims() {
    if (this._request || !this.handle || !this.appState.auth) return
    const request = new AbortController()
    this._request = request
    this._status = 'loading'
    this._error = null
    try {
      // The server determines close kin and returns an empty list when there
      // are no claims this caller can review.
      const {claims = []} = await companionRequest(
        this.appState.auth,
        `/people/${encodeURIComponent(this.handle)}/claims`,
        {signal: request.signal}
      )
      if (!request.signal.aborted) {
        // An admin can take a mistaken yes back here at any time.
        this._claims = claims.filter(
          claim =>
            claim.state === 'claimed' ||
            (this._isAdmin && claim.state === 'confirmed' && claim.linked)
        )
        this._status = 'loaded'
      }
    } catch (error) {
      if (!request.signal.aborted) {
        if (this.appState.auth.readingBlock) {
          this._status = 'idle'
        } else if ([403, 404].includes(error.status)) {
          this._status = 'loaded'
        } else {
          this._error = error
          this._status = 'failed'
        }
      }
    } finally {
      if (this._request === request) this._request = null
    }
  }

  render() {
    // Only admins are told that there is nothing to check
    if (!this._isAdmin && !this._claims.length) return ''
    if (this._status !== 'loaded') {
      return html`
        ${this._status === 'failed'
          ? html`<p role="status">
              ${companionErrorMessage(this._error, this._.bind(this))}
            </p>`
          : ''}
        <md-text-button
          ?disabled=${this._status === 'loading'}
          @click=${this._loadClaims}
          >${this._(
            this._status === 'loading'
              ? 'Loading…'
              : 'Check for identity claims'
          )}</md-text-button
        >
      `
    }
    if (!this._claims.length) {
      return html`<p role="status">${this._('No open identity claims.')}</p>`
    }
    return html`
      <section aria-labelledby="claims-heading">
        <h3 id="claims-heading">${this._('Who says this is them')}</h3>
        ${repeat(
          this._claims,
          claim => claim.id,
          claim => html`<grampsjs-companion-claim
            .claim=${claim}
            .appState=${this.appState}
          ></grampsjs-companion-claim>`
        )}
      </section>
    `
  }
}

window.customElements.define(
  'grampsjs-companion-claims',
  GrampsjsCompanionClaims
)
