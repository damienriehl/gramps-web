import {LitElement, css, html} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/text-button.js'
import {companionRequest} from '../companionApi.js'
import {companionErrorMessage} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import './GrampsjsCompanionClaim.js'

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
    }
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
        this._claims = claims.filter(claim => claim.state === 'claimed')
        this._status = 'loaded'
      }
    } catch (error) {
      if (!request.signal.aborted) {
        if ([403, 404].includes(error.status)) {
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

  _claimUpdated({detail: {claim}}) {
    this._claims = this._claims.filter(entry => entry.id !== claim.id)
  }

  render() {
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
        <h3 id="claims-heading">${this._('Open identity claims')}</h3>
        ${repeat(
          this._claims,
          claim => claim.id,
          claim => html`<grampsjs-companion-claim
            .claim=${claim}
            .appState=${this.appState}
            @companion:claim-updated=${this._claimUpdated}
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
